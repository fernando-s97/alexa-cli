import assert from 'node:assert/strict';
import test from 'node:test';
import childProcess, { execFile, type SpawnOptionsWithoutStdio } from 'node:child_process';
import { promisify } from 'node:util';
import { chmod, lstat, mkdir, mkdtemp, readFile, readdir, rm, rmdir, symlink, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { ConfigurationService, type CredentialCommand } from '../src/application/configuration/contract';
import { FileConfigurationRepository } from '../src/infrastructure/configuration/file-repository';
import { isFullyQualifiedPath, resolveConfigurationPath } from '../src/infrastructure/configuration/path';
import { CommandCredentialStore } from '../src/infrastructure/credentials/command-store';
import { OperationError } from '../src/shared/errors';

const runChild = promisify(execFile);
const command = (...args: string[]): CredentialCommand => ({ command: process.execPath, args, inheritEnv: [] });
const fixtureRegistration = { localCookie: 'session-id=SYNTHETIC-ONLY; csrf=fixture', csrf: 'fixture' };
const config = (region = 'amazon.com.br') => ({
  schemaVersion: 1,
  amazon: { region, language: 'pt-BR' },
  authentication: {},
  credentialStore: { read: command('-e', ''), write: command('-e', '') },
});
const hasCode = (code: string) => (err: unknown) => err instanceof OperationError && err.code === code;

async function inFixture(action: (dir: string) => Promise<void>) {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'alexa-config-wp1-'));
  try { await action(directory); } finally { await rm(directory, { recursive: true, force: true }); }
}

void test('configuration path selection is independent of cwd and explicit overrides fail closed', () => {
  assert.equal(resolveConfigurationPath({ platform: 'linux', home: '/home/u', env: { XDG_CONFIG_HOME: 'relative' } }),
    '/home/u/.config/alexa-cli/config.json');
  assert.equal(resolveConfigurationPath({ platform: 'linux', home: '/home/u', env: { XDG_CONFIG_HOME: '/xdg' } }),
    '/xdg/alexa-cli/config.json');
  assert.equal(resolveConfigurationPath({ platform: 'darwin', home: '/Users/u', env: {} }),
    '/Users/u/Library/Application Support/alexa-cli/config.json');
  assert.equal(resolveConfigurationPath({ platform: 'win32', home: 'C:\\Users\\u', env: { LOCALAPPDATA: 'C:\\Users\\u\\AppData\\Local' } }),
    'C:\\Users\\u\\AppData\\Local\\alexa-cli\\config.json');
  assert.equal(resolveConfigurationPath({ platform: 'linux', home: '/home/u', explicit: '/flag.json', env: { ALEXA_CONFIG_PATH: '/env.json' } }), '/flag.json');
  assert.throws(() => resolveConfigurationPath({ platform: 'linux', home: '/home/u', explicit: 'relative', env: { ALEXA_CONFIG_PATH: '/env.json' } }), hasCode('INVALID_CONFIG'));
  assert.throws(() => resolveConfigurationPath({ platform: 'win32', explicit: '\\root-relative.json', env: {} }), hasCode('INVALID_CONFIG'));
  for (const explicit of ['C:\\config.json.', 'C:\\config.json ', 'C:\\NUL.json', 'C:\\file:stream', 'C:\\dir?\\config.json']) {
    assert.throws(() => resolveConfigurationPath({ platform: 'win32', explicit, env: {} }), hasCode('INVALID_CONFIG'));
  }
  assert.throws(() => resolveConfigurationPath({ platform: 'win32', env: {} }), hasCode('INVALID_CONFIG'));
});

