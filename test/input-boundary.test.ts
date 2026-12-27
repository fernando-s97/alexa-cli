import assert from 'node:assert/strict';
import test from 'node:test';
import { isBoundedInput } from '../src/security/input-boundary';
import { createApplicationRuntime } from '../src/bootstrap/runtime';
import { createHarness, installNetworkGuard } from './helpers';
installNetworkGuard();

void test('shared input boundary rejects oversized, deep, cyclic and accessor values without evaluating getters', () => {
  assert.equal(isBoundedInput({ query: 'normal', values: [1, true, null] }), true);
  let deep: unknown = 'leaf';
  for (let i = 0; i < 40; i++) deep = { nested: deep };
  const cyclic: Record<string, unknown> = {};
  cyclic.self = cyclic;
  let called = false;
  const accessor = { get unsafe() { called = true; return 'unsafe'; } };
  for (const value of [deep, cyclic, accessor, { body: 'x'.repeat(1024 * 1024 + 1) }, Array(21000).fill(0),
    { nested: { ['__proto__']: 'unexpected' } }, { number: Infinity }, [NaN]]) {
    assert.equal(isBoundedInput(value), false);
  }
  assert.equal(called, false);
});

void test('the input bound counts shared values once per occurrence and rejects back edges', () => {
  const small = { text: 'shared' };
  assert.equal(isBoundedInput({ first: small, second: [small] }), true);
  const large = { text: 'x'.repeat(512 * 1024) };
  assert.equal(isBoundedInput({ first: large, second: [large] }), false);
  const cycle: unknown[] = [];
  cycle.push({ parent: cycle });
  assert.equal(isBoundedInput({ first: small, second: cycle }), false);
});

void test('oversized operation inputs are rejected before credential or provider effects on either transport', async () => {
  for (const transport of ['cli','mcp'] as const) {
    const h = createHarness();
    let reads = 0;
    const runtime = createApplicationRuntime(h.deps, { ...h.runtimeOptions, transport, store: config => {
      reads++;
      return h.runtimeOptions.store!(config);
    } });
    try {
      const result = await runtime.execute('getDevices', { ignored: 'x'.repeat(1024 * 1024 + 1) });
      assert.equal(result.ok, false);
      if (!result.ok) assert.equal(result.code, 'INVALID_INPUT');
      assert.equal(reads, 0);
      assert.deepEqual(h.fake.calls, []);
    } finally { await runtime.shutdown(); }
  }
});
