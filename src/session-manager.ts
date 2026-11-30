import { resolveEndpoint } from './config';
import { EnvironmentCredentialProvider, registrationSecrets, resolveRegistration, type CredentialProvider } from './credential-provider';
import { openSession } from './session';
import { withTimeout } from './timeout';
import type { AlexaSession, Dependencies } from './types';

export const DEFAULT_SESSION_TIMEOUT_MS = 30_000;

export interface SessionManager {
  acquire(): Promise<AlexaSession>;
  invalidate(session: Promise<AlexaSession>): void;
  knownSecrets(): readonly string[];
}

type SessionDependencies = Pick<Dependencies, 'createAlexaRemote' | 'env'>;

/** One manager per CLI execution or MCP server; no persistent state or refresh. */
export function createSessionManager(
  deps: SessionDependencies,
  flags: ReadonlyMap<string, string>,
  credentials: CredentialProvider = new EnvironmentCredentialProvider(deps.env),
  timeoutMs = DEFAULT_SESSION_TIMEOUT_MS,
): SessionManager {
  let pending: Promise<AlexaSession> | undefined;
  let secrets: readonly string[] = registrationSecrets(deps.env.ALEXA_REGISTRATION);
  const invalidate = (session: Promise<AlexaSession>): void => {
    if (pending === session) pending = undefined;
  };

  return {
    acquire() {
      if (pending) return pending;
      const current = withTimeout(async () => {
        const raw = credentials.resolve();
        secrets = [...new Set([...secrets, ...registrationSecrets(raw)])];
        const resolved = resolveRegistration(raw);
        secrets = [...new Set([...secrets, ...resolved.secrets])];
        const endpoint = resolveEndpoint(flags, deps.env, resolved.registration);
        return openSession(deps.createAlexaRemote, resolved.registration, endpoint.amazonPage, endpoint.acceptLanguage);
      }, timeoutMs, 'Session initialization timed out');
      pending = current;
      void current.catch(() => invalidate(current));
      return current;
    },
    invalidate,
    knownSecrets: () => secrets,
  };
}
