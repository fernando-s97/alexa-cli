import { createHash, randomUUID } from 'node:crypto';
import { constants, type Stats } from 'node:fs';
import { lstat, mkdir, open, realpath, rename, rm, rmdir } from 'node:fs/promises';
import path from 'node:path';
import { parseConfiguration, ConfigurationValidationError, type Configuration,
  type ConfigurationRepository, type ConfigurationSnapshot } from '../../application/configuration/contract';
import { OperationError } from '../../shared/errors';
import { isFullyQualifiedPath } from './path';

const MAX_BYTES = 1024 * 1024;
const code = (err: unknown) => err && typeof err === 'object' && 'code' in err ? err.code : undefined;
const unavailable = () => new OperationError('Configuration storage is unavailable or unsafe', 'CONFIGURATION_UNAVAILABLE');
const conflict = () => new OperationError('Configuration changed or is busy; read its current status before retrying', 'CONFIGURATION_CONFLICT');
const required = () => new OperationError('Application setup is required', 'CONFIGURATION_REQUIRED');

function invalidRevision(info: Stats): string {
  // Invalid bytes might contain accidental secrets. Do not expose a hash of them.
  return 'invalid-' + createHash('sha256').update(
    [info.dev, info.ino, info.size, info.mtimeMs, info.ctimeMs].join(':')).digest('hex');
}

function snapshot(configuration: Configuration): ConfigurationSnapshot {
  return { configuration, revision: createHash('sha256').update(JSON.stringify(configuration)).digest('hex') };
}

async function safeParent(directory: string): Promise<void> {
  const entry = await lstat(directory);
  if (!entry.isDirectory() || entry.isSymbolicLink()) throw unavailable();
  if (process.platform === 'win32') return; // ACL inheritance is a deployment precondition, not chmod.
  const uid = process.getuid?.();
  // Canonical ancestor chain: permit system-owned sticky temporary directories,
  // but reject other writable or untrusted directories. Same-user code is trusted.
  let current = await realpath(directory);
  for (;;) {
    const info = await lstat(current);
    if (!info.isDirectory() || (info.uid !== uid && info.uid !== 0)) throw unavailable();
    if ((info.mode & 0o022) && !(info.mode & 0o1000)) throw unavailable();
    const parent = path.dirname(current);
    if (parent === current) break;
    current = parent;
  }
  if (entry.uid !== uid || (entry.mode & 0o022)) throw unavailable();
}

export class FileConfigurationRepository implements ConfigurationRepository {
  readonly location: string;
  constructor(location: string) {
    if (!isFullyQualifiedPath(location)) throw new OperationError('Invalid configuration location', 'INVALID_CONFIG');
    this.location = path.normalize(location);
  }

