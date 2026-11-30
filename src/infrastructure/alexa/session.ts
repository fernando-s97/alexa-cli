import { createRequire } from 'module';
import os from 'os';
import { z } from 'zod';
import { AuthExpiredError, OperationError, isAuthError } from '../../shared/errors';
import type { AlexaSession } from './types';
import { isAmazonPage, isAmazonServiceUrl } from './config';
import { guardAlexaTransport } from './transport-guard';

const load = createRequire(__filename);

const WINDOWS_USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/103.0.0.0 Safari/537.36';
const LINUX_USER_AGENT =
  'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/103.0.0.0 Safari/537.36';

const registrationSchema = z.looseObject({
  localCookie: z.string().optional(),
  cookie: z.string().optional(),
  csrf: z.string().optional(),
  amazonPage: z.string().optional(),
  macDms: z.unknown().optional(),
});

export type RegistrationRecord = z.infer<typeof registrationSchema>;

export function parseRegistration(raw: string | undefined): RegistrationRecord {
  if (raw === undefined || raw.trim() === '') {
    throw new OperationError('ALEXA_REGISTRATION is not set', 'CREDENTIAL_MISSING');
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new OperationError('ALEXA_REGISTRATION is not valid JSON', 'CREDENTIAL_INVALID');
  }
  const registration = registrationSchema.safeParse(parsed);
  if (!registration.success) {
    throw new OperationError('ALEXA_REGISTRATION must be a JSON object with valid registration fields', 'CREDENTIAL_INVALID');
  }
  return registration.data;
}

function alexaRemoteVersion(): string {
  const pkg = load('alexa-remote2/package.json') as { version?: string };
  return pkg.version ?? '8.1.1';
}

function withCsrf(registration: RegistrationRecord): RegistrationRecord {
  const local = typeof registration.localCookie === 'string' ? registration.localCookie : undefined;
  const csrf = typeof registration.csrf === 'string' ? registration.csrf : undefined;
  if (!local || !csrf || /(?:^|;\s*)csrf=/.test(local)) return registration;
  return { ...registration, localCookie: `${local}; csrf=${csrf}` };
}

/**
 * Open a library session from the fixed registration data.
 * init() is intentionally not called: it refreshes tokens older than 24 hours.
 */
export async function openSession(
  createAlexaRemote: () => AlexaSession,
  registration: RegistrationRecord,
  amazonPage: string,
  acceptLanguage: string,
  signal?: AbortSignal,
): Promise<AlexaSession> {
  signal?.throwIfAborted();
  if (!isAmazonPage(amazonPage)) throw new OperationError('Amazon page must be a supported Amazon domain', 'INVALID_CONFIG');
  const alexa = createAlexaRemote();
  const prepared = withCsrf(registration);
  alexa._options = {
    amazonPage,
    acceptLanguage,
    cookieRefreshInterval: 0,
    usePushConnection: false,
    useWsMqtt: false,
    bluetooth: false,
    userAgent: os.platform() === 'win32' ? WINDOWS_USER_AGENT : LINUX_USER_AGENT,
    apiUserAgentPostfix: `AlexaRemote/${alexaRemoteVersion()}`,
    macDms: prepared.macDms,
  };
  alexa.refreshCookie = (callback) => {
    callback(new AuthExpiredError());
  };
  alexa.generateCookie = (_email, _password, callback) => {
    callback(new AuthExpiredError());
  };
  alexa.init = (_cookie, callback) => {
    callback(new AuthExpiredError());
  };

  if (typeof prepared.localCookie === 'string') alexa.setCookie(prepared);
  else if (typeof prepared.cookie === 'string') alexa.setCookie(prepared.cookie);
  else throw new AuthExpiredError();

  if (!alexa.cookie || !alexa.csrf) throw new AuthExpiredError();

  alexa.baseUrl = `alexa.${amazonPage}`;
  alexa._options.alexaServiceHost = alexa.baseUrl;
  alexa._options.cookie = alexa.cookie;
  alexa._options.csrf = alexa.csrf;
  alexa._options.notifications = false;
  // A fresh check time keeps httpsGet from re-entering init(), which would refresh the token.
  alexa.lastAuthCheck = Date.now();

  guardAlexaTransport(alexa, signal);

  const getEndpoints = alexa.getEndpoints;
  const prepare = alexa.prepare;
  if (typeof getEndpoints !== 'function' || typeof prepare !== 'function') {
    throw new OperationError('alexa-remote2 session is missing getEndpoints or prepare', 'UPSTREAM_ERROR');
  }

  await new Promise<void>((resolve, reject) => {
    let settled = false;
    const finish = (err?: unknown): void => {
      if (settled) return;
      settled = true;
      signal?.removeEventListener('abort', abort);
      if (err) reject(err);
      else resolve();
    };

    const abort = (): void => finish(signal?.reason ?? new OperationError('Session initialization canceled', 'TIMEOUT'));
    signal?.addEventListener('abort', abort, { once: true });
    if (signal?.aborted) { abort(); return; }

    try {
      getEndpoints.call(alexa, (err: unknown, endpoints: unknown) => {
        if (settled) return;
        if (isAuthError(err)) {
          finish(new AuthExpiredError());
          return;
        }
        const serviceEndpoints = !err && endpoints && typeof endpoints === 'object'
          ? endpoints as Record<string, unknown> : undefined;
        const websiteApiUrl = serviceEndpoints?.websiteApiUrl;
        const alexaApiUrl = serviceEndpoints?.alexaApiUrl;
        if ([websiteApiUrl, alexaApiUrl].some(url => url !== undefined &&
          (typeof url !== 'string' || !isAmazonServiceUrl(url)))) {
          finish(new OperationError('Alexa returned an unsupported service endpoint', 'INVALID_CONFIG'));
          return;
        }
        if (serviceEndpoints) {
          alexa.endpoints = serviceEndpoints;
          if (typeof websiteApiUrl === 'string') alexa.baseUrl = new URL(websiteApiUrl).hostname;
        }
        try {
          prepare.call(alexa, () => finish());
        } catch (prepareError) {
          finish(prepareError);
        }
      });
    } catch (endpointsError) {
      finish(endpointsError);
    }
  });

  return alexa;
}
