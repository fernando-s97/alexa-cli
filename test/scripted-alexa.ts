import type { AlexaSession } from '../src/infrastructure/alexa/types';
import { REFRESH_SENTINEL } from './helpers';

const DELAYS: Record<string, number> = {
  getDevices: 300,
  getUsersMe: 50,
};

/** Test double for stdio tests. Not used by the shipped CLI. */
export function createScriptedAlexa(): AlexaSession {
  const target: Record<string, unknown> = {
    _options: {},
    baseUrl: '',
    lastAuthCheck: null,
    setCookie(value: unknown) {
      const cookie = cookieString(value);
      if (!cookie) return;
      target.cookie = cookie;
      const match = /csrf=([^;]+)/.exec(cookie);
      target.csrf = match?.[1];
    },
    getEndpoints(callback: (err: null, body: unknown) => void) {
      console.log('SETUP-LOG');
      console.info('SETUP-INFO');
      process.stdout.write('SETUP-DIRECT\n');
      process.stderr.write('SPLIT-SECRET:' + REFRESH_SENTINEL.slice(0, 12));
      process.stderr.write(REFRESH_SENTINEL.slice(12) + '\n');
      console.warn('SETUP-WARN');
      callback(null, { websiteApiUrl: 'https://alexa.amazon.com.br', alexaApiUrl: 'https://api.amazonalexa.com' });
    },
    prepare(callback: () => void) {
      console.log('PREPARE-LOG');
      callback();
    },
  };
  return new Proxy(target, {
    get(current, prop, receiver) {
      if (typeof prop !== 'string' || prop === 'then') return Reflect.get(current, prop, receiver);
      if (Object.prototype.hasOwnProperty.call(current, prop)) return Reflect.get(current, prop, receiver);
      return (...args: unknown[]) => {
        const callback = [...args].reverse().find((arg) => typeof arg === 'function') as
          | ((err: null, body: unknown) => void)
          | undefined;
        const finish = (): void => {
          console.log(`CALL-${prop}`);
          process.stdout.write(`STDOUT-${prop}\n`);
          if (prop === 'checkAuthentication' && callback) {
            (callback as (...values: unknown[]) => void)(true, null);
          } else if (callback) callback(null, { method: prop });
        };
        const delay = DELAYS[prop] ?? 0;
        if (delay > 0) setTimeout(finish, delay);
        else finish();
      };
    },
    set(current, prop, value) {
      if (typeof prop === 'string') current[prop] = value;
      return true;
    },
  }) as unknown as AlexaSession;
}

function cookieString(value: unknown): string | undefined {
  if (typeof value === 'string') return value;
  if (value && typeof value === 'object' && 'localCookie' in value) {
    const local = (value as { localCookie?: unknown }).localCookie;
    if (typeof local === 'string') return local;
  }
  return undefined;
}
