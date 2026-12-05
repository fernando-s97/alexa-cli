import assert from 'node:assert/strict';
import test from 'node:test';
import { AuthenticationService, RegistrationAuthority, type BrowserLogin, type LoginStatus } from '../src/application/authentication/service';
import type { Configuration, ConfigurationRepository, ConfigurationSnapshot } from '../src/application/configuration/contract';
import type { RegistrationRecord } from '../src/application/credentials/registration';
import type { CredentialStore } from '../src/application/credentials/store';
import { OperationError, type ErrorCode } from '../src/shared/errors';
import type { CredentialDiagnostic, LoginDiagnostic } from '../src/shared/diagnostics';

const config: Configuration = {
  schemaVersion: 1, amazon: { region: 'amazon.com.br', language: 'pt-BR' },
  authentication: { timeoutSeconds: 30 },
  credentialStore: { read: { command: '/fixture', args: [], inheritEnv: [] }, write: { command: '/fixture', args: [], inheritEnv: [] } },
};
const old = { localCookie: 'session-id=SYNTHETIC-OLD; csrf=fixture', csrf: 'fixture' };
const candidate = { localCookie: 'session-id=SYNTHETIC-NEW; csrf=fixture', csrf: 'fixture' };
const other = { localCookie: 'session-id=SYNTHETIC-OTHER; csrf=fixture', csrf: 'fixture' };

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}

function fixture(initial: RegistrationRecord | undefined = old) {
  let current: ConfigurationSnapshot | undefined = { configuration: config, revision: 'r1' };
  let stored: RegistrationRecord | undefined = initial;
  let writes = 0, reads = 0, closes = 0, verifies = 0, busy = false;
  let mode: 'acknowledged' | 'uncertain' | 'mismatch' | 'unavailable' = 'acknowledged';
  let pause: Promise<void> | undefined;
  let verifyPause: Promise<void> | undefined;
  let verifyFailure: { code: ErrorCode; afterWrite: boolean } | undefined;
  let readbackFailure: 'timeout' | 'invalid' | 'missing' | undefined;
  let failCleanup = false;
  let initialReadFailure: 'timeout' | 'invalid' | undefined;
  const firstCallback = deferred<unknown>();
  let registration = firstCallback;
  const repository: ConfigurationRepository = {
    location: '/fixture/config.json',
    async read() { return current; },
    async create(configuration) { current = { configuration, revision: 'r1' }; return current; },
    async replace(revision, configuration) {
      if (busy || current?.revision !== revision) throw new OperationError('conflict', 'CONFIGURATION_CONFLICT');
      current = { configuration, revision: 'r2' }; return current;
    },
    async withCurrent(revision, action) {
      if (busy || current?.revision !== revision) throw new OperationError('conflict', 'CONFIGURATION_CONFLICT');
      busy = true;
      try { return await action(current); } finally { busy = false; }
    },
  };
  const store: CredentialStore = {
    async read() {
      reads++;
      const failure = writes > 0 ? readbackFailure : initialReadFailure;
      if (failure) {
        if (failure === 'missing') return { state: 'missing' };
        const detail: CredentialDiagnostic = { schemaVersion: 1, id: 'fixture-read-id', component: 'credential_store',
          operation: 'read', reason: failure === 'timeout' ? 'timeout' : 'invalid_json', elapsedMs: 15000,
          timeoutMs: 15000, maxBytes: 1048576, dispatch: 'possibly_dispatched' };
        throw new OperationError('SYNTHETIC-PRIVATE-PROVIDER-DETAIL',
          failure === 'timeout' ? 'CREDENTIAL_STORE_UNAVAILABLE' : 'CREDENTIAL_INVALID', detail);
      }
      return stored ? { state: 'present', registration: stored } : { state: 'missing' };
    },
    async write(value) {
      writes++;
      if (pause) await pause;
      if (mode === 'unavailable') throw new OperationError('unavailable', 'CREDENTIAL_STORE_UNAVAILABLE');
      stored = mode === 'mismatch' ? other : value;
      return { state: mode === 'uncertain' || mode === 'mismatch' ? 'uncertain' : 'acknowledged' };
    },
  };
  const browser: BrowserLogin = {
    async begin() {
      const callback = registration;
      return { url: 'http://127.0.0.1:8080/', registration: callback.promise,
        async close() { closes++; if (failCleanup) throw new Error('SYNTHETIC-PRIVATE-CLEANUP'); } };
    },
  };
  const authority = new RegistrationAuthority(repository, () => store);
  const service = new AuthenticationService(authority, browser, async (_config, _registration, signal) => {
    verifies++;
    if (verifyPause) await verifyPause;
    signal.throwIfAborted();
    if (verifyFailure && (!verifyFailure.afterWrite || writes > 0)) throw new OperationError('synthetic', verifyFailure.code);
  });
  return { repository, authority, service, browser, store,
    counts: () => ({ writes, reads, closes, verifies }),
    value: () => stored,
    setValue: (value: RegistrationRecord | undefined) => { stored = value; },
    setMode: (value: typeof mode) => { mode = value; },
    setPause: (value: Promise<void>) => { pause = value; },
    setVerifyPause: (value: Promise<void>) => { verifyPause = value; },
    failVerify: (code: ErrorCode = 'AUTH_EXPIRED', afterWrite = false) => { verifyFailure = { code, afterWrite }; },
    setInitialReadFailure: (value: typeof initialReadFailure) => { initialReadFailure = value; },
    setReadbackFailure: (value: typeof readbackFailure) => { readbackFailure = value; },
    failCleanup: () => { failCleanup = true; },
    removeConfig: () => { current = undefined; },
    expireQuickly: () => { current = { configuration: { ...config, authentication: { timeoutSeconds: 0.01 } }, revision: 'r1' }; },
    callback: (value: unknown) => registration.resolve(value),
    completeFirstCallback: (value: unknown) => firstCallback.resolve(value),
    resetBrowser: () => { registration = deferred<unknown>(); },
  };
}

