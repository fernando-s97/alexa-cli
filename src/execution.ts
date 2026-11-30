import { COMMAND_BY_NAME } from './commands';
import { defaultPolicy, isKnownPermission, type AuthorizationPolicy, type Transport } from './authorization';
import { createAlexaGateway, type AlexaGateway } from './alexa-gateway';
import { EnvironmentCredentialProvider, type CredentialProvider } from './credential-provider';
import { AuthExpiredError, CliError, errorText, isAuthError } from './errors';
import { createSessionManager, type SessionManager } from './session-manager';
import { validateInput } from './operation-schema';
import { redact, redactJson } from './redact';
import type { AlexaSession, Dependencies } from './types';

export type ExecutionResult =
  | { ok: true; json: string }
  | { ok: false; kind: 'authentication' | 'operation' | 'forbidden'; message: string };

export interface OperationExecutor {
  execute(name: string, input: Record<string, unknown>): Promise<ExecutionResult>;
}

type ExecutionDependencies = Pick<Dependencies, 'createAlexaRemote' | 'env'>;

export interface ExecutionOptions {
  transport?: Transport;
  policy?: AuthorizationPolicy;
  sessions?: SessionManager;
  gateway?: AlexaGateway;
  sessionTimeoutMs?: number;
  operationTimeoutMs?: number;
}

/**
 * One execution boundary for both transports. Each CLI invocation creates an
 * executor; an MCP process keeps one. Session initialization is single-flight.
 */
export function createOperationExecutor(
  deps: ExecutionDependencies,
  flags: ReadonlyMap<string, string> = new Map(),
  credentials: CredentialProvider = new EnvironmentCredentialProvider(deps.env),
  options: ExecutionOptions = {},
): OperationExecutor {
  const transport = options.transport ?? 'cli';
  const policy = options.policy ?? defaultPolicy;
  const sessions = options.sessions ?? createSessionManager(deps, flags, credentials, options.sessionTimeoutMs);
  const gateway = options.gateway ?? createAlexaGateway(options.operationTimeoutMs);

  return {
    async execute(name, input) {
      let active: Promise<AlexaSession> | undefined;
      try {
        const command = COMMAND_BY_NAME.get(name);
        if (!command) throw new CliError('unknown command');
        // Never open a session for malformed input.
        const validated = validateInput(command, input);
        if (!command.exposure?.[transport]
          || command.access?.authentication !== 'required'
          || !isKnownPermission(command.access.permission)
          || !policy.allows(command.access.permission, { transport }, validated)) {
          return { ok: false, kind: 'forbidden', message: 'Operation is not permitted' };
        }
        active = sessions.acquire();
        const session = await active;
        const result = await gateway.invoke(session, command, validated);
        let json: string;
        try {
          const serialized = JSON.stringify(result === undefined ? null : result);
          if (typeof serialized !== 'string') throw new Error('not JSON');
          const safe = redactJson(JSON.parse(serialized), sessions.knownSecrets());
          json = JSON.stringify(command.output.parse(safe));
        } catch {
          throw new CliError('result could not be encoded as JSON');
        }
        return { ok: true, json };
      } catch (err) {
        if (err instanceof AuthExpiredError || isAuthError(err)) {
          // A late failure from an older session must not discard a newer one.
          if (active) sessions.invalidate(active);
          return { ok: false, kind: 'authentication', message: 'Authentication expired or invalid' };
        }
        return { ok: false, kind: 'operation', message: redact(errorText(err), sessions.knownSecrets()) };
      }
    },
  };
}
