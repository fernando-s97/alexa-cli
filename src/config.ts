import { CliError } from './errors';
import type { RegistrationRecord } from './session';

export const DEFAULT_AMAZON_PAGE = 'amazon.com.br';
export const DEFAULT_ACCEPT_LANGUAGE = 'pt-BR';
export const DEFAULT_LOGIN_TIMEOUT_MS = 5 * 60 * 1000;

export interface EndpointConfig {
  amazonPage: string;
  acceptLanguage: string;
}

export function resolveEndpoint(
  flags: ReadonlyMap<string, string>,
  env: NodeJS.ProcessEnv,
  registration?: RegistrationRecord,
): EndpointConfig {
  const fromRegistration =
    typeof registration?.amazonPage === 'string' && registration.amazonPage.trim()
      ? registration.amazonPage.trim()
      : undefined;
  const amazonPage = flags.get('amazon-page') ?? env.ALEXA_AMAZON_PAGE ?? fromRegistration ?? DEFAULT_AMAZON_PAGE;
  const acceptLanguage = flags.get('accept-language') ?? env.ALEXA_ACCEPT_LANGUAGE ?? DEFAULT_ACCEPT_LANGUAGE;
  if (!amazonPage.trim() || !acceptLanguage.trim()) {
    throw new CliError('Amazon page and accept language must be non-empty');
  }
  return { amazonPage: amazonPage.trim(), acceptLanguage: acceptLanguage.trim() };
}

export function resolveLoginTimeout(flags: ReadonlyMap<string, string>, env: NodeJS.ProcessEnv): number {
  const raw = flags.get('timeout') ?? env.ALEXA_LOGIN_TIMEOUT_MS ?? String(DEFAULT_LOGIN_TIMEOUT_MS);
  const timeout = Number(raw);
  if (!Number.isFinite(timeout) || timeout <= 0) {
    throw new CliError('Login timeout must be a positive number of milliseconds');
  }
  return timeout;
}
