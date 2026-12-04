import assert from 'node:assert/strict';
import test from 'node:test';
import { EXIT_ERROR, EXIT_OK } from '../src/shared/errors';
import type { AlexaCookieApi } from '../src/infrastructure/alexa/types';
import { createHarness, fixtureConfiguration, installNetworkGuard, REFRESH_SENTINEL, registration, runFixture as run } from './helpers';

installNetworkGuard();
const NEW_REFRESH = 'new-refresh-token-from-login';

function cookieDouble(mode: 'success' | 'failure' | 'hang') {
  const calls: string[] = [];
  let seen: Record<string, unknown> | undefined;
  const cookie: AlexaCookieApi = {
    generateAlexaCookie(_email, _password, given, callback) {
      calls.push('generate');
      seen = given;
      callback(new Error('Please open http://127.0.0.1:4321/ with your browser and login to Amazon.'), null);
      if (mode === 'hang') return;
      setImmediate(() => {
        if (mode === 'failure') callback(new Error(NEW_REFRESH), null);
        else callback(null, registration({ refreshToken: NEW_REFRESH }));
      });
    },
    stopProxyServer(callback) { calls.push('stop'); callback?.(); },
  };
  return { cookie, calls, get seen() { return seen; } };
}

void test('CLI login uses loopback, persists verified credentials and returns only safe state', async () => {
  const fake = cookieDouble('success');
  const harness = createHarness({ alexaCookie: fake.cookie, registration: null });
  assert.equal(await run(['login', '--device-name', 'Office Mac'], harness.deps), EXIT_OK);
  assert.equal(fake.seen?.deviceAppName, 'Office Mac');
  assert.equal(fake.seen?.proxyListenBind, '127.0.0.1');
  assert.equal(fake.seen?.proxyOwnIp, '127.0.0.1');
  assert.equal(fake.seen?.proxyLogLevel, 'silent');
  assert.equal(fake.seen?.logger, undefined);
  assert.equal(fake.seen?.amazonPage, 'amazon.com.br');
  assert.deepEqual(fake.calls, ['generate', 'stop']);
  assert.match(harness.stderr.text(), /127\.0\.0\.1:4321/);
  assert.equal(JSON.parse(harness.stdout.text()).state, 'ready');
  assert.doesNotMatch(harness.stdout.text() + harness.stderr.text(), new RegExp(NEW_REFRESH));
  assert.equal(await harness.runtimeOptions.store!(fixtureConfiguration()).read().then(v => v.state), 'present');
});

void test('CLI login failure closes proxy without exposing credentials', async () => {
  const fake = cookieDouble('failure');
  const harness = createHarness({ alexaCookie: fake.cookie });
  assert.equal(await run(['login'], harness.deps), EXIT_ERROR);
  assert.equal(harness.stdout.text(), '');
  assert.deepEqual(fake.calls, ['generate', 'stop']);
  assert.doesNotMatch(harness.stderr.text(), new RegExp(NEW_REFRESH + '|' + REFRESH_SENTINEL));
});

void test('CLI login timeout closes proxy without exporting credentials', async () => {
  const fake = cookieDouble('hang');
  const configuration = fixtureConfiguration();
  configuration.authentication.timeoutSeconds = 1;
  const harness = createHarness({ configuration, alexaCookie: fake.cookie, registration: null });
  assert.equal(await run(['login'], harness.deps), EXIT_ERROR);
  assert.equal(harness.stdout.text(), '');
  assert.match(harness.stderr.text(), /TIMEOUT/);
  assert.deepEqual(fake.calls, ['generate', 'stop']);
});

void test('invalid CLI login label does not start the browser', async () => {
  const fake = cookieDouble('success');
  const harness = createHarness({ alexaCookie: fake.cookie, registration: null });
  for (const name of ['x'.repeat(65), 'Office Mac\n']) {
    assert.equal(await run(['login', '--device-name', name], harness.deps), EXIT_ERROR);
  }
  assert.match(harness.stderr.text(), /INVALID_INPUT/);
  assert.deepEqual(fake.calls, []);
});
