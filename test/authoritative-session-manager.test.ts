import assert from 'node:assert/strict';
import test from 'node:test';
import { createAuthoritativeSessionManager } from '../src/application/authentication/session-manager';
import type { ConfigurationSnapshot } from '../src/application/configuration/contract';
import { OperationError } from '../src/shared/errors';

const configuration: ConfigurationSnapshot = { revision: 'r1', configuration: {
  schemaVersion: 1, amazon: { region: 'amazon.com.br', language: 'pt-BR' },
  authentication: { timeoutSeconds: 30 },
  credentialStore: { read: { command: '/fixture', args: [], inheritEnv: [] }, write: { command: '/fixture', args: [], inheritEnv: [] } },
} };
const source = (value: string, revision = 'r1') => ({
  snapshot: { ...configuration, revision }, registration: { cookie: 'SYNTHETIC-' + value },
});
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(yes => { resolve = yes; });
  return { promise, resolve };
}
const tick = () => new Promise<void>(resolve => setImmediate(resolve));

void test('each acquisition rereads authority while matching generations share one initialization', async () => {
  let reads = 0, opens = 0, stops = 0;
  const manager = createAuthoritativeSessionManager({ async read() { reads++; return source('ONE'); } },
    async () => ({ id: ++opens }), () => { stops++; });
  const a = manager.acquire(), b = manager.acquire();
  assert.equal(await a, await b);
  assert.equal(reads, 2);
  assert.equal(opens, 1);
  manager.release(a);
  manager.release(b);
  const c = manager.acquire();
  assert.equal(await c, await a);
  assert.equal(reads, 3);
  manager.release(c);
  manager.shutdown();
  await tick();
  assert.equal(stops, 1);
});

void test('credential rotation opens a new session without stopping a leased old session', async () => {
  let current = source('ONE');
  const stopped: string[] = [];
  const manager = createAuthoritativeSessionManager({ async read() { return current; } },
    async value => value.registration.cookie, value => { stopped.push(value!); });
  const first = manager.acquire();
  assert.equal(await first, 'SYNTHETIC-ONE');
  current = source('TWO');
  const second = manager.acquire();
  assert.equal(await second, 'SYNTHETIC-TWO');
  assert.deepEqual(stopped, []);
  assert.ok(manager.knownSecrets().includes('SYNTHETIC-ONE'));
  manager.invalidate(first);
  manager.release(first);
  await tick();
  assert.deepEqual(stopped, ['SYNTHETIC-ONE']);
  assert.ok(!manager.knownSecrets().includes('SYNTHETIC-ONE'));
  const third = manager.acquire();
  assert.equal(await third, await second);
  manager.release(second);
  manager.release(third);
  manager.shutdown();
  await tick();
  assert.deepEqual(stopped, ['SYNTHETIC-ONE', 'SYNTHETIC-TWO']);
});

void test('late initialization cannot dispatch an operation with a superseded generation', async () => {
  let current = source('ONE');
  const slow = deferred<string>();
  const stopped: string[] = [];
  const manager = createAuthoritativeSessionManager({ async read() { return current; } },
    async value => value.registration.cookie === 'SYNTHETIC-ONE' ? slow.promise : 'NEW', value => { stopped.push(value); });
  const first = manager.acquire();
  await tick();
  current = source('TWO', 'r2');
  const second = manager.acquire();
  assert.equal(await second, 'NEW');
  slow.resolve('OLD');
  await assert.rejects(first, { code: 'CONFIGURATION_CONFLICT' });
  manager.release(first);
  await tick();
  assert.deepEqual(stopped, ['OLD']);
  manager.release(second);
  manager.shutdown();
});

void test('late authority read cannot replace a newer observed registration', async () => {
  const slow = deferred<ReturnType<typeof source>>();
  let reads = 0, opens = 0;
  const manager = createAuthoritativeSessionManager({ read() { return ++reads === 1 ? slow.promise : Promise.resolve(source('TWO')); } },
    async () => ++opens, () => undefined);
  const first = manager.acquire();
  const second = manager.acquire();
  assert.equal(await second, 1);
  slow.resolve(source('ONE'));
  await assert.rejects(first, { code: 'CONFIGURATION_CONFLICT' });
  assert.equal(opens, 1);
  manager.release(first);
  manager.release(second);
  manager.shutdown();
});

void test('missing credentials invalidate reuse and a later operation observes recovered storage', async () => {
  let missing = false, opened = 0;
  const manager = createAuthoritativeSessionManager({ async read() {
    if (missing) throw new OperationError('missing', 'CREDENTIAL_MISSING');
    return source('ONE');
  } }, async () => ++opened, () => undefined);
  const first = manager.acquire();
  assert.equal(await first, 1);
  manager.release(first);
  missing = true;
  const failure = manager.acquire();
  await assert.rejects(failure, { code: 'CREDENTIAL_MISSING' });
  manager.release(failure);
  missing = false;
  const second = manager.acquire();
  assert.equal(await second, 2);
  manager.release(second);
  manager.shutdown();
});