async function until(action: () => boolean): Promise<void> {
  const end = Date.now() + 3000;
  while (!action()) {
    if (Date.now() >= end) assert.fail('timed out waiting for test state');
    await new Promise(resolve => setTimeout(resolve, 5));
  }
}

async function terminal(service: AuthenticationService, id: string): Promise<LoginStatus> {
  await until(() => ['ready', 'failed', 'cancelled', 'expired'].includes(service.getStatus(id)?.state ?? ''));
  return service.getStatus(id)!;
}

void test('explicit login returns private URL, verifies, persists once, reads back and closes', async () => {
  const f = fixture();
  const start = await f.service.start();
  assert.equal(start.state, 'pending');
  assert.equal(start.url, 'http://127.0.0.1:8080/');
  assert.equal(f.counts().writes, 0);
  await assert.rejects(f.service.start(), { code: 'LOGIN_IN_PROGRESS' });
  f.callback(candidate);
  const result = await terminal(f.service, start.id);
  assert.equal(result.state, 'ready');
  assert.equal(result.url, undefined);
  assert.deepEqual(f.value(), candidate);
  assert.deepEqual(f.counts(), { reads: 3, writes: 1, verifies: 2, closes: 1 });
  assert.doesNotMatch(JSON.stringify(result), /SYNTHETIC|csrf/);
});

void test('uncertain write can become ready only after matching readback and session verification', async () => {
  const f = fixture();
  f.setMode('uncertain');
  const a = await f.service.start();
  f.callback(candidate);
  assert.equal((await terminal(f.service, a.id)).state, 'ready');
  assert.equal(f.counts().writes, 1);
  assert.equal(f.counts().verifies, 2);
  const g = fixture();
  g.setMode('mismatch');
  const b = await g.service.start();
  g.callback(candidate);
  assert.deepEqual((await terminal(g.service, b.id)).error, 'WRITE_UNCERTAIN');
  assert.equal(g.counts().writes, 1);
  assert.equal(g.counts().verifies, 1);
});

void test('a changed config rejects a stale login before write', async () => {
  const f = fixture();
  const a = await f.service.start();
  await f.repository.replace('r1', config);
  f.callback(candidate);
  assert.equal((await terminal(f.service, a.id)).error, 'CONFIGURATION_CONFLICT');
  assert.equal(f.counts().writes, 0);
});

