import type { ExecutionResult } from '../../application/executor';
import type { ErrorCode } from '../../shared/errors';

const recovery: Partial<Record<ErrorCode, { operation: string; retrySafe: boolean }>> = {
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
};
export function errorPayload(result: Extract<ExecutionResult, { ok: false }>) {
  const recover = recovery[result.code];
  return { error: { code: result.code, message: result.message, ...(recover ? { recovery: recover } : {}), ...(result.diagnostic ? { diagnostic: result.diagnostic } : {}), ...(result.cleanupDiagnostic ? { cleanupDiagnostic: result.cleanupDiagnostic } : {}) } };
}
