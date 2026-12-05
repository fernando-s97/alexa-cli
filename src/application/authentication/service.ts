import { randomUUID } from 'node:crypto';
import { performance } from 'node:perf_hooks';
import { noObserver, type Observer, type Stage, type Outcome, type EventReason } from '../../shared/observability';
import { isDeepStrictEqual } from 'node:util';
import type { Configuration, ConfigurationRepository, ConfigurationSnapshot } from '../configuration/contract';
import { validateStoredRegistration, type RegistrationRecord } from '../credentials/registration';
import type { CredentialStore } from '../credentials/store';
import { OperationError, type ErrorCode } from '../../shared/errors';
import type { CredentialDiagnostic, LoginDiagnostic, LoginStage, LoginReason, WriteDisposition } from '../../shared/diagnostics';
import { safeRecovery, type Recovery } from '../../security/output-boundary';

export interface BrowserAttempt {
  /** Resolves with the private loopback URL once the browser proxy is ready. */
  readonly ready: Promise<string>;
  readonly registration: Promise<unknown>;
  /** Releases what the attempt owns, ready or not; rejects when the release cannot be confirmed. */
  close(): Promise<void>;
}

export interface BrowserLogin {
  /** Starts an attempt and hands it over at once: the caller closes it however the attempt ends. */
  begin(configuration: Configuration, signal: AbortSignal, deviceName?: string): BrowserAttempt;
}

/** Refuses a login before it starts. cleanupDiagnostic belongs to the earlier attempt, with its write if it had one. */
export class LoginUnavailableError extends OperationError {
  constructor(readonly cleanupDiagnostic: LoginDiagnostic) {
    super('Login is unavailable until the process restarts', 'LOGIN_UNAVAILABLE');
    this.name = 'LoginUnavailableError';
  }
}

export type StoreFactory = (configuration: Configuration) => CredentialStore;
export type VerifyRegistration = (configuration: Configuration, registration: RegistrationRecord, signal: AbortSignal) => Promise<void>;
type Persisted = { state: 'missing' } | { state: 'invalid'; diagnostic?: CredentialDiagnostic } | { state: 'present'; registration: RegistrationRecord };
export type LoginState = 'starting' | 'pending' | 'verifying' | 'persisting' | 'reconciling' | 'ready' | 'failed' | 'cancelled' | 'expired';
export type LoginStatus = {
  id: string;
  state: LoginState;
  expiresAt?: number;
  url?: string;
  error?: ErrorCode;
  recovery?: Recovery;
  diagnostic?: LoginDiagnostic;
  cleanupDiagnostic?: LoginDiagnostic;
  writeDiagnostic?: CredentialDiagnostic;
  writeDisposition?: WriteDisposition;
};

interface Attempt {
  id: string;
  state: LoginState;
  expiresAt?: number;
  url?: string;
  error?: ErrorCode;
  diagnostic?: LoginDiagnostic;
  cleanupDiagnostic?: LoginDiagnostic;
  writeDiagnostic?: CredentialDiagnostic;
  writeDisposition?: WriteDisposition;
  stage: LoginStage;
  stageStartedAt: number;
  controller: AbortController;
  timer?: ReturnType<typeof setTimeout>;
  running: boolean;
  done: Promise<void>;
  finishDone: () => void;
  dispatched: boolean;
  browser?: BrowserAttempt;
}

function failure(code: ErrorCode, message: string, detail?: LoginDiagnostic): OperationError { return new OperationError(message, code, detail); }
function credentialDetail(error: unknown): CredentialDiagnostic | undefined {
  return error instanceof OperationError && error.diagnostic?.component === 'credential_store' ? error.diagnostic : undefined;
}
function loginDetail(attempt: Attempt, reason: LoginReason, cause?: CredentialDiagnostic): LoginDiagnostic {
  return { schemaVersion: 1, id: randomUUID(), component: 'authentication', attemptId: attempt.id,
    stage: attempt.stage, reason, ...(cause ? { cause } : {}),
    ...(attempt.writeDiagnostic ? { writeDiagnostic: attempt.writeDiagnostic } : {}),
    ...(attempt.writeDisposition ? { writeDisposition: attempt.writeDisposition } : {}) };
}
function cancellation(attempt: Attempt): void {
  attempt.controller.signal.throwIfAborted();
}