void test('a verified explicit login replaces the registration written by another process', async () => {
  const f = fixture();
  const first = await f.service.start();
  f.resetBrowser();
  const secondProcess = new AuthenticationService(f.authority, f.browser, async () => {});
  const second = await secondProcess.start();
  f.callback(other);
  assert.equal((await secondProcess.wait(second.id)).state, 'ready');
  assert.deepEqual(f.value(), other);
  // The first process's browser was already open before the second process committed.
  f.completeFirstCallback(candidate);
  assert.equal((await f.service.wait(first.id)).state, 'ready');
  assert.deepEqual(f.value(), candidate);
  assert.equal(f.counts().writes, 2);
});

void test('first login opens the browser for a missing registration, not for a read failure', async () => {
  const f = fixture();
  f.setValue(undefined);
  const attempt = await f.service.start();
  assert.equal(attempt.state, 'pending');
  f.callback(candidate);
  assert.equal((await f.service.wait(attempt.id)).state, 'ready');

  for (const reason of ['timeout', 'invalid'] as const) {
    const g = fixture();
    g.setInitialReadFailure(reason);
    const rejected = await g.service.start();
    assert.equal(rejected.state, 'failed');
    assert.equal(rejected.url, undefined);
    assert.equal(rejected.error, reason === 'timeout' ? 'CREDENTIAL_STORE_UNAVAILABLE' : 'CREDENTIAL_INVALID');
    assert.deepEqual(rejected.recovery, { operation: 'get_auth_status', retrySafe: false });
    assert.equal(rejected.diagnostic?.stage, 'baseline_read');
    assert.equal(rejected.diagnostic?.cause?.reason, reason === 'timeout' ? 'timeout' : 'invalid_json');
    assert.deepEqual(g.counts(), { reads: 1, writes: 0, verifies: 0, closes: 0 });
    assert.doesNotMatch(JSON.stringify(rejected), /SYNTHETIC/);
  }
});

void test('storage becoming unreadable while the browser is open blocks persistence', async () => {
  for (const reason of ['timeout', 'invalid'] as const) {
    const f = fixture();
    const attempt = await f.service.start();
    f.setInitialReadFailure(reason);
    f.callback(candidate);
    const result = await f.service.wait(attempt.id);
    assert.equal(result.state, 'failed');
    assert.equal(result.error, reason === 'timeout' ? 'CREDENTIAL_STORE_UNAVAILABLE' : 'CREDENTIAL_INVALID');
    assert.deepEqual(result.recovery, { operation: 'get_auth_status', retrySafe: false });
    assert.equal(result.diagnostic?.stage, 'precommit_read');
    assert.equal(result.diagnostic?.cause?.reason, reason === 'timeout' ? 'timeout' : 'invalid_json');
    assert.equal(f.counts().writes, 0);
    assert.equal(f.counts().closes, 1);
    assert.doesNotMatch(JSON.stringify(result), /SYNTHETIC/);
  }
});

void test('an unusable browser result is a login result failure, not a stored record failure', async () => {
  for (const received of [{ csrf: 'SYNTHETIC-PRIVATE-PARTIAL' }, 'SYNTHETIC-PRIVATE-TEXT', null, undefined]) {
    const f = fixture();
    f.setValue(undefined);
    const attempt = await f.service.start();
    f.callback(received);
    const result = await f.service.wait(attempt.id);
    assert.equal(result.state, 'failed');
    assert.equal(result.error, 'LOGIN_RESULT_INVALID');
    assert.deepEqual(result.recovery, { operation: 'login', retrySafe: true });
    assert.equal(result.diagnostic?.attemptId, attempt.id);
    assert.equal(result.diagnostic?.stage, 'candidate_verification');
    assert.equal(result.diagnostic?.reason, 'candidate_invalid');
    assert.equal(result.diagnostic?.cause, undefined);
    // The healthy empty store was read once; nothing was verified, written or read back.
    assert.deepEqual(f.counts(), { reads: 1, writes: 0, verifies: 0, closes: 1 });
    assert.equal(f.value(), undefined);
    assert.doesNotMatch(JSON.stringify(result), /SYNTHETIC/);
  }
});

