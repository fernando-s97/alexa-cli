import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { ErrorCode, McpError } from '@modelcontextprotocol/sdk/types.js';
import test from 'node:test';
import { z } from 'zod';
import { COMMANDS } from '../src/application/operations/catalog';
import { OPERATIONS } from '../src/application/administration/operations';
import type { AuthorizationPolicy } from '../src/security/authorization';
import { createMcpServer } from '../src/adapters/mcp/server';
import { createApplicationRuntime } from '../src/bootstrap/runtime';
import type { Dependencies } from '../src/infrastructure/alexa/types';
import { REFRESH_SENTINEL, ROOT, createHarness, installNetworkGuard, fixtureOptions, type FixtureRuntimeOptions } from './helpers';

installNetworkGuard();

void test('MCP tools match the CLI commands and reject invalid parameters', async () => {
  const harness = createHarness();
  const { client, close } = await connect(harness.deps);
  try {
    const listed = await client.listTools();
    const names = listed.tools.map((tool) => tool.name).sort();
    assert.deepEqual(names, OPERATIONS.map((command) => command.name).sort());
    const tools = new Map(listed.tools.map(tool => [tool.name, tool]));
    for (const operation of OPERATIONS) {
      const tool = tools.get(operation.name);
      assert.deepEqual(tool?.inputSchema,
        z.toJSONSchema(operation.input, { target: 'draft-7', io: 'input' }), operation.name);
      assert.deepEqual(tool?.outputSchema,
        z.toJSONSchema(z.object({ result: operation.output }), { target: 'draft-7', io: 'output' }), operation.name);
      assert.deepEqual(tool?.execution, { taskSupport: 'forbidden' });
    }
    assert.equal(names.includes('login'), true);
    const media = listed.tools.find((tool) => tool.name === 'getMedia');
    const schema = media?.inputSchema as {
      required?: string[];
      properties?: Record<string, { type?: string; anyOf?: { type?: string }[] }>;
    };
    assert.deepEqual(schema.required, ['serialOrName']);
    assert.equal(
      schema.properties?.serialOrName?.anyOf?.some((entry) => entry.type === 'string'),
      true,
    );
    const volume = listed.tools.find((tool) => tool.name === 'setDeviceNotificationVolume');
    const volumeSchema = volume?.inputSchema as {
      required?: string[];
      properties?: Record<string, { type?: string }>;
    };
    assert.ok(volumeSchema.required?.includes('volumeLevel'));
    assert.equal(volumeSchema.properties?.volumeLevel?.type, 'number');

    const invalid = await client.callTool({ name: 'getMedia', arguments: {} });
    assert.equal(invalid.isError, true);
    assert.deepEqual(JSON.parse(textOf(invalid)), { error: { code: 'INVALID_INPUT', message: 'Invalid operation input' } });
    assert.equal(invalid.structuredContent, undefined);
    await assert.rejects(client.callTool({ name: 'unknown-SYNTHETIC-FIELD' }), error =>
      error instanceof McpError && error.code === ErrorCode.InvalidParams && !error.message.includes('SYNTHETIC-FIELD'));
    assert.equal(harness.fake.calls.some((call) => call.name === 'getMedia'), false);
    assert.equal(harness.fake.calls.some((call) => call.name === 'getEndpoints'), false);
  } finally {
    await close();
  }
});

void test('unexpected server errors do not forward exception messages or invalid output', async () => {
  const harness = createHarness();
  const runtime = createApplicationRuntime(harness.deps, { ...harness.runtimeOptions, transport: 'mcp' });
  const server = createMcpServer(harness.deps, {}, {
    ...runtime,
    async execute(name) {
      if (name === 'setup') throw new Error('SYNTHETIC_PRIVATE_EXCEPTION');
      return { ok: true, json: 'SYNTHETIC_INVALID_JSON' };
    },
  });
  const client = new Client({ name: 'internal-error-fixture', version: '1' });
  const [a, b] = InMemoryTransport.createLinkedPair();
  try {
    await server.connect(b);
    await client.connect(a);
    for (const name of ['setup', 'get_config_status']) {
      await assert.rejects(client.callTool({ name }), error =>
        error instanceof McpError && error.code === ErrorCode.InternalError && !error.message.includes('SYNTHETIC'));
    }
  } finally { await client.close(); await server.close(); }
});