void test('configuration setup is explicit and validated, revision conflicts do not overwrite', async () => inFixture(async dir => {
  const location = path.join(dir, 'new', 'config.json');
  const repository = new FileConfigurationRepository(location);
  const service = new ConfigurationService(repository, isFullyQualifiedPath);
  assert.deepEqual(await service.status(), { state: 'missing', location });
  await assert.rejects(lstat(path.dirname(location)), { code: 'ENOENT' });
  assert.throws(() => service.validate({ ...config(), schemaVersion: 2 }), hasCode('INVALID_CONFIG'));
  assert.throws(() => service.validate({ ...config(), extra: 'SYNTHETIC-ONLY' }), hasCode('INVALID_CONFIG'));
  assert.throws(() => service.validate(config('example.org')), hasCode('INVALID_CONFIG'));
  assert.throws(() => service.validate({ ...config(), credentialStore: {
    read: { ...command(), command: 'relative' }, write: command(),
  } }), hasCode('INVALID_CONFIG'));
  const initial = await service.setup(config());
  assert.equal(initial.configuration.authentication.timeoutSeconds, 300);
  assert.equal((await service.status()).revision, initial.revision);
  await assert.rejects(service.setup(config()), hasCode('CONFIGURATION_CONFLICT'));
  const next = await service.update(initial.revision, config('amazon.com'));
  assert.notEqual(initial.revision, next.revision);
  await assert.rejects(service.update(initial.revision, config('amazon.de')), hasCode('CONFIGURATION_CONFLICT'));
  assert.equal((await repository.read())?.configuration.amazon.region, 'amazon.com');
  assert.deepEqual(await readdir(path.dirname(location)), ['config.json']);
  if (process.platform !== 'win32') assert.equal((await lstat(location)).mode & 0o077, 0);
}));

void test('validation and publication enforce the same UTF-8 limit before touching the filesystem', async () => inFixture(async dir => {
  const location = path.join(dir, 'new', 'config.json');
  const repository = new FileConfigurationRepository(location);
  const service = new ConfigurationService(repository, isFullyQualifiedPath);
  const candidate = service.validate(config());
  // Escaped quotes and multibyte characters make the serialized and in-memory sizes differ.
  const args = [...Array<string>(63).fill('"'.repeat(8192)), ''];
  candidate.credentialStore.read.args = args;
  const limit = 1024 * 1024;
  const remaining = limit - Buffer.byteLength(JSON.stringify(candidate, null, 2) + '\n');
  args[63] = 'é'.repeat(Math.floor(remaining / 2)) + 'x'.repeat(remaining % 2);
  const tooLarge = structuredClone(candidate);
  tooLarge.credentialStore.read.args[63] += 'x';
  assert.ok(Buffer.byteLength(JSON.stringify(tooLarge)) < limit);
  assert.throws(() => service.validate(tooLarge), hasCode('INVALID_CONFIG'));
  await assert.rejects(async () => service.setup(tooLarge), hasCode('INVALID_CONFIG'));
  await assert.rejects(repository.create(tooLarge), hasCode('INVALID_CONFIG'));
  await assert.rejects(lstat(path.dirname(location)), { code: 'ENOENT' });

  const initial = await service.setup(candidate);
  assert.equal((await lstat(location)).size, limit);
  await assert.rejects(async () => service.update(initial.revision, tooLarge), hasCode('INVALID_CONFIG'));
  assert.equal((await service.status()).revision, initial.revision);
  assert.deepEqual(await readdir(path.dirname(location)), ['config.json']);

  // A manually provisioned compact file is checked against its actual bytes on disk.
  await writeFile(location, JSON.stringify(tooLarge));
  assert.equal((await service.status()).state, 'ready');
}));

void test('identical-value publications invalidate stale revisions and prevent ABA replacement', async () => inFixture(async dir => {
  const repository = new FileConfigurationRepository(path.join(dir, 'config.json'));
  const service = new ConfigurationService(repository, isFullyQualifiedPath);
  const first = await service.setup(config());
  const second = await service.update(first.revision, config('amazon.com'));
  const third = await service.update(second.revision, config());
  assert.notEqual(third.revision, first.revision);
  const fourth = await service.update(third.revision, config());
  assert.notEqual(fourth.revision, third.revision);
  assert.equal((await repository.read())?.revision, fourth.revision);
  await assert.rejects(service.update(first.revision, config('amazon.de')), hasCode('CONFIGURATION_CONFLICT'));
}));

void test('invalid persisted config can be replaced with its safe opaque revision', async () => inFixture(async dir => {
  const location = path.join(dir, 'config.json');
  await writeFile(location, '{"unexpected":"SYNTHETIC-ONLY"}', { mode: 0o600 });
  const service = new ConfigurationService(new FileConfigurationRepository(location), isFullyQualifiedPath);
  const status = await service.status();
  assert.equal(status.state, 'invalid');
  assert.ok(status.revision);
  assert.doesNotMatch(JSON.stringify(status), /SYNTHETIC-ONLY|unexpected/);
  await assert.rejects(service.update('not-current', config()), hasCode('CONFIGURATION_CONFLICT'));
  const next = await service.update(status.revision, config());
  assert.equal((await service.status()).revision, next.revision);
}));

