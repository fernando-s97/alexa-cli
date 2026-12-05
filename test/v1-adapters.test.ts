import assert from 'node:assert/strict';
import test from 'node:test';
import { Readable } from 'node:stream';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { createMcpServer } from '../src/adapters/mcp/server';
import { run } from '../src/adapters/cli/run';
import { OPERATIONS } from '../src/application/administration/operations';
import type { BrowserLogin } from '../src/application/authentication/service';
import type { Configuration, ConfigurationRepository, ConfigurationSnapshot } from '../src/application/configuration/contract';
import type { RegistrationRecord } from '../src/application/credentials/registration';
import type { CredentialStore } from '../src/application/credentials/store';
import type { CredentialDiagnostic, LoginDiagnostic } from '../src/shared/diagnostics';
import { OperationError } from '../src/shared/errors';
import { createHarness, installNetworkGuard, REFRESH_SENTINEL, registration, fixturePolicy } from './helpers';

installNetworkGuard();
const configuration: Configuration = { schemaVersion: 1, amazon: { region: 'amazon.com.br', language: 'pt-BR' },
  authentication: { timeoutSeconds: 30 }, credentialStore: {
    read: { command: process.execPath, args: [], inheritEnv: [] }, write: { command: process.execPath, args: [], inheritEnv: [] },
  } };
function fixture() {
  let snapshot: ConfigurationSnapshot | undefined;
  let credential: RegistrationRecord | undefined;
  let revision = 0, reads = 0, writes = 0, configReads = 0, configWrites = 0, begins = 0, closes = 0;
  let callback!: (value: unknown) => void;
  let suppliedDeviceName: string | undefined;
  const repo: ConfigurationRepository = {
    location: '/fixture/config.json',
    async read() { configReads++; return snapshot; },
    async create(value) {
      if (snapshot) throw new OperationError('conflict', 'CONFIGURATION_CONFLICT');
      configWrites++;
      return snapshot = { configuration: value, revision: String(++revision) };
    },
    async replace(expected, value) {
      if (!snapshot || expected !== snapshot.revision) throw new OperationError('conflict', 'CONFIGURATION_CONFLICT');
      configWrites++;
      return snapshot = { configuration: value, revision: String(++revision) };
    },
    async withCurrent(expected, action) {
      if (!snapshot || expected !== snapshot.revision) throw new OperationError('conflict', 'CONFIGURATION_CONFLICT');
      return action(snapshot);
    },
  };
  const store: CredentialStore = {
    async read() { reads++; return credential ? { state: 'present', registration: credential } : { state: 'missing' }; },
    async write(value) { writes++; credential = value; return { state: 'acknowledged' }; },
  };
  const browser: BrowserLogin = { async begin(_configuration, _signal, deviceName) {
    begins++;
    suppliedDeviceName = deviceName;
    const pending = new Promise<unknown>(resolve => { callback = resolve; });
    return { url: 'http://127.0.0.1:8080/', registration: pending, async close() { closes++; } };
  } };
  return { repo, options: { repository: repo, store: () => store, browser, policy: fixturePolicy },
    counts: () => ({ reads, writes, configReads, configWrites, begins, closes }),
    deviceName: () => suppliedDeviceName,
    complete: () => callback(registration()),
    completeWith: (value: unknown) => callback(value),
    seed: async () => { await repo.create(configuration); credential = registration(); },
    rotate: () => { credential = registration({ refreshToken: 'SYNTHETIC-ROTATED' }); },
  };
}

function textOf(result: unknown): string {
  if (!result || typeof result !== 'object' || !('content' in result) || !Array.isArray(result.content)) return '';
  return result.content.map(item => item && typeof item === 'object' && 'text' in item ? String(item.text) : '').join('');
}
function jsonOf(result: unknown): Record<string, unknown> { return JSON.parse(textOf(result)); }
async function connect(harness: ReturnType<typeof createHarness>, options: Parameters<typeof createMcpServer>[1]) {
  const server = createMcpServer(harness.deps, options);
  const client = new Client({ name: 'v1-fixture', version: '1' });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await server.connect(b);
  await client.connect(a);
  return { client, async close() { await client.close(); await server.close(); } };
}
async function until(action: () => boolean): Promise<void> {
  const end = Date.now() + 3000;
  while (!action()) {
    if (Date.now() >= end) assert.fail('fixture timed out');
    await new Promise(resolve => setTimeout(resolve, 5));
  }
}