void test('cancellation and expiration prevent late callback writes and close the owned browser', async () => {
  const f = fixture();
  const a = await f.service.start();
  assert.equal(f.service.cancel(a.id).state, 'cancelled');
  f.callback(candidate);
  await until(() => f.counts().closes === 1);
  assert.equal(f.counts().writes, 0);
  const g = fixture();
  g.expireQuickly();
  const b = await g.service.start();
  assert.equal((await terminal(g.service, b.id)).state, 'expired');
  g.callback(candidate);
  await until(() => g.counts().closes === 1);
  assert.equal(g.counts().writes, 0);
});

void test('cancel after dispatch does not pretend rollback or release the resource reservation', async () => {
  const f = fixture();
  const release = deferred<void>();
  f.setPause(release.promise);
  const a = await f.service.start();
  f.callback(candidate);
  await until(() => f.counts().writes === 1);
  try {
    assert.equal(f.service.cancel(a.id).state, 'persisting');
    await assert.rejects(f.repository.replace('r1', config), { code: 'CONFIGURATION_CONFLICT' });
  } finally { release.resolve(); }
  assert.equal((await terminal(f.service, a.id)).state, 'ready');
  assert.equal(f.counts().writes, 1);
});

void test('credential authority reads the current store at every boundary, not an in-memory credential cache', async () => {
  const f = fixture();
  assert.deepEqual((await f.authority.read()).registration, old);
  f.setValue(other);
  assert.deepEqual((await f.authority.read()).registration, other);
  f.setValue(undefined);
  await assert.rejects(f.authority.read(), { code: 'CREDENTIAL_MISSING' });
  f.removeConfig();
  await assert.rejects(f.authority.read(), { code: 'CONFIGURATION_REQUIRED' });
  assert.equal(f.counts().reads, 3);
});

void test('candidate verification and predispatch store failure do not report connected', async () => {
  const f = fixture();
  f.failVerify();
  const a = await f.service.start();
  f.callback(candidate);
  assert.equal((await terminal(f.service, a.id)).error, 'AUTH_EXPIRED');
  assert.equal(f.counts().writes, 0);
  const g = fixture();
  g.setMode('unavailable');
  const b = await g.service.start();
  g.callback(candidate);
  assert.equal((await terminal(g.service, b.id)).error, 'CREDENTIAL_STORE_UNAVAILABLE');
  assert.equal(g.counts().writes, 1);
});

void test('a failure after the credential write asks for a status check, never a repeated login', async () => {
  for (const mode of ['acknowledged', 'uncertain'] as const) {
    const f = fixture();
    f.setMode(mode);
    f.failVerify('INVALID_CONFIG', true);
    const attempt = await f.service.start();
    f.callback(candidate);
    const result = await f.service.wait(attempt.id);
    assert.equal(result.state, 'failed');
    assert.equal(result.error, 'INVALID_CONFIG');
    assert.equal(result.diagnostic?.stage, 'post_write_verification');
    assert.equal(result.diagnostic?.writeDisposition, mode);
    // The candidate may already have replaced the stored registration.
    assert.deepEqual(result.recovery, { operation: 'get_auth_status', retrySafe: false });
    assert.deepEqual(f.value(), candidate);
    assert.equal(f.counts().writes, 1);
  }
  // Before the write, the same code keeps its own recovery.
  const g = fixture();
  g.failVerify('INVALID_CONFIG');
  const attempt = await g.service.start();
  g.callback(candidate);
  const result = await g.service.wait(attempt.id);
  assert.equal(result.diagnostic?.stage, 'candidate_verification');
  assert.equal(result.diagnostic?.writeDisposition, undefined);
  assert.deepEqual(result.recovery, { operation: 'get_config_status', retrySafe: true });
  assert.equal(g.counts().writes, 0);
});