void test('the MCP server builds the session once and reuses it', async () => {
  const harness = createHarness();
  let created = 0;
  const deps: Dependencies = {
    ...harness.deps,
    createAlexaRemote: () => {
      created += 1;
      return harness.fake.session;
    },
  };
  const { client, close } = await connect(deps, undefined, harness.runtimeOptions);
  try {
    const first = await client.callTool({ name: 'getDevices', arguments: {} });
    const second = await client.callTool({ name: 'getUsersMe', arguments: {} });
    assert.equal(first.isError, undefined);
    assert.equal(second.isError, undefined);
    assert.equal(created, 1);
    assert.equal(harness.fake.calls.filter((call) => call.name === 'getEndpoints').length, 1);
    assert.equal(harness.fake.calls.filter((call) => call.name === 'prepare').length, 1);
    assert.equal(harness.fake.session._options.logger, undefined);
  } finally {
    await close();
  }
});

void test('an expired registration returns a login error and the server stays up', async () => {
  const harness = createHarness();
  harness.fake.handlers.set('getEndpoints', (_args, callback) => {
    callback?.(new Error('401 Unauthorized'));
  });
  const { client, close } = await connect(harness.deps);
  try {
    const first = await client.callTool({ name: 'getDevices', arguments: {} });
    const second = await client.callTool({ name: 'getUsersMe', arguments: {} });
    assert.equal(first.isError, true);
    assert.equal(second.isError, true);
    assert.match(textOf(first), /Authentication expired or invalid/);
    assert.equal(first.structuredContent, undefined);
    assert.equal(textOf(first).includes(REFRESH_SENTINEL), false);
    assert.equal(textOf(second).includes(REFRESH_SENTINEL), false);
  } finally {
    await close();
  }
});

