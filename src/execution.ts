import { COMMAND_BY_NAME } from './commands';
import { defaultPolicy, isKnownPermission, type AuthorizationPolicy, type Transport } from './authorization';
import { resolveEndpoint } from './config';
import { EnvironmentCredentialProvider, registrationSecrets, resolveRegistration, type CredentialProvider } from './credential-provider';
import { AuthExpiredError, CliError, errorText, isAuthError } from './errors';
import { invokeCommand } from './invoke';
import { validateInput } from './operation-schema';
import { redact } from './redact';
import { openSession } from './session';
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
  let pending: Promise<AlexaSession> | undefined;
  let secrets: readonly string[] = registrationSecrets(deps.env.ALEXA_REGISTRATION);

  const getSession = (): Promise<AlexaSession> => {
    if (pending) return pending;
    // Promise.resolve().then also captures synchronous provider/parse errors.
    const current = Promise.resolve().then(async () => {
      const raw = credentials.resolve();
      secrets = [...new Set([...secrets, ...registrationSecrets(raw)])];
      const resolved = resolveRegistration(raw);
      secrets = [...new Set([...secrets, ...resolved.secrets])];
      const endpoint = resolveEndpoint(flags, deps.env, resolved.registration);
      return openSession(deps.createAlexaRemote, resolved.registration, endpoint.amazonPage, endpoint.acceptLanguage);
    });
    pending = current;
    void current.catch(() => {
      if (pending === current) pending = undefined;
    });
    return current;
  };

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
        active = getSession();
        const session = await active;
        const result = await invokeCommand(session, command, new Map(Object.entries(validated)));
        let json: string;
        try {
          json = JSON.stringify(result === undefined ? null : result);
          if (typeof json !== 'string') throw new Error('not JSON');
        } catch {
          throw new CliError('result could not be encoded as JSON');
        }
        return { ok: true, json: redact(json, secrets) };
      } catch (err) {
        if (err instanceof AuthExpiredError || isAuthError(err)) {
          // A late failure from an older session must not discard a newer one.
          if (active && pending === active) pending = undefined;
          return { ok: false, kind: 'authentication', message: 'Authentication expired or invalid' };
        }
        return { ok: false, kind: 'operation', message: redact(errorText(err), secrets) };
      }
    },
  };
}