void test('post-write readback failures retain safe reason, attempt correlation and one write', async () => {
  for (const failure of ['timeout', 'invalid', 'missing'] as const) {
    const f = fixture();
    f.setReadbackFailure(failure);
    const attempt = await f.service.start();
    f.callback(candidate);
    const result = await f.service.wait(attempt.id);
    assert.equal(result.error, 'WRITE_UNCERTAIN');
    assert.equal(result.diagnostic?.attemptId, attempt.id);
    assert.equal(result.diagnostic?.stage, 'post_write_readback');
    assert.equal(result.diagnostic?.reason, failure === 'timeout' ? 'readback_unavailable' : failure === 'invalid' ? 'readback_invalid' : 'readback_missing');
    if (failure !== 'missing') {
      assert.equal(result.diagnostic?.cause?.reason, failure === 'timeout' ? 'timeout' : 'invalid_json');
      assert.equal(result.diagnostic?.cause?.timeoutMs, 15000);
      assert.equal(result.diagnostic?.cause?.operation, 'read');
    }
    assert.equal(f.counts().writes, 1);
    assert.equal(f.counts().verifies, 1);
    assert.doesNotMatch(JSON.stringify(result), /SYNTHETIC|csrf/);
  }
});

void test('proxy cleanup failure preserves the original write uncertainty and a separate safe cause', async () => {
  const f = fixture();
  f.setReadbackFailure('timeout');
  f.failCleanup();
  const attempt = await f.service.start();
  f.callback(candidate);
  const result = await f.service.wait(attempt.id);
  assert.equal(result.state, 'failed');
  assert.equal(result.error, 'WRITE_UNCERTAIN');
  assert.equal(result.diagnostic?.reason, 'readback_unavailable');
  assert.equal(result.cleanupDiagnostic?.reason, 'cleanup_failed');
  assert.equal(result.cleanupDiagnostic?.attemptId, attempt.id);
  // Reconciling the write comes first; status reads still work in this process.
  assert.deepEqual(result.recovery, { operation: 'get_auth_status', retrySafe: false });
  assert.equal(f.counts().writes, 1);
  assert.doesNotMatch(JSON.stringify(result), /SYNTHETIC|csrf/);
  // A later login is refused for the cleanup alone: its diagnostic carries no write of its own.
  const refused = await refusedLogin(f.service);
  assert.equal(refused.diagnostic?.attemptId, attempt.id);
  assert.equal(refused.diagnostic?.reason, 'cleanup_failed');
  assert.equal(refused.diagnostic?.writeDisposition, undefined);
  assert.equal(refused.diagnostic?.writeDiagnostic, undefined);
  assert.equal(f.counts().writes, 1);
});

async function refusedLogin(service: AuthenticationService): Promise<{ code: ErrorCode; diagnostic?: LoginDiagnostic }> {
  const refused: unknown = await service.start().then(() => assert.fail('another login started'), (error: unknown) => error);
  assert.ok(refused instanceof OperationError);
  const diagnostic = refused.diagnostic?.component === 'authentication' ? refused.diagnostic : undefined;
  assert.ok(diagnostic, 'the refusal must name the failed cleanup');
  return { code: refused.code, diagnostic };
}

void test('a failed proxy cleanup asks for a restart before another login, which this process refuses', async () => {
  const f = fixture();
  f.setValue(undefined);
  f.failCleanup();
  const attempt = await f.service.start();
  f.callback({ csrf: 'SYNTHETIC-PRIVATE-PARTIAL' });
  const result = await f.service.wait(attempt.id);
  assert.equal(result.state, 'failed');
  assert.equal(result.error, 'LOGIN_RESULT_INVALID');
  assert.equal(result.diagnostic?.reason, 'candidate_invalid');
  assert.equal(result.cleanupDiagnostic?.reason, 'cleanup_failed');
  // Nothing was written, so login is safe to repeat once the process restarts.
  assert.deepEqual(result.recovery, { operation: 'restart', retrySafe: true });
  const refused = await refusedLogin(f.service);
  assert.equal(refused.code, 'UPSTREAM_ERROR');
  assert.equal(refused.diagnostic?.attemptId, attempt.id);
  assert.equal(refused.diagnostic?.stage, 'cleanup');
  assert.equal(refused.diagnostic?.reason, 'cleanup_failed');
  // No second browser was opened and nothing was written.
  assert.deepEqual(f.counts(), { reads: 1, writes: 0, verifies: 0, closes: 1 });
  assert.doesNotMatch(JSON.stringify([result, refused]), /SYNTHETIC/);
});
