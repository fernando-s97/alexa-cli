import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { performance } from 'node:perf_hooks';
import type { CredentialDiagnostic, CredentialReason } from '../../shared/diagnostics';
import type { CredentialCommand } from '../../application/configuration/contract';
import { validateStoredRegistration, type RegistrationRecord } from '../../application/credentials/registration';
import type { CredentialRead, CredentialStore, CredentialWrite } from '../../application/credentials/store';
import { OperationError } from '../../shared/errors';
import { isFullyQualifiedPath } from '../configuration/path';

const DEFAULT_TIMEOUT_MS = 15000;
const DEFAULT_MAX_BYTES = 1024 * 1024;
const BASE_ENV = ['PATH', 'HOME', 'USERPROFILE', 'LOCALAPPDATA', 'APPDATA', 'SYSTEMROOT',
  'WINDIR', 'TEMP', 'TMP', 'TMPDIR', 'LANG', 'LC_ALL', 'SSL_CERT_FILE', 'SSL_CERT_DIR'];

type Limits = { timeoutMs: number; maxBytes: number };
type CommandContext = Omit<CredentialDiagnostic, 'reason' | 'elapsedMs' | 'dispatch' | 'osCode' | 'exitCode' | 'signal'>;
type CommandOutcome =
  | { state: 'completed'; stdout: Buffer; context: CommandContext; startedAt: number }
  | { state: 'failed'; possiblyDispatched: boolean; diagnostic: CredentialDiagnostic };

function contextFor(operation: 'read' | 'write', limits: Limits): CommandContext {
  return { schemaVersion: 1, id: randomUUID(), component: 'credential_store', operation,
    timeoutMs: limits.timeoutMs, maxBytes: limits.maxBytes };
}

function diagnostic(context: CommandContext, startedAt: number, reason: CredentialReason,
                    possiblyDispatched: boolean,
                    extra: Pick<CredentialDiagnostic, 'osCode' | 'exitCode' | 'signal'> = {}): CredentialDiagnostic {
  return { ...context, reason, elapsedMs: Math.max(0, Math.round(performance.now() - startedAt)),
    dispatch: possiblyDispatched ? 'possibly_dispatched' : 'not_dispatched', ...extra };
}

function safeOsCode(error: unknown): CredentialDiagnostic['osCode'] {
  const code = error && typeof error === 'object' && 'code' in error ? error.code : undefined;
  switch (code) {
    case 'ENOENT': case 'EACCES': case 'EPERM': case 'EAGAIN': case 'ENOMEM': case 'ENOTDIR': case 'ENOEXEC': return code;
    default: return 'OTHER';
  }
}

function safeSignal(signal: string): CredentialDiagnostic['signal'] {
  switch (signal) {
    case 'SIGTERM': case 'SIGKILL': case 'SIGINT': case 'SIGHUP': case 'SIGABRT': return signal;
    default: return 'OTHER';
  }
}

const unavailable = (detail?: CredentialDiagnostic) => new OperationError('Credential store command unavailable', 'CREDENTIAL_STORE_UNAVAILABLE', detail);
const invalid = (detail?: CredentialDiagnostic) => new OperationError('Credential registration is invalid', 'CREDENTIAL_INVALID', detail);

function selectedEnvironment(command: CredentialCommand, source: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const canonical = (name: string) => process.platform === 'win32' ? name.toUpperCase() : name;
  const allowed = new Set([...BASE_ENV, ...command.inheritEnv].map(canonical));
  return Object.fromEntries(Object.entries(source).filter(([name, value]) =>
    value !== undefined && name.toUpperCase() !== 'ALEXA_REGISTRATION' && allowed.has(canonical(name))));
}

