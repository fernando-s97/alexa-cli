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
import type { AlexaCookieApi } from '../src/infrastructure/alexa/types';
import type { CredentialDiagnostic, LoginDiagnostic } from '../src/shared/diagnostics';
import { OperationError } from '../src/shared/errors';
import { createHarness, installNetworkGuard, REFRESH_SENTINEL, registration, fixturePolicy } from './helpers';

installNetworkGuard();
const configuration: Configuration = { schemaVersion: 1, amazon: { region: 'amazon.com.br', language: 'pt-BR' },
  authentication: { timeoutSeconds: 30 }, credentialStore: {
    read: { command: process.execPath, args: [], inheritEnv: [] }, write: { command: process.execPath, args: [], inheritEnv: [] },
  } };
const settings = { schemaVersion: configuration.schemaVersion, amazon: configuration.amazon, authentication: configuration.authentication };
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
  const browser: BrowserLogin = { begin(_configuration, _signal, deviceName) {
    begins++;
    suppliedDeviceName = deviceName;
    const pending = new Promise<unknown>(resolve => { callback = resolve; });
    return { ready: Promise.resolve('http://127.0.0.1:8080/'), registration: pending, async close() { closes++; } };
  } };
  return { repo, options: { repository: repo, store: () => store, browser, policy: fixturePolicy },
    counts: () => ({ reads, writes, configReads, configWrites, begins, closes }),
    deviceName: () => suppliedDeviceName,
    complete: () => callback(registration()),
    completeWith: (value: unknown) => callback(value),
    provision: async () => {
      const current = await repo.read();
      assert.ok(current);
      return repo.replace(current.revision, { ...current.configuration, credentialStore: configuration.credentialStore });
    },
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
    const denied = await connection.client.callTool({ name: 'setup', arguments: { configuration: settings } });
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

type SafeError = { code: string; message: string; recovery?: unknown; diagnostic?: LoginDiagnostic; cleanupDiagnostic?: LoginDiagnostic };
type AttemptStatus = { id: string; state: string; url?: string; error?: string; recovery?: unknown; diagnostic?: LoginDiagnostic; cleanupDiagnostic?: LoginDiagnostic };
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

/** Configured empty store whose writer acknowledges or reports uncertainty; one session verification gets a non-Amazon endpoint. */
async function verificationFailure(harness: ReturnType<typeof createHarness>, failing: 'candidate' | 'post_write',
                                   disposition: 'acknowledged' | 'uncertain' = 'acknowledged') {
  const f = await loginFixture('missing');
  const store = f.options.store();
  let verifications = 0;
  harness.fake.handlers.set('getEndpoints', (_args, callback) => {
    verifications++;
    const rejected = verifications === (failing === 'candidate' ? 1 : 2);
    callback?.(null, rejected ? { websiteApiUrl: 'https://alexa.example.invalid' } : {});
  });
  return { ...f, options: { ...f.options, store: (): CredentialStore => ({
    read: signal => store.read(signal),
    async write(value) { await store.write(value); return { state: disposition }; },
  }) } };
}
async function attemptUntil(client: Client, id: string, reached: (status: AttemptStatus) => boolean) {
  const end = Date.now() + 3000;
  for (;;) {
    const result = await client.callTool({ name: 'get_auth_status', arguments: { attemptId: id } });
    const status = jsonOf(result) as AttemptStatus;
    if (reached(status)) return { status, text: textOf(result) };
    if (Date.now() >= end) assert.fail('login attempt did not reach the expected state');
    await new Promise(resolve => setTimeout(resolve, 5));
  }
}

void test('CLI and MCP ask for a status check, not a repeated login, when verification fails after the write', async () => {
  for (const disposition of ['acknowledged', 'uncertain'] as const) {
    const cli = createHarness({ env: {} });
    const f = await verificationFailure(cli, 'post_write', disposition);
    const login = run(['login'], cli.deps, f.options);
    await until(() => f.counts().begins === 1);
    f.complete();
    assert.equal(await login, 1);
    const error = cliError(cli.stderr.text());
    assert.equal(error.code, 'INVALID_CONFIG');
    assert.equal(error.diagnostic?.stage, 'post_write_verification');
    assert.equal(error.diagnostic?.writeDisposition, disposition);
    assert.deepEqual(error.recovery, { operation: 'get_auth_status', retrySafe: false });
    assert.equal(f.counts().writes, 1);

    const harness = createHarness({ env: {} });
    const g = await verificationFailure(harness, 'post_write', disposition);
    const connection = await connect(harness, g.options);
    try {
      const pending = jsonOf(await connection.client.callTool({ name: 'login', arguments: {} })) as AttemptStatus;
      g.complete();
      const { status } = await attemptUntil(connection.client, pending.id, value => value.state === 'failed');
      assert.equal(status.error, 'INVALID_CONFIG');
      assert.equal(status.diagnostic?.stage, 'post_write_verification');
      assert.equal(status.diagnostic?.writeDisposition, disposition);
      assert.deepEqual(status.recovery, { operation: 'get_auth_status', retrySafe: false });
      assert.equal(g.counts().writes, 1);
    } finally { await connection.close(); }
  }
  // Before the write, the same code keeps its configuration recovery.
  const before = createHarness({ env: {} });
  const h = await verificationFailure(before, 'candidate');
  const login = run(['login'], before.deps, h.options);
  await until(() => h.counts().begins === 1);
  h.complete();
  assert.equal(await login, 1);
  const error = cliError(before.stderr.text());
  assert.equal(error.code, 'INVALID_CONFIG');
  assert.equal(error.diagnostic?.stage, 'candidate_verification');
  assert.deepEqual(error.recovery, { operation: 'get_config_status', retrySafe: true });
  assert.equal(h.counts().writes, 0);
});

/**
 * Fake upstream cookie module behind the real browser adapter. Like the pinned upstream, it holds a proxy only once it
 * announces one, and calls the stop callback only when it had a proxy to close. Closing that proxy can fail.
 */
function upstreamLogin(stopFails = false) {
  let callback: ((error: Error | null, value?: unknown) => void) | undefined;
  let starts = 0, stops = 0, proxy = false;
  const cookie: AlexaCookieApi = {
    generateAlexaCookie(_email, _password, _options, done) { starts++; callback = done; },
    stopProxyServer(done) {
      stops++;
      if (proxy) done?.(stopFails ? new Error('SYNTHETIC-PRIVATE-STOP') : null);
      proxy = false;
    },
  };
  // The pinned upstream announces its proxy through the error argument, then reports the login result.
  const announce = (url: string) => { proxy = true; callback?.(new Error('Please open ' + url + ' with your browser and login to Amazon.')); };
  return { cookie, counts: () => ({ starts, stops }), started: () => starts > 0,
    announce: () => announce('http://127.0.0.1:8080/'),
    // A proxy is listening, but not on a loopback address the adapter accepts.
    announceElsewhere: () => announce('http://192.0.2.1:8080/'),
    // What the pinned upstream reports when its proxy cannot listen, for example on an occupied port.
    failStart: () => callback?.(new Error('Proxy Server could not be initialized. Check Logs.'), null),
    finish: (error: Error | null, value?: unknown) => callback?.(error, value) };
}
/** Runtime options without a browser fixture, so the runtime uses the real adapter over the fake upstream. */
function realBrowser(f: Awaited<ReturnType<typeof loginFixture>>) {
  return { repository: f.repo, store: f.options.store, policy: fixturePolicy };
}
async function startMcpLogin(client: Client, upstream: ReturnType<typeof upstreamLogin>): Promise<AttemptStatus> {
  const starts = upstream.counts().starts;
  let answered = false;
  const starting = client.callTool({ name: 'login', arguments: {} }).finally(() => { answered = true; });
  await until(() => answered || upstream.counts().starts > starts);
  if (upstream.counts().starts > starts) upstream.announce();
  const started = await starting;
  assert.equal(started.isError, undefined, 'login did not start: ' + textOf(started));
  const pending = jsonOf(started) as AttemptStatus;
  assert.equal(pending.state, 'pending');
  return pending;
}

// Nothing was written, so login is safe to repeat once the process restarts.
const restartFirst = { operation: 'restart', retrySafe: true, restartBeforeLogin: true };
const upstreamResults = [
  { error: undefined, value: null, code: 'LOGIN_RESULT_INVALID', stage: 'candidate_verification', reason: 'candidate_invalid',
    recovery: { operation: 'login', retrySafe: true } },
  // Without an authorization code, the pinned upstream reports its login cookie string as success.
  { error: undefined, value: 'SYNTHETIC-PRIVATE-LOGIN-COOKIE', code: 'LOGIN_RESULT_INVALID', stage: 'candidate_verification',
    reason: 'candidate_invalid', recovery: { operation: 'login', retrySafe: true } },
  // An upstream callback error stays a browser failure.
  { error: 'SYNTHETIC-PRIVATE-UPSTREAM', value: 'SYNTHETIC-PRIVATE-LOGIN-COOKIE', code: 'UPSTREAM_ERROR', stage: 'browser',
    reason: 'operation_failed', recovery: undefined },
] as const;

void test('CLI and MCP classify unusable successful upstream results through the real browser adapter', async () => {
  for (const expected of upstreamResults) {
    const outcome = () => [expected.error === undefined ? null : new Error(expected.error), expected.value] as const;
    const f = await loginFixture('missing');
    const upstream = upstreamLogin();
    const cli = createHarness({ env: {}, alexaCookie: upstream.cookie });
    const login = run(['login'], cli.deps, realBrowser(f));
    await until(upstream.started);
    upstream.announce();
    upstream.finish(...outcome());
    assert.equal(await login, 1);
    const error = cliError(cli.stderr.text());
    assert.equal(error.code, expected.code);
    assert.equal(error.diagnostic?.stage, expected.stage);
    assert.equal(error.diagnostic?.reason, expected.reason);
    assert.deepEqual(error.recovery, expected.recovery);
    assert.deepEqual(upstream.counts(), { starts: 1, stops: 1 });
    assert.equal(f.counts().writes, 0);
    assert.doesNotMatch(cli.stdout.text() + cli.stderr.text(), /SYNTHETIC/);

    const g = await loginFixture('missing');
    const mcpUpstream = upstreamLogin();
    const harness = createHarness({ env: {}, alexaCookie: mcpUpstream.cookie });
    const connection = await connect(harness, realBrowser(g));
    try {
      const pending = await startMcpLogin(connection.client, mcpUpstream);
      mcpUpstream.finish(...outcome());
      const { status, text } = await attemptUntil(connection.client, pending.id, value => value.state === 'failed');
      assert.equal(status.error, expected.code);
      assert.equal(status.diagnostic?.stage, expected.stage);
      assert.equal(status.diagnostic?.reason, expected.reason);
      assert.deepEqual(status.recovery, expected.recovery);
      assert.equal(g.counts().writes, 0);
      assert.doesNotMatch(text, /SYNTHETIC/);
    } finally { await connection.close(); }
  }
});

void test('CLI and MCP ask for a restart after a failed proxy cleanup, and MCP refuses login until then', async () => {
  const f = await loginFixture('missing');
  const upstream = upstreamLogin(true);
  const cli = createHarness({ env: {}, alexaCookie: upstream.cookie });
  const login = run(['login'], cli.deps, realBrowser(f));
  await until(upstream.started);
  upstream.announce();
  upstream.finish(null, unusableLoginResult);
  assert.equal(await login, 1);
  const error = cliError(cli.stderr.text());
  assert.equal(error.code, 'LOGIN_RESULT_INVALID');
  assert.equal(error.diagnostic?.reason, 'candidate_invalid');
  assert.equal(error.cleanupDiagnostic?.reason, 'cleanup_failed');
  assert.deepEqual(error.recovery, restartFirst);
  assert.equal(f.counts().writes, 0);

  const g = await loginFixture('missing');
  const mcpUpstream = upstreamLogin(true);
  const harness = createHarness({ env: {}, alexaCookie: mcpUpstream.cookie });
  const connection = await connect(harness, realBrowser(g));
  try {
    const pending = await startMcpLogin(connection.client, mcpUpstream);
    mcpUpstream.finish(null, unusableLoginResult);
    const { status, text } = await attemptUntil(connection.client, pending.id, value => value.cleanupDiagnostic !== undefined);
    assert.equal(status.state, 'failed');
    assert.equal(status.error, 'LOGIN_RESULT_INVALID');
    assert.equal(status.diagnostic?.reason, 'candidate_invalid');
    assert.equal(status.cleanupDiagnostic?.reason, 'cleanup_failed');
    assert.deepEqual(status.recovery, restartFirst);
    // Calling login again without the restart is refused before it starts, and names the failed cleanup.
    const retry = await connection.client.callTool({ name: 'login', arguments: {} });
    assert.equal(retry.isError, true);
    const refused = jsonOf(retry).error as SafeError;
    assert.equal(refused.code, 'LOGIN_UNAVAILABLE');
    assert.deepEqual(refused.recovery, restartFirst);
    assert.equal(refused.diagnostic, undefined);
    assert.deepEqual(refused.cleanupDiagnostic, status.cleanupDiagnostic);
    assert.deepEqual(mcpUpstream.counts(), { starts: 1, stops: 1 });
    assert.equal(g.counts().writes, 0);
    assert.doesNotMatch(text + textOf(retry) + cli.stderr.text(), /SYNTHETIC/);
  } finally { await connection.close(); }
});

void test('CLI and MCP report a proxy that could not start, and the same MCP server can log in afterwards', async () => {
  const f = await loginFixture('missing');
  const upstream = upstreamLogin();
  const cli = createHarness({ env: {}, alexaCookie: upstream.cookie });
  const login = run(['login'], cli.deps, realBrowser(f));
  await until(upstream.started);
  upstream.failStart();
  assert.equal(await login, 1);
  const error = cliError(cli.stderr.text());
  assert.equal(error.code, 'UPSTREAM_ERROR');
  assert.equal(error.diagnostic?.stage, 'browser');
  assert.equal(error.diagnostic?.reason, 'operation_failed');
  assert.equal(error.cleanupDiagnostic, undefined);
  assert.equal(error.recovery, undefined);
  // No proxy was announced, so there was nothing to stop.
  assert.deepEqual(upstream.counts(), { starts: 1, stops: 0 });

  const g = await loginFixture('missing');
  const mcpUpstream = upstreamLogin();
  const harness = createHarness({ env: {}, alexaCookie: mcpUpstream.cookie });
  const connection = await connect(harness, realBrowser(g));
  try {
    const starting = connection.client.callTool({ name: 'login', arguments: {} });
    await until(mcpUpstream.started);
    mcpUpstream.failStart();
    const failed = await starting;
    assert.equal(failed.isError, true);
    const failure = jsonOf(failed).error as SafeError;
    assert.equal(failure.code, 'UPSTREAM_ERROR');
    assert.equal(failure.diagnostic?.stage, 'browser');
    assert.equal(failure.cleanupDiagnostic, undefined);
    assert.equal(failure.recovery, undefined);
    // Once the port is free, the same server starts the next login.
    const pending = await startMcpLogin(connection.client, mcpUpstream);
    assert.equal(pending.url, 'http://127.0.0.1:8080/');
    await connection.client.callTool({ name: 'cancel_login', arguments: { attemptId: pending.id } });
    await until(() => mcpUpstream.counts().stops === 1);
    assert.deepEqual(mcpUpstream.counts(), { starts: 2, stops: 1 });
    assert.equal(g.counts().writes, 0);
  } finally { await connection.close(); }
});

void test('CLI and MCP report an unconfirmed proxy stop before readiness, and MCP refuses login until a restart', async () => {
  const f = await loginFixture('missing');
  const upstream = upstreamLogin(true);
  const cli = createHarness({ env: {}, alexaCookie: upstream.cookie });
  const login = run(['login'], cli.deps, realBrowser(f));
  await until(upstream.started);
  upstream.announceElsewhere();
  assert.equal(await login, 1);
  const error = cliError(cli.stderr.text());
  // The readiness failure remains the error; the failed stop is reported beside it.
  assert.equal(error.code, 'UPSTREAM_ERROR');
  assert.equal(error.diagnostic?.stage, 'browser');
  assert.equal(error.diagnostic?.reason, 'operation_failed');
  assert.equal(error.cleanupDiagnostic?.stage, 'cleanup');
  assert.equal(error.cleanupDiagnostic?.reason, 'cleanup_failed');
  assert.deepEqual(error.recovery, restartFirst);
  assert.deepEqual(upstream.counts(), { starts: 1, stops: 1 });

  const g = await loginFixture('missing');
  const mcpUpstream = upstreamLogin(true);
  const harness = createHarness({ env: {}, alexaCookie: mcpUpstream.cookie });
  const connection = await connect(harness, realBrowser(g));
  try {
    const starting = connection.client.callTool({ name: 'login', arguments: {} });
    await until(mcpUpstream.started);
    mcpUpstream.announceElsewhere();
    const failed = await starting;
    assert.equal(failed.isError, true);
    const failure = jsonOf(failed).error as SafeError;
    assert.equal(failure.code, 'UPSTREAM_ERROR');
    assert.equal(failure.diagnostic?.stage, 'browser');
    assert.equal(failure.cleanupDiagnostic?.reason, 'cleanup_failed');
    assert.deepEqual(failure.recovery, restartFirst);
    const retry = await connection.client.callTool({ name: 'login', arguments: {} });
    assert.equal(retry.isError, true);
    const refused = jsonOf(retry).error as SafeError;
    assert.equal(refused.code, 'LOGIN_UNAVAILABLE');
    assert.deepEqual(refused.recovery, restartFirst);
    assert.deepEqual(refused.cleanupDiagnostic, failure.cleanupDiagnostic);
    // No second proxy was started, and nothing was written.
    assert.deepEqual(mcpUpstream.counts(), { starts: 1, stops: 1 });
    assert.equal(g.counts().writes, 0);
    assert.doesNotMatch(cli.stdout.text() + cli.stderr.text() + textOf(failed) + textOf(retry), /SYNTHETIC/);
  } finally { await connection.close(); }
});

void test('CLI and MCP keep the earlier write in view after a failed cleanup, and MCP refuses login until a restart', async () => {
  // A status check comes first: the earlier attempt may have replaced the stored registration.
  const reconcileFirst = { operation: 'get_auth_status', retrySafe: false, restartBeforeLogin: true };
  for (const disposition of ['acknowledged', 'uncertain'] as const) {
    const upstream = upstreamLogin(true);
    const cli = createHarness({ env: {}, alexaCookie: upstream.cookie });
    const f = await verificationFailure(cli, 'post_write', disposition);
    const login = run(['login'], cli.deps, realBrowser(f));
    await until(upstream.started);
    upstream.announce();
    upstream.finish(null, registration());
    assert.equal(await login, 1);
    const error = cliError(cli.stderr.text());
    assert.equal(error.code, 'INVALID_CONFIG');
    assert.equal(error.cleanupDiagnostic?.writeDisposition, disposition);
    assert.deepEqual(error.recovery, reconcileFirst);
    assert.equal(f.counts().writes, 1);

    const mcpUpstream = upstreamLogin(true);
    const harness = createHarness({ env: {}, alexaCookie: mcpUpstream.cookie });
    const g = await verificationFailure(harness, 'post_write', disposition);
    const connection = await connect(harness, realBrowser(g));
    try {
      const pending = await startMcpLogin(connection.client, mcpUpstream);
      mcpUpstream.finish(null, registration());
      const { status, text } = await attemptUntil(connection.client, pending.id, value => value.cleanupDiagnostic !== undefined);
      assert.equal(status.error, 'INVALID_CONFIG');
      assert.equal(status.diagnostic?.writeDisposition, disposition);
      assert.deepEqual(status.recovery, reconcileFirst);
      // The refused request did nothing; the earlier attempt's cleanup diagnostic still carries its write.
      const retry = await connection.client.callTool({ name: 'login', arguments: {} });
      assert.equal(retry.isError, true);
      const refused = jsonOf(retry).error as SafeError;
      assert.deepEqual(refused.recovery, reconcileFirst);
      assert.equal(refused.code, 'LOGIN_UNAVAILABLE');
      assert.equal(refused.diagnostic, undefined);
      assert.deepEqual(refused.cleanupDiagnostic, status.cleanupDiagnostic);
      assert.equal(refused.cleanupDiagnostic?.attemptId, pending.id);
      assert.equal(refused.cleanupDiagnostic?.writeDisposition, disposition);
      assert.equal(g.counts().writes, 1);
      assert.deepEqual(mcpUpstream.counts(), { starts: 1, stops: 1 });
      assert.doesNotMatch(cli.stdout.text() + cli.stderr.text() + text + textOf(retry), /do-not-leak|SYNTHETIC/);
    } finally { await connection.close(); }
  }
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
    const setup = await client.callTool({ name: 'setup', arguments: { configuration: settings } });
    assert.equal(setup.isError, undefined);
    assert.equal(jsonOf(setup).state, 'credential_commands_required');
    const unprovisioned = await client.callTool({ name: 'login' });
    assert.equal((jsonOf(unprovisioned).error as { code: string }).code, 'CREDENTIAL_COMMANDS_REQUIRED');
    assert.equal(f.counts().begins, 0);
    await f.provision();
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
  assert.equal(await run(['setup'], setup.deps, f.options, Readable.from([JSON.stringify(configuration)])), 1);
  assert.equal(f.counts().configWrites, 0);
  assert.equal(await run(['setup'], setup.deps, f.options, Readable.from([JSON.stringify(settings)])), 0);
  assert.equal(JSON.parse(setup.stdout.text()).state, 'credential_commands_required');
  await f.provision();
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

void test('MCP configuration-mode input cannot replace provisioned credential wiring', async () => {
  const f = fixture();
  await f.seed();
  const harness = createHarness({ env: { ALEXA_PERMISSIONS: 'config:write' } });
  const { client, close } = await connect(harness, { repository: f.repo, store: f.options.store, browser: f.options.browser });
  try {
    const current = await f.repo.read();
    assert.ok(current?.configuration.credentialStore);
    const { credentialStore } = current.configuration;
    const edited = { ...settings, authentication: { timeoutSeconds: 44 } };
    for (const modified of [
      { ...credentialStore, read: { ...credentialStore.read, command: '/fixture/alternate-reader' } },
      { ...credentialStore, write: { ...credentialStore.write, args: ['SYNTHETIC-ALTERED-ARGS'] } },
      { ...credentialStore, write: { ...credentialStore.write, inheritEnv: ['SYNTHETIC_OTHER_ENV'] } },
    ]) {
      const rejected = await client.callTool({ name: 'configure', arguments: {
        expectedRevision: current.revision, configuration: { ...edited, credentialStore: modified },
      } });
      assert.equal(rejected.isError, true);
      assert.equal(rejected.structuredContent, undefined);
      assert.doesNotMatch(textOf(rejected), new RegExp(REFRESH_SENTINEL));
      assert.equal(f.counts().configWrites, 1);
      assert.equal(f.counts().reads, 0);
      assert.equal(f.counts().writes, 0);
    }
    const result = await client.callTool({ name: 'configure', arguments: { expectedRevision: current.revision, configuration: edited } });
    assert.equal(result.isError, undefined);
    assert.deepEqual((await f.repo.read())?.configuration.credentialStore, credentialStore);
    assert.equal((await f.repo.read())?.configuration.authentication.timeoutSeconds, 44);
    assert.deepEqual(f.counts().writes, 0);
  } finally { await close(); }
});
