import { z } from 'zod';
import { packageVersion } from '../../shared/version';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { CallToolRequestSchema, ErrorCode, ListToolsRequestSchema, McpError, ToolSchema } from '@modelcontextprotocol/sdk/types.js';
import { OPERATIONS } from '../../application/administration/operations';
import { commandHelp } from '../../application/operations/catalog';
import { createApplicationRuntime, type ApplicationRuntime, type RuntimeOptions } from '../../bootstrap/runtime';
import type { Dependencies } from '../../infrastructure/alexa/types';
import { errorPayload } from '../stdio/errors';
import { installQuietOutput } from '../stdio/output';
import { diagnosticSink } from '../stdio/observability';

// The SDK's record parser drops own __proto__ keys. Preserve the original
// argument object for the shared input bound and strict operation schema.
// The SDK still validates the request envelope and the tool response.
const toolCall = CallToolRequestSchema.extend({
  params: CallToolRequestSchema.shape.params.extend({
    arguments: z.custom<Record<string, unknown>>(value =>
      value !== null && typeof value === 'object' && !Array.isArray(value)).optional(),
  }),
});

const tools = new Map(OPERATIONS
  .filter(operation => !('exposure' in operation) || operation.exposure.mcp)
  .map(operation => {
    const output = z.object({ result: operation.output });
    const definition = ToolSchema.parse({
      name: operation.name,
      description: operation.description + ('exposure' in operation ? '\n' + commandHelp(operation).trim() : ''),
      inputSchema: z.toJSONSchema(operation.input, { target: 'draft-7', io: 'input' }),
      outputSchema: z.toJSONSchema(output, { target: 'draft-7', io: 'output' }),
      annotations: operation.effects,
      execution: { taskSupport: 'forbidden' },
    });
    return [operation.name, { definition, output }] as const;
  }));

export function createMcpServer(deps: Dependencies, options: Omit<RuntimeOptions, 'transport'> = {},
                                 supplied?: ApplicationRuntime): McpServer {
  const server = new McpServer({ name: 'alexa-cli', version: packageVersion },
    { capabilities: { tools: { listChanged: true } } });
  const runtime = supplied ?? createApplicationRuntime(deps, { ...options, transport: 'mcp',
    observationSink: options.observationSink ?? diagnosticSink(deps.env, deps.stderr) });
  // registerTool would validate arguments first and echo Zod messages to the caller.
  server.server.setRequestHandler(ListToolsRequestSchema, () => ({
    tools: Array.from(tools.values(), tool => tool.definition),
  }));
  server.server.setRequestHandler(toolCall, async ({ params }) => {
    const tool = tools.get(params.name);
    if (!tool || params.task) throw new McpError(ErrorCode.InvalidParams, 'Unsupported tool or task');
    try {
      const result = await runtime.execute(params.name, params.arguments ?? {});
      if (result.ok) {
        const structuredContent = tool.output.parse({ result: JSON.parse(result.json) });
        return { content: [{ type: 'text' as const, text: result.json }], structuredContent };
      }
      // Execution failures use JSON text only. The output schema applies to success.
      return { isError: true, content: [{ type: 'text' as const, text: JSON.stringify(errorPayload(result)) }] };
    } catch {
      // The SDK forwards uncaught exception messages verbatim to the client.
      throw new McpError(ErrorCode.InternalError, 'Tool execution failed');
    }
  });
  server.server.onclose = () => { void runtime.shutdown().catch(() => undefined); };
  return server;
}

export async function startMcp(deps: Dependencies, configPath?: string): Promise<void> {
  const routing = installQuietOutput();
  const runtime = createApplicationRuntime(deps, { configPath, transport: 'mcp', observationSink: diagnosticSink(deps.env, routing.diagnostic) });
  const server = createMcpServer(deps, {}, runtime);
  const transport = new StdioServerTransport(process.stdin, routing.output);
  let closing: Promise<void> | undefined;
  const onSignal = () => { void finish(true).catch(() => undefined); };
  const finish = (closeTransport: boolean): Promise<void> => {
    if (closing) return closing;
    closing = Promise.resolve().then(async () => {
      process.off('SIGINT', onSignal);
      process.off('SIGTERM', onSignal);
      process.off('exit', routing.restore);
      try {
        if (closeTransport) await server.close();
        await runtime.shutdown();
      } finally { await routing.finish(); }
    });
    return closing;
  };
  server.server.onclose = () => { void finish(false).catch(() => undefined); };
  process.once('SIGINT', onSignal);
  process.once('SIGTERM', onSignal);
  process.once('exit', routing.restore);
  try { await server.connect(transport); }
  catch (err) { await finish(true); throw err; }
}