function runCommand(command: CredentialCommand, env: NodeJS.ProcessEnv, limits: Limits,
                    input?: Buffer, signal?: AbortSignal): Promise<CommandOutcome> {
  const context = contextFor(input === undefined ? 'read' : 'write', limits);
  const startedAt = performance.now();
  const failed = (reason: CredentialReason, possiblyDispatched: boolean,
                  extra?: Pick<CredentialDiagnostic, 'osCode' | 'exitCode' | 'signal'>): CommandOutcome =>
    ({ state: 'failed', possiblyDispatched, diagnostic: diagnostic(context, startedAt, reason, possiblyDispatched, extra) });
  if (signal?.aborted) return Promise.resolve(failed('cancelled', false));
  if (!isFullyQualifiedPath(command.command)) return Promise.resolve(failed('invalid_path', false));
  return new Promise(resolve => {
    let child;
    try {
      child = spawn(command.command, command.args, {
        shell: false, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'],
        env: selectedEnvironment(command, env),
      });
    } catch (error) {
      resolve(failed('spawn_failed', false, { osCode: safeOsCode(error) }));
      return;
    }
    let settled = false, started = false, bytes = 0, stdinComplete = input === undefined;
    let stderrBytes = 0;
    const chunks: Buffer[] = [];
    const complete = (outcome: CommandOutcome, terminate = false) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal?.removeEventListener('abort', abort);
      if (terminate) {
        // Best effort for the direct child. Descendants/backend effects are not cancellable by this port.
        try { child.kill('SIGKILL'); } catch { /* no raw error */ }
        child.stdin.destroy();
        child.stdout.destroy();
        child.stderr.destroy();
        child.unref();
      }
      resolve(outcome);
    };
    const fail = (reason: CredentialReason, possiblyDispatched = true,
                  extra?: Pick<CredentialDiagnostic, 'osCode' | 'exitCode' | 'signal'>) =>
      complete(failed(reason, possiblyDispatched, extra), true);
    const abort = () => fail('cancelled');
    const timer = setTimeout(() => fail('timeout'), limits.timeoutMs);
    child.on('spawn', () => { started = true; });
    child.on('error', error => fail(started ? 'unknown' : 'spawn_failed', started, { osCode: safeOsCode(error) }));
    child.stdout.on('data', (chunk: Buffer) => {
      if (settled) return;
      bytes += chunk.length;
      if (bytes > limits.maxBytes) { fail('stdout_limit'); return; }
      if (input === undefined) chunks.push(chunk);
    });
    child.stderr.on('data', (chunk: Buffer) => {
      if (settled) return;
      stderrBytes += chunk.length;
      if (stderrBytes > limits.maxBytes) fail('stderr_limit');
    });
    child.stdout.on('error', () => fail('stdout_failure'));
    child.stderr.on('error', () => fail('stderr_failure'));
    child.stdin.on('error', () => { if (input !== undefined) fail('stdin_failure'); });
    child.on('close', (exitCode, exitSignal) => {
      if (exitSignal) {
        complete(failed('terminated', started, { signal: safeSignal(exitSignal) }));
      } else if (exitCode !== 0) {
        complete(failed(exitCode === null ? 'unknown' : 'nonzero_exit', started,
          exitCode !== null && Number.isSafeInteger(exitCode) ? { exitCode } : {}));
      } else if (!stdinComplete) {
        complete(failed('stdin_failure', started));
      } else {
        complete({ state: 'completed', stdout: Buffer.concat(chunks), context, startedAt });
      }
    });
    signal?.addEventListener('abort', abort, { once: true });
    if (signal?.aborted) { abort(); return; }
    try {
      child.stdin.end(input, () => { stdinComplete = true; });
    } catch { fail('stdin_failure'); }
  });
}

/** No shell, no provider SDK, no credential file or output passthrough. */
export class CommandCredentialStore implements CredentialStore {
  private readonly limits: Limits;
  constructor(private readonly commands: { read: CredentialCommand; write: CredentialCommand },
              private readonly env: NodeJS.ProcessEnv = process.env,
              limits: Partial<Limits> = {}) {
    this.limits = { timeoutMs: DEFAULT_TIMEOUT_MS, maxBytes: DEFAULT_MAX_BYTES, ...limits };
    if (!Number.isSafeInteger(this.limits.timeoutMs) || this.limits.timeoutMs < 1 ||
        this.limits.timeoutMs > 120000 || !Number.isSafeInteger(this.limits.maxBytes) ||
        this.limits.maxBytes < 1 || this.limits.maxBytes > 16 * DEFAULT_MAX_BYTES) throw unavailable();
  }

  async read(signal?: AbortSignal): Promise<CredentialRead> {
    const result = await runCommand(this.commands.read, this.env, this.limits, undefined, signal);
    if (result.state === 'failed') throw unavailable(result.diagnostic);
    let text: string;
    try { text = new TextDecoder('utf-8', { fatal: true }).decode(result.stdout); }
    catch { throw invalid(diagnostic(result.context, result.startedAt, 'invalid_utf8', true)); }
    if (!text.trim()) return { state: 'missing' };
    try { return { state: 'present', registration: validateStoredRegistration(text) }; }
    catch (error) {
      if (!(error instanceof OperationError) || error.code !== 'CREDENTIAL_INVALID') throw error;
      let reason: CredentialReason = 'invalid_schema';
      try { JSON.parse(text); } catch { reason = 'invalid_json'; }
      throw invalid(diagnostic(result.context, result.startedAt, reason, true));
    }
  }

  async write(registration: RegistrationRecord, signal?: AbortSignal): Promise<CredentialWrite> {
    const context = contextFor('write', this.limits);
    const startedAt = performance.now();
    let payload: Buffer;
    try {
      const json = JSON.stringify(registration);
      validateStoredRegistration(json);
      payload = Buffer.from(json, 'utf8');
    } catch { throw invalid(diagnostic(context, startedAt, 'invalid_schema', false)); }
    if (payload.length > this.limits.maxBytes) throw invalid(diagnostic(context, startedAt, 'input_limit', false));
    const result = await runCommand(this.commands.write, this.env, this.limits, payload, signal);
    if (result.state === 'completed') return { state: 'acknowledged' };
    if (result.possiblyDispatched) return { state: 'uncertain', diagnostic: result.diagnostic };
    throw unavailable(result.diagnostic);
  }
}
