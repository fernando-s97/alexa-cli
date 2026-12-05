import assert from 'node:assert/strict';
import test from 'node:test';
import { AlexaBrowserLogin } from '../src/infrastructure/alexa/browser-login';
import type { Configuration } from '../src/application/configuration/contract';
import type { AlexaCookieApi } from '../src/infrastructure/alexa/types';

const config: Configuration = { schemaVersion: 1, amazon: { region: 'amazon.com.br', language: 'pt-BR' },
  authentication: { timeoutSeconds: 30 }, credentialStore: {
    read: { command: '/fixture', args: [], inheritEnv: [] }, write: { command: '/fixture', args: [], inheritEnv: [] },
  } };
/**
 * stop: `ok` and `fails` always answer a stop; `pinned` answers only once a proxy was announced, as the pinned
 * upstream does, and otherwise never calls back.
 */
function fixture(machineName = () => 'office-mac.private.example', stop: 'ok' | 'fails' | 'pinned' = 'ok') {
  let options: Record<string, unknown> = {};
  let callback!: (err: Error | null, value?: unknown) => void;
  let stops = 0, proxy = false;
  const cookie: AlexaCookieApi = {
    generateAlexaCookie(email, password, opts, cb) {
      assert.equal(email, undefined);
      assert.equal(password, undefined);
      options = opts;
      callback = cb;
    },
    stopProxyServer(cb) {
      stops++;
      if (stop !== 'pinned' || proxy) cb?.(stop === 'fails' ? new Error('SYNTHETIC-PRIVATE-STOP') : undefined);
      proxy = false;
    },
  };
  return { adapter: new AlexaBrowserLogin(cookie, machineName), options: () => options, stops: () => stops,
    callback: (err: Error | null, value?: unknown) => {
      if (err && /^Please open /.test(err.message)) proxy = true;
      callback(err, value);
    } };
}

void test('upstream double callback yields only loopback URL and one internal registration', async () => {
  const f = fixture(), controller = new AbortController();
  const attempt = f.adapter.begin(config, controller.signal);
  assert.equal(f.options().proxyOwnIp, '127.0.0.1');
  assert.equal(f.options().proxyListenBind, '127.0.0.1');
  assert.equal(f.options().proxyPort, 0);
  assert.equal(f.options().deviceAppName, 'office-mac');
  f.callback(new Error('Please open http://127.0.0.1:8080/ in your browser'));
  assert.equal(await attempt.ready, 'http://127.0.0.1:8080/');
  assert.throws(() => f.adapter.begin(config, controller.signal), { code: 'LOGIN_IN_PROGRESS' });
  const synthetic = { cookie: 'SYNTHETIC-ONLY' };
  f.callback(null, synthetic);
  f.callback(null, { cookie: 'SYNTHETIC-DUPLICATE' });
  assert.deepEqual(await attempt.registration, synthetic);
  await attempt.close();
  await attempt.close();
  assert.equal(f.stops(), 1);
});

void test('cancellation before or after readiness ends the attempt and closing it stops the owned proxy', async () => {
  const a = fixture(), one = new AbortController();
  const starting = a.adapter.begin(config, one.signal);
  one.abort();
  await assert.rejects(starting.ready, { code: 'LOGIN_CANCELLED' });
  await starting.close();
  assert.equal(a.stops(), 1);
  a.callback(null, { cookie: 'SYNTHETIC-LATE' });
  const b = fixture(), two = new AbortController();
  const attempt = b.adapter.begin(config, two.signal);
  b.callback(new Error('Please open http://127.0.0.1:8080/ in your browser'));
  await attempt.ready;
  two.abort();
  await assert.rejects(attempt.registration, { code: 'LOGIN_CANCELLED' });
  await attempt.close();
  b.callback(null, { cookie: 'SYNTHETIC-LATE' });
  assert.equal(b.stops(), 1);
});

void test('non-loopback browser URL is rejected without leaking raw diagnostics', async () => {
  const f = fixture(), signal = new AbortController().signal;
  const attempt = f.adapter.begin(config, signal);
  f.callback(new Error('Please open http://example.org:8080/SYNTHETIC-ONLY'));
  await assert.rejects(attempt.ready, error => error instanceof Error && !error.message.includes('SYNTHETIC'));
  // The upstream announced a proxy, so closing the attempt stops it.
  await attempt.close();
  assert.equal(f.stops(), 1);
});