  async read(): Promise<ConfigurationSnapshot | undefined> {
    try {
      try { await safeParent(path.dirname(this.location)); }
      catch (err) { if (code(err) === 'ENOENT') return undefined; throw err; }
      let entry;
      try { entry = await lstat(this.location); }
      catch (err) { if (code(err) === 'ENOENT') return undefined; throw err; }
      if (!entry.isFile() || entry.isSymbolicLink() || entry.nlink !== 1) throw unavailable();
      const secure = (info: typeof entry) => process.platform === 'win32' ||
        (info.uid === process.getuid?.() && (info.mode & 0o077) === 0);
      if (!secure(entry)) throw unavailable();
      const handle = await open(this.location, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
      try {
        const actual = await handle.stat();
        if (!actual.isFile() || actual.nlink !== 1 || !secure(actual) || entry.ino !== actual.ino || entry.dev !== actual.dev) throw unavailable();
        const revision = invalidRevision(actual);
        if (actual.size > MAX_BYTES) throw new ConfigurationValidationError(['
        const buffer = Buffer.alloc(MAX_BYTES + 1);
        let used = 0;
        while (used < buffer.length) {
          const { bytesRead } = await handle.read(buffer, used, buffer.length - used, null);
          if (!bytesRead) break;
          used += bytesRead;
        }
        if (used > MAX_BYTES) throw new ConfigurationValidationError(['
        let data: unknown;
        try { data = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(buffer.subarray(0, used))); }
        catch { throw new ConfigurationValidationError(['
      } finally { await handle.close(); }
    } catch (err) {
      if (err instanceof OperationError) throw err;
      throw unavailable();
    }
  }

  async create(configuration: Configuration): Promise<ConfigurationSnapshot> {
    const validated = parseConfiguration(configuration, isFullyQualifiedPath);
    return this.exclusive(async () => {
      if (await this.read()) throw conflict();
      return this.publish(validated);
    });
  }

  async replace(expectedRevision: string, configuration: Configuration): Promise<ConfigurationSnapshot> {
    const validated = parseConfiguration(configuration, isFullyQualifiedPath);
    return this.exclusive(async () => {
      let revision: string | undefined;
      try { revision = (await this.read())?.revision; }
      catch (err) {
        if (!(err instanceof ConfigurationValidationError)) throw err;
        revision = err.revision;
      }
      if (!revision) throw required();
      if (revision !== expectedRevision) throw conflict();
      return this.publish(validated);
    });
  }

  async withCurrent<T>(expectedRevision: string, action: (current: ConfigurationSnapshot) => Promise<T>): Promise<T> {
    return this.exclusive(async () => {
      const current = await this.read();
      if (!current) throw required();
      if (current.revision !== expectedRevision) throw conflict();
      return action(current);
    });
  }

  private async exclusive<T>(action: () => Promise<T>): Promise<T> {
    const directory = path.dirname(this.location);
    const reservation = this.location + '.lock';
    try {
      await mkdir(directory, { recursive: true, mode: 0o700 });
      await safeParent(directory);
      // Local resource reservation only. Never break a stale reservation automatically:
      // after an abrupt process death, an operator can remove it after stopping writers.
      await mkdir(reservation, { mode: 0o700 });
    } catch (err) {
      if (code(err) === 'EEXIST') throw conflict();
      throw unavailable();
    }
    try { return await action(); }
    finally {
      // If cleanup fails, fail closed on the next write; do not blindly remove a replacement.
      try { await rmdir(reservation); } catch { /* documented manual recovery */ }
    }
  }

  private async publish(configuration: Configuration): Promise<ConfigurationSnapshot> {
    const value = JSON.stringify(configuration, null, 2) + '\n';
    if (Buffer.byteLength(value) > MAX_BYTES) throw new ConfigurationValidationError(['$']);
    const temporary = this.location + '.' + randomUUID() + '.tmp';
    let created = false;
    try {
      const handle = await open(temporary, 'wx', 0o600);
      created = true;
      try { await handle.writeFile(value, 'utf8'); await handle.sync(); }
      finally { await handle.close(); }
      await rename(temporary, this.location);
      created = false;
      return snapshot(configuration);
    } catch { throw unavailable(); }
    finally {
      if (created) { try { await rm(temporary); } catch { /* never report raw path/error */ } }
    }
  }
}
], revision);
        const buffer = Buffer.alloc(MAX_BYTES + 1);
        let used = 0;
        while (used < buffer.length) {
          const { bytesRead } = await handle.read(buffer, used, buffer.length - used, null);
          if (!bytesRead) break;
          used += bytesRead;
        }
        if (used > MAX_BYTES) throw new ConfigurationValidationError(['$']);
        let data: unknown;
        try { data = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(buffer.subarray(0, used))); }
        catch { throw new ConfigurationValidationError(['$']); }
        return snapshot(parseConfiguration(data, isFullyQualifiedPath));
      } finally { await handle.close(); }
    } catch (err) {
      if (err instanceof OperationError) throw err;
      throw unavailable();
    }
  }

  async create(configuration: Configuration): Promise<ConfigurationSnapshot> {
    const validated = parseConfiguration(configuration, isFullyQualifiedPath);
    return this.exclusive(async () => {
      if (await this.read()) throw conflict();
      return this.publish(validated);
    });
  }

