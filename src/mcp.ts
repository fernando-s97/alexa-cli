import { Writable } from 'stream';
import { format } from 'util';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';
import { COMMANDS, commandHelp, type CommandSpec, type ParamType } from './commands';
import { resolveEndpoint } from './config';
import { AuthExpiredError, errorText, isAuthError } from './errors';
import { invokeCommand } from './invoke';
import { collectSecrets, redact } from './redact';
import { openSession, parseRegistration } from './session';
import type { AlexaSession, Dependencies } from './types';

export const LOGIN_AGAIN = 'Authentication expired or invalid. Run alexa-cli login again.';

export function createMcpServer(deps: Dependencies): McpServer {
  const server = new McpServer({ name: 'alexa-cli', version: '0.1.0' });
  const sessions = createSessionGate(deps);
  for (const command of COMMANDS) {
    server.registerTool(
      command.name,
      {
        description: commandHelp(command).trim(),
        inputSchema: inputShape(command),
      },
      async (args: Record<string, unknown>) => {
        try {
          const secrets = registrationSecrets(deps);
          const alexa = await sessions.get();
          const result = await invokeCommand(alexa, command, new Map(Object.entries(args)));
          const json = JSON.stringify(result === undefined ? null : result);
          return { content: [{ type: 'text' as const, text: redact(json, secrets) }] };
        } catch (err) {
          const secrets = registrationSecrets(deps);
          const message = isAuthError(err) || err instanceof AuthExpiredError ? LOGIN_AGAIN : errorText(err);
          return { isError: true, content: [{ type: 'text' as const, text: redact(message, secrets) }] };
        }
      },
    );
  }
  return server;
}

export async function startMcp(deps: Dependencies): Promise<void> {
  const secrets = registrationSecrets(deps);
  const protocolWrite = process.stdout.write.bind(process.stdout) as typeof process.stdout.write;
  const protocolStdout = new Writable({
    write(chunk, encoding, callback) {
      const ok = protocolWrite(chunk, encoding, callback);
      if (ok === false) return;
    },
  });
  routeProcessStdoutToStderr(secrets);
  const server = createMcpServer(deps);
  const transport = new StdioServerTransport(process.stdin, protocolStdout);
  await server.connect(transport);
}

function routeProcessStdoutToStderr(secrets: readonly string[]): void {
  const writeStderr = (text: string): void => {
    process.stderr.write(redact(text, secrets));
  };
  process.stdout.write = ((
    chunk: string | Uint8Array,
    encoding?: BufferEncoding | ((error?: Error | null) => void),
    callback?: (error?: Error | null) => void,
  ) => {
    const text = typeof chunk === 'string' ? chunk : Buffer.from(chunk).toString('utf8');
    writeStderr(text);
    const done = typeof encoding === 'function' ? encoding : callback;
    if (done) done();
    return true;
  }) as typeof process.stdout.write;
  const log = (...args: unknown[]): void => {
    writeStderr(`${format(...args)}\n`);
  };
  console.log = log;
  console.info = log;
}

function inputShape(command: CommandSpec): Record<string, z.ZodType> {
  const shape: Record<string, z.ZodType> = {};
  for (const item of command.params) {
    const schema = schemaFor(item.type);
    shape[item.name] = item.required ? schema : schema.optional();
  }
  return shape;
}

function schemaFor(type: ParamType): z.ZodType {
  switch (type) {
    case 'text':
      return z.string();
    case 'number':
      return z.number();
    case 'boolean':
      return z.boolean();
    case 'json':
      return z.union([z.record(z.string(), z.json()), z.array(z.json())]);
    case 'jsonish':
      return z.union([z.string(), z.record(z.string(), z.json()), z.array(z.json())]);
    case 'value':
      return z.union([
        z.string(),
        z.number(),
        z.boolean(),
        z.null(),
        z.record(z.string(), z.json()),
        z.array(z.json()),
      ]);
    default:
      return z.string();
  }
}

function createSessionGate(deps: Dependencies): { get: () => Promise<AlexaSession> } {
  let pending: Promise<AlexaSession> | undefined;
  return {
    get: () => {
      if (!pending) {
        pending = openFromEnv(deps).catch((err: unknown) => {
          pending = undefined;
          throw err;
        });
      }
      return pending;
    },
  };
}

async function openFromEnv(deps: Dependencies): Promise<AlexaSession> {
  const registration = parseRegistration(deps.env.ALEXA_REGISTRATION);
  const endpoint = resolveEndpoint(new Map(), deps.env, registration);
  return openSession(deps.createAlexaRemote, registration, endpoint.amazonPage, endpoint.acceptLanguage);
}

function registrationSecrets(deps: Dependencies): string[] {
  const raw = deps.env.ALEXA_REGISTRATION;
  if (!raw) return [];
  try {
    return collectSecrets(JSON.parse(raw), raw);
  } catch {
    return collectSecrets(undefined, raw);
  }
}