void test('invalid or unavailable machine names use a stable fallback', async () => {
  for (const machineName of [() => '', () => 'a'.repeat(65), () => { throw new Error('hostname unavailable'); }]) {
    const f = fixture(machineName);
    const attempt = f.adapter.begin(config, new AbortController().signal);
    assert.equal(f.options().deviceAppName, 'alexa-cli');
    f.callback(new Error('Please open http://127.0.0.1:8080/ in your browser'));
    await attempt.ready;
    await attempt.close();
  }
});

void test('a successful upstream callback reaches the service even without a usable registration', async () => {
  // Without an authorization code, the pinned upstream returns its login cookie string, or nothing, as success.
  for (const value of [null, undefined, 'SYNTHETIC-LOGIN-COOKIE']) {
    const f = fixture();
    const attempt = f.adapter.begin(config, new AbortController().signal);
    f.callback(new Error('Please open http://127.0.0.1:8080/ in your browser'));
    await attempt.ready;
    f.callback(null, value);
    assert.equal(await attempt.registration, value);
    await attempt.close();
    assert.equal(f.stops(), 1);
  }
});

void test('upstream callback errors and results before readiness remain browser failures', async () => {
  const failed = fixture();
  const attempt = failed.adapter.begin(config, new AbortController().signal);
  failed.callback(new Error('Please open http://127.0.0.1:8080/ in your browser'));
  await attempt.ready;
  failed.callback(new Error('SYNTHETIC-UPSTREAM-FAILURE'), 'SYNTHETIC-LOGIN-COOKIE');
  await assert.rejects(attempt.registration, (error: unknown) => error instanceof Error &&
    (error as { code?: unknown }).code === 'UPSTREAM_ERROR' && !error.message.includes('SYNTHETIC'));
  await attempt.close();

  const early = fixture();
  const start = early.adapter.begin(config, new AbortController().signal);
  early.callback(null, { cookie: 'SYNTHETIC-EARLY' });
  await assert.rejects(start.ready, { code: 'UPSTREAM_ERROR' });
  await assert.rejects(start.registration, { code: 'UPSTREAM_ERROR' });
  await start.close();
  assert.equal(early.stops(), 1);
});

void test('a proxy that the upstream could not start leaves nothing to stop and does not block the next attempt', async () => {
  const f = fixture(undefined, 'pinned');
  const failed = f.adapter.begin(config, new AbortController().signal);
  // The pinned upstream's report when its proxy cannot listen, for example on an occupied port.
  f.callback(new Error('Proxy Server could not be initialized. Check Logs.'));
  await assert.rejects(failed.ready, { code: 'UPSTREAM_ERROR' });
  // A stop would wait for a confirmation that the upstream never sends without a proxy.
  await failed.close();
  assert.equal(f.stops(), 0);
  const next = f.adapter.begin(config, new AbortController().signal);
  f.callback(new Error('Please open http://127.0.0.1:8080/ in your browser'));
  assert.equal(await next.ready, 'http://127.0.0.1:8080/');
  await next.close();
  assert.equal(f.stops(), 1);
});

void test('an unconfirmed stop keeps the adapter owned, whether or not the proxy became ready', async () => {
  for (const readiness of ['failed', 'reached'] as const) {
    const f = fixture(undefined, 'fails');
    const attempt = f.adapter.begin(config, new AbortController().signal);
    if (readiness === 'reached') {
      f.callback(new Error('Please open http://127.0.0.1:8080/ in your browser'));
      await attempt.ready;
    } else {
      // Any other failure before readiness may leave a proxy behind.
      f.callback(new Error('SYNTHETIC-UPSTREAM-FAILURE'));
      await assert.rejects(attempt.ready, { code: 'UPSTREAM_ERROR' });
    }
    await assert.rejects(attempt.close(), (error: unknown) => error instanceof Error && !error.message.includes('SYNTHETIC'));
    assert.equal(f.stops(), 1);
    // The proxy may still be open, so this process starts no other.
    assert.throws(() => f.adapter.begin(config, new AbortController().signal), { code: 'LOGIN_IN_PROGRESS' });
  }
});
