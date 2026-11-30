import assert from 'node:assert/strict';
import test from 'node:test';
import { createOperationExecutor } from '../src/bootstrap/execution';
import { defaultPolicy, isKnownPermission, type AuthorizationPolicy } from '../src/security/authorization';
import { COMMANDS } from '../src/application/operations/catalog';
import { run } from '../src/adapters/cli/run';
import { createHarness, installNetworkGuard, registrationEnv } from './helpers';

installNetworkGuard();

test('CLI rejects invalid or missing operation arguments before opening a session', async () => {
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

test('shared execution validates before invoking credential provider', async () => {
  const harness = createHarness();
  let resolutions = 0;
  const executor = createOperationExecutor(harness.deps, new Map(), {
    resolve: () => {
      resolutions += 1;
      return registrationEnv().ALEXA_REGISTRATION;
    },
  });
  const invalid = await executor.execute('getMedia', {});
  assert.equal(invalid.ok, false);
  assert.equal(resolutions, 0);
  assert.deepEqual(harness.fake.calls, []);
  const valid = await executor.execute('getDevices', {});
  assert.equal(valid.ok, true);
  assert.equal(resolutions, 1);
});

test('shared executor invalidates an authenticated session after rejection without retrying the failed operation', async () => {
  const harness = createHarness();
  let opens = 0;
  const executor = createOperationExecutor({
    ...harness.deps,
    createAlexaRemote: () => {
      opens += 1;
      return harness.fake.session;
    },
  });
  assert.equal((await executor.execute('getDevices', {})).ok, true);
  assert.equal(opens, 1);
  harness.fake.handlers.set('getUsersMe', (_args, callback) => callback?.(new Error('401 Unauthorized')));
  const failure = await executor.execute('getUsersMe', {});
  assert.deepEqual(failure, { ok: false, kind: 'authentication', code: 'AUTH_EXPIRED', message: 'Authentication expired or invalid' });
  assert.equal(opens, 1);
  assert.equal(harness.fake.calls.filter(call => call.name === 'getUsersMe').length, 1);
  assert.equal((await executor.execute('getDevices', {})).ok, true);
  assert.equal(opens, 2);
});

test('all reviewed catalog operations have known permissions and equal default exposure', () => {
  for (const operation of COMMANDS) {
    assert.equal(operation.access.authentication, 'required', operation.name);
    assert.equal(isKnownPermission(operation.access.permission), true, operation.name);
    for (const transport of ['cli', 'mcp'] as const) {
      assert.equal(operation.exposure[transport], true, operation.name);
      assert.equal(defaultPolicy.allows(operation.access.permission, { transport }, {}), true, operation.name);
    }
  }
});

test('CLI policy denies a classified operation before resolving a session', async () => {
  const harness = createHarness();
  const policy: AuthorizationPolicy = {
    allows: (permission) => permission !== 'devices:delete',
  };
  assert.equal(await run(['deleteDevice', '--serialOrName', 'Kitchen'], harness.deps, policy), 1);
  assert.match(harness.stderr.text(), /Operation is not permitted/);
  assert.deepEqual(harness.fake.calls, []);
  assert.equal(await run(['getDevices'], harness.deps, policy), 0);
});

test('session initialization timeout returns an error instead of hanging or invoking the operation', async () => {
  const harness = createHarness();
  harness.fake.handlers.set('getEndpoints', () => undefined);
  const executor = createOperationExecutor(harness.deps, new Map(), undefined, { sessionTimeoutMs: 15 });
  const failure = await executor.execute('getDevices', {});
  assert.deepEqual(failure, { ok: false, kind: 'operation', code: 'TIMEOUT', message: 'Session initialization timed out' });
  assert.equal(harness.fake.calls.filter(call => call.name === 'getEndpoints').length, 1);
  assert.equal(harness.fake.calls.some(call => call.name === 'getDevices'), false);
});

test('timed out mutation is not retried, and late completion does not change the result', async () => {
  const harness = createHarness();
  let late: ((...values: unknown[]) => void) | undefined;
  harness.fake.handlers.set('deleteDevice', (_args, callback) => {
    late = callback;
  });
  const executor = createOperationExecutor(harness.deps, new Map(), undefined, { operationTimeoutMs: 15 });
  const failure = await executor.execute('deleteDevice', { serialOrName: 'Kitchen' });
  assert.deepEqual(failure, {
    ok: false, kind: 'operation', code: 'TIMEOUT', message: 'Alexa operation timed out; its remote outcome may be unknown',
  });
  assert.equal(harness.fake.calls.filter(call => call.name === 'deleteDevice').length, 1);
  late?.(null, { deleted: true });
  assert.equal((await executor.execute('getDevices', {})).ok, true);
  assert.equal(harness.fake.calls.filter(call => call.name === 'deleteDevice').length, 1);
});

test('untrusted Amazon page is rejected before constructing a session', async () => {
  const harness = createHarness();
  assert.equal(await run(['getDevices', '--amazon-page', 'amazon.com.attacker.invalid'], harness.deps), 1);
  assert.deepEqual(harness.fake.calls, []);
  assert.match(harness.stderr.text(), /supported Amazon domain/);
});

test('untrusted Alexa website endpoint is rejected before prepare or operation', async () => {
  const harness = createHarness();
  harness.fake.handlers.set('getEndpoints', (_args, callback) => callback?.(null, {
    websiteApiUrl: 'https://amazon.com.attacker.invalid',
  }));
  assert.equal(await run(['getDevices'], harness.deps), 1);
  assert.equal(harness.fake.calls.some(call => call.name === 'prepare' || call.name === 'getDevices'), false);
});

test('a timed out asynchronous provider cannot open a session after it resolves', async () => {
  const harness = createHarness();
  let finish: ((value: string | undefined) => void) | undefined;
  const executor = createOperationExecutor(harness.deps, new Map(), {
    resolve: () => new Promise(resolve => { finish = resolve; }),
  }, { sessionTimeoutMs: 15 });
  const result = await executor.execute('getDevices', {});
  assert.equal(result.ok, false);
  if (!result.ok) assert.equal(result.code, 'TIMEOUT');
  finish?.(registrationEnv().ALEXA_REGISTRATION);
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(harness.fake.calls, []);
});

test('stable credential errors and invalid fields are distinguished', async () => {
  for (const [raw, code] of [
    [undefined, 'CREDENTIAL_MISSING'],
    ['{', 'CREDENTIAL_INVALID'],
    ['{"localCookie":123}', 'CREDENTIAL_INVALID'],
  ] as const) {
    const harness = createHarness();
    const executor = createOperationExecutor(harness.deps, new Map(), { resolve: () => raw });
    const result = await executor.execute('getDevices', {});
    assert.equal(result.ok, false);
    if (!result.ok) assert.equal(result.code, code);
    assert.deepEqual(harness.fake.calls, []);
  }
});

test('untrusted bearer API endpoint is rejected before prepare or operation', async () => {
  const harness = createHarness();
  harness.fake.handlers.set('getEndpoints', (_args, callback) => callback?.(null, {
    websiteApiUrl: 'https://alexa.amazon.com.br',
    alexaApiUrl: 'https://attacker.invalid',
  }));
  assert.equal(await run(['getDevices'], harness.deps), 1);
  assert.equal(harness.fake.calls.some(call => call.name === 'prepare' || call.name === 'getDevices'), false);
});
