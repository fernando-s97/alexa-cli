import assert from 'node:assert/strict';
import test from 'node:test';
import { EXIT_ERROR, EXIT_OK } from '../src/errors';
import { login, PROXY_BIND } from '../src/login';
import { run } from '../src/run';
import type { AlexaCookieApi } from '../src/types';
import { createHarness, installNetworkGuard, REFRESH_SENTINEL, registrationEnv } from './helpers';

installNetworkGuard();

const NEW_REFRESH = 'new-refresh-token-from-login';

function cookieDouble(options: {
  succeed?: boolean;
  fail?: Error;
  hang?: boolean;
}): { cookie: AlexaCookieApi; calls: string[]; seen: Record<string, unknown> | undefined } {
  const calls: string[] = [];
  let seen: Record<string, unknown> | undefined;
  const cookie: AlexaCookieApi = {
    generateAlexaCookie(_email, _password, given, callback) {
      calls.push('generateAlexaCookie');
      seen = given;
      callback(new Error(`Please open http://${PROXY_BIND}:4321/ with your browser and login to Amazon.`), null);
      if (options.hang) return;
      setImmediate(() => {
        if (options.fail) callback(options.fail, { refreshToken: NEW_REFRESH });
        else if (options.succeed !== false) {
          callback(null, {
            localCookie: 'session=new-session; csrf=new-csrf-value',
            csrf: 'new-csrf-value',
            refreshToken: NEW_REFRESH,
            macDms: { device_private_key: 'new-private-key-value' },
          });
        }
      });
    },
    stopProxyServer(callback) {
      calls.push('stopProxyServer');
      callback?.();
    },
    refreshAlexaCookie() {
      calls.push('refreshAlexaCookie');
    },
  };
  return { cookie, calls, get seen() { return seen; } } as {
    cookie: AlexaCookieApi;
    calls: string[];
    seen: Record<string, unknown> | undefined;
  };
}

test('login binds the proxy to 127.0.0.1 and does not enable the logger', async () => {
  const fakeCookie = cookieDouble({ succeed: true });
  const harness = createHarness({
    env: registrationEnv(),
    alexaCookie: fakeCookie.cookie,
  });
  const code = await run(['login'], harness.deps);
  assert.equal(code, EXIT_OK);
  assert.equal(fakeCookie.seen?.proxyListenBind, PROXY_BIND);
  assert.equal(fakeCookie.seen?.proxyOwnIp, PROXY_BIND);
  assert.equal(fakeCookie.seen?.proxyLogLevel, 'silent');
  assert.equal(Object.prototype.hasOwnProperty.call(fakeCookie.seen, 'logger'), false);
  assert.equal(typeof fakeCookie.seen?.logger, 'undefined');
  assert.equal(fakeCookie.seen?.amazonPage, 'amazon.com.br');
  assert.equal(fakeCookie.seen?.acceptLanguage, 'pt-BR');
  assert.equal(fakeCookie.calls.includes('refreshAlexaCookie'), false);
  assert.equal(harness.stderr.text().includes(NEW_REFRESH), false);
  assert.equal(harness.stderr.text().includes(REFRESH_SENTINEL), false);
  assert.match(harness.stderr.text(), /127\.0\.0\.1:4321/);
  assert.equal(JSON.parse(harness.stdout.text()).refreshToken, NEW_REFRESH);
});

test('login shuts down the proxy after success', async () => {
  const fakeCookie = cookieDouble({ succeed: true });
  const harness = createHarness({ alexaCookie: fakeCookie.cookie, env: {} });
  assert.equal(await run(['login'], harness.deps), EXIT_OK);
  assert.equal(fakeCookie.calls.filter((name) => name === 'stopProxyServer').length, 1);
  assert.equal(fakeCookie.calls.includes('generateAlexaCookie'), true);
});

test('login shuts down the proxy after timeout', async () => {
  const fakeCookie = cookieDouble({ hang: true });
  const harness = createHarness({ alexaCookie: fakeCookie.cookie, env: registrationEnv() });
  const code = await run(['login', '--timeout', '50'], harness.deps);
  assert.equal(code, EXIT_ERROR);
  assert.match(harness.stderr.text(), /timed out/);
  assert.equal(harness.stdout.text(), '');
  assert.equal(harness.stderr.text().includes(REFRESH_SENTINEL), false);
  assert.equal(fakeCookie.calls.filter((name) => name === 'stopProxyServer').length, 1);
});

