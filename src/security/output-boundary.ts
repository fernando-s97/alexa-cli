import type { Diagnostic, LoginDiagnostic } from '../shared/diagnostics';
import { OperationError, type ErrorCode } from '../shared/errors';

export const MAX_RESULT_BYTES = 4 * 1024 * 1024;
export const MAX_RESULT_NODES = 50000;
export const MAX_RESULT_DEPTH = 48;

/** Bound the JSON projection before recursively parsing/redacting it. No raw values in errors. */
export function boundedJson(value: unknown): string {
  let nodes = 0, estimatedBytes = 0;
  const depths = new WeakMap<object, number>();
  const limit = (): never => { throw new OperationError('Result could not be encoded within safe JSON limits', 'OUTPUT_INVALID'); };
  const text = JSON.stringify(value, function (this: unknown, key: string, item: unknown) {
    if (++nodes > MAX_RESULT_NODES) return limit();
    const depth = this && typeof this === 'object' ? depths.get(this) ?? 0 : 0;
    if (depth > MAX_RESULT_DEPTH) return limit();
    if (item && typeof item === 'object') depths.set(item, depth + 1);
    estimatedBytes += Buffer.byteLength(key) + (typeof item === 'string' ? Buffer.byteLength(item) : 0) + 8;
    if (estimatedBytes > MAX_RESULT_BYTES) return limit();
    return item;
  });
  if (typeof text !== 'string' || Buffer.byteLength(text) > MAX_RESULT_BYTES) return limit();
  return text;
}

const messages: Record<ErrorCode, string> = {
  INVALID_INPUT: 'Invalid operation input', UNKNOWN_OPERATION: 'Unknown operation', FORBIDDEN: 'Operation is not permitted',
  CREDENTIAL_COMMANDS_REQUIRED: 'Provision credential commands in the private configuration file',
  CREDENTIAL_MISSING: 'Credential registration is missing; login is required', CREDENTIAL_INVALID: 'Credential registration is invalid; check the configured credential reader',
  AUTH_EXPIRED: 'Authentication expired or invalid', CONFIGURATION_REQUIRED: 'Application setup is required',
  CONFIGURATION_CONFLICT: 'Configuration or credentials changed; read status before retrying',
  CONFIGURATION_UNAVAILABLE: 'Configuration storage is unavailable or unsafe', CREDENTIAL_STORE_UNAVAILABLE: 'Could not check authentication; credential storage is unavailable',
  WRITE_UNCERTAIN: 'Credential write could not be verified', LOGIN_IN_PROGRESS: 'Login is already in progress', LOGIN_CANCELLED: 'Login was cancelled',
  LOGIN_RESULT_INVALID: 'Browser login returned an invalid registration; nothing was saved; start login again',
  LOGIN_UNAVAILABLE: 'Login is unavailable until the process restarts; this request started nothing',
  INVALID_CONFIG: 'Configuration is invalid or upstream destination is unsupported', TIMEOUT: 'Operation timed out; its remote outcome may be unknown',
  OUTPUT_INVALID: 'Result could not be encoded within safe JSON limits', UPSTREAM_ERROR: 'Alexa integration failed', INTERNAL_ERROR: 'Operation failed',
};
/**
 * operation names the next step: a capability, or `restart` for the process that ran the failed login.
 * retrySafe is true only when the failed operation is known to have had no business effect.
 * restartBeforeLogin marks a process that refuses login until it restarts; other steps still work in it.
 */
export type Recovery = Readonly<{ operation: string; retrySafe: boolean; restartBeforeLogin?: true }>;
const recoveries: Partial<Record<ErrorCode, Recovery>> = {
  CONFIGURATION_REQUIRED: { operation: 'setup', retrySafe: true },
  INVALID_CONFIG: { operation: 'get_config_status', retrySafe: true },
  CONFIGURATION_CONFLICT: { operation: 'get_config_status', retrySafe: false },
  CREDENTIAL_COMMANDS_REQUIRED: { operation: 'get_config_status', retrySafe: false },
  CREDENTIAL_MISSING: { operation: 'login', retrySafe: true },
  CREDENTIAL_INVALID: { operation: 'get_auth_status', retrySafe: false },
  AUTH_EXPIRED: { operation: 'login', retrySafe: false },
  CREDENTIAL_STORE_UNAVAILABLE: { operation: 'get_auth_status', retrySafe: false },
  WRITE_UNCERTAIN: { operation: 'get_auth_status', retrySafe: false },
  LOGIN_IN_PROGRESS: { operation: 'get_auth_status', retrySafe: false },
  LOGIN_RESULT_INVALID: { operation: 'login', retrySafe: true },
};
const reconcile: Recovery = { operation: 'get_auth_status', retrySafe: false };

/**
 * Shared by CLI and MCP error results and failed login attempt status. The code gives the default; the login
 * diagnostics refine it. A login that reached the credential write may have replaced the stored registration,
 * whatever failed afterwards. A failed proxy cleanup, reported in cleanupDiagnostic, makes the process refuse
 * another login until it restarts; a refused login carries the cleanup diagnostic of the attempt that failed.
 */
export function safeRecovery(code: ErrorCode, diagnostic?: Diagnostic, cleanupDiagnostic?: LoginDiagnostic): Recovery | undefined {
  const login = diagnostic?.component === 'authentication' ? diagnostic : undefined;
  const recovery = login?.writeDisposition || cleanupDiagnostic?.writeDisposition ? reconcile : recoveries[code];
  if (!cleanupDiagnostic) return recovery;
  // Status and configuration steps still work in this process; only a login needs the restart first.
  if (recovery && recovery.operation !== 'login') return { ...recovery, restartBeforeLogin: true };
  // No write was reached, so the failed login had no effect the application controls.
  return { operation: 'restart', retrySafe: recovery?.retrySafe ?? true, restartBeforeLogin: true };
}
const exact = new Set([
  'Session verification timed out', 'Alexa operation timed out; its remote outcome may be unknown',
  'Amazon page must be a supported Amazon domain', 'Alexa returned an unsupported service endpoint',
  'Alexa request destination is not a supported Amazon host', 'Alexa service rate limit exceeded',
  'Configuration or credentials changed during session acquisition; retry the operation',
]);

/** Classify known error categories; never copy exception text, even when redaction would appear sufficient. */
export function safeFailureMessage(code: ErrorCode, error: unknown): string {
  if (error instanceof OperationError && exact.has(error.message)) return error.message;
  if (code === 'UPSTREAM_ERROR' && error instanceof Error && /^Unknown Device(?:\s|$)/i.test(error.message)) return 'Unknown Device';
  return messages[code] ?? 'Operation failed';
}