void test('configuration resource reservation rejects overlapping commits and stale revisions', async () => inFixture(async dir => {
  const location = path.join(dir, 'config.json');
  const one = new FileConfigurationRepository(location);
  const two = new FileConfigurationRepository(location);
  const service = new ConfigurationService(one, isFullyQualifiedPath);
  const initial = await service.setup(config());
  let enter!: () => void;
  let leave!: () => void;
  const entered = new Promise<void>(r => { enter = r; });
  const release = new Promise<void>(r => { leave = r; });
  const active = one.withCurrent(initial.revision, async () => { enter(); await release; });
  await entered;
  try {
    await assert.rejects(two.replace(initial.revision, service.validate(config('amazon.com'))), hasCode('CONFIGURATION_CONFLICT'));
    assert.equal((await two.read())?.revision, initial.revision);
  } finally { leave(); await active; }
  const next = await two.replace(initial.revision, service.validate(config('amazon.com')));
  await assert.rejects(one.withCurrent(initial.revision, async () => assert.fail('stale write invoked')), hasCode('CONFIGURATION_CONFLICT'));
  await assert.rejects(one.withCurrent(next.revision, async () => { throw new Error('fixture failure'); }), /fixture failure/);
  assert.deepEqual(await readdir(dir), ['config.json']);
}));

void test('two independent processes cannot silently overwrite the same configuration revision', async () => inFixture(async dir => {
  const location = path.join(dir, 'config.json');
  const repository = new FileConfigurationRepository(location);
  const service = new ConfigurationService(repository, isFullyQualifiedPath);
  const initial = await service.setup(config());
  const modulePath = path.join(__dirname, '../src/infrastructure/configuration/file-repository.js');
  const script = "const {FileConfigurationRepository}=require(process.argv[1]);const [p,rev,c]=process.argv.slice(2);new FileConfigurationRepository(p).replace(rev,JSON.parse(c)).then(()=>process.stdout.write('OK'),e=>process.stdout.write(e.code||'ERROR'));";
  const invoke = (region: string) => runChild(process.execPath, ['-e', script, modulePath, location, initial.revision, JSON.stringify(config(region))], { timeout: process.platform === 'win32' ? 60000 : 15000 });
  const outputs = await Promise.all([invoke('amazon.com'), invoke('amazon.de')]);
  assert.deepEqual(outputs.map(result => result.stdout).sort(), ['CONFIGURATION_CONFLICT', 'OK']);
  const current = await repository.read();
  assert.ok(current);
  assert.notEqual(current.revision, initial.revision);
  assert.ok(['amazon.com', 'amazon.de'].includes(current.configuration.amazon.region));
}));

void test('orphan reservation fails closed and is recoverable only after operator cleanup', async () => inFixture(async dir => {
  const location = path.join(dir, 'config.json');
  const service = new ConfigurationService(new FileConfigurationRepository(location), isFullyQualifiedPath);
  const initial = await service.setup(config());
  await mkdir(location + '.lock');
  await assert.rejects(service.update(initial.revision, config('amazon.com')), hasCode('CONFIGURATION_CONFLICT'));
  assert.equal((await service.status()).revision, initial.revision);
  await rmdir(location + '.lock');
  await service.update(initial.revision, config('amazon.com'));
}));

