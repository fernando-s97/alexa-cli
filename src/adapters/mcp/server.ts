import { z } from 'zod';
import { packageVersion } from '../../shared/version';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { toJsonSchemaCompat } from '@modelcontextprotocol/sdk/server/zod-json-schema-compat.js';
import { OPERATIONS } from '../../application/administration/operations';
import { commandHelp } from '../../application/operations/catalog';
import { createApplicationRuntime, type ApplicationRuntime, type RuntimeOptions } from '../../bootstrap/runtime';
import type { Dependencies } from '../../infrastructure/alexa/types';
import { errorPayload } from '../stdio/errors';
import { installQuietOutput } from '../stdio/output';
import { diagnosticSink } from '../stdio/observability';

/**
 * The SDK checks arguments against a tool's input schema before calling it and answers a
 * failure with its own text, which repeats unrecognized key names. The SDK therefore gets an
 * object that accepts any arguments and advertises the operation's strict schema, converted
 * with the options the SDK uses to list tools. The shared executor checks the input bound and
 * that strict schema on every call, as for the CLI, and answers a failure with the
 * application's JSON error.
 */
function advertisedOnly(input: z.ZodObject): z.ZodObject {
  return z.looseObject({}).meta(toJsonSchemaCompat(input, { strictUnions: true, pipeStrategy: 'input' }));
}

/**
 * Fresh JSON values, as a stdio client delivers them: an in-process client's shared or later
 * mutated objects never reach the executor. Arguments that JSON cannot carry stay as given,
 * for the executor's input bound and schema to reject.
 */
function asSent(args: Record<string, unknown>): Record<string, unknown> {
  try { return JSON.parse(JSON.stringify(args)) as Record<string, unknown>; } catch { return args; }
}

export function createMcpServer(deps: Dependencies, options: Omit<RuntimeOptions, 'transport'> = {},
                                 supplied?: ApplicationRuntime): McpServer {
  const server = new McpServer({ name: 'alexa-cli', version: packageVersion });
  const runtime = supplied ?? createApplicationRuntime(deps, { ...options, transport: 'mcp',
    observationSink: options.observationSink ?? diagnosticSink(deps.env, deps.stderr) });
  for (const operation of OPERATIONS) {
    if ('exposure' in operation && !operation.exposure.mcp) continue;
    server.registerTool(operation.name, {
      description: operation.description + ('exposure' in operation ? '\n' + commandHelp(operation).trim() : ''),
      inputSchema: advertisedOnly(operation.input),
      outputSchema: { result: operation.output },
      annotations: operation.effects,
    }, async (args: Record<string, unknown>) => {
      const result = await runtime.execute(operation.name, asSent(args));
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
