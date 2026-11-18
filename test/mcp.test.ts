import assert from 'node:assert/strict';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import test from 'node:test';
import { COMMANDS } from '../src/commands';
import { LOGIN_AGAIN, createMcpServer } from '../src/mcp';
import type { Dependencies } from '../src/types';
import { REFRESH_SENTINEL, createHarness, installNetworkGuard } from './helpers';

installNetworkGuard();

test('MCP tools match the CLI commands and reject invalid parameters', async () => {
  const harness = createHarness();
  const { client, close } = await connect(harness.deps);
  try {
    const listed = await client.listTools();
    const names = listed.tools.map((tool) => tool.name).sort();
    assert.deepEqual(names, COMMANDS.map((command) => command.name).sort());
    assert.equal(names.includes('login'), false);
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
    assert.equal(harness.fake.calls.some((call) => call.name === 'getMedia'), false);
    assert.equal(harness.fake.calls.some((call) => call.name === 'getEndpoints'), false);
  } finally {
    await close();
  }
});

test('the MCP server builds the session once and reuses it', async () => {
  const harness = createHarness();
  let created = 0;
  const deps: Dependencies = {
    ...harness.deps,
    createAlexaRemote: () => {
      created += 1;
      return harness.fake.session;
    },
  };
  const { client, close } = await connect(deps);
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

test('an expired registration returns a login error and the server stays up', async () => {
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
    assert.match(textOf(first), new RegExp(LOGIN_AGAIN.replace(/[.]/g, '\\.')));
    assert.equal(textOf(first).includes(REFRESH_SENTINEL), false);
    assert.equal(textOf(second).includes(REFRESH_SENTINEL), false);
  } finally {
    await close();
  }
});

test('dependency stdout during a tool call goes to stderr and secrets are redacted', async () => {
  const harness = createHarness();
  harness.fake.handlers.set('getDevices', (_args, callback) => {
    console.log(`library ${REFRESH_SENTINEL}`);
    process.stdout.write(`direct ${REFRESH_SENTINEL}\n`);
    callback?.(null, { name: 'Echo', token: REFRESH_SENTINEL });
  });
  const stdout: string[] = [];
  const stderr: string[] = [];
  const originalOut = process.stdout.write;
  const originalErr = process.stderr.write;
  process.stdout.write = ((chunk: string | Uint8Array) => {
    stdout.push(typeof chunk === 'string' ? chunk : Buffer.from(chunk).toString('utf8'));
    return true;
  }) as typeof process.stdout.write;
  process.stderr.write = ((chunk: string | Uint8Array) => {
    stderr.push(typeof chunk === 'string' ? chunk : Buffer.from(chunk).toString('utf8'));
    return true;
  }) as typeof process.stderr.write;
  const { client, close } = await connect(harness.deps);
  try {
    const result = await client.callTool({ name: 'getDevices', arguments: {} });
    const body = textOf(result);
    assert.equal(result.isError, undefined);
    assert.equal(body.includes(REFRESH_SENTINEL), false);
    assert.match(body, /Echo/);
    assert.equal(stdout.join('').includes('library'), false);
    assert.equal(stdout.join('').includes(REFRESH_SENTINEL), false);
    assert.equal(stderr.join('').includes(REFRESH_SENTINEL), false);
  } finally {
    process.stdout.write = originalOut;
    process.stderr.write = originalErr;
    await close();
  }
});

async function connect(deps: Dependencies): Promise<{ client: Client; close: () => Promise<void> }> {
  const server = createMcpServer(deps);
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

function textOf(result: unknown): string {
  const content = result && typeof result === 'object' && 'content' in result ? result.content : undefined;
  if (!Array.isArray(content)) return '';
  return content
    .map((item) => (item && typeof item === 'object' && 'text' in item ? String(item.text) : ''))
    .join('');
}
