export const EXIT_OK = 0;
export const EXIT_ERROR = 1;
export const EXIT_AUTH = 2;

export class CliError extends Error {
  readonly exitCode: number;

  constructor(message: string, exitCode: number = EXIT_ERROR) {
    super(message);
    this.name = 'CliError';
    this.exitCode = exitCode;
  }
}

export class AuthExpiredError extends Error {
  readonly code = 'AUTH_EXPIRED';
  readonly exitCode = EXIT_AUTH;

  constructor(message = 'Authentication expired or invalid') {
    super(message);
    this.name = 'AuthExpiredError';
  }
}

export function isAuthError(err: unknown): boolean {
  if (err instanceof AuthExpiredError) return true;
  if (!err || typeof err !== 'object') return false;
  const record = err as { code?: unknown; message?: unknown; statusCode?: unknown };
  if (record.code === 'AUTH_EXPIRED' || record.statusCode === 401) return true;
  const message = typeof record.message === 'string' ? record.message : '';
  return /401|unauthorized|authentication expired|authentication invalid|cookie invalid|no csrf found|auth expired/i.test(
    message,
  );
}

export function errorText(err: unknown): string {
  if (err instanceof Error) return err.message || err.name;
  if (typeof err === 'string') return err;
  try {
    return JSON.stringify(err);
  } catch {
    return 'Unknown error';
  }
}
