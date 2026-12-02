import { COMMAND_BY_NAME } from './operations/catalog';
import { validateInput } from './operations/schema';
import { defaultPolicy, isKnownPermission, type AuthorizationPolicy, type Transport } from '../security/authorization';
import { AuthExpiredError, OperationError, errorText, isAuthError, type ErrorCode } from '../shared/errors';
import { redact, redactJson } from '../security/redact';
import type { AlexaGateway, SessionManager } from './ports';
import type { Diagnostic, LoginDiagnostic } from '../shared/diagnostics';

export type ExecutionResult =
  | { ok: true; json: string }
  | { ok: false; kind: 'authentication' | 'operation' | 'forbidden'; code: ErrorCode; message: string; diagnostic?: Diagnostic; cleanupDiagnostic?: LoginDiagnostic };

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
        if (!command) throw new OperationError('unknown command', 'UNKNOWN_OPERATION');
        // Never open a session for malformed input.
        const validated = validateInput(command, input);
        if (!command.exposure?.[transport]
          || command.access?.authentication !== 'required'
          || !isKnownPermission(command.access.permission)
          || !policy.allows(command.access.permission, { transport }, validated)) {
          return { ok: false, kind: 'forbidden', code: 'FORBIDDEN', message: 'Operation is not permitted' };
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
          throw new OperationError('result could not be encoded as JSON', 'OUTPUT_INVALID');
        }
        return { ok: true, json };
      } catch (err) {
        if (err instanceof AuthExpiredError || isAuthError(err)) {
          // A late failure from an older session must not discard a newer one.
          if (active) sessions.invalidate(active);
          return { ok: false, kind: 'authentication', code: 'AUTH_EXPIRED', message: 'Authentication expired or invalid' };
        }
        const code = err instanceof OperationError ? err.code : active ? 'UPSTREAM_ERROR' : 'INTERNAL_ERROR';
        const diagnostic = err instanceof OperationError && err.diagnostic ? { diagnostic: err.diagnostic } : {};
        if (code === 'CREDENTIAL_MISSING' || code === 'CREDENTIAL_INVALID') {
          return { ok: false, kind: 'authentication', code, message: code === 'CREDENTIAL_MISSING'
            ? 'Credential registration is missing; login is required' : 'Credential registration is invalid; login is required', ...diagnostic };
        }
        let detail: string;
        if (err && typeof err === 'object' && !(err instanceof Error)) {
          try {
            detail = errorText(redactJson(JSON.parse(JSON.stringify(err)), sessions.knownSecrets()));
          } catch {
            detail = 'Unknown upstream error';
          }
        } else detail = errorText(err);
        return { ok: false, kind: 'operation', code, message: redact(detail, sessions.knownSecrets()), ...diagnostic };
      } finally {
        if (active) sessions.release(active);
      }
    },
  };
}
