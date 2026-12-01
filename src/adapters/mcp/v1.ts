import { z } from 'zod';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { OPERATIONS } from '../../application/administration/operations';
import { commandHelp } from '../../application/operations/catalog';
import { createApplicationRuntime, type ApplicationRuntime, type RuntimeOptions } from '../../bootstrap/runtime';
import type { Dependencies } from '../../infrastructure/alexa/types';
import { errorPayload } from '../stdio/v1-errors';
import { installQuietOutput } from '../stdio/v1-output';

export function createV1McpServer(deps: Dependencies, options: Omit<RuntimeOptions, 'transport'> = {},
                                 supplied?: ApplicationRuntime): McpServer {
  const server = new McpServer({ name: 'alexa-cli', version: '0.1.0' });
  const runtime = supplied ?? createApplicationRuntime(deps, { ...options, transport: 'mcp' });
  for (const operation of OPERATIONS) {
    if ('exposure' in operation && !operation.exposure.mcp) continue;
    server.registerTool(operation.name, {
      description: operation.description + ('exposure' in operation ? '\n' + commandHelp(operation).trim() : ''),
      inputSchema: operation.input.shape,
      outputSchema: { result: operation.output },
      annotations: operation.effects,
    }, async (args: Record<string, unknown>) => {
      const result = await runtime.execute(operation.name, args);
      if (result.ok) {
        const value = z.json().parse(JSON.parse(result.json));
        return { content: [{ type: 'text' as const, text: result.json }], structuredContent: { result: value } };
      }
      // SDK v1 requires the success-only outputSchema; execution failures are
      // application JSON in TextContent, without structuredContent.
      return { isError: true, content: [{ type: 'text' as const, text: JSON.stringify(errorPayload(result)) }] };
    });
  }
  server.server.onclose = () => { void runtime.shutdown().catch(() => undefined); };
  return server;
}

export async function startV1Mcp(deps: Dependencies, configPath?: string): Promise<void> {
  const routing = installQuietOutput();
  const server = createV1McpServer(deps, { configPath });
  const transport = new StdioServerTransport(process.stdin, routing.output);
  process.once('exit', routing.restore);
  try { await server.connect(transport); }
  catch (err) {
    process.off('exit', routing.restore);
    routing.restore();
    throw err;
  }
}
