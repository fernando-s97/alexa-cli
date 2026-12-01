import { execFile } from 'node:child_process';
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

function snapshot(configuration: Configuration, info: Stats): ConfigurationSnapshot {
  // A replacement of identical content is still a new publication. Bind revisions
  // to filesystem identity/metadata as well as the validated nonsecret value.
  const revision = createHash('sha256')
    .update([info.dev, info.ino, info.size, info.mtimeMs, info.ctimeMs, info.birthtimeMs].join(':'))
    .update(JSON.stringify(configuration)).digest('hex');
  return { configuration, revision };
}


/**
 * Windows chmod does not enforce a DACL. Use the OS-provided PowerShell and
 * security descriptors, not localized icacls output or consumer shell commands.
 * Conservative allow-list: effective user, SYSTEM and privileged OS principals.
 * Reject unsupported ACEs, null DACLs and reparse points rather than guessing.
 */
const WINDOWS_ACL_SCRIPT = String.raw`
$ErrorActionPreference = 'Stop'
$stage = 20
try {
$user = [Security.Principal.WindowsIdentity]::GetCurrent().User.Value
$trusted = @($user, 'S-1-5-18', 'S-1-5-32-544', 'S-1-5-80-956008885-3418522649-1831038044-1853292631-2271478464')
$current = $env:ALEXA_INTERNAL_ACL_TARGET
$kind = $env:ALEXA_INTERNAL_ACL_KIND
if ([string]::IsNullOrEmpty($current) -or $kind -notin @('file', 'directory')) { exit 1 }
$first = $true
$depth = 0
$sections = [Security.AccessControl.AccessControlSections]([int][Security.AccessControl.AccessControlSections]::Owner -bor [int][Security.AccessControl.AccessControlSections]::Access)
while ($current) {
  $depth += 1
  if ($depth -gt 256) { exit 11 }
  $stage = 21
  $attributes = [IO.File]::GetAttributes($current)
  if (($attributes -band [IO.FileAttributes]::ReparsePoint) -ne 0) { exit 12 }
  $isDirectory = ($attributes -band [IO.FileAttributes]::Directory) -ne 0
  if ((!$first -or $kind -eq 'directory') -and !$isDirectory) { exit 13 }
  if ($first -and $kind -eq 'file' -and $isDirectory) { exit 13 }
  $stage = 22
  if ($isDirectory) { $acl = [IO.Directory]::GetAccessControl($current, $sections) }
  else { $acl = [IO.File]::GetAccessControl($current, $sections) }
  $stage = 23
  $raw = [Security.AccessControl.RawSecurityDescriptor]::new($acl.GetSecurityDescriptorBinaryForm(), 0)
  if ($null -eq $raw.DiscretionaryAcl -or $trusted -notcontains $raw.Owner.Value) { exit 14 }
  $stage = 24
  for ($i = 0; $i -lt $raw.DiscretionaryAcl.Count; $i++) {
    $stage = 27
    $entry = $raw.DiscretionaryAcl[$i]
    if ($entry -isnot [System.Security.AccessControl.CommonAce]) { exit 15 }
    if ($entry.IsCallback) { exit 15 }
    $stage = 28
    $qualifier = [int]$entry.AceQualifier
    if ($qualifier -eq 1) { continue }
    if ($qualifier -ne 0) { exit 15 }
    $sid = $entry.SecurityIdentifier.Value
    if (($trusted -contains $sid) -or ($sid -eq 'S-1-3-4')) { continue }
    $stage = 29
    # ACE INHERIT_ONLY_ACE = 0x08. Explicit integer conversion avoids enum binding.
    $inheritOnly = (([int]$entry.AceFlags -band 8) -ne 0)
    if ($inheritOnly -and (!$first -or $kind -ne 'directory' -or $sid -eq 'S-1-3-0')) { continue }
    # Ancestors may permit creation of unrelated siblings but not replacement
    # of protected children, changing permissions/ownership, or reparse edits.
    $stage = 25
    $mask = 0x500D0140
    if ($first -and $kind -eq 'directory') { $mask = 0x500D0156 }
    if ($first -and $kind -eq 'file') { $mask = 0xD00D0157 }
    if ((([int]$entry.AccessMask) -band $mask) -ne 0) { exit 16 }
  }
  $first = $false
  $stage = 26
  $parent = [IO.Path]::GetDirectoryName($current)
  if ($parent -eq $current) { exit 17 }
  $current = $parent
}
} catch { exit $stage }
exit 0
`;

