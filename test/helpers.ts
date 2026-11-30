import fs from 'fs';
import http from 'http';
import https from 'https';
import path from 'path';
import type { AlexaCookieApi, AlexaSession, Dependencies } from '../src/infrastructure/alexa/types';

export const ROOT = path.resolve(__dirname, '../..');

export const REFRESH_SENTINEL = 'refresh-token-sentinel-do-not-leak';
export const COOKIE_SENTINEL = 'local-cookie-sentinel-do-not-leak';
export const CSRF_SENTINEL = 'csrf-sentinel-do-not-leak';
export const PRIVATE_KEY_SENTINEL = 'private-key-sentinel-do-not-leak';

export function installNetworkGuard(): () => void {
  const originals = {
    httpsRequest: https.request,
    httpsGet: https.get,
    httpRequest: http.request,
    httpGet: http.get,
  };
  const fail = (): never => {
    throw new Error('tests must not use the network');
  };
  https.request = fail as typeof https.request;
  https.get = fail as typeof https.get;
  http.request = fail as typeof http.request;
  http.get = fail as typeof http.get;
  return () => {
    https.request = originals.httpsRequest;
    https.get = originals.httpsGet;
    http.request = originals.httpRequest;
    http.get = originals.httpGet;
  };
}

export function registration(extra: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    localCookie: `session=${COOKIE_SENTINEL}; csrf=${CSRF_SENTINEL}`,
    csrf: CSRF_SENTINEL,
    refreshToken: REFRESH_SENTINEL,
    macDms: {
      device_private_key: PRIVATE_KEY_SENTINEL,
      adp_token: 'adp-token-sentinel-do-not-leak',
    },
    amazonPage: 'amazon.com.br',
    deviceSerial: 'device-serial',
    ...extra,
  };
}

export function registrationEnv(extra: Record<string, unknown> = {}): NodeJS.ProcessEnv {
  return { ALEXA_REGISTRATION: JSON.stringify(registration(extra)) };
}

export function capture(): { stream: NodeJS.WritableStream; text: () => string } {
  let data = '';
  const stream = {
    write(chunk: string | Buffer): boolean {
      data += typeof chunk === 'string' ? chunk : chunk.toString('utf8');
      return true;
    },
  };
  return { stream: stream as NodeJS.WritableStream, text: () => data };
}

export interface RecordedCall {
  name: string;
  args: unknown[];
}

export interface FakeHandle {
  session: AlexaSession;
  calls: RecordedCall[];
  handlers: Map<string, (args: unknown[], callback?: (...values: unknown[]) => void) => unknown>;
}

export function createFake(): FakeHandle {
  const calls: RecordedCall[] = [];
  const handlers: FakeHandle['handlers'] = new Map();
  const target: Record<string, unknown> = {
    _options: {},
    baseUrl: '',
    lastAuthCheck: null,
    setCookie(value: unknown) {
      calls.push({ name: 'setCookie', args: [value] });
      const cookie = cookieString(value);
      if (cookie) {
        target.cookie = cookie;
        const match = /csrf=([^;]+)/.exec(cookie);
        target.csrf = match?.[1];
      }
    },
    initDeviceState(callback: (err?: Error | null) => void) {
      calls.push({ name: 'initDeviceState', args: [] });
      callback();
    },
  };

  const session = new Proxy(target, {
    get(current, prop, receiver) {
      if (typeof prop !== 'string') return Reflect.get(current, prop, receiver);
      if (prop === 'then') return undefined;
      if (Object.prototype.hasOwnProperty.call(current, prop)) return Reflect.get(current, prop, receiver);
      return (...args: unknown[]) => {
        calls.push({ name: prop, args });
        const callback = [...args].reverse().find((arg) => typeof arg === 'function') as
          | ((...values: unknown[]) => void)
          | undefined;
        const handler = handlers.get(prop);
        if (handler) return handler(args, callback);
        if (prop === 'checkAuthentication') {
          callback?.(true, null);
          return undefined;
        }
        if (callback) {
          callback(null, { method: prop });
          return undefined;
        }
        return { method: prop };
      };
    },
    set(current, prop, value) {
      if (typeof prop !== 'string') return Reflect.set(current, prop, value);
      if (
        (prop === 'refreshCookie' || prop === 'generateCookie' || prop === 'init') &&
        typeof value === 'function'
      ) {
        current[prop] = (...args: unknown[]) => {
          calls.push({ name: String(prop), args });
          return (value as (...inner: unknown[]) => unknown)(...args);
        };
        return true;
      }
      current[prop] = value;
      return true;
    },
  });

  return { session: session as unknown as AlexaSession, calls, handlers };
}

