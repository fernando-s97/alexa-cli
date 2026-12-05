import assert from 'node:assert/strict';
import test from 'node:test';
import { AlexaBrowserLogin } from '../src/infrastructure/alexa/browser-login';
import type { Configuration } from '../src/application/configuration/contract';
import type { AlexaCookieApi } from '../src/infrastructure/alexa/types';

const config: Configuration = { schemaVersion: 1, amazon: { region: 'amazon.com.br', language: 'pt-BR' },
  authentication: { timeoutSeconds: 30 }, credentialStore: {
    read: { command: '/fixture', args: [], inheritEnv: [] }, write: { command: '/fixture', args: [], inheritEnv: [] },
  } };
function fixture(machineName = () => 'office-mac.private.example') {
  let options: Record<string, unknown> = {};
  let callback!: (err: Error | null, value?: unknown) => void;
  let stops = 0;
  const cookie: AlexaCookieApi = {
    generateAlexaCookie(email, password, opts, cb) {
      assert.equal(email, undefined);
      assert.equal(password, undefined);
      options = opts;
      callback = cb;
    },
    stopProxyServer(cb) { stops++; cb?.(); },
  };
  return { adapter: new AlexaBrowserLogin(cookie, machineName), options: () => options, stops: () => stops,
    callback: (err: Error | null, value?: unknown) => callback(err, value) };
}

void test('upstream double callback yields only loopback URL and one internal registration', async () => {
  const f = fixture(), controller = new AbortController();
  const starting = f.adapter.begin(config, controller.signal);
  assert.equal(f.options().proxyOwnIp, '127.0.0.1');
  assert.equal(f.options().proxyListenBind, '127.0.0.1');
  assert.equal(f.options().proxyPort, 0);
  assert.equal(f.options().deviceAppName, 'office-mac');
  f.callback(new Error('Please open http://127.0.0.1:8080/ in your browser'));
  const attempt = await starting;
  assert.equal(attempt.url, 'http://127.0.0.1:8080/');
  await assert.rejects(f.adapter.begin(config, controller.signal), { code: 'LOGIN_IN_PROGRESS' });
  const synthetic = { cookie: 'SYNTHETIC-ONLY' };
  f.callback(null, synthetic);
  f.callback(null, { cookie: 'SYNTHETIC-DUPLICATE' });
  assert.deepEqual(await attempt.registration, synthetic);
  await attempt.close();
  await attempt.close();
  assert.equal(f.stops(), 1);
});

void test('cancellation before or after readiness closes the owned proxy and rejects late callbacks', async () => {
  const a = fixture(), one = new AbortController();
  const starting = a.adapter.begin(config, one.signal);
  one.abort();
  await assert.rejects(starting);
  assert.equal(a.stops(), 1);
  a.callback(null, { cookie: 'SYNTHETIC-LATE' });
  const b = fixture(), two = new AbortController();
  const ready = b.adapter.begin(config, two.signal);
  b.callback(new Error('Please open http://127.0.0.1:8080/ in your browser'));
  const attempt = await ready;
  two.abort();
  await assert.rejects(attempt.registration, { code: 'LOGIN_CANCELLED' });
  await attempt.close();
  b.callback(null, { cookie: 'SYNTHETIC-LATE' });
  assert.equal(b.stops(), 1);
});

void test('non-loopback browser URL is rejected without leaking raw diagnostics', async () => {
  const f = fixture(), signal = new AbortController().signal;
  const start = f.adapter.begin(config, signal);
  f.callback(new Error('Please open http://example.org:8080/SYNTHETIC-ONLY'));
  await assert.rejects(start, error => error instanceof Error && !error.message.includes('SYNTHETIC'));
  assert.equal(f.stops(), 1);
});

void test('invalid or unavailable machine names use a stable fallback', async () => {
  for (const machineName of [() => '', () => 'a'.repeat(65), () => { throw new Error('hostname unavailable'); }]) {
    const f = fixture(machineName);
    const starting = f.adapter.begin(config, new AbortController().signal);
    assert.equal(f.options().deviceAppName, 'alexa-cli');
    f.callback(new Error('Please open http://127.0.0.1:8080/ in your browser'));
    await (await starting).close();
  }
});

void test('a successful upstream callback reaches the service even without a usable registration', async () => {
  // Without an authorization code, the pinned upstream returns its login cookie string, or nothing, as success.
  for (const value of [null, undefined, 'SYNTHETIC-LOGIN-COOKIE']) {
    const f = fixture();
    const starting = f.adapter.begin(config, new AbortController().signal);
    f.callback(new Error('Please open http://127.0.0.1:8080/ in your browser'));
    const attempt = await starting;
    f.callback(null, value);
    assert.equal(await attempt.registration, value);
    await attempt.close();
    assert.equal(f.stops(), 1);
  }
});

void test('upstream callback errors and results before readiness remain browser failures', async () => {
  const failed = fixture();
  const starting = failed.adapter.begin(config, new AbortController().signal);
  failed.callback(new Error('Please open http://127.0.0.1:8080/ in your browser'));
  const attempt = await starting;
  failed.callback(new Error('SYNTHETIC-UPSTREAM-FAILURE'), 'SYNTHETIC-LOGIN-COOKIE');
  await assert.rejects(attempt.registration, (error: unknown) => error instanceof Error &&
    (error as { code?: unknown }).code === 'UPSTREAM_ERROR' && !error.message.includes('SYNTHETIC'));
  await attempt.close();

  const early = fixture();
  const start = early.adapter.begin(config, new AbortController().signal);
  early.callback(null, { cookie: 'SYNTHETIC-EARLY' });
  await assert.rejects(start, { code: 'UPSTREAM_ERROR' });
  assert.equal(early.stops(), 1);
});