void test('abrupt writer death before and after atomic publication preserves a complete snapshot', async () => {
  for (const phase of ['before', 'after']) {
    await inFixture(async dir => {
      const location = path.join(dir, 'config.json');
      const repository = new FileConfigurationRepository(location);
      const service = new ConfigurationService(repository, isFullyQualifiedPath);
      const initial = await service.setup(config());
      const modulePath = path.join(__dirname, '../src/infrastructure/configuration/file-repository.js');
      // Intercept only rename in the isolated child, after the real temp file was flushed.
      // Terminate the actual process without letting repository finally blocks execute.
      const script = [
        "const fs=require('node:fs/promises');const {writeSync}=require('node:fs');",
        "const [modulePath,p,rev,c,phase]=process.argv.slice(1);",
        "const rename=fs.rename;fs.rename=async (...args)=>{",
        "if(phase==='after')await rename(...args);",
        "writeSync(1,'CRASH:'+phase);process.kill(process.pid,'SIGKILL');",
        "await new Promise(()=>{});};",
        "const {FileConfigurationRepository}=require(modulePath);",
        "new FileConfigurationRepository(p).replace(rev,JSON.parse(c)).catch(()=>{process.exitCode=2;});",
      ].join('');
      await assert.rejects(
        runChild(process.execPath, ['-e', script, modulePath, location, initial.revision,
          JSON.stringify(config('amazon.com')), phase], { timeout: process.platform === 'win32' ? 60000 : 15000 }),
        (err: unknown) => {
          assert.ok(err && typeof err === 'object' && 'stdout' in err);
          assert.equal(err.stdout, 'CRASH:' + phase);
          return true;
        },
      );
      assert.ok((await lstat(location + '.lock')).isDirectory());
      const current = await repository.read();
      assert.ok(current);
      assert.equal(current.configuration.amazon.region, phase === 'before' ? 'amazon.com.br' : 'amazon.com');
      if (phase === 'before') assert.equal(current.revision, initial.revision);
      else assert.notEqual(current.revision, initial.revision);
      const leftovers = (await readdir(dir)).filter(name => name.endsWith('.tmp'));
      assert.equal(leftovers.length, phase === 'before' ? 1 : 0);
      await assert.rejects(service.update(current.revision, config('amazon.de')), hasCode('CONFIGURATION_CONFLICT'));
      // Operator recovery after the child has exited; no automatic lock breaking.
      for (const name of leftovers) await rm(path.join(dir, name));
      await rmdir(location + '.lock');
      const recovered = await service.update(current.revision, config('amazon.de'));
      assert.equal((await repository.read())?.revision, recovered.revision);
      assert.deepEqual(await readdir(dir), ['config.json']);
    });
  }
});

void test('unsafe config permissions and links fail closed on POSIX', { skip: process.platform === 'win32' }, async () => inFixture(async dir => {
  const location = path.join(dir, 'config.json');
  const target = path.join(dir, 'other.json');
  const service = new ConfigurationService(new FileConfigurationRepository(location), isFullyQualifiedPath);
  await service.setup(config());
  await chmod(location, 0o644);
  await assert.rejects(service.status(), hasCode('CONFIGURATION_UNAVAILABLE'));
  await chmod(location, 0o600);
  await writeFile(target, '{}', { mode: 0o600 });
  await rm(location);
  await symlink(target, location);
  await assert.rejects(service.status(), hasCode('CONFIGURATION_UNAVAILABLE'));
  await assert.rejects(service.setup(config()), hasCode('CONFIGURATION_UNAVAILABLE'));
  assert.equal(await readFile(target, 'utf8'), '{}');
}));

void test('POSIX rejects user-owned symlink ancestors even when the target is private', {
  skip: process.platform === 'win32' || process.getuid?.() === 0,
}, async () => inFixture(async dir => {
  const real = path.join(dir, 'real');
  await mkdir(real, { mode: 0o700 });
  const inner = path.join(real, 'inner');
  await mkdir(inner, { mode: 0o700 });
  const location = path.join(inner, 'config.json');
  await new ConfigurationService(new FileConfigurationRepository(location), isFullyQualifiedPath).setup(config());
  const alias = path.join(dir, 'alias');
  await symlink(real, alias);
  const repository = new FileConfigurationRepository(path.join(alias, 'inner', 'config.json'));
  await assert.rejects(repository.read(), hasCode('CONFIGURATION_UNAVAILABLE'));
}));

