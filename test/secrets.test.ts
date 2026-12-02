import assert from 'node:assert/strict';
import test from 'node:test';
import { EXIT_OK } from '../src/shared/errors';
import type { AlexaCookieApi } from '../src/infrastructure/alexa/types';
import {
  COOKIE_SENTINEL,
  createHarness,
  installNetworkGuard,
  PRIVATE_KEY_SENTINEL,
  REFRESH_SENTINEL,
  registration,
  runFixture as run,
  trackWrites,
} from './helpers';

installNetworkGuard();

void test('does not write credential files or leak registration', async () => {
  const tracked = await trackWrites(async () => {
    const success = createHarness();
    success.fake.handlers.set('getDevices', (_args, callback) => {
      callback?.(null, { devices: [{ name: 'Echo', cookie: REFRESH_SENTINEL, note: COOKIE_SENTINEL }] });
    });
    const successCode = await run(['getDevices'], success.deps);

    const failure = createHarness();
    failure.fake.handlers.set('getDevices', (_args, callback) => {
      callback?.(new Error(`boom ${REFRESH_SENTINEL} ${PRIVATE_KEY_SENTINEL}`));
    });
    const failureCode = await run(['getDevices'], failure.deps);

    const calls: string[] = [];
    const cookie: AlexaCookieApi = {
      generateAlexaCookie(_email, _password, _options, callback) {
        calls.push('generate');
        callback(new Error('Please open http://127.0.0.1:9/ with your browser'), null);
        setImmediate(() => {
          callback(null, { refreshToken: 'piped-refresh-token-value', localCookie: 'session=piped; csrf=fixture', csrf: 'fixture' });
        });
      },
      stopProxyServer(callback) {
        calls.push('stop');
        callback?.();
      },
    };
    const piped = createHarness({ alexaCookie: cookie });
    const loginCode = await run(['login'], piped.deps);

    return { success, successCode, failure, failureCode, piped, loginCode, calls };
  });

  assert.deepEqual(tracked.writes, []);
  const { success, successCode, failure, failureCode, piped, loginCode, calls } = tracked.result;
  assert.equal(successCode, EXIT_OK);
  assert.equal(success.stdout.text().includes(REFRESH_SENTINEL), false);
  assert.equal(success.stdout.text().includes(COOKIE_SENTINEL), false);
  assert.equal(success.stderr.text().includes(REFRESH_SENTINEL), false);
  assert.match(success.stdout.text(), /Echo/);

  assert.notEqual(failureCode, EXIT_OK);
  assert.equal(failure.stdout.text(), '');
  assert.equal(failure.stderr.text().includes(REFRESH_SENTINEL), false);
  assert.equal(failure.stderr.text().includes(PRIVATE_KEY_SENTINEL), false);

  assert.equal(loginCode, EXIT_OK);
  assert.equal(piped.stdout.text().includes(REFRESH_SENTINEL), false);
  assert.equal(piped.stderr.text().includes(REFRESH_SENTINEL), false);
  assert.equal(piped.stderr.text().includes('piped-refresh-token-value'), false);
  assert.equal(piped.stdout.text().includes('piped-refresh-token-value'), false);
  assert.equal(JSON.parse(piped.stdout.text()).state, 'ready');
  assert.equal(calls.includes('stop'), true);
});

void test('ordinary result sanitization preserves valid JSON and masks unknown credential fields', async () => {
  const harness = createHarness({ registration: registration({ refreshToken: 'quote"and\\slash-secret' }) });
  harness.fake.handlers.set('getDevices', (_args, callback) => callback?.(null, {
    nested: { refreshToken: 'unknown-new-token', note: 'quote"and\\slash-secret' },
    value: 42,
  }));
  assert.equal(await run(['getDevices'], harness.deps), EXIT_OK);
  assert.deepEqual(JSON.parse(harness.stdout.text()), {
    nested: { refreshToken: '[redacted]', note: '[redacted]' },
    value: 42,
  });
});


void test('arbitrary upstream failures never disclose previously unknown account or provider data', async () => {
  for (const detail of [new Error('SYNTHETIC-PRIVATE-ADDRESS unknown-token'), { message: 'SYNTHETIC-PRIVATE-ADDRESS', token: 'unknown-token' }]) {
    const h = createHarness();
    h.fake.handlers.set('getDevices', (_args, callback) => callback?.(detail));
    assert.notEqual(await run(['getDevices'], h.deps), EXIT_OK);
    assert.equal(h.stdout.text(), '');
    assert.match(h.stderr.text(), /UPSTREAM_ERROR/);
    assert.doesNotMatch(h.stderr.text(), /SYNTHETIC-PRIVATE-ADDRESS|unknown-token/);
  }
});

void test('deep, oversized and high-cardinality upstream results fail safely without partial output', async () => {
  let deep: unknown = 'SYNTHETIC-PRIVATE-ADDRESS';
  for (let i = 0; i < 60; i++) deep = { nested: deep };
  for (const value of [deep, { body: 'x'.repeat(5 * 1024 * 1024) }, Array.from({ length: 60000 }, () => 0)]) {
    const h = createHarness();
    h.fake.handlers.set('getDevices', (_args, callback) => callback?.(null, value));
    assert.notEqual(await run(['getDevices'], h.deps), EXIT_OK);
    assert.equal(h.stdout.text(), '');
    assert.match(h.stderr.text(), /OUTPUT_INVALID/);
    assert.doesNotMatch(h.stderr.text(), /SYNTHETIC-PRIVATE-ADDRESS/);
  }
});
