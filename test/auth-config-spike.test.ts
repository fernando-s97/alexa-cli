import assert from 'node:assert/strict';
import test from 'node:test';
import { Command } from 'commander';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { z } from 'zod';

// Exploration only: exercise exact installed adapter libraries with a synthetic
// shared contract. This is not the production executor or Amazon authentication.
type FailureCode = 'CONFIGURATION_REQUIRED' | 'AUTHENTICATION_REQUIRED' | 'AUTHENTICATION_EXPIRED';
type Outcome = { ok: true; result: { devices: number } } | { ok: false; code: FailureCode };

function model() {
  let configured = false;
  let state: 'missing' | 'pending' | 'ready' | 'expired' = 'missing';
  let writes = 0;
  let effects = 0;
  return {
    setup() { configured = true; },
    startLogin() {
      if (!configured) throw new Error('CONFIGURATION_REQUIRED');
      state = 'pending';
      return { attemptId: 'fixture-attempt', url: 'http://127.0.0.1:4321/', state };
    },
    status() { return state; },
    cancel() { if (state === 'pending') state = 'missing'; },
    complete() {
      if (state !== 'pending') throw new Error('NO_PENDING_ATTEMPT');
      writes++;
      state = 'ready';
    },
    expire() { state = 'expired'; },
    counts() { return { writes, effects }; },
    execute(): Outcome {
      if (!configured) return { ok: false, code: 'CONFIGURATION_REQUIRED' };
      if (state === 'expired') return { ok: false, code: 'AUTHENTICATION_EXPIRED' };
      if (state !== 'ready') return { ok: false, code: 'AUTHENTICATION_REQUIRED' };
      effects++;
      return { ok: true, result: { devices: 2 } };
    },
  };
}

test('spike: pinned MCP SDK stable discovery, recoverable guard, explicit setup/login/status/cancel', async () => {
  const core = model();
  const server = new McpServer({ name: 'design-spike', version: '0' });
  const client = new Client({ name: 'baseline-consumer', version: '0' });
  const ok = (result: Record<string, unknown>) => ({
    content: [{ type: 'text' as const, text: JSON.stringify(result) }],
    structuredContent: { result },
  });
  server.registerTool('setup', {
    description: 'Configure the application before login.',
    inputSchema: { region: z.string().min(1) },
  }, () => { core.setup(); return ok({ configured: true }); });
  server.registerTool('login', { description: 'Start explicit login.' }, () => ok(core.startLogin()));
  server.registerTool('get_auth_status', { description: 'Read login state.' }, () => ok({ state: core.status() }));
  server.registerTool('cancel_login', { description: 'Cancel a pending login.' }, () => { core.cancel(); return ok({ state: core.status() }); });
  server.registerTool('getDevices', {
    description: 'List devices. Requires valid authentication.',
    inputSchema: {},
    // Structured errors must also satisfy the declared schema in the pinned SDK.
    // The shared outcome contract enforces exactly one branch; optional fields
    // are the portable object-schema representation for the SDK adapter.
    outputSchema: {
      result: z.object({ devices: z.number() }).optional(),
      error: z.object({
        code: z.enum(['CONFIGURATION_REQUIRED', 'AUTHENTICATION_REQUIRED', 'AUTHENTICATION_EXPIRED']),
        recovery: z.object({ operation: z.enum(['setup', 'login']), retrySafe: z.boolean() }),
      }).optional(),
    },
  }, () => {
    const result = core.execute();
    if (result.ok) return ok(result.result);
    const error = {
      code: result.code,
      recovery: { operation: result.code === 'CONFIGURATION_REQUIRED' ? 'setup' : 'login', retrySafe: true },
    };
    return { isError: true, content: [{ type: 'text' as const, text: JSON.stringify(error) }], structuredContent: { error } };
  });
  const [ct, st] = InMemoryTransport.createLinkedPair();
  await server.connect(st);
  await client.connect(ct);
  try {
    const list = async () => (await client.listTools()).tools.map(t => t.name).sort();
    const initial = await list();
    assert.deepEqual(initial, ['cancel_login', 'getDevices', 'get_auth_status', 'login', 'setup'].sort());
    const call = (name: string, args: Record<string, unknown> = {}) => client.callTool({ name, arguments: args });
    const missing = await call('getDevices');
    assert.equal(missing.isError, true);
    assert.deepEqual(missing.structuredContent, { error: { code: 'CONFIGURATION_REQUIRED', recovery: { operation: 'setup', retrySafe: true } } });
    assert.equal((await call('setup', {})).isError, true);
    assert.equal((await call('setup', { region: 'amazon.com.br' })).isError, undefined);
    assert.equal((await call('getDevices')).isError, true);
    assert.deepEqual((await call('login')).structuredContent, { result: { attemptId: 'fixture-attempt', url: 'http://127.0.0.1:4321/', state: 'pending' } });
    assert.deepEqual((await call('get_auth_status')).structuredContent, { result: { state: 'pending' } });
    assert.equal((await call('getDevices')).isError, true);
    await call('cancel_login');
    assert.deepEqual(core.counts(), { writes: 0, effects: 0 });
    await call('login');
    core.complete(); // simulated successful external browser + storage callback
    assert.deepEqual((await call('getDevices')).structuredContent, { result: { devices: 2 } });
    core.expire();
    const expired = await call('getDevices');
    assert.equal(expired.isError, true);
    assert.deepEqual(expired.structuredContent, { error: { code: 'AUTHENTICATION_EXPIRED', recovery: { operation: 'login', retrySafe: true } } });
    assert.deepEqual(core.counts(), { writes: 1, effects: 1 });
    assert.deepEqual(await list(), initial);
  } finally {
    await client.close();
    await server.close();
  }
});

test('spike: pinned Commander supports stable help and explicit setup/login with deterministic guard', async () => {
  const core = model();
  const invoke = async (argv: string[]) => {
    let output = '';
    let code = 0;
    const p = new Command().name('alexa-spike').exitOverride().configureOutput({ writeOut: str => { output += str; }, writeErr: str => { output += str; } });
    p.command('setup').requiredOption('--region <region>').action(() => { core.setup(); });
    p.command('login').action(() => { core.startLogin(); core.complete(); });
    p.command('getDevices').action(() => {
      const result = core.execute();
      if (result.ok) output += JSON.stringify(result.result);
      else { code = result.code === 'CONFIGURATION_REQUIRED' ? 1 : 2; output += result.code; }
    });
    try { await p.parseAsync(argv, { from: 'user' }); }
    catch (err) {
      if (!(err instanceof Error) || !('code' in err) || err.code !== 'commander.helpDisplayed') throw err;
    }
    return { code, output };
  };
  const before = await invoke(['--help']);
  assert.match(before.output, /getDevices/);
  assert.match(before.output, /login/);
  assert.equal((await invoke(['getDevices'])).code, 1);
  await invoke(['setup', '--region', 'amazon.com.br']);
  assert.equal((await invoke(['getDevices'])).code, 2);
  await invoke(['login']);
  assert.deepEqual(await invoke(['getDevices']), { code: 0, output: '{"devices":2}' });
  core.expire();
  assert.equal((await invoke(['getDevices'])).code, 2);
  assert.deepEqual(await invoke(['--help']), before);
  assert.deepEqual(core.counts(), { writes: 1, effects: 1 });
});
