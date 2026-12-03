import assert from 'node:assert/strict';
import test from 'node:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import fc from 'fast-check';
import { run } from '../src/adapters/cli/run';
import { createMcpServer } from '../src/adapters/mcp/server';
import { EXIT_ERROR, EXIT_OK } from '../src/shared/errors';
import { createHarness, installNetworkGuard } from './helpers';

installNetworkGuard();

const operation = 'getListItems';
const propertyRuns = { seed: 0x5e3779b9, numRuns: 16 };
const listIdArbitrary = fc.nat({ max: 999_999_999 }).map(value => '00' + value);
const jsonText = fc.oneof(
  fc.constantFrom('001', 'true', 'null', ' café ', '室内', '"quoted"'),
  fc.array(fc.constantFrom('a', 'b', 'é', '内', ' ', '"', '0'), { maxLength: 10 }).map(chars => chars.join('')),
);
const entryArbitrary = fc.record({
  count: fc.integer({ min: -100, max: 100 }),
  labels: fc.array(jsonText, { minLength: 1, maxLength: 4 }),
  flags: fc.tuple(fc.boolean(), fc.constant(null), fc.boolean()),
});

type Fixture = ReturnType<typeof createHarness>;

function operationArguments(fixture: Fixture): unknown[][] {
  return fixture.fake.calls.filter(call => call.name === operation)
    .map(call => call.args.filter(value => typeof value !== 'function'));
}

function watchConfigurationReads(fixture: Fixture): () => number {
  let readCount = 0;
  const repository = fixture.runtimeOptions.repository;
  assert.ok(repository);
  fixture.runtimeOptions.repository = { ...repository, read() {
    readCount++;
    return repository.read();
  } };
  return () => readCount;
}

async function withMcp(fixture: Fixture, check: (client: Client) => Promise<void>): Promise<void> {
  const server = createMcpServer(fixture.deps, fixture.runtimeOptions);
  const client = new Client({ name: 'input-properties-fixture', version: '1' });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  try {
    await server.connect(serverTransport);
    await client.connect(clientTransport);
    await check(client);
  } finally {
    try { await client.close(); } finally { await server.close(); }
  }
}

void test('CLI and MCP preserve list IDs and JSON option values exactly', async () => {
  const mcp = createHarness();
  await withMcp(mcp, async client => {
    await fc.assert(fc.asyncProperty(listIdArbitrary, entryArbitrary, async (listId, entry) => {
      // Exercise every option shape for each generated sample, not just the shapes the seed happens to pick.
      const cases = [
        ['omitted', undefined], ['empty object', {}], ['empty array', []],
        ['object', { filter: entry }], ['array', [entry, null]],
      ] as const;
      for (const [kind, options] of cases) {
        const cli = createHarness();
        const argv = [operation, '--listId', listId];
        if (options !== undefined) argv.push('--options', JSON.stringify(options));
        const expected = options === undefined ? [[listId]] : [[listId, structuredClone(options)]];
        assert.equal(await run(argv, cli.deps, cli.runtimeOptions), EXIT_OK, 'CLI options: ' + kind);
        assert.deepEqual(operationArguments(cli), expected, 'CLI options: ' + kind);

        const before = operationArguments(mcp).length;
        const result = await client.callTool({ name: operation,
          arguments: options === undefined ? { listId } : { listId, options } });
        assert.deepEqual(result.structuredContent, { result: { method: operation } }, 'MCP options: ' + kind);
        assert.deepEqual(operationArguments(mcp).slice(before), expected, 'MCP options: ' + kind);
      }
    }), propertyRuns);
  });
});

void test('CLI and MCP reject JSON scalar list options before consulting configuration', async () => {
  await fc.assert(fc.asyncProperty(
    listIdArbitrary, fc.integer({ min: -1000, max: 1000 }), jsonText, fc.boolean(),
    async (listId, numeric, text, boolean) => {
      const mcp = createHarness();
      const mcpReads = watchConfigurationReads(mcp);
      await withMcp(mcp, async client => {
        const cases = [['number', numeric], ['string', text], ['boolean', boolean], ['null', null]] as const;
        for (const [kind, options] of cases) {
          const cli = createHarness();
          const cliReads = watchConfigurationReads(cli);
          const result = await run([operation, '--listId', listId, '--options', JSON.stringify(options)], cli.deps, cli.runtimeOptions);
          const cliLabel = 'CLI options: ' + kind;
          assert.equal(result, EXIT_ERROR, cliLabel);
          assert.equal(JSON.parse(cli.stderr.text()).error.code, 'INVALID_INPUT', cliLabel);
          assert.equal(cliReads(), 0, cliLabel);
          assert.deepEqual(cli.fake.calls, [], cliLabel);
          assert.deepEqual(cli.cookieCalls, [], cliLabel);

          const tool = await client.callTool({ name: operation, arguments: { listId, options } });
          const mcpLabel = 'MCP options: ' + kind;
          assert.equal(tool.isError, true, mcpLabel);
          assert.equal(tool.structuredContent, undefined, mcpLabel);
          assert.equal(mcpReads(), 0, mcpLabel);
          assert.deepEqual(mcp.fake.calls, [], mcpLabel);
          assert.deepEqual(mcp.cookieCalls, [], mcpLabel);
        }
      });
    },
  ), propertyRuns);
});
