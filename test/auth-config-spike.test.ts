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

void test('spike: pinned MCP SDK stable discovery, recoverable guard, explicit setup/login/status/cancel', async () => {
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
    // Keep the success schema strict; errors use MCP text content only.
    outputSchema: { result: z.object({ devices: z.number() }) },
  }, () => {
    const result = core.execute();
    if (result.ok) return ok(result.result);
    const error = {
      code: result.code,
      message: result.code === 'CONFIGURATION_REQUIRED' ? 'Configure the application with setup.' : 'Connect the Amazon account with login before retrying.',
      recovery: { operation: result.code === 'CONFIGURATION_REQUIRED' ? 'setup' : 'login', retrySafe: true },
    };
    return { isError: true, content: [{ type: 'text' as const, text: JSON.stringify({ error }) }] };
  });
  const [ct, st] = InMemoryTransport.createLinkedPair();
  await server.connect(st);
  await client.connect(ct);
  try {
    const list = async () => (await client.listTools()).tools.map(t => t.name).sort();
    const initial = await list();
    assert.deepEqual(initial, ['cancel_login', 'getDevices', 'get_auth_status', 'login', 'setup'].sort());
    const call = (name: string, args: Record<string, unknown> = {}) => client.callTool({ name, arguments: args });
    const devicesTool = (await client.listTools()).tools.find(tool => tool.name === 'getDevices');
    assert.ok(devicesTool?.outputSchema);
    assert.deepEqual(devicesTool.outputSchema.required, ['result']);
    const assertFailure = (result: Awaited<ReturnType<typeof call>>, code: FailureCode, operation: 'setup' | 'login') => {
      assert.equal(result.isError, true);
      assert.equal(result.structuredContent, undefined);
      const content = result.content;
      assert.ok(Array.isArray(content));
      const block = content[0];
      assert.ok(block?.type === 'text' && typeof block.text === 'string');
      assert.deepEqual(JSON.parse(block.text), {
        error: {
          code,
          message: code === 'CONFIGURATION_REQUIRED' ? 'Configure the application with setup.' : 'Connect the Amazon account with login before retrying.',
          recovery: { operation, retrySafe: true },
        },
      });
    };
    assertFailure(await call('getDevices'), 'CONFIGURATION_REQUIRED', 'setup');
    assert.equal((await call('setup', {})).isError, true);
    assert.equal((await call('setup', { region: 'amazon.com.br' })).isError, undefined);
    assertFailure(await call('getDevices'), 'AUTHENTICATION_REQUIRED', 'login');
    assert.deepEqual((await call('login')).structuredContent, { result: { attemptId: 'fixture-attempt', url: 'http://127.0.0.1:4321/', state: 'pending' } });
    assert.deepEqual((await call('get_auth_status')).structuredContent, { result: { state: 'pending' } });
    assertFailure(await call('getDevices'), 'AUTHENTICATION_REQUIRED', 'login');
    await call('cancel_login');
    assert.deepEqual(core.counts(), { writes: 0, effects: 0 });
    await call('login');
    core.complete(); // simulated successful external browser + storage callback
    const success = await call('getDevices');
    assert.notEqual(success.isError, true);
    assert.deepEqual(success.structuredContent, { result: { devices: 2 } });
    core.expire();
    assertFailure(await call('getDevices'), 'AUTHENTICATION_EXPIRED', 'login');
    assert.deepEqual(core.counts(), { writes: 1, effects: 1 });
    assert.deepEqual(await list(), initial);
  } finally {
    await client.close();
    await server.close();
  }
});

void test('spike: pinned Commander supports stable help and explicit setup/login with deterministic guard', async () => {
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
