/** Safe diagnostic contracts. Never attach raw provider output, inputs or Error objects. */
export type CredentialReason =
  | 'invalid_path' | 'cancelled' | 'spawn_failed' | 'timeout' | 'nonzero_exit' | 'terminated'
  | 'stdout_limit' | 'stderr_limit' | 'stdout_failure' | 'stderr_failure' | 'stdin_failure'
  | 'invalid_utf8' | 'invalid_json' | 'invalid_schema' | 'input_limit' | 'invalid_limits' | 'unknown';

export type CredentialDiagnostic = Readonly<{
  schemaVersion: 1;
  id: string;
  component: 'credential_store';
  operation: 'read' | 'write';
  reason: CredentialReason;
  elapsedMs: number;
  timeoutMs: number;
  maxBytes: number;
  dispatch: 'not_dispatched' | 'possibly_dispatched';
  osCode?: 'ENOENT' | 'EACCES' | 'EPERM' | 'EAGAIN' | 'ENOMEM' | 'ENOTDIR' | 'ENOEXEC' | 'OTHER';
  exitCode?: number;
  signal?: 'SIGTERM' | 'SIGKILL' | 'SIGINT' | 'SIGHUP' | 'SIGABRT' | 'OTHER';
}>;

export type LoginStage = 'configuration' | 'baseline_read' | 'browser' | 'candidate_verification' |
  'precommit_read' | 'write' | 'post_write_readback' | 'comparison' | 'post_write_verification' | 'cleanup';

export type LoginReason = 'operation_failed' | 'candidate_invalid' | 'readback_unavailable' | 'readback_missing' |
  'readback_invalid' | 'readback_mismatch' | 'cleanup_failed';

export type WriteDisposition = 'acknowledged' | 'uncertain' | 'not_dispatched' | 'unknown';

export type LoginDiagnostic = Readonly<{
  schemaVersion: 1;
  id: string;
  component: 'authentication';
  attemptId: string;
  stage: LoginStage;
  reason: LoginReason;
  cause?: CredentialDiagnostic;
  writeDisposition?: WriteDisposition;
  writeDiagnostic?: CredentialDiagnostic;
}>;

export type Diagnostic = CredentialDiagnostic | LoginDiagnostic;
