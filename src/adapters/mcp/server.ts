import { z } from 'zod';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { COMMANDS, commandHelp } from '../../application/operations/catalog';
import type { AuthorizationPolicy } from '../../security/authorization';
import { createOperationExecutor } from '../../bootstrap/execution';
import { inputShape } from '../../application/operations/schema';
import { secretsFromEnv } from '../../security/redact';
import { installDiagnosticRouting } from '../stdio/diagnostics';
import type { Dependencies } from '../../infrastructure/alexa/types';

export const LOGIN_AGAIN = 'Authentication expired or invalid. Run alexa-cli login again, provision the new registration externally, and restart the MCP server.';

export function createMcpServer(deps: Dependencies, policy?: AuthorizationPolicy): McpServer {
  const server = new McpServer({ name: 'alexa-cli', version: '0.1.0' });
  const executor = createOperationExecutor(deps, new Map(), undefined, { transport: 'mcp', policy });
  for (const command of COMMANDS) {
    if (!command.exposure.mcp) continue;
    server.registerTool(
      command.name,
      {
        description: command.description + '\n' + commandHelp(command).trim(),
        inputSchema: inputShape(command),
        outputSchema: { result: command.output },
        annotations: command.effects,
      },
      async (args: Record<string, unknown>) => {
        const result = await executor.execute(command.name, args);
        if (result.ok) return {
          content: [{ type: 'text' as const, text: result.json }],
          structuredContent: { result: z.json().parse(JSON.parse(result.json)) },
        };
        const message = result.kind === 'authentication' ? LOGIN_AGAIN : result.message;
        return { isError: true, content: [{ type: 'text' as const, text: message }], structuredContent: { error: { code: result.code, message } } };
      },
    );
  }
  return server;
}

export async function startMcp(deps: Dependencies): Promise<void> {
  const routing = installDiagnosticRouting(secretsFromEnv(deps.env));
  const server = createMcpServer(deps);
  const transport = new StdioServerTransport(process.stdin, routing.output);
  process.once('exit', routing.restore);
  try {
    await server.connect(transport);
  } catch (err) {
    process.off('exit', routing.restore);
    routing.restore();
    throw err;
  }
}