test('login refuses to write registration data when stdout is a TTY', async () => {
  const fakeCookie = cookieDouble({ succeed: true });
  const harness = createHarness({
    stdoutIsTTY: true,
    env: registrationEnv(),
    alexaCookie: fakeCookie.cookie,
  });
  const code = await run(['login'], harness.deps);
  assert.equal(code, EXIT_ERROR);
  assert.equal(harness.stdout.text(), '');
  assert.match(harness.stderr.text(), /Refusing to write registration data to a terminal/);
  assert.match(harness.stderr.text(), /alexa-cli login \| bws secret edit <secret-id> --value "\$\(cat\)"/);
  assert.equal(harness.stderr.text().includes(REFRESH_SENTINEL), false);
  assert.equal(harness.stderr.text().includes(NEW_REFRESH), false);
  assert.deepEqual(fakeCookie.calls, []);
});

test('login failure does not print registration data', async () => {
  const fakeCookie = cookieDouble({ fail: new Error(`login failed ${NEW_REFRESH}`) });
  const harness = createHarness({ alexaCookie: fakeCookie.cookie, env: registrationEnv() });
  const code = await run(['login'], harness.deps);
  assert.equal(code, EXIT_ERROR);
  assert.equal(harness.stdout.text(), '');
  assert.equal(harness.stdout.text().includes(NEW_REFRESH), false);
  assert.equal(harness.stderr.text().includes(NEW_REFRESH), false);
  assert.equal(harness.stderr.text().includes(REFRESH_SENTINEL), false);
  assert.equal(fakeCookie.calls.includes('stopProxyServer'), true);
});

test('login stdout is exactly one JSON line when a dependency prints', async () => {
  const stdout: string[] = [];
  const stderr: string[] = [];
  const originalOut = process.stdout.write;
  const originalErr = process.stderr.write;
  const collectOut = ((chunk: string | Uint8Array) => {
    stdout.push(typeof chunk === 'string' ? chunk : Buffer.from(chunk).toString('utf8'));
    return true;
  }) as typeof process.stdout.write;
  process.stdout.write = collectOut;
  process.stderr.write = ((chunk: string | Uint8Array) => {
    stderr.push(typeof chunk === 'string' ? chunk : Buffer.from(chunk).toString('utf8'));
    return true;
  }) as typeof process.stderr.write;

  const cookie: AlexaCookieApi = {
    generateAlexaCookie(_email, _password, _options, callback) {
      console.log(`library log ${REFRESH_SENTINEL}`);
      console.info('library info line');
      process.stdout.write('direct stdout line\n');
      callback(new Error(`Please open http://${PROXY_BIND}:9/ with your browser`), null);
      setImmediate(() => {
        callback(null, { refreshToken: 'piped-registration-token', localCookie: 'session=ok; csrf=ok' });
      });
    },
    stopProxyServer(callback) {
      callback?.();
    },
  };

  try {
    const code = await login({
      flags: new Map(),
      env: registrationEnv(),
      stdout: process.stdout,
      stderr: process.stderr,
      stdoutIsTTY: false,
      alexaCookie: cookie,
    });
    assert.equal(code, EXIT_OK);
    const text = stdout.join('');
    const lines = text.split('\n').filter((line) => line.length > 0);
    assert.equal(lines.length, 1);
    assert.equal(JSON.parse(lines[0] ?? '').refreshToken, 'piped-registration-token');
    assert.equal(text.includes('library log'), false);
    assert.equal(text.includes(REFRESH_SENTINEL), false);
    assert.equal(stderr.join('').includes(REFRESH_SENTINEL), false);
    process.stdout.write('after-restore\n');
    assert.equal(stdout.join('').includes('after-restore'), true);
  } finally {
    process.stdout.write = originalOut;
    process.stderr.write = originalErr;
  }
});