void test('overlapping stdio tool calls keep every response on stdout', async () => {
  const { spawn } = await import('child_process');
  const path = await import('path');
  const { ROOT, provisionFixture } = await import('./helpers.js');
  const fixture = provisionFixture();
  const child = spawn(
    process.execPath,
    ['-r', path.join(ROOT, 'dist/test/fake-alexa-preload.js'), path.join(ROOT, 'bin/alexa-cli.js'), '--mcp', '--config', fixture.location],
    {
      env: {
        ...process.env,
        ALEXA_DIAGNOSTICS: 'debug',
        ALEXA_PERMISSIONS: 'devices:read,account:read',
      },
    },
  );
  let stdout = '';
  let stderr = '';
  child.stdout.setEncoding('utf8');
  child.stderr.setEncoding('utf8');
  child.stdout.on('data', (chunk: string) => {
    stdout += chunk;
  });
  child.stderr.on('data', (chunk: string) => {
    stderr += chunk;
  });
  const send = (message: unknown): void => {
    child.stdin.write(`${JSON.stringify(message)}\n`);
  };
  const waitFor = async (id: number): Promise<void> => {
    const started = Date.now();
    while (!messages(stdout).some((message) => message.id === id)) {
      if (Date.now() - started > 30000) {
        throw new Error(`timed out waiting for response ${id}\nstdout=${stdout}\nstderr=${stderr}`);
      }
      await new Promise((resolve) => setTimeout(resolve, 15));
    }
  };

  try {
    send({
      jsonrpc: '2.0',
      id: 1,
      method: 'initialize',
      params: {
        protocolVersion: '2025-11-25',
        capabilities: {},
        clientInfo: { name: 'stdio-test', version: '0' },
      },
    });
    await waitFor(1);
    send({ jsonrpc: '2.0', method: 'notifications/initialized' });

    send({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'getDevices', arguments: {} } });
    send({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'getUsersMe', arguments: {} } });
    await waitFor(2);
    await waitFor(3);

    send({ jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name: 'getCards', arguments: {} } });
    await waitFor(4);

    send({ jsonrpc: '2.0', id: 5, method: 'tools/call', params: { name: 'getUsersMe', arguments: {} } });
    send({ jsonrpc: '2.0', id: 6, method: 'tools/call', params: { name: 'getDevices', arguments: {} } });
    await waitFor(5);
    await waitFor(6);

    send({ jsonrpc: '2.0', id: 7, method: 'tools/list' });
    await waitFor(7);

    for (const id of [1, 2, 3, 4, 5, 6, 7]) {
      assert.equal(messages(stdout).some((message) => message.id === id), true, `missing stdout response ${id}`);
    }
    for (const marker of ['SETUP-LOG', 'SETUP-INFO', 'SETUP-DIRECT', 'PREPARE-LOG', 'CALL-getDevices', 'STDOUT-getDevices', 'CALL-getUsersMe', 'STDOUT-getUsersMe']) {
      assert.equal(stdout.includes(marker), false, marker);
      assert.equal(stderr.includes(marker), false, marker);
    }
    assert.doesNotMatch(stderr, /SPLIT-SECRET/);
    assert.doesNotMatch(stderr, /SETUP-WARN/);
    assert.equal(stdout.includes(REFRESH_SENTINEL), false);
    assert.equal(stderr.includes(REFRESH_SENTINEL), false);
    const diagnostics = stderr.trim().split('\n').filter(Boolean).map(line => JSON.parse(line) as { kind?: string; stage?: string; requestId?: string; operation?: string });
    assert.ok(diagnostics.some(event => event.kind === 'event' && event.stage === 'credential_read'));
    const starts = diagnostics.filter(event => event.stage === 'operation' && event.requestId);
    assert.ok(new Set(starts.map(event => event.requestId)).size >= 5);
    assert.ok(starts.some(event => event.operation === 'getDevices'));
    assert.ok(starts.some(event => event.operation === 'getUsersMe'));
  } finally {
    if (child.exitCode === null && child.signalCode === null) {
      const exited = new Promise<void>(resolve => child.once('exit', () => resolve()));
      child.kill();
      await exited;
    }
    fixture.cleanup();
  }
});

async function connect(deps: Dependencies, policy?: AuthorizationPolicy, options?: FixtureRuntimeOptions): Promise<{ client: Client; close: () => Promise<void> }> {
  const resolved = options ?? fixtureOptions(deps);
  const server = createMcpServer(deps, { ...resolved, policy: policy ?? resolved.policy });
  const client = new Client({ name: 'alexa-cli-test', version: '0.0.0' });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await server.connect(serverTransport);
  await client.connect(clientTransport);
  return {
    client,
    close: async () => {
      await client.close();
      await server.close();
    },
  };
}

function messages(stdout: string): { id?: number }[] {
  // A pipe chunk can end in the middle of a JSON-RPC message. Only parse
  // complete newline-delimited frames, and reject non-JSON complete frames.
  const end = stdout.lastIndexOf('\n');
  if (end < 0) return [];
  return stdout.slice(0, end)
    .split('\n')
    .filter(line => line.trim().length > 0)
    .map(line => JSON.parse(line) as { id?: number });
}

function textOf(result: unknown): string {
  const content = result && typeof result === 'object' && 'content' in result ? result.content : undefined;
  if (!Array.isArray(content)) return '';
  return content
    .map((item) => (item && typeof item === 'object' && 'text' in item ? String(item.text) : ''))
    .join('');
}

