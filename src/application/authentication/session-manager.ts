import { isDeepStrictEqual } from 'node:util';
import type { ConfigurationSnapshot } from '../configuration/contract';
import type { RegistrationRecord } from '../credentials/registration';
import type { SessionManager } from '../ports';
import { collectSecrets } from '../../security/redact';
import { OperationError } from '../../shared/errors';
import type { RegistrationAuthority } from './service';
import { noObserver, type Observer } from '../../shared/observability';

type Source = { snapshot: ConfigurationSnapshot; registration: RegistrationRecord };
type OpenSession<S> = (source: Source, signal: AbortSignal) => Promise<S>;
type Entry<S> = {
  source: Source;
  promise: Promise<S>;
  controller: AbortController;
  secrets: readonly string[];
  refs: number;
  ready: boolean;
  retired: boolean;
};

export interface AuthoritativeSessionManager<S> extends SessionManager<S> {
  release(acquisition: Promise<S>): void;
  shutdown(): void;
  status(source: Source): 'ready' | 'initializing' | 'not_initialized';
}

const stale = () => new OperationError('Configuration or credentials changed during session acquisition; retry the operation', 'CONFIGURATION_CONFLICT');
const equal = (a: Source, b: Source): boolean =>
  a.snapshot.revision === b.snapshot.revision && isDeepStrictEqual(a.registration, b.registration);

/**
 * The only cached value is a derived session. Each operation reads the authoritative
 * configuration and credential store, then coalesces initialization for matching data.
 * Leases keep older sessions alive only for already-started operations.
 */
export function createAuthoritativeSessionManager<S>(
  authority: Pick<RegistrationAuthority, 'read'>,
  open: OpenSession<S>,
  stop: (session: S) => void,
  observer: Observer = noObserver,
): AuthoritativeSessionManager<S> {
  let sequence = 0, accepted = 0, closed = false;
  let current: Entry<S> | undefined;
  const entries = new Set<Entry<S>>();
  const leases = new WeakMap<Promise<S>, Entry<S>>();

  const dispose = (entry: Entry<S>): void => {
    if (!entry.retired || entry.refs || !entries.delete(entry)) return;
    entry.controller.abort(stale());
    void entry.promise.then(value => { try { stop(value); observer.event('session_stop', 'ok'); } catch { observer.event('session_stop', 'error'); } }, () => undefined);
  };
  const retire = (entry: Entry<S>): void => {
    if (!entry.retired) observer.event('session_retire', 'ok');
    entry.retired = true;
    if (current === entry) current = undefined;
    dispose(entry);
  };
  const create = (source: Source): Entry<S> => {
    const controller = new AbortController();
    const entry: Entry<S> = {
      source, controller, refs: 0, ready: false, retired: false,
      secrets: collectSecrets(source.registration, JSON.stringify(source.registration)),
      promise: Promise.resolve().then(() => open(source, controller.signal)),
    };
    entries.add(entry);
    observer.event('session_create', 'start');
    void entry.promise.then(() => { entry.ready = true; observer.event('session_ready', 'ok'); }, () => { observer.event('session_ready', 'error'); retire(entry); });
    return entry;
  };
  return {
    acquire() {
      const request = ++sequence;
      const acquisition: Promise<S> = Promise.resolve().then(async () => {
        if (closed) throw stale();
        let source: Source;
        try { source = await authority.read(); }
        catch (err) {
          if (request >= accepted) {
            accepted = request;
            if (current) retire(current);
          }
          throw err;
        }
        if (closed) throw stale();
        if (request < accepted && (!current || !equal(current.source, source))) throw stale();
        accepted = Math.max(request, accepted);
        if (!current || !equal(current.source, source)) {
          if (current) { observer.event('session_rotate', 'ok'); retire(current); }
          current = create(source);
        } else observer.event('session_reuse', 'ok');
        const entry = current;
        entry.refs++;
        leases.set(acquisition, entry);
        const session = await entry.promise;
        if (entry.retired || closed) throw stale();
        return session;
      });
      return acquisition;
    },
    invalidate(acquisition) {
      const entry = leases.get(acquisition);
      if (entry) retire(entry);
    },
    release(acquisition) {
      const entry = leases.get(acquisition);
      if (!entry) return;
      leases.delete(acquisition);
      entry.refs--;
      dispose(entry);
    },
    knownSecrets() {
      return [...new Set([...entries].flatMap(entry => entry.secrets))].sort((a, b) => b.length - a.length);
    },
    status(source) {
      if (!current || !equal(current.source, source) || current.retired) return 'not_initialized';
      return current.ready ? 'ready' : 'initializing';
    },
    shutdown() {
      closed = true;
      for (const entry of entries) retire(entry);
    },
  };
}