function waitForRegistration(browser: BrowserAttempt, signal: AbortSignal): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const abort = () => reject(signal.reason);
    const finish = () => signal.removeEventListener('abort', abort);
    signal.addEventListener('abort', abort, { once: true });
    void browser.registration.then(
      value => { finish(); resolve(value); },
      error => { finish(); reject(error); },
    );
    if (signal.aborted) { finish(); abort(); }
  });
}

async function persisted(store: CredentialStore, signal?: AbortSignal): Promise<Persisted> {
  try { return await store.read(signal); }
  catch (err) {
    if (err instanceof OperationError && err.code === 'CREDENTIAL_INVALID') return { state: 'invalid', diagnostic: credentialDetail(err) };
    throw err;
  }
}

export async function requireConfiguration(repository: ConfigurationRepository): Promise<ConfigurationSnapshot> {
  const current = await repository.read();
  if (!current) throw failure('CONFIGURATION_REQUIRED', 'Application setup is required');
  if (!current.configuration.credentialStore) throw failure('CREDENTIAL_COMMANDS_REQUIRED', 'Provision credential commands in the private configuration file');
  return current;
}

/** Login and session acquisition share this repository/store authority; no credential cache. */
export class RegistrationAuthority {
  constructor(readonly repository: ConfigurationRepository, readonly store: StoreFactory) {}
  async read(signal?: AbortSignal): Promise<{ snapshot: ConfigurationSnapshot; registration: RegistrationRecord }> {
    const snapshot = await requireConfiguration(this.repository);
    signal?.throwIfAborted();
    const current = await this.store(snapshot.configuration).read(signal);
    signal?.throwIfAborted();
    if (current.state === 'missing') throw failure('CREDENTIAL_MISSING', 'Credential registration is missing; login is required');
    return { snapshot, registration: current.registration };
  }
}

function status(attempt: Attempt): LoginStatus {
  const recovery = attempt.error ? safeRecovery(attempt.error, attempt.diagnostic, attempt.cleanupDiagnostic) : undefined;
  return {
    id: attempt.id, state: attempt.state,
    ...(attempt.expiresAt === undefined ? {} : { expiresAt: attempt.expiresAt }),
    ...(attempt.state === 'pending' && attempt.url ? { url: attempt.url } : {}),
    ...(attempt.error ? { error: attempt.error } : {}),
    ...(recovery ? { recovery } : {}),
    ...(attempt.diagnostic ? { diagnostic: attempt.diagnostic } : {}),
    ...(attempt.cleanupDiagnostic ? { cleanupDiagnostic: attempt.cleanupDiagnostic } : {}),
    ...(attempt.writeDiagnostic ? { writeDiagnostic: attempt.writeDiagnostic } : {}),
    ...(attempt.writeDisposition ? { writeDisposition: attempt.writeDisposition } : {}),
  };
}

function safeLoopbackUrl(value: string): string {
  const match = /^http:\/\/127\.0\.0\.1:(\d{1,5})\/?$/.exec(value);
  const port = Number(match?.[1]);
  if (match && Number.isInteger(port) && port >= 1 && port <= 65535) return 'http://127.0.0.1:' + port + '/';
  throw failure('UPSTREAM_ERROR', 'Browser login did not provide a valid loopback URL');
}

/** One attempt owner per process; storage commit uses the configuration resource reservation. */
export class AuthenticationService {
  private active?: Attempt;
  /** Set once a proxy cleanup fails; the process then refuses every later login. */
  private cleanupFailure?: LoginDiagnostic;
  constructor(private readonly authority: RegistrationAuthority,
              private readonly browser: BrowserLogin,
              private readonly verify: VerifyRegistration, private readonly observer: Observer = noObserver) {}

  getStatus(id?: string): LoginStatus | undefined {
    const attempt = this.active;
    return attempt && (!id || id === attempt.id) ? status(attempt) : undefined;
  }

