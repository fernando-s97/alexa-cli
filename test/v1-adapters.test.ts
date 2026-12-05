import assert from 'node:assert/strict';
import test from 'node:test';
import { Readable } from 'node:stream';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { createMcpServer } from '../src/adapters/mcp/server';
import { run } from '../src/adapters/cli/run';
import { OPERATIONS } from '../src/application/administration/operations';
import type { BrowserLogin } from '../src/application/authentication/service';
import type { Configuration, ConfigurationRepository, ConfigurationSnapshot } from '../src/application/configuration/contract';
import type { RegistrationRecord } from '../src/application/credentials/registration';
import type { CredentialStore } from '../src/application/credentials/store';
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
    assert.equal((jsonOf(malformed).error as { code: string }).code, 'INVALID_INPUT');
    const malformedAdmin = await connection.client.callTool({ name: 'login', arguments: { unexpected: true } });
    assert.equal(malformedAdmin.isError, true);
    assert.equal((jsonOf(malformedAdmin).error as { code: string }).code, 'INVALID_INPUT');
    assert.doesNotMatch(textOf(malformed) + textOf(malformedAdmin), /unexpected/);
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
      assert.equal((jsonOf(rejected).error as { code: string }).code, 'INVALID_INPUT');
      assert.doesNotMatch(textOf(rejected), new RegExp(REFRESH_SENTINEL));
      assert.doesNotMatch(textOf(rejected), /SYNTHETIC|alternate-reader/);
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

void test('MCP lists each strict input schema exactly as the SDK lists that schema', async () => {
  const reference = new McpServer({ name: 'strict-schema-reference', version: '1' });
  for (const operation of OPERATIONS) {
    if ('exposure' in operation && !operation.exposure.mcp) continue;
    reference.registerTool(operation.name, { inputSchema: operation.input, outputSchema: { result: operation.output } },
      () => ({ content: [] }));
  }
  const referenceClient = new Client({ name: 'strict-schema-reference', version: '1' });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await reference.connect(b);
  await referenceClient.connect(a);
  const { client, close } = await connect(createHarness({ env: {} }), fixture().options);
  try {
    const expected = (await referenceClient.listTools()).tools;
    const listed = new Map((await client.listTools()).tools.map(tool => [tool.name, tool.inputSchema]));
    assert.equal(listed.size, expected.length);
    for (const tool of expected) assert.deepEqual(listed.get(tool.name), tool.inputSchema, tool.name);
    type Listed = { additionalProperties?: unknown; properties: Record<string, Listed> };
    const settingsSchema = (listed.get('setup') as Listed).properties.configuration;
    assert.equal(settingsSchema.additionalProperties, false);
    assert.equal(settingsSchema.properties.amazon.additionalProperties, false);
    assert.equal('credentialStore' in settingsSchema.properties, false);
  } finally {
    await close();
    await referenceClient.close();
    await reference.close();
  }
});

void test('MCP answers arguments outside the strict schemas with the shared JSON error', async () => {
  const f = fixture(), harness = createHarness({ env: {} });
  const { client, close } = await connect(harness, f.options);
  const invalidSettings = [
    { ...settings, amazon: { ...settings.amazon, region: 'SYNTHETIC-REGION.example' } },
    { ...settings, amazon: { ...settings.amazon, 'SYNTHETIC-NESTED-KEY': 'SYNTHETIC-VALUE' } },
    { ...settings, authentication: { 'SYNTHETIC-NESTED-KEY': 1 } },
    { ...settings, authentication: { timeoutSeconds: 'SYNTHETIC-VALUE' } },
    { ...settings, credentialStore: configuration.credentialStore },
  ];
  const rejected = async (name: string, args: Record<string, unknown>) => {
    const result = await client.callTool({ name, arguments: args });
    assert.equal(result.isError, true, name);
    assert.equal(result.structuredContent, undefined, name);
    assert.deepEqual(jsonOf(result), { error: { code: 'INVALID_INPUT', message: 'Invalid operation input' } }, name);
    assert.doesNotMatch(textOf(result), /SYNTHETIC/, name);
  };
  try {
    for (const candidate of invalidSettings) {
      await rejected('validate_config', { configuration: candidate });
      await rejected('setup', { configuration: candidate });
    }
    await rejected('validate_config', { configuration: settings, 'SYNTHETIC-TOP-KEY': 'SYNTHETIC-VALUE' });
    await rejected('setup', {});
    assert.equal(f.counts().configWrites, 0);
    assert.equal((await client.callTool({ name: 'setup', arguments: { configuration: settings } })).isError, undefined);
    for (const candidate of invalidSettings) await rejected('configure', { expectedRevision: '1', configuration: candidate });
    await rejected('configure', { expectedRevision: '1', configuration: settings, 'SYNTHETIC-TOP-KEY': 'SYNTHETIC-VALUE' });
    await rejected('configure', { expectedRevision: 1, configuration: settings });
    await rejected('getDevices', { 'SYNTHETIC-TOOL-KEY': 'SYNTHETIC-VALUE' });
    await rejected('login', { deviceName: 'SYNTHETIC\u0007' });
    const { reads, writes, configWrites, begins } = f.counts();
    assert.deepEqual({ reads, writes, configWrites, begins }, { reads: 0, writes: 0, configWrites: 1, begins: 0 });
    assert.deepEqual(harness.fake.calls, []);
  } finally { await close(); }
});