void test('Windows native ACLs reject unsafe grants and directory junctions', { skip: process.platform !== 'win32' }, async () => inFixture(async dir => {
  const location = path.join(dir, 'config.json');
  const repository = new FileConfigurationRepository(location);
  const service = new ConfigurationService(repository, isFullyQualifiedPath);
  const initial = await service.setup(config());
  assert.equal((await repository.read())?.revision, initial.revision);
  const root = process.env.SystemRoot;
  assert.ok(root);
  const icacls = path.join(root, 'System32', 'icacls.exe');
  const acl = (...args: string[]) => runChild(icacls, args, { timeout: 10000, windowsHide: true });
  // Use the well-known Everyone SID, independent of the Windows UI language.
  await acl(location, '/grant', '*S-1-1-0:(R)');
  try {
    await assert.rejects(repository.read(), hasCode('CONFIGURATION_UNAVAILABLE'));
    await assert.rejects(service.update(initial.revision, config('amazon.com')), hasCode('CONFIGURATION_UNAVAILABLE'));
  } finally { await acl(location, '/remove:g', '*S-1-1-0'); }
  const restoredFile = await repository.read();
  assert.ok(restoredFile);
  assert.deepEqual(restoredFile.configuration, initial.configuration);
  // Changing the DACL updates filesystem metadata, so obtain its new revision.
  await acl(dir, '/grant', '*S-1-1-0:(OI)(CI)(M)');
  try {
    await assert.rejects(repository.read(), hasCode('CONFIGURATION_UNAVAILABLE'));
    await assert.rejects(service.update(restoredFile.revision, config('amazon.com')), hasCode('CONFIGURATION_UNAVAILABLE'));
  } finally { await acl(dir, '/remove:g', '*S-1-1-0'); }
  const restoredDirectory = await repository.read();
  assert.ok(restoredDirectory);
  assert.deepEqual(restoredDirectory.configuration, initial.configuration);
  const junction = path.join(dir, 'junction');
  await symlink(dir, junction, 'junction');
  try {
    const alias = new FileConfigurationRepository(path.join(junction, 'config.json'));
    await assert.rejects(alias.read(), hasCode('CONFIGURATION_UNAVAILABLE'));
  } finally { await rm(junction); }
  const next = await service.update(restoredDirectory.revision, config('amazon.com'));
  assert.equal((await repository.read())?.revision, next.revision);
}));

void test('credential command roundtrip uses stdin, literal argv and explicit environment names', async () => inFixture(async dir => {
  const storage = path.join(dir, 'synthetic-store.json');
  const writer = command('-e', "const fs=require('node:fs');fs.writeFileSync(process.argv[1],fs.readFileSync(0));process.stdout.write('ignored');", storage);
  const reader = command('-e', "process.stdout.write(require('node:fs').readFileSync(process.argv[1]));", storage);
  const store = new CommandCredentialStore({ read: reader, write: writer });
  assert.deepEqual(await store.write(fixtureRegistration), { state: 'acknowledged' });
  assert.deepEqual(await store.read(), { state: 'present', registration: fixtureRegistration });
  const literal = '$(echo shell); & |';
  const environmentRead = { ...command('-e', "process.stdout.write(JSON.stringify({cookie:process.argv[1],visible:process.env.FIXTURE_VISIBLE,hidden:process.env.FIXTURE_HIDDEN,legacy:process.env.ALEXA_REGISTRATION}));", literal),
    inheritEnv: ['FIXTURE_VISIBLE'] };
  const scoped = new CommandCredentialStore({ read: environmentRead, write: writer },
    { ...process.env, FIXTURE_VISIBLE: 'yes', FIXTURE_HIDDEN: 'no', ALEXA_REGISTRATION: 'SYNTHETIC-ONLY' });
  assert.deepEqual(await scoped.read(), { state: 'present', registration: { cookie: literal, visible: 'yes' } });
}));

void test('credential command read distinguishes missing, invalid, unavailable and bounded failures', async () => {
  const read = (script: string, limits?: { timeoutMs?: number; maxBytes?: number }) => new CommandCredentialStore({
    read: command('-e', script), write: command('-e', ''),
  }, process.env, limits).read();
  assert.deepEqual(await read("process.stdout.write('  \\n');"), { state: 'missing' });
  await assert.rejects(read("process.stdout.write('SYNTHETIC-ONLY');"), hasCode('CREDENTIAL_INVALID'));
  await assert.rejects(read("process.stdout.write('{}');"), hasCode('CREDENTIAL_INVALID'));
  await assert.rejects(read("process.stdout.write(Buffer.from([255]));"), hasCode('CREDENTIAL_INVALID'));
  await assert.rejects(read("process.stderr.write('SYNTHETIC-ONLY');process.exit(4);"), err =>
    hasCode('CREDENTIAL_STORE_UNAVAILABLE')(err) && !String(err).includes('SYNTHETIC-ONLY'));
  await assert.rejects(read("process.stdout.write('x'.repeat(10000));", { maxBytes: 128 }), hasCode('CREDENTIAL_STORE_UNAVAILABLE'));
  await assert.rejects(read("process.stderr.write('x'.repeat(10000));", { maxBytes: 128 }), hasCode('CREDENTIAL_STORE_UNAVAILABLE'));
  await assert.rejects(read("setInterval(()=>{},1000);", { timeoutMs: 200 }), hasCode('CREDENTIAL_STORE_UNAVAILABLE'));
});

