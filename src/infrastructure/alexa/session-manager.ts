import type { CredentialProvider, SessionManager } from '../../application/ports';
import { resolveEndpoint } from './config';
import { EnvironmentCredentialProvider, registrationSecrets, resolveRegistration } from '../credentials/environment-provider';
import { openSession } from './session';
import { withTimeout } from '../../shared/timeout';
import type { AlexaSession, Dependencies } from './types';

export const DEFAULT_SESSION_TIMEOUT_MS = 30_000;


type SessionDependencies = Pick<Dependencies, 'createAlexaRemote' | 'env'>;

/** One manager per CLI execution or MCP server; no persistent state or refresh. */
export function createSessionManager(
  deps: SessionDependencies,
  flags: ReadonlyMap<string, string>,
  credentials: CredentialProvider = new EnvironmentCredentialProvider(deps.env),
  timeoutMs = DEFAULT_SESSION_TIMEOUT_MS,
): SessionManager<AlexaSession> {
  let pending: Promise<AlexaSession> | undefined;
  let secrets: readonly string[] = registrationSecrets(deps.env.ALEXA_REGISTRATION);
  const invalidate = (session: Promise<AlexaSession>): void => {
    if (pending !== session) return;
    pending = undefined;
    void session.then(value => { try { value.stop?.(); } catch { /* cleanup is best-effort */ } }, () => undefined);
  };

  return {
    acquire() {
      if (pending) return pending;
      const current = withTimeout(async signal => {
        const raw = await credentials.resolve();
        signal.throwIfAborted();
        secrets = [...new Set([...secrets, ...registrationSecrets(raw)])];
        const resolved = resolveRegistration(raw);
        secrets = [...new Set([...secrets, ...resolved.secrets])];
        const endpoint = resolveEndpoint(flags, deps.env, resolved.registration);
        return openSession(deps.createAlexaRemote, resolved.registration, endpoint.amazonPage, endpoint.acceptLanguage, signal);
      }, timeoutMs, 'Session initialization timed out');
      pending = current;
      void current.catch(() => invalidate(current));
      return current;
    },
    invalidate,
    knownSecrets: () => secrets,
  };
}