function cookieString(value: unknown): string | undefined {
  if (typeof value === 'string') return value;
  if (value && typeof value === 'object' && 'localCookie' in value) {
    const local = (value as { localCookie?: unknown }).localCookie;
    if (typeof local === 'string') return local;
  }
  return undefined;
}

export interface Harness {
  deps: Dependencies;
  stdout: ReturnType<typeof capture>;
  stderr: ReturnType<typeof capture>;
  fake: FakeHandle;
  cookieCalls: RecordedCall[];
}

export function createHarness(options?: {
  env?: NodeJS.ProcessEnv;
  stdoutIsTTY?: boolean;
  alexaCookie?: AlexaCookieApi;
  fake?: FakeHandle;
}): Harness {
  const fake = options?.fake ?? createFake();
  const stdout = capture();
  const stderr = capture();
  const cookieCalls: RecordedCall[] = [];
  const alexaCookie: AlexaCookieApi = options?.alexaCookie ?? {
    generateAlexaCookie: () => {
      cookieCalls.push({ name: 'generateAlexaCookie', args: [] });
    },
    stopProxyServer: (callback) => {
      cookieCalls.push({ name: 'stopProxyServer', args: [] });
      callback?.();
    },
    refreshAlexaCookie: () => {
      cookieCalls.push({ name: 'refreshAlexaCookie', args: [] });
    },
  };
  return {
    fake,
    stdout,
    stderr,
    cookieCalls,
    deps: {
      createAlexaRemote: () => fake.session,
      alexaCookie,
      env: options?.env ?? registrationEnv(),
      stdout: stdout.stream,
      stderr: stderr.stream,
      stdoutIsTTY: options?.stdoutIsTTY ?? false,
      processStdout: capture().stream,
    },
  };
}

const WRITE_METHODS = [
  'writeFile',
  'writeFileSync',
  'appendFile',
  'appendFileSync',
  'createWriteStream',
  'copyFile',
  'copyFileSync',
  'rename',
  'renameSync',
  'truncate',
  'truncateSync',
] as const;

export async function trackWrites<T>(fn: () => Promise<T>): Promise<{ result: T; writes: string[] }> {
  const writes: string[] = [];
  const originals = new Map<string, unknown>();
  const note = (name: string, target: unknown): void => {
    writes.push(`${name}:${String(target)}`);
  };
  for (const name of WRITE_METHODS) {
    const current = fs[name] as (...args: unknown[]) => unknown;
    originals.set(name, current);
    (fs as unknown as Record<string, unknown>)[name] = (...args: unknown[]) => {
      note(name, args[0]);
      return current(...args);
    };
  }
  const promises = fs.promises;
  const promiseNames = ['writeFile', 'appendFile', 'copyFile', 'rename'] as const;
  const promiseOriginals = new Map<string, unknown>();
  for (const name of promiseNames) {
    const current = promises[name] as (...args: unknown[]) => unknown;
    promiseOriginals.set(name, current);
    (promises as unknown as Record<string, unknown>)[name] = (...args: unknown[]) => {
      note(`promises.${name}`, args[0]);
      return current(...args);
    };
  }
  try {
    const result = await fn();
    return { result, writes };
  } finally {
    for (const [name, original] of originals) {
      (fs as unknown as Record<string, unknown>)[name] = original;
    }
    for (const [name, original] of promiseOriginals) {
      (promises as unknown as Record<string, unknown>)[name] = original;
    }
  }
}