  async replace(expectedRevision: string, configuration: Configuration): Promise<ConfigurationSnapshot> {
    const validated = parseConfiguration(configuration, isFullyQualifiedPath);
    return this.withCurrent(expectedRevision, () => this.publish(validated));
  }

  async withCurrent<T>(expectedRevision: string, action: (current: ConfigurationSnapshot) => Promise<T>): Promise<T> {
    return this.exclusive(async () => {
      const current = await this.read();
      if (!current) throw required();
      if (current.revision !== expectedRevision) throw conflict();
      return action(current);
    });
  }

  private async exclusive<T>(action: () => Promise<T>): Promise<T> {
    const directory = path.dirname(this.location);
    const reservation = this.location + '.lock';
    try {
      await mkdir(directory, { recursive: true, mode: 0o700 });
      await safeParent(directory);
      // Local resource reservation only. Never break a stale reservation automatically:
      // after an abrupt process death, an operator can remove it after stopping writers.
      await mkdir(reservation, { mode: 0o700 });
    } catch (err) {
      if (code(err) === 'EEXIST') throw conflict();
      throw unavailable();
    }
    try { return await action(); }
    finally {
      // If cleanup fails, fail closed on the next write; do not blindly remove a replacement.
      try { await rmdir(reservation); } catch { /* documented manual recovery */ }
    }
  }

