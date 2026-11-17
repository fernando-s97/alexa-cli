declare module 'alexa-cookie2' {
  interface AlexaCookie {
    generateAlexaCookie(
      email: string | undefined,
      password: string | undefined,
      options: Record<string, unknown>,
      callback: (err: Error | null, result?: unknown) => void,
    ): void;
    stopProxyServer(callback?: (err?: Error | null) => void): void;
    refreshAlexaCookie(
      options: Record<string, unknown>,
      callback: (err: Error | null, result?: unknown) => void,
    ): void;
  }

  const alexaCookie: AlexaCookie;
  export = alexaCookie;
}
