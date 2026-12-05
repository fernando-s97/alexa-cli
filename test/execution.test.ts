import assert from 'node:assert/strict';
import test from 'node:test';
import { createApplicationRuntime } from '../src/bootstrap/runtime';
import { defaultPolicy, createLaunchPolicy, isKnownPermission, type AuthorizationPolicy } from '../src/security/authorization';
import { COMMANDS } from '../src/application/operations/catalog';
import { createHarness, installNetworkGuard, runFixture as run, fixtureConfiguration } from './helpers';

installNetworkGuard();

void test('CLI rejects invalid or missing operation arguments before opening a session', async () => {
  for (const argv of [
    ['getMedia'],
    ['setDeviceNotificationVolume', '--serialOrName', 'Kitchen', '--volumeLevel', 'invalid'],
    ['addListItem', '--listId', 'shopping', '--options', '123'],
  ]) {
    const harness = createHarness();
    assert.equal(await run(argv, harness.deps), 1);
    assert.deepEqual(harness.fake.calls, []);
    assert.equal(harness.stdout.text(), '');
  }
});

void test('shared execution validates before resolving configuration or external credentials', async () => {
  const harness = createHarness();
  let resolutions = 0;
  const original = harness.runtimeOptions.store!;
  const executor = createApplicationRuntime(harness.deps, { ...harness.runtimeOptions, transport: 'cli', store: configuration => {
    resolutions++;
    return original(configuration);
  } });
  try {
    const invalid = await executor.execute('getMedia', {});
    assert.equal(invalid.ok, false);
    assert.equal(resolutions, 0);
    assert.deepEqual(harness.fake.calls, []);
    const valid = await executor.execute('getDevices', {});
    assert.equal(valid.ok, true);
    assert.equal(resolutions, 1);
  } finally { await executor.shutdown(); }
});

void test('shared executor invalidates an authenticated session after rejection without retrying the failed operation', async () => {
  const harness = createHarness();
  let opens = 0;
  const executor = createApplicationRuntime({
    ...harness.deps,
    createAlexaRemote: () => {
      opens += 1;
      return harness.fake.session;
    },
  }, { ...harness.runtimeOptions, transport: 'cli' });
  assert.equal((await executor.execute('getDevices', {})).ok, true);
  assert.equal(opens, 1);
  harness.fake.handlers.set('getUsersMe', (_args, callback) => callback?.(new Error('401 Unauthorized')));
  const failure = await executor.execute('getUsersMe', {});
  assert.deepEqual(failure, { ok: false, kind: 'authentication', code: 'AUTH_EXPIRED', message: 'Authentication expired or invalid' });
  assert.equal(opens, 1);
  assert.equal(harness.fake.calls.filter(call => call.name === 'getUsersMe').length, 1);
  assert.equal((await executor.execute('getDevices', {})).ok, true);
  assert.equal(opens, 2);
  await executor.shutdown();
});

void test('all reviewed catalog operations have known permissions, equal discovery and denied default access', () => {
  for (const operation of COMMANDS) {
    assert.equal(operation.access.authentication, 'required', operation.name);
    assert.equal(isKnownPermission(operation.access.permission), true, operation.name);
    for (const transport of ['cli', 'mcp'] as const) {
      assert.equal(operation.exposure[transport], true, operation.name);
      assert.equal(defaultPolicy.allows(operation.access.permission, { transport }, {}), false, operation.name);
    }
  }
});

void test('CLI policy denies a classified operation before resolving a session', async () => {
  const harness = createHarness();
  const policy: AuthorizationPolicy = {
    allows: (permission) => permission !== 'devices:delete',
  };
  assert.equal(await run(['deleteDevice', '--serialOrName', 'Kitchen'], harness.deps, policy), 1);
  assert.match(harness.stderr.text(), /Operation is not permitted/);
  assert.deepEqual(harness.fake.calls, []);
  assert.equal(await run(['getDevices'], harness.deps, policy), 0);
});

void test('session initialization timeout returns an error instead of hanging or invoking the operation', async () => {
  const harness = createHarness();
  harness.fake.handlers.set('getEndpoints', () => undefined);
  const executor = createApplicationRuntime(harness.deps, { ...harness.runtimeOptions, transport: 'cli', sessionTimeoutMs: 15 });
  const failure = await executor.execute('getDevices', {});
  assert.deepEqual(failure, { ok: false, kind: 'operation', code: 'TIMEOUT', message: 'Session verification timed out' });
  assert.equal(harness.fake.calls.filter(call => call.name === 'getEndpoints').length, 1);
  assert.equal(harness.fake.calls.some(call => call.name === 'getDevices'), false);
  await executor.shutdown();
});

void test('timed out mutation is not retried, and late completion does not change the result', async () => {
  const harness = createHarness();
  let late: ((...values: unknown[]) => void) | undefined;
  harness.fake.handlers.set('deleteDevice', (_args, callback) => {
    late = callback;
  });
  const executor = createApplicationRuntime(harness.deps, { ...harness.runtimeOptions, transport: 'cli', operationTimeoutMs: 15 });
  const failure = await executor.execute('deleteDevice', { serialOrName: 'Kitchen' });
  assert.deepEqual(failure, {
    ok: false, kind: 'operation', code: 'TIMEOUT', message: 'Alexa operation timed out; its remote outcome may be unknown',
  });
  assert.equal(harness.fake.calls.filter(call => call.name === 'deleteDevice').length, 1);
  late?.(null, { deleted: true });
  assert.equal((await executor.execute('getDevices', {})).ok, true);
  assert.equal(harness.fake.calls.filter(call => call.name === 'deleteDevice').length, 1);
  await executor.shutdown();
});