  async start(deviceName?: string): Promise<LoginStatus> {
    if (this.cleanupFailure) throw new LoginUnavailableError(this.cleanupFailure);
    if (this.active?.running) throw failure('LOGIN_IN_PROGRESS', 'Login is already in progress');
    let finishDone!: () => void;
    const done = new Promise<void>(resolve => { finishDone = resolve; });
    const attempt: Attempt = { id: randomUUID(), state: 'starting', running: true, done, finishDone,
      dispatched: false, stage: 'configuration', stageStartedAt: performance.now(), controller: new AbortController() };
    this.active = attempt;
    this.observer.event('login_configuration', 'start', { attemptId: attempt.id });
    try {
      const current = await requireConfiguration(this.authority.repository);
      cancellation(attempt);
      const timeout = current.configuration.authentication.timeoutSeconds * 1000;
      attempt.expiresAt = Date.now() + timeout;
      attempt.timer = setTimeout(() => this.abort(attempt, 'expired'), timeout);
      this.moveStage(attempt, 'baseline_read');
      await this.authority.store(current.configuration).read(attempt.controller.signal);
      cancellation(attempt);
      this.moveStage(attempt, 'browser');
      // From here finish() closes the attempt, even if it never becomes ready.
      attempt.browser = this.browser.begin(current.configuration, attempt.controller.signal, deviceName);
      // Attach a handler even if readiness or its validation fails.
      void attempt.browser.registration.catch(() => undefined);
      const url = await attempt.browser.ready;
      cancellation(attempt);
      attempt.url = safeLoopbackUrl(url);
      attempt.state = 'pending';
      void this.complete(attempt, current);
      return status(attempt);
    } catch (err) {
      this.fail(attempt, err);
      await this.finish(attempt);
      return status(attempt);
    }
  }

  async wait(id: string): Promise<LoginStatus> {
    const attempt = this.active;
    if (!attempt || attempt.id !== id) throw failure('INVALID_INPUT', 'Unknown login attempt');
    await attempt.done;
    return status(attempt);
  }

  async shutdown(): Promise<void> {
    const attempt = this.active;
    if (!attempt) return;
    this.abort(attempt, 'cancelled');
    await attempt.done;
  }

  cancel(id: string): LoginStatus {
    const attempt = this.active;
    if (!attempt || attempt.id !== id) throw failure('INVALID_INPUT', 'Unknown login attempt');
    this.abort(attempt, 'cancelled');
    return status(attempt);
  }

  private stageEvent(attempt: Attempt, outcome: Outcome, diagnosticId?: string, reason?: EventReason): void {
    const stage: Stage = `login_${attempt.stage}`;
    this.observer.event(stage, outcome, { attemptId: attempt.id, diagnosticId, reason,
      ...(outcome === 'start' ? {} : { elapsedMs: performance.now() - attempt.stageStartedAt }) });
  }

  private moveStage(attempt: Attempt, next: LoginStage): void {
    if (!(attempt.stage === 'write' && attempt.state === 'reconciling')) this.stageEvent(attempt, 'ok');
    attempt.stage = next;
    attempt.stageStartedAt = performance.now();
    this.stageEvent(attempt, 'start');
  }

  private abort(attempt: Attempt, state: 'cancelled' | 'expired'): void {
    if (!attempt.running || attempt.dispatched ||
        ['ready', 'failed', 'cancelled', 'expired'].includes(attempt.state)) return;
    attempt.state = state;
    this.stageEvent(attempt, state);
    attempt.controller.abort(failure(state === 'expired' ? 'TIMEOUT' : 'LOGIN_CANCELLED', 'Login attempt ended'));
  }

  private fail(attempt: Attempt, err: unknown): void {
    if (attempt.state === 'cancelled' || attempt.state === 'expired') return;
    attempt.state = 'failed';
    attempt.error = err instanceof OperationError ? err.code : 'UPSTREAM_ERROR';
    attempt.diagnostic = err instanceof OperationError && err.diagnostic?.component === 'authentication'
      ? err.diagnostic : loginDetail(attempt, 'operation_failed', credentialDetail(err));
    this.stageEvent(attempt, 'error', attempt.diagnostic.id, attempt.diagnostic.reason);
  }