void test('V1 MCP discovery has no configuration or network effects and denies before effects', async () => {
  const f = fixture(), harness = createHarness({ env: {} });
  const connection = await connect(harness, { ...f.options, policy: { allows: p => p !== 'config:write' && p !== 'devices:delete' } });
  try {
    const tools = (await connection.client.listTools()).tools;
    assert.deepEqual(tools.map(t => t.name).sort(), OPERATIONS.map(t => t.name).sort());
    assert.equal(f.counts().configReads, 0);
    assert.equal(f.counts().reads, 0);
    const denied = await connection.client.callTool({ name: 'setup', arguments: { configuration } });
    assert.equal(denied.isError, true);
    assert.equal(denied.structuredContent, undefined);
    assert.equal((jsonOf(denied).error as { code: string }).code, 'FORBIDDEN');
    const noSession = await connection.client.callTool({ name: 'deleteDevice', arguments: { serialOrName: 'Kitchen' } });
    assert.equal(noSession.isError, true);
    assert.equal(f.counts().configReads, 0);
    // The SDK must not strip unknown keys before shared validation.
    const malformed = await connection.client.callTool({ name: 'getDevices', arguments: { unexpected: true } });
    assert.equal(malformed.isError, true);
    const malformedAdmin = await connection.client.callTool({ name: 'login', arguments: { unexpected: true } });
    assert.equal(malformedAdmin.isError, true);
    assert.equal(f.counts().configReads, 0);
    assert.equal(f.counts().begins, 0);
    assert.equal(f.counts().configWrites, 0);
    assert.deepEqual(harness.fake.calls, []);
  } finally { await connection.close(); }
});

void test('MCP does not offer login recovery for unreadable or malformed stored credentials', async () => {
  for (const code of ['CREDENTIAL_STORE_UNAVAILABLE', 'CREDENTIAL_INVALID'] as const) {
    const f = fixture();
    await f.seed();
    const store = f.options.store();
    const harness = createHarness();
    const connection = await connect(harness, { ...f.options, store: () => ({
      write: value => store.write(value),
      async read() { throw new OperationError('SYNTHETIC-PRIVATE-DETAIL', code); },
    }) });
    try {
      const result = await connection.client.callTool({ name: 'getDevices' });
      assert.equal(result.isError, true);
      assert.equal(result.structuredContent, undefined);
      assert.deepEqual((jsonOf(result).error as { code: string; recovery: unknown }).recovery,
        { operation: 'get_auth_status', retrySafe: false });
      assert.equal((jsonOf(result).error as { code: string }).code, code);
      assert.doesNotMatch(textOf(result), /SYNTHETIC-PRIVATE-DETAIL/);
      assert.equal(f.counts().begins, 0);
      assert.equal(f.counts().writes, 0);
    } finally { await connection.close(); }
  }
});

type SafeError = { code: string; message: string; recovery?: unknown; diagnostic?: LoginDiagnostic };
type AttemptStatus = { id: string; state: string; error?: string; recovery?: unknown; diagnostic?: LoginDiagnostic };
const unusableStoredRecord: CredentialDiagnostic = { schemaVersion: 1, id: 'fixture-read-id', component: 'credential_store',
  operation: 'read', reason: 'invalid_schema', elapsedMs: 1, timeoutMs: 15000, maxBytes: 1048576, dispatch: 'possibly_dispatched' };
const unusableLoginResult = { csrf: 'SYNTHETIC-PRIVATE-LOGIN-RESULT' };
/** Configured fixture whose reader returns either an empty store or a record it cannot use. */
async function loginFixture(stored: 'missing' | 'invalid') {
  const f = fixture();
  await f.repo.create(configuration);
  if (stored === 'missing') return f;
  const store = f.options.store();
  return { ...f, options: { ...f.options, store: (): CredentialStore => ({
    write: value => store.write(value),
    async read() { throw new OperationError('SYNTHETIC-PRIVATE-PROVIDER-DETAIL', 'CREDENTIAL_INVALID', unusableStoredRecord); },
  }) } };
}
function cliError(stderr: string): SafeError {
  const record = stderr.trim().split('\n').filter(line => line.startsWith('{"error":')).at(-1);
  assert.ok(record, 'structured CLI error missing');
  return (JSON.parse(record) as { error: SafeError }).error;
}