void test('write acknowledgement is distinct from uncertain effects; no blind retry', async () => inFixture(async dir => {
  const target = path.join(dir, 'synthetic-store.json');
  const store = new CommandCredentialStore({ read: command('-e', "process.stdout.write(require('node:fs').readFileSync(process.argv[1]));", target),
    write: command('-e', "const fs=require('node:fs');fs.writeFileSync(process.argv[1],fs.readFileSync(0));process.stderr.write('SYNTHETIC-ONLY');process.exit(7);", target) });
  const write = await store.write(fixtureRegistration);
  assert.equal(write.state, 'uncertain');
  if (write.state !== 'uncertain') assert.fail('expected uncertain write');
  assert.equal(write.diagnostic?.reason, 'nonzero_exit');
  assert.equal(write.diagnostic?.exitCode, 7);
  assert.equal(write.diagnostic?.operation, 'write');
  assert.equal(write.diagnostic?.dispatch, 'possibly_dispatched');
  assert.doesNotMatch(JSON.stringify(write), /SYNTHETIC-ONLY|synthetic-store/);
  assert.deepEqual(await store.read(), { state: 'present', registration: fixtureRegistration });
  const absent = new CommandCredentialStore({ read: command(), write: { ...command(), command: path.join(dir, 'not-an-executable') } });
  await assert.rejects(absent.write(fixtureRegistration), hasCode('CREDENTIAL_STORE_UNAVAILABLE'));
  await assert.rejects(store.write({}), hasCode('CREDENTIAL_INVALID'));
  const aborted = new AbortController();
  aborted.abort();
  await assert.rejects(store.write(fixtureRegistration, aborted.signal), hasCode('CREDENTIAL_STORE_UNAVAILABLE'));
}));


void test('credential subprocess diagnostics distinguish failures without leaking child data', async () => inFixture(async dir => {
  const cases = [
    { script: "process.stdout.write('SYNTHETIC-ONLY');", reason: 'invalid_json' },
    { script: "process.stdout.write('{}');", reason: 'invalid_schema' },
    { script: "process.stdout.write(Buffer.from([255]));", reason: 'invalid_utf8' },
    { script: "process.stderr.write('SYNTHETIC-ONLY');process.exit(9);", reason: 'nonzero_exit' },
    { script: "process.stdout.write('x'.repeat(10000));", reason: 'stdout_limit', maxBytes: 128 },
    { script: "process.stderr.write('x'.repeat(10000));", reason: 'stderr_limit', maxBytes: 128 },
    { script: "setInterval(()=>{},1000);", reason: 'timeout', timeoutMs: 200 },
  ] as const;
  const ids = new Set<string>();
  for (const item of cases) {
    const timeoutMs = 'timeoutMs' in item ? item.timeoutMs : 15000;
    const maxBytes = 'maxBytes' in item ? item.maxBytes : 1024 * 1024;
    const store = new CommandCredentialStore({ read: command('-e', item.script), write: command('-e', '') },
      process.env, { timeoutMs, maxBytes });
    await assert.rejects(store.read(), (error: unknown) => {
      assert.ok(error instanceof OperationError);
      const detail = error.diagnostic;
      assert.equal(detail?.component, 'credential_store');
      if (detail?.component !== 'credential_store') assert.fail('missing credential diagnostic');
      assert.equal(detail.reason, item.reason);
      assert.equal(detail.operation, 'read');
      assert.equal(detail.schemaVersion, 1);
      assert.equal(detail.dispatch, 'possibly_dispatched');
      assert.equal(detail.timeoutMs, timeoutMs);
      assert.equal(detail.maxBytes, maxBytes);
      assert.ok(Number.isSafeInteger(detail.elapsedMs) && detail.elapsedMs >= 0);
      assert.equal(ids.has(detail.id), false);
      ids.add(detail.id);
      if (item.reason === 'nonzero_exit') assert.equal(detail.exitCode, 9);
      assert.doesNotMatch(JSON.stringify(detail), /SYNTHETIC-ONLY|process\.stdout|process\.stderr/);
      return true;
    });
  }
  const absent = new CommandCredentialStore({
    read: { ...command(), command: path.join(dir, 'not-an-executable') }, write: command('-e', ''),
  });
  await assert.rejects(absent.read(), (error: unknown) => {
    assert.ok(error instanceof OperationError && error.diagnostic?.component === 'credential_store');
    assert.equal(error.diagnostic.reason, 'spawn_failed');
    assert.equal(error.diagnostic.osCode, 'ENOENT');
    assert.equal(error.diagnostic.dispatch, 'not_dispatched');
    assert.doesNotMatch(JSON.stringify(error.diagnostic), /not-an-executable/);
    return true;
  });
  const aborted = new AbortController();
  aborted.abort();
  await assert.rejects(absent.read(aborted.signal), (error: unknown) => {
    assert.ok(error instanceof OperationError && error.diagnostic?.component === 'credential_store');
    assert.equal(error.diagnostic.reason, 'cancelled');
    assert.equal(error.diagnostic.dispatch, 'not_dispatched');
    return true;
  });
}));