test('login restores stdout after success, timeout, and error', async () => {
  const originalOut = process.stdout.write;
  const originalErr = process.stderr.write;
  const seen: string[] = [];
  process.stdout.write = ((chunk: string | Uint8Array) => {
    seen.push(typeof chunk === 'string' ? chunk : Buffer.from(chunk).toString('utf8'));
    return true;
  }) as typeof process.stdout.write;
  process.stderr.write = (() => true) as typeof process.stderr.write;
  const restored = (marker: string): void => {
    const before = seen.length;
    process.stdout.write(marker);
    assert.equal(seen.slice(before).join('').includes(marker), true);
  };

  const success: AlexaCookieApi = {
    generateAlexaCookie(_email, _password, _options, callback) {
      process.stdout.write('noise\n');
      callback(null, { refreshToken: 'ok-token-value', localCookie: 'session=ok; csrf=ok' });
    },
    stopProxyServer(callback) {
      callback?.();
    },
  };
  const failure: AlexaCookieApi = {
    generateAlexaCookie(_email, _password, _options, callback) {
      console.log('noise');
      callback(new Error('login failed'), null);
    },
    stopProxyServer(callback) {
      callback?.();
    },
  };
  const hang: AlexaCookieApi = {
    generateAlexaCookie(_email, _password, _options, callback) {
      console.info('noise');
      callback(new Error(`Please open http://${PROXY_BIND}:9/ with your browser`), null);
    },
    stopProxyServer(callback) {
      callback?.();
    },
  };

  try {
    assert.equal(
      await login({
        flags: new Map(),
        env: {},
        stdout: process.stdout,
        stderr: process.stderr,
        stdoutIsTTY: false,
        alexaCookie: success,
      }),
      EXIT_OK,
    );
    restored('after-success');

    assert.equal(
      await login({
        flags: new Map(),
        env: {},
        stdout: process.stdout,
        stderr: process.stderr,
        stdoutIsTTY: false,
        alexaCookie: failure,
      }),
      EXIT_ERROR,
    );
    restored('after-error');

    assert.equal(
      await login({
        flags: new Map([['timeout', '30']]),
        env: {},
        stdout: process.stdout,
        stderr: process.stderr,
        stdoutIsTTY: false,
        alexaCookie: hang,
      }),
      EXIT_ERROR,
    );
    restored('after-timeout');
  } finally {
    process.stdout.write = originalOut;
    process.stderr.write = originalErr;
  }
});

test('proxy port flag wins over the env var and stays on 127.0.0.1', async () => {
  const flagged = cookieDouble({ succeed: true });
  const flaggedHarness = createHarness({
    env: { ...registrationEnv(), ALEXA_PROXY_PORT: '4000' },
    alexaCookie: flagged.cookie,
  });
  assert.equal(await run(['login', '--proxy-port', '3478'], flaggedHarness.deps), EXIT_OK);
  assert.equal(flagged.seen?.proxyPort, 3478);
  assert.equal(flagged.seen?.proxyListenBind, PROXY_BIND);

  const fromEnv = cookieDouble({ succeed: true });
  const envHarness = createHarness({
    env: { ...registrationEnv(), ALEXA_PROXY_PORT: '4000' },
    alexaCookie: fromEnv.cookie,
  });
  assert.equal(await run(['login'], envHarness.deps), EXIT_OK);
  assert.equal(fromEnv.seen?.proxyPort, 4000);
  assert.equal(fromEnv.seen?.proxyListenBind, PROXY_BIND);

  const randomPort = cookieDouble({ succeed: true });
  const randomHarness = createHarness({ env: registrationEnv(), alexaCookie: randomPort.cookie });
  assert.equal(await run(['login'], randomHarness.deps), EXIT_OK);
  assert.equal(randomPort.seen?.proxyPort, 0);
});

test('an invalid proxy port exits 1 before the proxy starts', async () => {
  for (const value of ['nope', '0', '65536', '1.5', '-1']) {
    const fakeCookie = cookieDouble({ succeed: true });
    const harness = createHarness({ env: registrationEnv(), alexaCookie: fakeCookie.cookie });
    const code = await run(['login', '--proxy-port', value], harness.deps);
    assert.equal(code, EXIT_ERROR, value);
    assert.match(harness.stderr.text(), /Proxy port must be an integer from 1 to 65535/);
    assert.equal(harness.stdout.text(), '');
    assert.deepEqual(fakeCookie.calls, []);
  }
});