void test('CLI login names the failing component for an unusable stored record or browser result', async () => {
  const stored = await loginFixture('invalid');
  const storedRun = createHarness({ env: {} });
  assert.equal(await run(['login'], storedRun.deps, stored.options), 1);
  const storedError = cliError(storedRun.stderr.text());
  assert.equal(storedError.code, 'CREDENTIAL_INVALID');
  assert.match(storedError.message, /configured credential reader/);
  assert.deepEqual(storedError.recovery, { operation: 'get_auth_status', retrySafe: false });
  assert.equal(storedError.diagnostic?.stage, 'baseline_read');
  assert.equal(storedError.diagnostic?.cause?.reason, 'invalid_schema');
  assert.equal(stored.counts().begins, 0);

  const result = await loginFixture('missing');
  const resultRun = createHarness({ env: {} });
  const login = run(['login'], resultRun.deps, result.options);
  await until(() => result.counts().begins === 1);
  result.completeWith(unusableLoginResult);
  assert.equal(await login, 1);
  const resultError = cliError(resultRun.stderr.text());
  assert.equal(resultError.code, 'LOGIN_RESULT_INVALID');
  assert.equal(resultError.message, 'Browser login returned an invalid registration; nothing was saved; start login again');
  assert.deepEqual(resultError.recovery, { operation: 'login', retrySafe: true });
  assert.equal(resultError.diagnostic?.stage, 'candidate_verification');
  assert.equal(resultError.diagnostic?.reason, 'candidate_invalid');
  assert.equal(resultError.diagnostic?.cause, undefined);
  // One read of the healthy empty store; no write, readback or Amazon verification.
  assert.equal(result.counts().reads, 1);
  assert.equal(result.counts().writes, 0);
  assert.equal(result.counts().closes, 1);
  assert.deepEqual(resultRun.fake.calls, []);
  assert.equal(storedRun.stdout.text() + resultRun.stdout.text(), '');
  assert.doesNotMatch(storedRun.stderr.text() + resultRun.stderr.text(), /SYNTHETIC/);
});

void test('MCP login names the failing component for an unusable stored record or browser result', async () => {
  const stored = await loginFixture('invalid');
  const storedConnection = await connect(createHarness({ env: {} }), stored.options);
  try {
    const failed = await storedConnection.client.callTool({ name: 'login', arguments: {} });
    assert.equal(failed.isError, true);
    assert.equal(failed.structuredContent, undefined);
    const error = jsonOf(failed).error as SafeError;
    assert.equal(error.code, 'CREDENTIAL_INVALID');
    assert.deepEqual(error.recovery, { operation: 'get_auth_status', retrySafe: false });
    assert.equal(error.diagnostic?.stage, 'baseline_read');
    assert.equal(error.diagnostic?.cause?.reason, 'invalid_schema');
    const status = await storedConnection.client.callTool({ name: 'get_auth_status', arguments: {} });
    assert.equal(jsonOf(status).credentials, 'invalid');
    assert.equal(stored.counts().begins, 0);
    assert.doesNotMatch(textOf(failed) + textOf(status), /SYNTHETIC/);
  } finally { await storedConnection.close(); }

  const result = await loginFixture('missing');
  const harness = createHarness({ env: {} });
  const connection = await connect(harness, result.options);
  try {
    const pending = jsonOf(await connection.client.callTool({ name: 'login', arguments: {} })) as AttemptStatus;
    assert.equal(pending.state, 'pending');
    result.completeWith(unusableLoginResult);
    await until(() => result.counts().closes === 1);
    const attempt = await connection.client.callTool({ name: 'get_auth_status', arguments: { attemptId: pending.id } });
    const failed = jsonOf(attempt) as AttemptStatus;
    assert.equal(failed.state, 'failed');
    assert.equal(failed.error, 'LOGIN_RESULT_INVALID');
    assert.deepEqual(failed.recovery, { operation: 'login', retrySafe: true });
    assert.equal(failed.diagnostic?.stage, 'candidate_verification');
    assert.equal(failed.diagnostic?.reason, 'candidate_invalid');
    assert.equal(failed.diagnostic?.cause, undefined);
    // The reader still reports a readable, empty store.
    const status = await connection.client.callTool({ name: 'get_auth_status', arguments: {} });
    assert.equal(jsonOf(status).credentials, 'missing');
    assert.equal(result.counts().writes, 0);
    assert.deepEqual(harness.fake.calls, []);
    assert.doesNotMatch(textOf(attempt) + textOf(status), /SYNTHETIC/);
  } finally { await connection.close(); }
});

