import assert from 'node:assert/strict';
import test from 'node:test';
import { createOperationExecutor } from '../src/execution';
import { run } from '../src/run';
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
  assert.deepEqual(failure, { ok: false, kind: 'authentication', message: 'Authentication expired or invalid' });
  assert.equal(opens, 1);
  assert.equal(harness.fake.calls.filter(call => call.name === 'getUsersMe').length, 1);
  assert.equal((await executor.execute('getDevices', {})).ok, true);
  assert.equal(opens, 2);
});
