import type { ExecutionResult } from '../../application/executor';
import { safeRecovery } from '../../security/output-boundary';

export function errorPayload(result: Extract<ExecutionResult, { ok: false }>) {
  const recover = safeRecovery(result.code);
  return { error: { code: result.code, message: result.message, ...(recover ? { recovery: recover } : {}), ...(result.diagnostic ? { diagnostic: result.diagnostic } : {}), ...(result.cleanupDiagnostic ? { cleanupDiagnostic: result.cleanupDiagnostic } : {}) } };
}