  private async complete(attempt: Attempt, current: ConfigurationSnapshot): Promise<void> {
    let verified = false;
    try {
      if (!attempt.browser) throw failure('INTERNAL_ERROR', 'Browser login is unavailable');
      const received = await waitForRegistration(attempt.browser, attempt.controller.signal);
      cancellation(attempt);
      attempt.state = 'verifying';
      this.moveStage(attempt, 'candidate_verification');
      let candidate: RegistrationRecord;
      // The browser result is at fault, not the configured store; nothing has been written yet.
      try { candidate = validateStoredRegistration(JSON.stringify(received)); }
      catch { throw failure('LOGIN_RESULT_INVALID', 'Browser returned invalid registration', loginDetail(attempt, 'candidate_invalid')); }
      await this.verify(current.configuration, candidate, attempt.controller.signal);
      cancellation(attempt);
      this.moveStage(attempt, 'precommit_read');
      await this.authority.repository.withCurrent(current.revision, async snapshot => {
        cancellation(attempt);
        const store = this.authority.store(snapshot.configuration);
        // The configured store holds one registration. An explicit verified login replaces it.
        await store.read(attempt.controller.signal);
        cancellation(attempt);
        attempt.state = 'persisting';
        this.moveStage(attempt, 'write');
        // From this point cancellation cannot imply rollback; reconcile independently.
        attempt.dispatched = true;
        if (attempt.timer) clearTimeout(attempt.timer);
        let uncertain: boolean;
        try {
          const result = await store.write(candidate);
          uncertain = result.state === 'uncertain';
          attempt.writeDisposition = result.state;
          if (result.state === 'uncertain') attempt.writeDiagnostic = result.diagnostic;
        }
        catch (err) {
          const cause = credentialDetail(err);
          attempt.writeDiagnostic = cause;
          attempt.writeDisposition = cause?.dispatch === 'not_dispatched' ? 'not_dispatched' : 'unknown';
          if (err instanceof OperationError && err.code === 'CREDENTIAL_STORE_UNAVAILABLE' && cause?.dispatch !== 'possibly_dispatched') throw err;
          uncertain = true;
        }
        if (uncertain) {
          attempt.state = 'reconciling';
          this.stageEvent(attempt, 'uncertain', attempt.writeDiagnostic?.id, attempt.writeDiagnostic?.reason);
        }
        this.moveStage(attempt, 'post_write_readback');
        let stored: Persisted;
        try { stored = await persisted(store); }
        catch (err) { throw failure('WRITE_UNCERTAIN', 'Credential write could not be verified',
          loginDetail(attempt, 'readback_unavailable', credentialDetail(err))); }
        if (stored.state === 'missing') throw failure('WRITE_UNCERTAIN', 'Credential write could not be verified',
          loginDetail(attempt, 'readback_missing'));
        if (stored.state === 'invalid') throw failure('WRITE_UNCERTAIN', 'Credential write could not be verified',
          loginDetail(attempt, 'readback_invalid', stored.diagnostic));
        this.moveStage(attempt, 'comparison');
        if (!isDeepStrictEqual(candidate, stored.registration)) {
          throw failure('WRITE_UNCERTAIN', 'Stored credential differs from login result', loginDetail(attempt, 'readback_mismatch'));
        }
        this.moveStage(attempt, 'post_write_verification');
        // An acknowledgement or matching readback alone is not an authenticated session.
        await this.verify(snapshot.configuration, stored.registration, new AbortController().signal);
        verified = true;
      });
    } catch (err) { this.fail(attempt, err); }
    finally { await this.finish(attempt, verified); }
  }

  private async finish(attempt: Attempt, verified = false): Promise<void> {
    if (attempt.timer) clearTimeout(attempt.timer);
    if (verified) this.stageEvent(attempt, 'ok');
    attempt.stage = 'cleanup';
    attempt.stageStartedAt = performance.now();
    this.stageEvent(attempt, 'start');
    try {
      await attempt.browser?.close();
      this.stageEvent(attempt, 'ok');
      if (verified) attempt.state = 'ready';
    }
    catch {
      attempt.state = 'failed';
      attempt.cleanupDiagnostic = loginDetail(attempt, 'cleanup_failed');
      this.cleanupFailure = attempt.cleanupDiagnostic;
      attempt.error ??= 'UPSTREAM_ERROR';
      attempt.diagnostic ??= attempt.cleanupDiagnostic;
      this.stageEvent(attempt, 'error', attempt.cleanupDiagnostic.id, attempt.cleanupDiagnostic.reason);
    } finally {
      attempt.running = false;
      attempt.browser = undefined;
      attempt.url = undefined;
      this.observer.event('login_terminal', attempt.state === 'ready' ? 'ok' : attempt.state === 'cancelled' || attempt.state === 'expired' ? attempt.state : 'error',
        { attemptId: attempt.id, diagnosticId: attempt.diagnostic?.id, reason: attempt.diagnostic?.reason });
      attempt.finishDone();
    }
  }
}
