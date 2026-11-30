import { createRequire } from 'module';
import os from 'os';
import { AuthExpiredError, CliError, isAuthError } from '../../shared/errors';
import type { AlexaSession } from './types';
import { isAmazonPage, isAmazonServiceUrl } from './config';

const load = createRequire(__filename);

const WINDOWS_USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/103.0.0.0 Safari/537.36';
const LINUX_USER_AGENT =
  'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/103.0.0.0 Safari/537.36';

export interface RegistrationRecord {
  [key: string]: unknown;
  localCookie?: string;
  cookie?: string;
  csrf?: string;
  macDms?: unknown;
}

export function parseRegistration(raw: string | undefined): RegistrationRecord {
  if (raw === undefined || raw.trim() === '') {
    throw new CliError('ALEXA_REGISTRATION is not set');
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new CliError('ALEXA_REGISTRATION is not valid JSON');
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new CliError('ALEXA_REGISTRATION must be a JSON object');
  }
  return parsed as RegistrationRecord;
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
): Promise<AlexaSession> {
  if (!isAmazonPage(amazonPage)) throw new CliError('Amazon page must be a supported Amazon domain');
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

  const getEndpoints = alexa.getEndpoints;
  const prepare = alexa.prepare;
  if (typeof getEndpoints !== 'function' || typeof prepare !== 'function') {
    throw new CliError('alexa-remote2 session is missing getEndpoints or prepare');
  }

  await new Promise<void>((resolve, reject) => {
    let settled = false;
    const finish = (err?: unknown): void => {
      if (settled) return;
      settled = true;
      if (err) reject(err);
      else resolve();
    };

    try {
      getEndpoints.call(alexa, (err: unknown, endpoints: unknown) => {
        if (isAuthError(err)) {
          finish(new AuthExpiredError());
          return;
        }
        const websiteApiUrl =
          !err && endpoints && typeof endpoints === 'object' && 'websiteApiUrl' in endpoints
            ? endpoints.websiteApiUrl
            : undefined;
        if (typeof websiteApiUrl === 'string' && websiteApiUrl.length > 0) {
          if (!isAmazonServiceUrl(websiteApiUrl)) {
            finish(new CliError('Alexa returned an unsupported service endpoint'));
            return;
          }
          alexa.endpoints = endpoints;
          alexa.baseUrl = websiteApiUrl.replace(/^https?:\/\//, '');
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
