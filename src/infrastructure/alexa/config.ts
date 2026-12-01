import { CliError, OperationError } from '../../shared/errors';
import type { RegistrationRecord } from '../../application/credentials/registration';

export const DEFAULT_AMAZON_PAGE = 'amazon.com.br';
export const DEFAULT_ACCEPT_LANGUAGE = 'pt-BR';
export const DEFAULT_LOGIN_TIMEOUT_MS = 5 * 60 * 1000;

import { isAmazonPage } from '../../shared/amazon-endpoints';
export { isAmazonPage, isAmazonHost, isAmazonServiceUrl } from '../../shared/amazon-endpoints';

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
    throw new OperationError('Amazon page and accept language must be non-empty', 'INVALID_CONFIG');
  }
  const page = amazonPage.trim().toLowerCase();
  if (!isAmazonPage(page)) throw new OperationError('Amazon page must be a supported Amazon domain', 'INVALID_CONFIG');
  return { amazonPage: page, acceptLanguage: acceptLanguage.trim() };
}

export function resolveProxyPort(flags: ReadonlyMap<string, string>, env: NodeJS.ProcessEnv): number {
  const raw = flags.has('proxy-port') ? flags.get('proxy-port') : env.ALEXA_PROXY_PORT;
  if (raw === undefined || raw.trim() === '') return 0;
  if (!/^[0-9]+$/.test(raw.trim())) {
    throw new CliError('Proxy port must be an integer from 1 to 65535');
  }
  const port = Number(raw);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new CliError('Proxy port must be an integer from 1 to 65535');
  }
  return port;
}

export function resolveLoginTimeout(flags: ReadonlyMap<string, string>, env: NodeJS.ProcessEnv): number {
  const raw = flags.get('timeout') ?? env.ALEXA_LOGIN_TIMEOUT_MS ?? String(DEFAULT_LOGIN_TIMEOUT_MS);
  const timeout = Number(raw);
  if (!Number.isFinite(timeout) || timeout <= 0) {
    throw new CliError('Login timeout must be a positive number of milliseconds');
  }
  return timeout;
}
