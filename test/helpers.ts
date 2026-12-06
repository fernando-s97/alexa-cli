import fs from 'fs';
import http from 'http';
import https from 'https';
import path from 'path';
import os from 'node:os';
import type { RuntimeOptions } from '../src/bootstrap/runtime';
import type { Configuration, ConfigurationRepository, ConfigurationSnapshot } from '../src/application/configuration/contract';
import type { RegistrationRecord } from '../src/application/credentials/registration';
import type { CredentialStore } from '../src/application/credentials/store';
import { isKnownPermission, type AuthorizationPolicy } from '../src/security/authorization';
import { OperationError } from '../src/shared/errors';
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

export function registration(extra: Record<string, unknown> = {}): RegistrationRecord {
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
  // A session opens only with a discovered alexaApiUrl; tests replace this handler to vary discovery.
  handlers.set('getEndpoints', (_args, callback) => callback?.(null, { alexaApiUrl: 'https://api.amazonalexa.com' }));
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
  runtimeOptions: FixtureRuntimeOptions;
  setRegistration(value: RegistrationRecord | null | 'invalid'): void;
}

export function createHarness(options?: {
  env?: NodeJS.ProcessEnv;
  configuration?: Configuration | null;
  registration?: RegistrationRecord | null | 'invalid';
  alexaCookie?: AlexaCookieApi;
  fake?: FakeHandle;
}): Harness {
  const fake = options?.fake ?? createFake();
  const fixture = memoryRuntime(options?.configuration === undefined ? fixtureConfiguration() : options.configuration,
    options?.registration === undefined ? registration() : options.registration);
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
  const deps: Dependencies = {
    createAlexaRemote: () => fake.session,
    alexaCookie,
    env: options?.env ?? {},
    stdout: stdout.stream,
    stderr: stderr.stream,
  };
  fixtureByDependencies.set(deps, fixture.options);
  return {
    fake,
    stdout,
    stderr,
    cookieCalls,
    deps,
    runtimeOptions: fixture.options,
    setRegistration: fixture.setRegistration,
  };
}


export const fixturePolicy: AuthorizationPolicy = { allows: permission => isKnownPermission(permission) };

export type FixtureRuntimeOptions = Omit<RuntimeOptions, 'transport' | 'configPath'>;
const fixtureByDependencies = new WeakMap<Dependencies, FixtureRuntimeOptions>();

export function fixtureConfiguration(region = 'amazon.com.br', language = 'pt-BR'): Configuration {
  return { schemaVersion: 1, amazon: { region, language }, authentication: { timeoutSeconds: 30 },
    credentialStore: { read: { command: process.execPath, args: [], inheritEnv: [] },
      write: { command: process.execPath, args: [], inheritEnv: [] } } };
}

function memoryRuntime(configuration: Configuration | null, initial: RegistrationRecord | null | 'invalid') {
  let revision = 1;
  let snapshot: ConfigurationSnapshot | undefined = configuration ? { configuration, revision: String(revision) } : undefined;
  let value = initial;
  let locked = false;
  const repository: ConfigurationRepository = {
    location: path.join(os.tmpdir(), 'synthetic-config.json'),
    async read() { return snapshot; },
    async create(config) {
      if (locked || snapshot) throw new OperationError('conflict', 'CONFIGURATION_CONFLICT');
      return snapshot = { configuration: config, revision: String(++revision) };
    },
    async replace(expected, config) {
      if (locked || !snapshot || snapshot.revision !== expected) throw new OperationError('conflict', 'CONFIGURATION_CONFLICT');
      return snapshot = { configuration: config, revision: String(++revision) };
    },
    async withCurrent(expected, action) {
      if (locked || !snapshot || snapshot.revision !== expected) throw new OperationError('conflict', 'CONFIGURATION_CONFLICT');
      locked = true;
      try { return await action(snapshot); } finally { locked = false; }
    },
  };
  const store: CredentialStore = {
    async read() {
      if (value === 'invalid') throw new OperationError('Credential registration is invalid', 'CREDENTIAL_INVALID');
      return value ? { state: 'present', registration: value } : { state: 'missing' };
    },
    async write(registration) { value = registration; return { state: 'acknowledged' }; },
  };
  return { options: { repository, store: () => store, policy: fixturePolicy }, setRegistration(next: typeof value) { value = next; } };
}

export function fixtureOptions(deps: Dependencies): FixtureRuntimeOptions {
  const value = fixtureByDependencies.get(deps);
  if (!value) throw new Error('Missing test runtime fixture');
  return value;
}

export async function runFixture(argv: readonly string[], deps: Dependencies, policy?: AuthorizationPolicy): Promise<number> {
  const { run } = await import('../src/adapters/cli/run.js');
  return run(argv, deps, { ...fixtureOptions(deps), policy: policy ?? fixturePolicy });
}

/** Test-only compatible external command backend; no application credential file. */
export function provisionFixture(configured = true, seeded = true) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'alexa-v1-fixture-'));
  const location = path.join(directory, 'config.json');
  const storage = path.join(directory, 'synthetic-credential.json');
  const configuration = fixtureConfiguration();
  configuration.credentialStore = {
    read: { command: process.execPath, args: ['-e',
      "const fs=require('node:fs');try{process.stdout.write(fs.readFileSync(process.argv[1]));}catch(e){if(e.code!=='ENOENT')process.exitCode=1;}", storage], inheritEnv: [] },
    write: { command: process.execPath, args: ['-e',
      "const fs=require('node:fs');fs.writeFileSync(process.argv[1],fs.readFileSync(0),{mode:0o600});", storage], inheritEnv: [] },
  };
  if (configured) fs.writeFileSync(location, JSON.stringify(configuration), { mode: 0o600 });
  if (seeded) fs.writeFileSync(storage, JSON.stringify(registration()), { mode: 0o600 });
  return { location, storage, configuration, cleanup() { fs.rmSync(directory, { recursive: true, force: true }); } };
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
