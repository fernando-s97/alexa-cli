import { resolveEndpoint, resolveLoginTimeout, resolveProxyPort } from './config';
import { CliError, EXIT_ERROR, EXIT_OK } from '../../shared/errors';
import { collectSecrets, redact, secretsFromEnv } from '../../security/redact';
import type { AlexaCookieApi } from './types';

export const PROXY_BIND = '127.0.0.1';

export const TTY_REFUSAL =
  'Refusing to write registration data to a terminal. Route stdout to a protected credential consumer of your choice; never place registration data in command-line arguments.';

const PROXY_READY = /Please open http:\/\//;

export interface LoginInput {
  flags: ReadonlyMap<string, string>;
  env: NodeJS.ProcessEnv;
  stdout: NodeJS.WritableStream;
  stderr: NodeJS.WritableStream;
  stdoutIsTTY: boolean;
  alexaCookie: AlexaCookieApi;
  /** Stream silenced while the proxy runs. Defaults to process.stdout. */
  processStdout?: NodeJS.WritableStream;
}

export async function login(input: LoginInput): Promise<number> {
  const envSecrets = secretsFromEnv(input.env);
  const say = (message: string, extra: readonly string[] = []): void => {
    input.stderr.write(`${redact(message, [...extra, ...envSecrets])}\n`);
  };

  if (input.stdoutIsTTY) {
    say(TTY_REFUSAL);
    return EXIT_ERROR;
  }

  const { amazonPage, acceptLanguage } = resolveEndpoint(input.flags, input.env);
  const timeoutMs = resolveLoginTimeout(input.flags, input.env);
  const proxyPort = resolveProxyPort(input.flags, input.env);
  const options: Record<string, unknown> = {
    amazonPage,
    acceptLanguage,
    amazonPageProxyLanguage: acceptLanguage.replace(/-/g, '_'),
    proxyOnly: true,
    setupProxy: true,
    proxyOwnIp: PROXY_BIND,
    proxyListenBind: PROXY_BIND,
    proxyPort,
    proxyLogLevel: 'silent',
    deviceAppName: 'alexa-cli',
  };

  let settled = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const processStdout = input.processStdout ?? process.stdout;
  const stdoutWasProcess = input.stdout === processStdout;
  const silenced = silenceStdout(processStdout);
  const onSignal = (): void => {
    if (settled) return;
    settled = true;
    if (timer) clearTimeout(timer);
    silenced.restore();
    void stopProxy(input.alexaCookie).finally(() => {
      process.exit(EXIT_ERROR);
    });
  };

  process.once('SIGINT', onSignal);
  process.once('SIGTERM', onSignal);

  try {
    const result = await new Promise<unknown>((resolve, reject) => {
      timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        reject(new CliError('Login timed out. The proxy has been shut down.'));
      }, timeoutMs);

      try {
        input.alexaCookie.generateAlexaCookie(undefined, undefined, options, (err, value) => {
          if (settled) return;
          if (err && PROXY_READY.test(err.message)) {
            say(err.message);
            return;
          }
          settled = true;
          if (timer) clearTimeout(timer);
          if (err) {
            const extra = value && typeof value === 'object' ? collectSecrets(value) : [];
            reject(new CliError(redact(err.message || 'Login failed', extra)));
          }
          else if (!value || typeof value !== 'object') reject(new CliError('Login did not return registration data.'));
          else resolve(value);
        });
      } catch (err) {
        if (settled) return;
        settled = true;
        if (timer) clearTimeout(timer);
        reject(err);
      }
    });

    const line = `${JSON.stringify(result)}\n`;
    if (stdoutWasProcess) silenced.writeOriginal(line);
    else input.stdout.write(line);
    return EXIT_OK;
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Login failed';
    say(message);
    return err instanceof CliError ? err.exitCode : EXIT_ERROR;
  } finally {
    if (timer) clearTimeout(timer);
    process.off('SIGINT', onSignal);
    process.off('SIGTERM', onSignal);
    silenced.restore();
    await stopProxy(input.alexaCookie);
  }
}

interface SilencedStdout {
  restore: () => void;
  writeOriginal: (chunk: string) => void;
}

function silenceStdout(target: NodeJS.WritableStream): SilencedStdout {
  const original = target.write.bind(target) as typeof process.stdout.write;
  let restored = false;
  target.write = ((
    _chunk: string | Uint8Array,
    encoding?: BufferEncoding | ((error?: Error | null) => void),
    callback?: (error?: Error | null) => void,
  ) => {
    const done = typeof encoding === 'function' ? encoding : callback;
    if (done) done();
    return true;
  }) as typeof process.stdout.write;
  return {
    restore: () => {
      if (restored) return;
      restored = true;
      target.write = original;
    },
    writeOriginal: (chunk: string) => {
      original(chunk);
    },
  };
}

function stopProxy(cookie: AlexaCookieApi): Promise<void> {
  return new Promise((resolve) => {
    let done = false;
    const finish = (): void => {
      if (done) return;
      done = true;
      resolve();
    };
    const timer = setTimeout(finish, 1000);
    try {
      cookie.stopProxyServer(() => {
        clearTimeout(timer);
        finish();
      });
    } catch {
      clearTimeout(timer);
      finish();
    }
  });
}
