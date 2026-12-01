import { spawn } from 'node:child_process';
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
type CommandOutcome =
  | { state: 'completed'; stdout: Buffer }
  | { state: 'failed'; possiblyDispatched: boolean };

const unavailable = () => new OperationError('Credential store command unavailable', 'CREDENTIAL_STORE_UNAVAILABLE');
const invalid = () => new OperationError('Credential registration is invalid', 'CREDENTIAL_INVALID');

function selectedEnvironment(command: CredentialCommand, source: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const canonical = (name: string) => process.platform === 'win32' ? name.toUpperCase() : name;
  const allowed = new Set([...BASE_ENV, ...command.inheritEnv].map(canonical));
  return Object.fromEntries(Object.entries(source).filter(([name, value]) =>
    value !== undefined && name.toUpperCase() !== 'ALEXA_REGISTRATION' && allowed.has(canonical(name))));
}

function runCommand(command: CredentialCommand, env: NodeJS.ProcessEnv, limits: Limits,
                    input?: Buffer, signal?: AbortSignal): Promise<CommandOutcome> {
  if (signal?.aborted || !isFullyQualifiedPath(command.command)) {
    return Promise.resolve({ state: 'failed', possiblyDispatched: false });
  }
  return new Promise(resolve => {
    let child;
    try {
      child = spawn(command.command, command.args, {
        shell: false, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'],
        env: selectedEnvironment(command, env),
      });
    } catch {
      resolve({ state: 'failed', possiblyDispatched: false });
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
    const fail = (possiblyDispatched = true) => complete({ state: 'failed', possiblyDispatched }, true);
    const abort = () => fail();
    const timer = setTimeout(abort, limits.timeoutMs);
    child.on('spawn', () => { started = true; });
    child.on('error', () => fail(started));
    child.stdout.on('data', (chunk: Buffer) => {
      if (settled) return;
      bytes += chunk.length;
      if (bytes > limits.maxBytes) { fail(); return; }
      if (input === undefined) chunks.push(chunk);
    });
    child.stderr.on('data', (chunk: Buffer) => {
      if (settled) return;
      stderrBytes += chunk.length;
      if (stderrBytes > limits.maxBytes) fail();
    });
    child.stdout.on('error', () => fail());
    child.stderr.on('error', () => fail());
    child.stdin.on('error', () => { if (input !== undefined) fail(); });
    child.on('close', (exitCode, exitSignal) => {
      if (exitCode !== 0 || exitSignal || !stdinComplete) {
        complete({ state: 'failed', possiblyDispatched: started });
      } else {
        complete({ state: 'completed', stdout: Buffer.concat(chunks) });
      }
    });
    signal?.addEventListener('abort', abort, { once: true });
    if (signal?.aborted) { abort(); return; }
    try {
      child.stdin.end(input, () => { stdinComplete = true; });
    } catch { fail(); }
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
    if (result.state === 'failed') throw unavailable();
    let text: string;
    try { text = new TextDecoder('utf-8', { fatal: true }).decode(result.stdout); }
    catch { throw invalid(); }
    if (!text.trim()) return { state: 'missing' };
    return { state: 'present', registration: validateStoredRegistration(text) };
  }

  async write(registration: RegistrationRecord, signal?: AbortSignal): Promise<CredentialWrite> {
    let payload: Buffer;
    try {
      const json = JSON.stringify(registration);
      validateStoredRegistration(json);
      payload = Buffer.from(json, 'utf8');
    } catch { throw invalid(); }
    if (payload.length > this.limits.maxBytes) throw invalid();
    const result = await runCommand(this.commands.write, this.env, this.limits, payload, signal);
    if (result.state === 'completed') return { state: 'acknowledged' };
    if (result.possiblyDispatched) return { state: 'uncertain' };
    throw unavailable();
  }
}
