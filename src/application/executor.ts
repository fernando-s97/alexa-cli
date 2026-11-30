import { COMMAND_BY_NAME } from './operations/catalog';
import { validateInput } from './operations/schema';
import { defaultPolicy, isKnownPermission, type AuthorizationPolicy, type Transport } from '../security/authorization';
import { AuthExpiredError, CliError, errorText, isAuthError } from '../shared/errors';
import { redact, redactJson } from '../security/redact';
import type { AlexaGateway, SessionManager } from './ports';

export type ExecutionResult =
  | { ok: true; json: string }
  | { ok: false; kind: 'authentication' | 'operation' | 'forbidden'; message: string };

export interface OperationExecutor {
  execute(name: string, input: Record<string, unknown>): Promise<ExecutionResult>;
}

export interface ExecutorDependencies<S> {
  transport: Transport;
  policy?: AuthorizationPolicy;
  sessions: SessionManager<S>;
  gateway: AlexaGateway<S>;
}

export function createExecutor<S>({ transport, policy = defaultPolicy, sessions, gateway }: ExecutorDependencies<S>): OperationExecutor {
  return {
    async execute(name, input) {
      let active: Promise<S> | undefined;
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