void test('untrusted Amazon page is rejected before constructing a session', async () => {
  const harness = createHarness({ configuration: fixtureConfiguration('amazon.com.attacker.invalid') });
  assert.equal(await run(['getDevices'], harness.deps), 1);
  assert.deepEqual(harness.fake.calls, []);
  assert.match(harness.stderr.text(), /supported Amazon domain/);
});

void test('untrusted Alexa website endpoint is rejected before prepare or operation', async () => {
  const harness = createHarness();
  harness.fake.handlers.set('getEndpoints', (_args, callback) => callback?.(null, {
    websiteApiUrl: 'https://amazon.com.attacker.invalid',
  }));
  assert.equal(await run(['getDevices'], harness.deps), 1);
  assert.equal(harness.fake.calls.some(call => call.name === 'prepare' || call.name === 'getDevices'), false);
});

void test('missing and invalid credentials have distinct recovery categories without opening a session', async () => {
  for (const [registration, code] of [[null, 'CREDENTIAL_MISSING'], ['invalid', 'CREDENTIAL_INVALID']] as const) {
    const harness = createHarness({ registration });
    const executor = createApplicationRuntime(harness.deps, { ...harness.runtimeOptions, transport: 'cli' });
    try {
      const result = await executor.execute('getDevices', {});
      assert.equal(result.ok, false);
      if (!result.ok) {
        assert.equal(result.code, code);
        assert.equal(result.kind, code === 'CREDENTIAL_MISSING' ? 'authentication' : 'operation');
      }
      assert.deepEqual(harness.fake.calls, []);
    } finally { await executor.shutdown(); }
  }
});

void test('untrusted bearer API endpoint is rejected before prepare or operation', async () => {
  const harness = createHarness();
  harness.fake.handlers.set('getEndpoints', (_args, callback) => callback?.(null, {
    websiteApiUrl: 'https://alexa.amazon.com.br',
    alexaApiUrl: 'https://attacker.invalid',
  }));
  assert.equal(await run(['getDevices'], harness.deps), 1);
  assert.equal(harness.fake.calls.some(call => call.name === 'prepare' || call.name === 'getDevices'), false);
});


void test('launch grants are explicit, equal across transports and fail closed on malformed or mixed configuration mode', () => {
  for (const transport of ['cli', 'mcp'] as const) {
    const context = { transport };
    assert.equal(defaultPolicy.allows('config:read', context, {}), true);
    assert.equal(defaultPolicy.allows('auth:status', context, {}), true);
    for (const bad of ['*', 'devices:read,unknown', 'devices:read,', 'config:write,devices:read', 'devices:read,devices:read']) {
      const policy = createLaunchPolicy(bad);
      assert.equal(policy.allows('config:read', context, {}), false);
      assert.equal(policy.allows('devices:read', context, {}), false);
    }
    const config = createLaunchPolicy('config:write');
    assert.equal(config.allows('config:write', context, {}), true);
    assert.equal(config.allows('auth:status', context, {}), false);
    assert.equal(config.allows('auth:login', context, {}), false);
    const normal = createLaunchPolicy('devices:read,smart-home:delete');
    assert.equal(normal.allows('devices:read', context, {}), true);
    assert.equal(normal.allows('devices:network-read', context, {}), false);
    assert.equal(normal.allows('smart-home:delete-all', context, {}), false);
    assert.equal(normal.allows('config:write', context, {}), false);
  }
});

void test('untrusted operations cannot resolve a configuration or credential store on either transport', async () => {
  for (const transport of ['cli', 'mcp'] as const) {
    const harness = createHarness();
    let reads = 0, stores = 0, writes = 0;
    const repository = harness.runtimeOptions.repository!;
    const executor = createApplicationRuntime(harness.deps, { ...harness.runtimeOptions, policy: undefined, transport,
      repository: { ...repository, async read() { reads++; return repository.read(); },
        async create(configuration) { writes++; return repository.create(configuration); } },
      store: config => { stores++; return harness.runtimeOptions.store!(config); } });
    try {
      for (const [name, input] of [
        ['getDevices', {}], ['deleteAllSmarthomeDevices', {}], ['login', {}],
        ['setup', { configuration: { schemaVersion: 1, amazon: { region: 'amazon.com.br', language: 'pt-BR' }, authentication: {} } }],
        ['sendTextMessage', { conversationId: 'fixture', text: 'fixture' }],
      ] as const) {
        const result = await executor.execute(name, input);
        assert.equal(result.ok, false);
        if (!result.ok) assert.equal(result.code, 'FORBIDDEN');
      }
      assert.deepEqual({ reads, stores, writes }, { reads: 0, stores: 0, writes: 0 });
      assert.deepEqual(harness.fake.calls, []);
    } finally { await executor.shutdown(); }
  }
});
