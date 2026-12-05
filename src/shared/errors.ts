import type { Diagnostic } from './diagnostics';

export const EXIT_OK = 0;
export const EXIT_ERROR = 1;
export const EXIT_AUTH = 2;

export type ErrorCode =
  | 'INVALID_INPUT' | 'UNKNOWN_OPERATION' | 'FORBIDDEN'
  | 'CREDENTIAL_COMMANDS_REQUIRED' | 'CREDENTIAL_MISSING' | 'CREDENTIAL_INVALID' | 'AUTH_EXPIRED'
  | 'CONFIGURATION_REQUIRED' | 'CONFIGURATION_CONFLICT' | 'CONFIGURATION_UNAVAILABLE'
  | 'CREDENTIAL_STORE_UNAVAILABLE' | 'WRITE_UNCERTAIN' | 'LOGIN_IN_PROGRESS' | 'LOGIN_CANCELLED' | 'LOGIN_RESULT_INVALID' | 'LOGIN_UNAVAILABLE'
  | 'INVALID_CONFIG' | 'TIMEOUT' | 'OUTPUT_INVALID' | 'UPSTREAM_ERROR' | 'INTERNAL_ERROR';

export class OperationError extends Error {
  constructor(message: string, readonly code: ErrorCode, readonly diagnostic?: Diagnostic) {
    super(message);
    this.name = 'OperationError';
  }
}

export class CliError extends OperationError {
  readonly exitCode: number;

  constructor(message: string, exitCode: number = EXIT_ERROR, code: ErrorCode = 'INVALID_INPUT') {
    super(message, code);
    this.name = 'CliError';
    this.exitCode = exitCode;
  }
}

export class AuthExpiredError extends OperationError {
  readonly exitCode = EXIT_AUTH;

  constructor(message = 'Authentication expired or invalid') {
    super(message, 'AUTH_EXPIRED');
    this.name = 'AuthExpiredError';
  }
}

export function isAuthError(err: unknown): boolean {
  if (err instanceof AuthExpiredError) return true;
  if (!err || typeof err !== 'object') return false;
  const record = err as { code?: unknown; message?: unknown; statusCode?: unknown };
  if (record.code === 'AUTH_EXPIRED' || record.statusCode === 401) return true;
  const message = typeof record.message === 'string' ? record.message : '';
  return (
    message.includes('401 Unauthorized') ||
    message.includes('Cookie invalid') ||
    message.includes('no csrf found')
  );
}

export function errorText(err: unknown): string {
  if (err instanceof Error) return err.message || err.name;
  if (typeof err === 'string') return err;
  try {
    return JSON.stringify(err) ?? 'Unknown error';
  } catch {
    return 'Unknown error';
  }
}