  private async publish(configuration: Configuration): Promise<ConfigurationSnapshot> {
    const value = JSON.stringify(configuration, null, 2) + '\n';
    if (Buffer.byteLength(value) > MAX_BYTES) throw new ConfigurationValidationError(['$']);
    const temporary = this.location + '.' + randomUUID() + '.tmp';
    let created = false;
    try {
      const handle = await open(temporary, 'wx', 0o600);
      created = true;
      try { await handle.writeFile(value, 'utf8'); await handle.sync(); }
      finally { await handle.close(); }
      await rename(temporary, this.location);
      created = false;
      return snapshot(configuration);
    } catch { throw unavailable(); }
    finally {
      if (created) { try { await rm(temporary); } catch { /* never report raw path/error */ } }
    }
  }
}
], revision);
        let data: unknown;
        try { data = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(buffer.subarray(0, used))); }
        catch { throw new ConfigurationValidationError(['$']); }
        return snapshot(parseConfiguration(data, isFullyQualifiedPath));
      } finally { await handle.close(); }
    } catch (err) {
      if (err instanceof OperationError) throw err;
      throw unavailable();
    }
  }

  async create(configuration: Configuration): Promise<ConfigurationSnapshot> {
    const validated = parseConfiguration(configuration, isFullyQualifiedPath);
    return this.exclusive(async () => {
      if (await this.read()) throw conflict();
      return this.publish(validated);
    });
  }

  async replace(expectedRevision: string, configuration: Configuration): Promise<ConfigurationSnapshot> {
    const validated = parseConfiguration(configuration, isFullyQualifiedPath);
    return this.withCurrent(expectedRevision, () => this.publish(validated));
  }

  async withCurrent<T>(expectedRevision: string, action: (current: ConfigurationSnapshot) => Promise<T>): Promise<T> {
    return this.exclusive(async () => {
      const current = await this.read();
      if (!current) throw required();
      if (current.revision !== expectedRevision) throw conflict();
      return action(current);
    });
  }

  private async exclusive<T>(action: () => Promise<T>): Promise<T> {
    const directory = path.dirname(this.location);
    const reservation = this.location + '.lock';
    try {
      await mkdir(directory, { recursive: true, mode: 0o700 });
      await safeParent(directory);
      // Local resource reservation only. Never break a stale reservation automatically:
      // after an abrupt process death, an operator can remove it after stopping writers.
      await mkdir(reservation, { mode: 0o700 });
    } catch (err) {
      if (code(err) === 'EEXIST') throw conflict();
      throw unavailable();
    }
    try { return await action(); }
    finally {
      // If cleanup fails, fail closed on the next write; do not blindly remove a replacement.
      try { await rmdir(reservation); } catch { /* documented manual recovery */ }
    }
  }

  private async publish(configuration: Configuration): Promise<ConfigurationSnapshot> {
    const value = JSON.stringify(configuration, null, 2) + '\n';
    if (Buffer.byteLength(value) > MAX_BYTES) throw new ConfigurationValidationError(['$']);
    const temporary = this.location + '.' + randomUUID() + '.tmp';
    let created = false;
    try {
      const handle = await open(temporary, 'wx', 0o600);
      created = true;
      try { await handle.writeFile(value, 'utf8'); await handle.sync(); }
      finally { await handle.close(); }
      await rename(temporary, this.location);
      created = false;
      return snapshot(configuration);
    } catch { throw unavailable(); }
    finally {
      if (created) { try { await rm(temporary); } catch { /* never report raw path/error */ } }
    }
  }
}
], revision);
        const buffer = Buffer.alloc(MAX_BYTES + 1);
        let used = 0;
        while (used < buffer.length) {
          const { bytesRead } = await handle.read(buffer, used, buffer.length - used, null);
          if (!bytesRead) break;
          used += bytesRead;
        }
        if (used > MAX_BYTES) throw new ConfigurationValidationError(['$']);
        let data: unknown;
        try { data = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(buffer.subarray(0, used))); }
        catch { throw new ConfigurationValidationError(['$']); }
        return snapshot(parseConfiguration(data, isFullyQualifiedPath));
      } finally { await handle.close(); }
    } catch (err) {
      if (err instanceof OperationError) throw err;
      throw unavailable();
    }
  }

  async create(configuration: Configuration): Promise<ConfigurationSnapshot> {
    const validated = parseConfiguration(configuration, isFullyQualifiedPath);
    return this.exclusive(async () => {
      if (await this.read()) throw conflict();
      return this.publish(validated);
    });
  }

  async replace(expectedRevision: string, configuration: Configuration): Promise<ConfigurationSnapshot> {
    const validated = parseConfiguration(configuration, isFullyQualifiedPath);
    return this.withCurrent(expectedRevision, () => this.publish(validated));
  }

  async withCurrent<T>(expectedRevision: string, action: (current: ConfigurationSnapshot) => Promise<T>): Promise<T> {
    return this.exclusive(async () => {
      const current = await this.read();
      if (!current) throw required();
      if (current.revision !== expectedRevision) throw conflict();
      return action(current);
    });
  }

  private async exclusive<T>(action: () => Promise<T>): Promise<T> {
    const directory = path.dirname(this.location);
    const reservation = this.location + '.lock';
    try {
      await mkdir(directory, { recursive: true, mode: 0o700 });
      await safeParent(directory);
      // Local resource reservation only. Never break a stale reservation automatically:
      // after an abrupt process death, an operator can remove it after stopping writers.
      await mkdir(reservation, { mode: 0o700 });
    } catch (err) {
      if (code(err) === 'EEXIST') throw conflict();
      throw unavailable();
    }
    try { return await action(); }
    finally {
      // If cleanup fails, fail closed on the next write; do not blindly remove a replacement.
      try { await rmdir(reservation); } catch { /* documented manual recovery */ }
    }
  }

  private async publish(configuration: Configuration): Promise<ConfigurationSnapshot> {
    const value = JSON.stringify(configuration, null, 2) + '\n';
    if (Buffer.byteLength(value) > MAX_BYTES) throw new ConfigurationValidationError(['$']);
    const temporary = this.location + '.' + randomUUID() + '.tmp';
    let created = false;
    try {
      const handle = await open(temporary, 'wx', 0o600);
      created = true;
      try { await handle.writeFile(value, 'utf8'); await handle.sync(); }
      finally { await handle.close(); }
      await rename(temporary, this.location);
      created = false;
      return snapshot(configuration);
    } catch { throw unavailable(); }
    finally {
      if (created) { try { await rm(temporary); } catch { /* never report raw path/error */ } }
    }
  }
}
], revision); }
        try { return snapshot(parseConfiguration(data, isFullyQualifiedPath)); }
        catch (err) {
          if (err instanceof ConfigurationValidationError) throw new ConfigurationValidationError(err.fields, revision);
          throw err;
        }
      } finally { await handle.close(); }
    } catch (err) {
      if (err instanceof OperationError) throw err;
      throw unavailable();
    }
  }

  async create(configuration: Configuration): Promise<ConfigurationSnapshot> {
    const validated = parseConfiguration(configuration, isFullyQualifiedPath);
    return this.exclusive(async () => {
      if (await this.read()) throw conflict();
      return this.publish(validated);
    });
  }

  async replace(expectedRevision: string, configuration: Configuration): Promise<ConfigurationSnapshot> {
    const validated = parseConfiguration(configuration, isFullyQualifiedPath);
    return this.withCurrent(expectedRevision, () => this.publish(validated));
  }

  async withCurrent<T>(expectedRevision: string, action: (current: ConfigurationSnapshot) => Promise<T>): Promise<T> {
    return this.exclusive(async () => {
      const current = await this.read();
      if (!current) throw required();
      if (current.revision !== expectedRevision) throw conflict();
      return action(current);
    });
  }

  private async exclusive<T>(action: () => Promise<T>): Promise<T> {
    const directory = path.dirname(this.location);
    const reservation = this.location + '.lock';
    try {
      await mkdir(directory, { recursive: true, mode: 0o700 });
      await safeParent(directory);
      // Local resource reservation only. Never break a stale reservation automatically:
      // after an abrupt process death, an operator can remove it after stopping writers.
      await mkdir(reservation, { mode: 0o700 });
    } catch (err) {
      if (code(err) === 'EEXIST') throw conflict();
      throw unavailable();
    }
    try { return await action(); }
    finally {
      // If cleanup fails, fail closed on the next write; do not blindly remove a replacement.
      try { await rmdir(reservation); } catch { /* documented manual recovery */ }
    }
  }

  private async publish(configuration: Configuration): Promise<ConfigurationSnapshot> {
    const value = JSON.stringify(configuration, null, 2) + '\n';
    if (Buffer.byteLength(value) > MAX_BYTES) throw new ConfigurationValidationError(['$']);
    const temporary = this.location + '.' + randomUUID() + '.tmp';
    let created = false;
    try {
      const handle = await open(temporary, 'wx', 0o600);
      created = true;
      try { await handle.writeFile(value, 'utf8'); await handle.sync(); }
      finally { await handle.close(); }
      await rename(temporary, this.location);
      created = false;
      return snapshot(configuration);
    } catch { throw unavailable(); }
    finally {
      if (created) { try { await rm(temporary); } catch { /* never report raw path/error */ } }
    }
  }
}
], revision);
        const buffer = Buffer.alloc(MAX_BYTES + 1);
        let used = 0;
        while (used < buffer.length) {
          const { bytesRead } = await handle.read(buffer, used, buffer.length - used, null);
          if (!bytesRead) break;
          used += bytesRead;
        }
        if (used > MAX_BYTES) throw new ConfigurationValidationError(['$']);
        let data: unknown;
        try { data = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(buffer.subarray(0, used))); }
        catch { throw new ConfigurationValidationError(['$']); }
        return snapshot(parseConfiguration(data, isFullyQualifiedPath));
      } finally { await handle.close(); }
    } catch (err) {
      if (err instanceof OperationError) throw err;
      throw unavailable();
    }
  }

  async create(configuration: Configuration): Promise<ConfigurationSnapshot> {
    const validated = parseConfiguration(configuration, isFullyQualifiedPath);
    return this.exclusive(async () => {
      if (await this.read()) throw conflict();
      return this.publish(validated);
    });
  }

  async replace(expectedRevision: string, configuration: Configuration): Promise<ConfigurationSnapshot> {
    const validated = parseConfiguration(configuration, isFullyQualifiedPath);
    return this.withCurrent(expectedRevision, () => this.publish(validated));
  }

  async withCurrent<T>(expectedRevision: string, action: (current: ConfigurationSnapshot) => Promise<T>): Promise<T> {
    return this.exclusive(async () => {
      const current = await this.read();
      if (!current) throw required();
      if (current.revision !== expectedRevision) throw conflict();
      return action(current);
    });
  }

  private async exclusive<T>(action: () => Promise<T>): Promise<T> {
    const directory = path.dirname(this.location);
    const reservation = this.location + '.lock';
    try {
      await mkdir(directory, { recursive: true, mode: 0o700 });
      await safeParent(directory);
      // Local resource reservation only. Never break a stale reservation automatically:
      // after an abrupt process death, an operator can remove it after stopping writers.
      await mkdir(reservation, { mode: 0o700 });
    } catch (err) {
      if (code(err) === 'EEXIST') throw conflict();
      throw unavailable();
    }
    try { return await action(); }
    finally {
      // If cleanup fails, fail closed on the next write; do not blindly remove a replacement.
      try { await rmdir(reservation); } catch { /* documented manual recovery */ }
    }
  }

  private async publish(configuration: Configuration): Promise<ConfigurationSnapshot> {
    const value = JSON.stringify(configuration, null, 2) + '\n';
    if (Buffer.byteLength(value) > MAX_BYTES) throw new ConfigurationValidationError(['$']);
    const temporary = this.location + '.' + randomUUID() + '.tmp';
    let created = false;
    try {
      const handle = await open(temporary, 'wx', 0o600);
      created = true;
      try { await handle.writeFile(value, 'utf8'); await handle.sync(); }
      finally { await handle.close(); }
      await rename(temporary, this.location);
      created = false;
      return snapshot(configuration);
    } catch { throw unavailable(); }
    finally {
      if (created) { try { await rm(temporary); } catch { /* never report raw path/error */ } }
    }
  }
}
], revision);
        let data: unknown;
        try { data = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(buffer.subarray(0, used))); }
        catch { throw new ConfigurationValidationError(['$']); }
        return snapshot(parseConfiguration(data, isFullyQualifiedPath));
      } finally { await handle.close(); }
    } catch (err) {
      if (err instanceof OperationError) throw err;
      throw unavailable();
    }
  }

  async create(configuration: Configuration): Promise<ConfigurationSnapshot> {
    const validated = parseConfiguration(configuration, isFullyQualifiedPath);
    return this.exclusive(async () => {
      if (await this.read()) throw conflict();
      return this.publish(validated);
    });
  }

  async replace(expectedRevision: string, configuration: Configuration): Promise<ConfigurationSnapshot> {
    const validated = parseConfiguration(configuration, isFullyQualifiedPath);
    return this.withCurrent(expectedRevision, () => this.publish(validated));
  }

  async withCurrent<T>(expectedRevision: string, action: (current: ConfigurationSnapshot) => Promise<T>): Promise<T> {
    return this.exclusive(async () => {
      const current = await this.read();
      if (!current) throw required();
      if (current.revision !== expectedRevision) throw conflict();
      return action(current);
    });
  }

  private async exclusive<T>(action: () => Promise<T>): Promise<T> {
    const directory = path.dirname(this.location);
    const reservation = this.location + '.lock';
    try {
      await mkdir(directory, { recursive: true, mode: 0o700 });
      await safeParent(directory);
      // Local resource reservation only. Never break a stale reservation automatically:
      // after an abrupt process death, an operator can remove it after stopping writers.
      await mkdir(reservation, { mode: 0o700 });
    } catch (err) {
      if (code(err) === 'EEXIST') throw conflict();
      throw unavailable();
    }
    try { return await action(); }
    finally {
      // If cleanup fails, fail closed on the next write; do not blindly remove a replacement.
      try { await rmdir(reservation); } catch { /* documented manual recovery */ }
    }
  }

  private async publish(configuration: Configuration): Promise<ConfigurationSnapshot> {
    const value = JSON.stringify(configuration, null, 2) + '\n';
    if (Buffer.byteLength(value) > MAX_BYTES) throw new ConfigurationValidationError(['$']);
    const temporary = this.location + '.' + randomUUID() + '.tmp';
    let created = false;
    try {
      const handle = await open(temporary, 'wx', 0o600);
      created = true;
      try { await handle.writeFile(value, 'utf8'); await handle.sync(); }
      finally { await handle.close(); }
      await rename(temporary, this.location);
      created = false;
      return snapshot(configuration);
    } catch { throw unavailable(); }
    finally {
      if (created) { try { await rm(temporary); } catch { /* never report raw path/error */ } }
    }
  }
}
], revision);
        const buffer = Buffer.alloc(MAX_BYTES + 1);
        let used = 0;
        while (used < buffer.length) {
          const { bytesRead } = await handle.read(buffer, used, buffer.length - used, null);
          if (!bytesRead) break;
          used += bytesRead;
        }
        if (used > MAX_BYTES) throw new ConfigurationValidationError(['$']);
        let data: unknown;
        try { data = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(buffer.subarray(0, used))); }
        catch { throw new ConfigurationValidationError(['$']); }
        return snapshot(parseConfiguration(data, isFullyQualifiedPath));
      } finally { await handle.close(); }
    } catch (err) {
      if (err instanceof OperationError) throw err;
      throw unavailable();
    }
  }

  async create(configuration: Configuration): Promise<ConfigurationSnapshot> {
    const validated = parseConfiguration(configuration, isFullyQualifiedPath);
    return this.exclusive(async () => {
      if (await this.read()) throw conflict();
      return this.publish(validated);
    });
  }

  async replace(expectedRevision: string, configuration: Configuration): Promise<ConfigurationSnapshot> {
    const validated = parseConfiguration(configuration, isFullyQualifiedPath);
    return this.withCurrent(expectedRevision, () => this.publish(validated));
  }

  async withCurrent<T>(expectedRevision: string, action: (current: ConfigurationSnapshot) => Promise<T>): Promise<T> {
    return this.exclusive(async () => {
      const current = await this.read();
      if (!current) throw required();
      if (current.revision !== expectedRevision) throw conflict();
      return action(current);
    });
  }

  private async exclusive<T>(action: () => Promise<T>): Promise<T> {
    const directory = path.dirname(this.location);
    const reservation = this.location + '.lock';
    try {
      await mkdir(directory, { recursive: true, mode: 0o700 });
      await safeParent(directory);
      // Local resource reservation only. Never break a stale reservation automatically:
      // after an abrupt process death, an operator can remove it after stopping writers.
      await mkdir(reservation, { mode: 0o700 });
    } catch (err) {
      if (code(err) === 'EEXIST') throw conflict();
      throw unavailable();
    }
    try { return await action(); }
    finally {
      // If cleanup fails, fail closed on the next write; do not blindly remove a replacement.
      try { await rmdir(reservation); } catch { /* documented manual recovery */ }
    }
  }

  private async publish(configuration: Configuration): Promise<ConfigurationSnapshot> {
    const value = JSON.stringify(configuration, null, 2) + '\n';
    if (Buffer.byteLength(value) > MAX_BYTES) throw new ConfigurationValidationError(['$']);
    const temporary = this.location + '.' + randomUUID() + '.tmp';
    let created = false;
    try {
      const handle = await open(temporary, 'wx', 0o600);
      created = true;
      try { await handle.writeFile(value, 'utf8'); await handle.sync(); }
      finally { await handle.close(); }
      await rename(temporary, this.location);
      created = false;
      return snapshot(configuration);
    } catch { throw unavailable(); }
    finally {
      if (created) { try { await rm(temporary); } catch { /* never report raw path/error */ } }
    }
  }
}