void test('V1 MCP setup and explicit browser login unlock existing catalog without restart', async () => {
  const f = fixture(), harness = createHarness({ env: {} });
  const { client, close } = await connect(harness, f.options);
  try {
    const before = (await client.listTools()).tools.map(t => t.name);
    const missing = await client.callTool({ name: 'getDevices', arguments: {} });
    assert.equal(missing.isError, true);
    assert.equal(missing.structuredContent, undefined);
    assert.equal((jsonOf(missing).error as { code: string }).code, 'CONFIGURATION_REQUIRED');
    const setup = await client.callTool({ name: 'setup', arguments: { configuration } });
    assert.equal(setup.isError, undefined);
    assert.equal(jsonOf(setup).state, 'ready');
    const noCredential = await client.callTool({ name: 'getDevices', arguments: {} });
    assert.equal(noCredential.isError, true);
    assert.equal(noCredential.structuredContent, undefined);
    assert.equal((jsonOf(noCredential).error as { code: string }).code, 'CREDENTIAL_MISSING');
    const invalid = await client.callTool({ name: 'login', arguments: { deviceName: ' ' } });
    assert.equal(invalid.isError, true);
    assert.equal(f.counts().begins, 0);
    const pending = await client.callTool({ name: 'login', arguments: { deviceName: ' Sala de reunião ' } });
    assert.equal(f.deviceName(), 'Sala de reunião');
    assert.equal(pending.isError, undefined);
    const attempt = jsonOf(pending);
    assert.equal(attempt.state, 'pending');
    assert.equal(attempt.url, 'http://127.0.0.1:8080/');
    assert.equal(f.counts().writes, 0);
    f.complete();
    await until(() => f.counts().closes === 1);
    const verified = await client.callTool({ name: 'get_auth_status', arguments: { attemptId: attempt.id } });
    assert.equal(jsonOf(verified).state, 'ready');
    assert.equal(f.counts().writes, 1);
    const devices = await client.callTool({ name: 'getDevices', arguments: {} });
    assert.equal(devices.isError, undefined);
    assert.deepEqual(devices.structuredContent, { result: { method: 'getDevices' } });
    assert.deepEqual((await client.listTools()).tools.map(t => t.name), before);
    assert.doesNotMatch(JSON.stringify([pending, verified, devices]), new RegExp(REFRESH_SENTINEL));
  } finally { await close(); }
});

void test('V1 CLI setup reads stdin, login waits for verified persistence and operations reuse the authority', async () => {
  const f = fixture();
  const setup = createHarness({ env: {} });
  assert.equal(await run(['setup'], setup.deps, f.options, Readable.from([JSON.stringify(configuration)])), 0);
  assert.equal(JSON.parse(setup.stdout.text()).state, 'ready');
  const before = createHarness({ env: {} });
  assert.equal(await run(['getDevices'], before.deps, f.options), 2);
  assert.match(before.stderr.text(), /CREDENTIAL_MISSING/);
  const harness = createHarness({ env: {} });
  const login = run(['login'], harness.deps, f.options);
  await until(() => f.counts().begins === 1);
  f.complete();
  assert.equal(await login, 0);
  assert.equal(JSON.parse(harness.stdout.text()).state, 'ready');
  assert.match(harness.stderr.text(), /http:\/\/127\.0\.0\.1:8080\//);
  assert.doesNotMatch(harness.stdout.text() + harness.stderr.text(), new RegExp(REFRESH_SENTINEL));
  const operation = createHarness({ env: {} });
  assert.equal(await run(['getDevices'], operation.deps, f.options), 0);
  assert.deepEqual(JSON.parse(operation.stdout.text()), { method: 'getDevices' });
});

void test('V1 MCP rereads registration per operation, reopens on rotation and reports strict error result', async () => {
  const f = fixture();
  await f.seed();
  const harness = createHarness({ env: {} });
  const { client, close } = await connect(harness, f.options);
  try {
    for (let i = 0; i < 2; i++) assert.equal((await client.callTool({ name: 'getDevices', arguments: {} })).isError, undefined);
    assert.equal(f.counts().reads, 2);
    assert.equal(harness.fake.calls.filter(c => c.name === 'getEndpoints').length, 1);
    f.rotate();
    assert.equal((await client.callTool({ name: 'getDevices', arguments: {} })).isError, undefined);
    assert.equal(f.counts().reads, 3);
    assert.equal(harness.fake.calls.filter(c => c.name === 'getEndpoints').length, 2);
    harness.fake.handlers.set('deleteDevice', (_args, cb) => cb?.(new Error('401 Unauthorized')));
    const failure = await client.callTool({ name: 'deleteDevice', arguments: { serialOrName: 'Kitchen' } });
    assert.equal(failure.isError, true);
    assert.equal(failure.structuredContent, undefined);
    const error = jsonOf(failure).error as { code: string; recovery: { retrySafe: boolean } };
    assert.equal(error.code, 'AUTH_EXPIRED');
    assert.equal(error.recovery.retrySafe, false);
    assert.equal(harness.fake.calls.filter(c => c.name === 'deleteDevice').length, 1);
  } finally { await close(); }
});