/** What the local operator does by editing the private file; tool inputs cannot remove the commands. */
async function removeCredentialCommands(repo: ConfigurationRepository): Promise<void> {
  const current = await repo.read();
  assert.ok(current?.configuration.credentialStore);
  await repo.replace(current.revision, settings);
}
type GlobalStatus = { configuration: string; credentials: string; attempt?: Record<string, unknown> };

void test('MCP status without an attempt ID keeps an active login attempt after the credential commands are removed', async () => {
  const f = fixture(), harness = createHarness({ env: {} });
  await f.repo.create(configuration);
  const { client, close } = await connect(harness, f.options);
  try {
    const pending = jsonOf(await client.callTool({ name: 'login' }));
    assert.equal(pending.state, 'pending');
    await removeCredentialCommands(f.repo);
    const reads = f.counts().reads;
    const global = jsonOf(await client.callTool({ name: 'get_auth_status' })) as GlobalStatus;
    assert.equal(global.configuration, 'credential_commands_required');
    assert.equal(global.credentials, 'unknown');
    assert.equal(global.attempt?.id, pending.id);
    assert.equal(global.attempt?.state, 'pending');
    const byId = jsonOf(await client.callTool({ name: 'get_auth_status', arguments: { attemptId: pending.id } }));
    assert.deepEqual(byId, global.attempt);
    assert.equal(f.counts().reads, reads);
    assert.equal((await client.callTool({ name: 'cancel_login', arguments: { attemptId: pending.id } })).isError, undefined);
    assert.equal(f.counts().writes, 0);
  } finally { await close(); }
});

void test('MCP status without an attempt ID keeps a failed uncertain write after the credential commands are removed', async () => {
  const f = fixture(), harness = createHarness({ env: {} });
  await f.repo.create(configuration);
  const store = f.options.store();
  let written = false, readCalls = 0;
  const uncertain: CredentialStore = {
    async read(signal) {
      readCalls++;
      if (written) throw new OperationError('SYNTHETIC-PRIVATE-DETAIL', 'CREDENTIAL_STORE_UNAVAILABLE');
      return store.read(signal);
    },
    async write(value, signal) {
      await store.write(value, signal);
      written = true;
      return { state: 'uncertain' };
    },
  };
  const { client, close } = await connect(harness, { ...f.options, store: () => uncertain });
  try {
    const pending = jsonOf(await client.callTool({ name: 'login' }));
    f.complete();
    let failed: Record<string, unknown> = {};
    const end = Date.now() + 3000;
    while (failed.state !== 'failed') {
      if (Date.now() >= end) assert.fail('login attempt did not fail');
      await new Promise(resolve => setTimeout(resolve, 5));
      failed = jsonOf(await client.callTool({ name: 'get_auth_status', arguments: { attemptId: pending.id } }));
    }
    assert.equal(failed.error, 'WRITE_UNCERTAIN');
    assert.equal(failed.writeDisposition, 'uncertain');
    assert.equal((failed.diagnostic as { stage?: string } | undefined)?.stage, 'post_write_readback');
    await removeCredentialCommands(f.repo);
    const reads = readCalls;
    const global = jsonOf(await client.callTool({ name: 'get_auth_status' })) as GlobalStatus;
    assert.equal(global.configuration, 'credential_commands_required');
    assert.deepEqual(global.attempt, failed);
    assert.deepEqual(jsonOf(await client.callTool({ name: 'get_auth_status', arguments: { attemptId: pending.id } })), failed);
    assert.equal(readCalls, reads);
    assert.equal(f.counts().writes, 1);
    assert.doesNotMatch(JSON.stringify(global), new RegExp(`SYNTHETIC-PRIVATE-DETAIL|${REFRESH_SENTINEL}`));
  } finally { await close(); }
});
