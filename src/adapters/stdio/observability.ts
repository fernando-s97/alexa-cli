import { parseLogLevel, type DiagnosticFormat, type ObservationSink } from '../../shared/observability';

/** A slow or closed stream drops diagnostics instead of buffering without bound. */
export function createStderrSink(stream: NodeJS.WritableStream, format: DiagnosticFormat): ObservationSink {
  let blocked = false, failed = false;
  // A stream failure must not become an uncaught event or affect protocol output.
  stream.on?.('error', () => { failed = true; });
  stream.on?.('drain', () => { blocked = false; });
  return event => {
    if (blocked || failed) return;
    try {
      const line = format === 'json' ? JSON.stringify(event) :
        event.kind === 'event' ? ['alexa-cli', event.stage, event.outcome,
          event.requestId, event.operation, event.attemptId, event.diagnosticId, event.reason,
          event.elapsedMs === undefined ? undefined : event.elapsedMs + 'ms'].filter(value => value !== undefined).join(' ') :
          'alexa-cli metrics ' + JSON.stringify(event);
      if (Buffer.byteLength(line, 'utf8') > 32768) return;
      blocked = !stream.write(line + '\n', error => { if (error) failed = true; });
    } catch { failed = true; }
  };
}

/** Launch-time settings are not accepted from MCP tool input or configuration commands. */
export function diagnosticSink(env: NodeJS.ProcessEnv, stream: NodeJS.WritableStream): ObservationSink | undefined {
  if (parseLogLevel(env.ALEXA_DIAGNOSTICS) === 'off') return undefined;
  return createStderrSink(stream, env.ALEXA_DIAGNOSTICS_FORMAT === 'text' ? 'text' : 'json');
}