void test('MCP policy denies a classified operation at invocation before session bootstrap', async () => {
  const harness = createHarness();
  const policy: AuthorizationPolicy = {
    allows: (permission) => permission !== 'devices:delete',
  };
  const { client, close } = await connect(harness.deps, policy);
  try {
    const denied = await client.callTool({ name: 'deleteDevice', arguments: { serialOrName: 'Kitchen' } });
    assert.equal(denied.isError, true);
    assert.match(textOf(denied), /Operation is not permitted/);
    assert.equal(denied.structuredContent, undefined);
    assert.deepEqual(JSON.parse(textOf(denied)), { error: { code: 'FORBIDDEN', message: 'Operation is not permitted' } });
    assert.deepEqual(harness.fake.calls, []);
    const allowed = await client.callTool({ name: 'getDevices', arguments: {} });
    assert.equal(allowed.isError, undefined);
  } finally {
    await close();
  }
});

void test('MCP publishes output schema and conservative effects and returns structured result', async () => {
  const harness = createHarness();
  const { client, close } = await connect(harness.deps);
  try {
    const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')) as { version: string };
    assert.deepEqual(client.getServerVersion(), { name: 'alexa-cli', version: pkg.version });
    const tools = (await client.listTools()).tools;
    const read = tools.find(tool => tool.name === 'getDevices');
    const write = tools.find(tool => tool.name === 'sendSequenceCommand');
    assert.equal(read?.annotations?.readOnlyHint, true);
    assert.equal(read?.annotations?.idempotentHint, false);
    assert.match(read?.description ?? '', /devices:read/);
    const network = tools.find(tool => tool.name === 'getDeviceWifiDetails');
    assert.equal(network?.annotations?.readOnlyHint, true);
    assert.match(network?.description ?? '', /private network details/);
    assert.equal(write?.annotations?.readOnlyHint, false);
    assert.equal(write?.annotations?.destructiveHint, true);
    assert.equal(write?.annotations?.idempotentHint, false);
    assert.ok(read?.outputSchema);
    const result = await client.callTool({ name: 'getDevices', arguments: {} });
    assert.deepEqual(result.structuredContent, { result: { method: 'getDevices' } });
    assert.deepEqual(JSON.parse(textOf(result)), { method: 'getDevices' });
  } finally {
    await close();
  }
});

void test('every declared MCP operation executes with its canonical sample input and matches the CLI fixture', async () => {
  const { runFixture: run } = await import('./helpers.js');
  const harness = createHarness();
  const { client, close } = await connect(harness.deps);
  const sample = {
    text: 'sample',
    number: 3,
    boolean: true,
    json: { a: 1 },
    jsonish: 'Kitchen',
    value: 'Hello',
  } as const;
  try {
    for (const operation of COMMANDS) {
      const input = Object.fromEntries(operation.params.map(param => [param.name, sample[param.type]]));
      const mcp = await client.callTool({ name: operation.name, arguments: input });
      assert.equal(mcp.isError, undefined, operation.name + ': ' + textOf(mcp));
      const cli = createHarness();
      const argv = [operation.name, ...operation.params.flatMap(param => {
        const value = sample[param.type];
        return ['--' + param.name, typeof value === 'string' ? value : JSON.stringify(value)];
      })];
      assert.equal(await run(argv, cli.deps), 0, operation.name + ': ' + cli.stderr.text());
      assert.deepEqual(JSON.parse(textOf(mcp)), JSON.parse(cli.stdout.text()), operation.name);
      assert.deepEqual(mcp.structuredContent, { result: JSON.parse(cli.stdout.text()) }, operation.name);
      const mcpCall = harness.fake.calls.find(call => call.name === operation.name);
      const cliCall = cli.fake.calls.find(call => call.name === operation.name);
      // Bootstrap may also call getEndpoints; compare the final matching call in that case.
      const lastMcp = harness.fake.calls.filter(call => call.name === operation.name).at(-1) ?? mcpCall;
      const lastCli = cli.fake.calls.filter(call => call.name === operation.name).at(-1) ?? cliCall;
      assert.ok(lastMcp, operation.name);
      assert.ok(lastCli, operation.name);
      assert.deepEqual(lastMcp.args.filter(arg => typeof arg !== 'function'),
        lastCli.args.filter(arg => typeof arg !== 'function'), operation.name);
    }
  } finally {
    await close();
  }
});
