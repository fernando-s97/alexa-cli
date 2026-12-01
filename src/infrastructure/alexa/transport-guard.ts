import { OperationError } from '../../shared/errors';
import { isAmazonHost } from '../../shared/amazon-endpoints';
import type { AlexaSession } from './types';

/**
 * Guard the pinned upstream HTTP boundary. Its isRetry flag suppresses its
 * internal 503/throttling retries; no mutation is silently replayed here.
 */
export function guardAlexaTransport(alexa: AlexaSession, signal?: AbortSignal): void {
  const original = alexa.httpsGetCall;
  if (typeof original !== 'function') {
    throw new OperationError('Alexa HTTP integration is unavailable', 'UPSTREAM_ERROR');
  }
  alexa.httpsGetCall = (
    path: string,
    callback: ((error: unknown, result?: unknown) => void) | undefined,
    flags: Record<string, unknown> = {},
  ): unknown => {
    const fail = (error: Error): undefined => {
      if (typeof callback === 'function') callback(error);
      else throw error;
      return undefined;
    };
    if (signal?.aborted) return fail(new OperationError('Session initialization canceled', 'TIMEOUT'));
    const requestPath = path.replace(/[\n ]/g, '');
    const host = !requestPath.startsWith('/')
      ? requestPath.replace(/^https:\/\//, '').split('/')[0]
      : flags?.host ?? alexa.baseUrl;
    if (typeof host !== 'string' || !isAmazonHost(host)) {
      return fail(new OperationError('Alexa request destination is not a supported Amazon host', 'INVALID_CONFIG'));
    }
    return original.call(alexa, path, (error: unknown, result: unknown) => {
      // Upstream does not consistently propagate HTTP status for JSON bodies.
      // Recognize explicit top-level throttling error markers without treating
      // ordinary nested user content as an error.
      if (!error && result !== null && typeof result === 'object' && !Array.isArray(result)) {
        const value = result as Record<string, unknown>;
        const marker = [value.code, value.__type, value.errorCode, value.message].filter(item => typeof item === 'string').join(' ');
        if (/ThrottlingException|Rate exceeded|Too many requests/i.test(marker)) {
          callback?.(new OperationError('Alexa service rate limit exceeded', 'UPSTREAM_ERROR'));
          return;
        }
      }
      callback?.(error, result);
    }, { ...flags, isRetry: true });
  };
}
