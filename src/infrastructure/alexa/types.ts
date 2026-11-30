export interface AlexaCookieApi {
  generateAlexaCookie(
    email: string | undefined,
    password: string | undefined,
    options: Record<string, unknown>,
    callback: (err: Error | null, result?: unknown) => void,
  ): void;
  stopProxyServer(callback?: (err?: Error | null) => void): void;
  refreshAlexaCookie?(
    options: Record<string, unknown>,
    callback: (err: Error | null, result?: unknown) => void,
  ): void;
}

export interface AlexaSession {
  setCookie(cookie: unknown): void;
  initDeviceState(callback: (err?: Error | null) => void): void;
  stop?(): void;
  baseUrl: string;
  lastAuthCheck: number | null;
  cookie?: string;
  csrf?: string;
  _options: Record<string, unknown>;
  refreshCookie(callback: (err?: Error | null, result?: unknown) => void): void;
  generateCookie(
    email: string | undefined,
    password: string | undefined,
    callback: (err?: Error | null, result?: unknown) => void,
  ): void;
  init(cookie: unknown, callback: (err?: Error | null) => void): void;
  [method: string]: unknown;
}

export interface Dependencies {
  createAlexaRemote: () => AlexaSession;
  alexaCookie: AlexaCookieApi;
  env: NodeJS.ProcessEnv;
  stdout: NodeJS.WritableStream;
  stderr: NodeJS.WritableStream;
  stdoutIsTTY: boolean;
  /** Stream login treats as the process stdout. Defaults to process.stdout. */
  processStdout?: NodeJS.WritableStream;
}