void test('credential pipe and child errors report the failed boundary without exposing the underlying error', async t => {
  const spawn = childProcess.spawn;
  const fixture = command('-e', 'process.stdin.resume();setInterval(()=>{},1000)');
  for (const channel of ['stdin', 'stdout', 'stderr', 'child'] as const) {
    await t.test(channel, async subtest => {
      const mocked = subtest.mock.method(childProcess, 'spawn',
        (file: string, args: string[], options: SpawnOptionsWithoutStdio) => {
          const child = spawn(file, args, options);
          child.once('spawn', () => {
            queueMicrotask(() => {
              const error = new Error('SYNTHETIC-ONLY');
              if (channel === 'child') child.emit('error', error);
              else child[channel].destroy(error);
            });
          });
          return child;
        });
      const store = new CommandCredentialStore({ read: fixture, write: fixture });
      const expectedReason = channel === 'child' ? 'unknown' : channel + '_failure';
      const operation = channel === 'stdin' ? 'write' : 'read';
      let diagnostic;
      if (operation === 'write') {
        const result = await store.write(fixtureRegistration);
        assert.equal(result.state, 'uncertain');
        diagnostic = result.diagnostic;
      } else {
        try { await store.read(); } catch (error) {
          assert.ok(error instanceof OperationError);
          assert.equal(error.code, 'CREDENTIAL_STORE_UNAVAILABLE');
          diagnostic = error.diagnostic;
        }
      }
      assert.ok(diagnostic?.component === 'credential_store');
      assert.equal(diagnostic.operation, operation);
      assert.equal(diagnostic.reason, expectedReason);
      assert.equal(diagnostic.dispatch, 'possibly_dispatched');
      assert.equal(diagnostic.timeoutMs, 15000);
      assert.ok(Number.isSafeInteger(diagnostic.elapsedMs));
      assert.doesNotMatch(JSON.stringify(diagnostic), /SYNTHETIC-ONLY/);
      assert.equal(mocked.mock.callCount(), 1);
    });
  }
});

void test('credential reader preserves the terminating signal', { skip: process.platform === 'win32' }, async () => {
  const store = new CommandCredentialStore({
    read: command('-e', 'process.kill(process.pid,"SIGTERM")'), write: command(),
  });
  await assert.rejects(store.read(), (error: unknown) => {
    assert.ok(error instanceof OperationError && error.diagnostic?.component === 'credential_store');
    assert.equal(error.diagnostic.reason, 'terminated');
    assert.equal(error.diagnostic.signal, 'SIGTERM');
    assert.equal(error.diagnostic.dispatch, 'possibly_dispatched');
    return true;
  });
});

void test('relative credential commands and oversized registration fail before dispatch', async () => {
  const reader = { ...command(), command: 'relative-command' };
  const store = new CommandCredentialStore({ read: reader, write: command() }, {}, { maxBytes: 8 });
  for (const [reason, execute] of [
    ['invalid_path', () => store.read()],
    ['input_limit', () => store.write(fixtureRegistration)],
  ] as const) {
    await assert.rejects(execute(), (error: unknown) => {
      assert.ok(error instanceof OperationError && error.diagnostic?.component === 'credential_store');
      assert.equal(error.diagnostic.reason, reason);
      assert.equal(error.diagnostic.dispatch, 'not_dispatched');
      return true;
    });
  }
});
