import type { DiagnosticFormat, ObservationSink } from '../../shared/observability';

/** A slow or closed stream drops diagnostics instead of buffering without bound. */
export function createStderrSink(stream: NodeJS.WritableStream, format: DiagnosticFormat): ObservationSink {
  let blocked = false, failed = false;
  // A stream failure must not become an uncaught event or affect protocol output.
  stream.on('error', () => { failed = true; });
  stream.on('drain', () => { blocked = false; });
  return event => {
    if (blocked || failed) return;
    try {
      const line = format === 'json' ? JSON.stringify(event) :
        event.kind === 'event' ? ['alexa-cli', event.stage, event.outcome,
          event.requestId, event.operation, event.attemptId, event.diagnosticId,
          event.elapsedMs === undefined ? undefined : event.elapsedMs + 'ms'].filter(value => value !== undefined).join(' ') :
          'alexa-cli metrics ' + JSON.stringify(event);
      if (Buffer.byteLength(line, 'utf8') > 32768) return;
      blocked = !stream.write(line + '\n', error => { if (error) failed = true; });
    } catch { failed = true; }
  };
}