async function verifyWindowsAcl(location: string, kind: 'file' | 'directory'): Promise<void> {
  const root = process.env.SystemRoot;
  if (!root || !isFullyQualifiedPath(root)) throw unavailable();
  const executable = path.join(root, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  const encoded = Buffer.from(WINDOWS_ACL_SCRIPT, 'utf16le').toString('base64');
  await new Promise<void>((resolve, reject) => {
    execFile(executable, ['-NoLogo', '-NoProfile', '-NonInteractive', '-EncodedCommand', encoded], {
      windowsHide: true, timeout: 15000, maxBuffer: 16384,
      env: { SystemRoot: root, WINDIR: root, USERPROFILE: process.env.USERPROFILE,
        PATH: path.join(root, 'System32'), COMSPEC: path.join(root, 'System32', 'cmd.exe'),
        TEMP: process.env.TEMP, TMP: process.env.TMP,
        ALEXA_INTERNAL_ACL_TARGET: location, ALEXA_INTERNAL_ACL_KIND: kind },
    }, err => {
      if (!err) { resolve(); return; }
      if (err.killed) { reject(new OperationError('Windows ACL inspection timed out', 'CONFIGURATION_UNAVAILABLE')); return; }
      // Fixed diagnostic categories only; never propagate child output, paths or SIDs.
      const reasons: Record<number, string> = {
        11: 'path too deep', 12: 'reparse point', 13: 'unexpected entry type',
        14: 'unsafe owner or DACL', 15: 'unsupported ACE', 16: 'unsafe access grant',
        17: 'invalid ancestor chain', 1: 'inspection failed',
        20: 'identity or input unavailable', 21: 'entry attributes unavailable', 22: 'security descriptor unavailable',
        23: 'invalid security descriptor', 24: 'ACL entry unavailable', 25: 'access mask unavailable', 26: 'ancestor unavailable',
        27: 'ACL index unavailable', 28: 'ACE identity unavailable', 29: 'ACE inheritance unavailable',
      };
      const reason = typeof err.code === 'number' ? reasons[err.code] : undefined;
      reject(new OperationError('Windows ACL: ' + (reason ?? 'inspection unavailable'), 'CONFIGURATION_UNAVAILABLE'));
    });
  });
}

async function safeParent(directory: string): Promise<void> {
  const entry = await lstat(directory);
  if (!entry.isDirectory() || entry.isSymbolicLink()) throw unavailable();
  if (process.platform === 'win32') { await verifyWindowsAcl(directory, 'directory'); return; }
  const uid = process.getuid?.();
  // Canonical ancestor chain: permit system-owned sticky temporary directories,
  // but reject other writable or untrusted directories. Same-user code is trusted.
  // Check the lexical chain too: realpath alone hides a redirectable ancestor.
  // Root-owned OS links (e.g. macOS /var) are permitted only with trusted parents.
  const checkChain = async (start: string, lexical: boolean): Promise<void> => {
    let current = start;
    for (;;) {
      const info = await lstat(current);
      if (info.isSymbolicLink()) {
        if (!lexical || info.uid !== 0) throw unavailable();
      } else {
        if (!info.isDirectory() || (info.uid !== uid && info.uid !== 0)) throw unavailable();
        if ((info.mode & 0o022) && !(info.mode & 0o1000)) throw unavailable();
      }
      const parent = path.dirname(current);
      if (parent === current) break;
      current = parent;
    }
  };
  await checkChain(directory, true);
  await checkChain(await realpath(directory), false);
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
      if (process.platform === 'win32') {
        // A DOS short-name alias of the file would otherwise use a different
        // adjacent reservation name for the same underlying configuration.
        const canonical = await realpath(this.location);
        if (path.basename(canonical).toLowerCase() !== path.basename(this.location).toLowerCase()) throw unavailable();
        await verifyWindowsAcl(this.location, 'file');
      }
      const handle = await open(this.location, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
      try {
        const actual = await handle.stat();
        if (!actual.isFile() || actual.nlink !== 1 || !secure(actual) || entry.ino !== actual.ino || entry.dev !== actual.dev) throw unavailable();
        const revision = invalidRevision(actual);
        if (actual.size > MAX_BYTES) throw new ConfigurationValidationError(['$'], revision);
        const buffer = Buffer.alloc(MAX_BYTES + 1);
        let used = 0;
        while (used < buffer.length) {
          const { bytesRead } = await handle.read(buffer, used, buffer.length - used, null);
          if (!bytesRead) break;
          used += bytesRead;
        }
        if (used > MAX_BYTES) throw new ConfigurationValidationError(['$'], revision);
        const after = await handle.stat();
        if (invalidRevision(after) !== revision) throw conflict();
        let data: unknown;
        try { data = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(buffer.subarray(0, used))); }
        catch { throw new ConfigurationValidationError(['$'], revision); }
        try { return snapshot(parseConfiguration(data, isFullyQualifiedPath), after); }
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
      // Validate the existing ancestor before creating any new directory.
      let existing = directory;
      for (;;) {
        try { await lstat(existing); break; }
        catch (err) {
          if (code(err) !== 'ENOENT') throw err;
          const parent = path.dirname(existing);
          if (parent === existing) throw err;
          existing = parent;
        }
      }
      await safeParent(existing);
      await mkdir(directory, { recursive: true, mode: 0o700 });
      if (existing !== directory) await safeParent(directory);
      // Local resource reservation only. Never break a stale reservation automatically:
      // after an abrupt process death, an operator can remove it after stopping writers.
      await mkdir(reservation, { mode: 0o700 });
      if (process.platform === 'win32') {
        try { await verifyWindowsAcl(reservation, 'directory'); }
        catch (err) { try { await rmdir(reservation); } catch { /* fail closed */ } throw err; }
      }
    } catch (err) {
      if (code(err) === 'EEXIST') throw conflict();
      if (err instanceof OperationError) throw err;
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
      let written: Stats;
      try {
        if (process.platform === 'win32') await verifyWindowsAcl(temporary, 'file');
        await handle.writeFile(value, 'utf8'); await handle.sync();
        written = await handle.stat();
      }
      finally { await handle.close(); }
      await rename(temporary, this.location);
      created = false;
      const published = await lstat(this.location);
      if (published.dev !== written.dev || published.ino !== written.ino) throw conflict();
      return snapshot(configuration, published);
    } catch (err) {
      if (err instanceof OperationError) throw err;
      throw unavailable();
    }
    finally {
      if (created) { try { await rm(temporary); } catch { /* never report raw path/error */ } }
    }
  }
}
], revision);
        const after = await handle.stat();
        if (invalidRevision(after) !== revision) throw conflict();
        let data: unknown;
        try { data = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(buffer.subarray(0, used))); }
        catch { throw new ConfigurationValidationError(['$'], revision); }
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
      // Validate the existing ancestor before creating any new directory.
      let existing = directory;
      for (;;) {
        try { await lstat(existing); break; }
        catch (err) {
          if (code(err) !== 'ENOENT') throw err;
          const parent = path.dirname(existing);
          if (parent === existing) throw err;
          existing = parent;
        }
      }
      await safeParent(existing);
      await mkdir(directory, { recursive: true, mode: 0o700 });
      if (existing !== directory) await safeParent(directory);
      // Local resource reservation only. Never break a stale reservation automatically:
      // after an abrupt process death, an operator can remove it after stopping writers.
      await mkdir(reservation, { mode: 0o700 });
      if (process.platform === 'win32') {
        try { await verifyWindowsAcl(reservation, 'directory'); }
        catch (err) { try { await rmdir(reservation); } catch { /* fail closed */ } throw err; }
      }
    } catch (err) {
      if (code(err) === 'EEXIST') throw conflict();
      if (err instanceof OperationError) throw err;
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
      try {
        if (process.platform === 'win32') await verifyWindowsAcl(temporary, 'file');
        await handle.writeFile(value, 'utf8'); await handle.sync();
      }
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
