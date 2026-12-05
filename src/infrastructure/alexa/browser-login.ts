import { hostname } from 'node:os';
import { deviceNameInput } from '../../application/authentication/device-name';
import type { BrowserAttempt, BrowserLogin } from '../../application/authentication/service';
import type { Configuration } from '../../application/configuration/contract';
import { OperationError } from '../../shared/errors';
import type { AlexaCookieApi } from './types';

const PROXY_BIND = '127.0.0.1';
const failed = () => new OperationError('Alexa browser login failed', 'UPSTREAM_ERROR');
// The pinned upstream reports this before any announcement when its proxy cannot listen; it then holds no proxy.
const PROXY_NOT_STARTED = /^Proxy(?: Server)? could not be initialized\b/;

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}

function stopProxy(cookie: AlexaCookieApi): Promise<void> {
  return new Promise((resolve, reject) => {
    let settled = false;
    const finish = (error?: unknown) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (error) reject(failed()); else resolve();
    };
    const timer = setTimeout(() => finish(failed()), 5000);
    try { cookie.stopProxyServer(finish); } catch { finish(failed()); }
  });
}

/** Adapts the pinned upstream double callback to a cancellable browser attempt. */
export class AlexaBrowserLogin implements BrowserLogin {
  private active = false;
  constructor(private readonly cookie: AlexaCookieApi, private readonly machineName = hostname) {}

  private defaultDeviceName(): string {
    try {
      // Send a short machine name, not a DNS suffix.
      const candidate = deviceNameInput.safeParse(this.machineName().split('.')[0]);
      if (candidate.success) return candidate.data;
    } catch { /* Hostname lookup can fail; keep login available. */ }
    return 'alexa-cli';
  }

  begin(configuration: Configuration, signal: AbortSignal, deviceName?: string): BrowserAttempt {
    signal.throwIfAborted();
    if (this.active) throw new OperationError('Login is already in progress', 'LOGIN_IN_PROGRESS');
    this.active = true;
    const ready = deferred<string>();
    const result = deferred<unknown>();
    // Either promise can fail before the caller reads it.
    void ready.promise.catch(() => undefined);
    void result.promise.catch(() => undefined);
    let announced = false, settled = false, closed = false, nothingToStop = false;
    let closing: Promise<void> | undefined;

    const fail = (error: unknown) => {
      if (settled) return;
      settled = true;
      ready.reject(error);
      result.reject(error);
    };
    const abort = () => fail(new OperationError('Login attempt ended', 'LOGIN_CANCELLED'));
    const close = () => {
      if (closing) return closing;
      closed = true;
      signal.removeEventListener('abort', abort);
      fail(new OperationError('Login attempt closed', 'LOGIN_CANCELLED'));
      // Without a proxy the pinned upstream would never confirm a stop, so there is nothing to wait for.
      closing = (nothingToStop ? Promise.resolve() : stopProxy(this.cookie)).then(() => { this.active = false; });
      // An unconfirmed stop retains exclusive ownership; never start another proxy.
      return closing;
    };
    signal.addEventListener('abort', abort, { once: true });

    try {
      const { amazon, authentication } = configuration;
      this.cookie.generateAlexaCookie(undefined, undefined, {
        amazonPage: amazon.region, acceptLanguage: amazon.language,
        amazonPageProxyLanguage: amazon.language.replace(/-/g, '_'),
        proxyOnly: true, setupProxy: true, proxyOwnIp: PROXY_BIND, proxyListenBind: PROXY_BIND,
        proxyPort: authentication.proxyPort ?? 0, proxyLogLevel: 'silent', deviceAppName: deviceName ?? this.defaultDeviceName(),
      }, (error, value) => {
        if (settled || closed || signal.aborted) return;
        if (error && /Please open http:\/\//.test(error.message)) {
          if (announced) return;
          const match = /Please open (http:\/\/127\.0\.0\.1:\d{1,5}\/?)(?=\s|$)/.exec(error.message);
          if (!match) { fail(failed()); return; }
          try {
            const port = Number(/:(\d{1,5})\/?$/.exec(match[1])?.[1]);
            if (!Number.isInteger(port) || port < 1 || port > 65535) { fail(failed()); return; }
            announced = true;
            ready.resolve('http://' + PROXY_BIND + ':' + port + '/');
          } catch { fail(failed()); }
          return;
        }
        if (error && !announced && PROXY_NOT_STARTED.test(error.message)) nothingToStop = true;
        if (error || !announced) { fail(failed()); return; }
        // Success may still carry no usable registration: without an authorization code the pinned upstream
        // reports its login cookie string. The service classifies the value without exposing it.
        settled = true;
        result.resolve(value);
      });
    } catch { fail(failed()); }
    return { ready: ready.promise, registration: result.promise, close };
  }
}
