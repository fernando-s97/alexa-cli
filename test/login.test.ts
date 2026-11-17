import assert from 'node:assert/strict';
import test from 'node:test';
import { EXIT_ERROR, EXIT_OK } from '../src/errors';
import { PROXY_BIND } from '../src/login';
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
