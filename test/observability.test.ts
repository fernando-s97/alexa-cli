import assert from 'node:assert/strict';
import test from 'node:test';
import { Writable } from 'node:stream';
import { createObserver, parseLogLevel, type Observation, type SafeEvent } from '../src/shared/observability';
import { createStderrSink } from '../src/adapters/stdio/observability';
import { run } from '../src/adapters/cli/run';
import { createHarness, installNetworkGuard, REFRESH_SENTINEL } from './helpers';

installNetworkGuard();
const operations = new Set(['getDevices', 'getUsersMe']);
const events = (observations: Observation[]): SafeEvent[] => observations.filter((x): x is SafeEvent => x.kind === 'event');

void test('overlapping request observations use distinct safe correlation and bounded metrics', async () => {
  const records: Observation[] = [];
  const observer = createObserver('mcp', operations, 'debug', event => records.push(event));
  await Promise.all(['getDevices', 'getUsersMe', 'SYNTHETIC-PRIVATE-INPUT'].map(operation =>
    observer.run(operation, async () => {
      observer.event('operation', 'start', { attemptId: 'SYNTHETIC-PRIVATE-ID' });
      await observer.measure('credential_read', async () => { await new Promise(resolve => setImmediate(resolve)); });
      observer.event('operation', 'ok', { elapsedMs: 12 });
    })));
  observer.summary();
  observer.summary();
  const all = events(records);
  const ids = new Map(all.filter(e => e.stage === 'operation' && e.outcome === 'start').map(e => [e.operation, e.requestId]));
  assert.equal(ids.size, 3);
  assert.equal(new Set(ids.values()).size, 3);
  for (const event of all) assert.equal(event.requestId, ids.get(event.operation));
  assert.equal(records.filter(x => x.kind === 'metrics').length, 1);
  assert.doesNotMatch(JSON.stringify(records), /SYNTHETIC-PRIVATE/);
  const metrics = records.find(x => x.kind === 'metrics');
  assert.equal(metrics?.counts['operation:ok'], 3);
  assert.equal(metrics?.durationBucketsMs.length, 8);
});

void test('off and error levels, invalid launch options and sink failure do not change execution', async () => {
  assert.equal(parseLogLevel('DEBUG-SECRET'), 'off');
  assert.equal(parseLogLevel('debug'), 'debug');
  const records: Observation[] = [];
  const off = createObserver('cli', operations, 'off', x => records.push(x));
  await off.run('getDevices', () => off.measure('gateway', () => Promise.resolve(42)));
  off.summary();
  assert.equal(records.length, 0);
  const error = createObserver('cli', operations, 'error', x => records.push(x));
  error.event('startup', 'ok');
  error.event('gateway', 'error');
  error.summary();
  assert.equal(records.length, 1);
  const broken = createObserver('cli', operations, 'debug', () => { throw new Error('private sink detail'); });
  assert.equal(await broken.measure('gateway', () => Promise.resolve(42)), 42);
  const original = new Error('original failure');
  await assert.rejects(broken.measure('gateway', () => Promise.reject(original)), err => err === original);
});

void test('stderr backpressure bounds diagnostics without delaying application', async () => {
  const received: string[] = [];
  const callbacks: Array<(error?: Error | null) => void> = [];
  const stream = new Writable({ highWaterMark: 1, write(chunk: Buffer, _encoding, done) {
    received.push(chunk.toString('utf8')); callbacks.push(done);
  } });
  const observer = createObserver('cli', operations, 'debug', createStderrSink(stream, 'json'));
  for (let i = 0; i < 1000; i++) observer.event('gateway', 'ok');
  assert.equal(received.length, 1);
  callbacks.shift()?.();
  await new Promise(resolve => setImmediate(resolve));
  observer.event('gateway', 'ok');
  assert.equal(received.length, 2);
  callbacks.shift()?.();
  stream.destroy();
  await new Promise(resolve => setImmediate(resolve));
  observer.event('gateway', 'error');
  assert.equal(received.length, 2);
});

void test('CLI diagnostics are opt-in, JSON-safe and never mixed into result stdout', async () => {
  const h = createHarness({ env: { ALEXA_DIAGNOSTICS: 'debug' } });
  const code = await run(['getDevices'], h.deps, h.runtimeOptions);
  assert.equal(code, 0);
  assert.deepEqual(JSON.parse(h.stdout.text()), { method: 'getDevices' });
  const records = h.stderr.text().trim().split('\n').map(line => JSON.parse(line) as Observation);
  assert.ok(records.some(x => x.kind === 'event' && x.stage === 'credential_read'));
  assert.ok(records.some(x => x.kind === 'event' && x.stage === 'gateway'));
  assert.ok(records.some(x => x.kind === 'metrics'));
  assert.equal(h.stderr.text().includes(REFRESH_SENTINEL), false);
});
