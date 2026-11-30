import { Writable } from 'node:stream';
import { StringDecoder } from 'node:string_decoder';
import { format } from 'node:util';
import { redact } from '../../security/redact';

const MAX_LINE = 64 * 1024;

interface DiagnosticSink {
  append(chunk: string | Uint8Array): boolean;
  flush(): void;
}

/** Redact complete diagnostic lines so split writes cannot expose known values. */
function lineSink(write: (text: string) => boolean, secrets: readonly string[]): DiagnosticSink {
  const decoder = new StringDecoder('utf8');
  let pending = '';
  let dropping = false;
  const appendText = (text: string): boolean => {
    let ok = true;
    for (const part of text.match(/[^\n]*\n|[^\n]+$/g) ?? []) {
      if (!dropping) {
        if (pending.length + part.length > MAX_LINE) {
          pending = '';
          dropping = true;
          ok = write('[diagnostic line omitted: size limit]\n') && ok;
        } else {
          pending += part;
        }
      }
      if (part.endsWith('\n')) {
        if (!dropping) ok = write(redact(pending, secrets)) && ok;
        pending = '';
        dropping = false;
      }
    }
    return ok;
  };
  return {
    append(chunk) {
      return appendText(typeof chunk === 'string' ? chunk : decoder.write(Buffer.from(chunk)));
    },
    flush() {
      appendText(decoder.end());
      if (!dropping && pending.length) write(redact(pending, secrets));
      pending = '';
      dropping = false;
    },
  };
}

export interface DiagnosticRouting {
  /** Dedicated application/protocol stdout, backed by the original stream. */
  output: Writable;
  restore(): void;
  finish(): Promise<void>;
}

/**
 * Process-scoped adapter for libraries which write to global stdout/stderr.
 * Use only in the executable or dedicated stdio server, never in shared core.
 */
export function installDiagnosticRouting(secrets: readonly string[]): DiagnosticRouting {
  const originalStdout = process.stdout.write;
  const originalStderr = process.stderr.write;
  const writeOut = originalStdout.bind(process.stdout) as typeof process.stdout.write;
  const writeErr = originalStderr.bind(process.stderr) as typeof process.stderr.write;
  const originals = { log: console.log, info: console.info, warn: console.warn, error: console.error };
  const stdoutSink = lineSink(text => writeErr(text), secrets);
  const stderrSink = lineSink(text => writeErr(text), secrets);
  const output = new Writable({
    write(chunk, encoding, callback) {
      writeOut(chunk, encoding, callback);
    },
  });
  const intercept = (sink: DiagnosticSink): typeof process.stdout.write => ((
    chunk: string | Uint8Array,
    encoding?: BufferEncoding | ((error?: Error | null) => void),
    callback?: (error?: Error | null) => void,
  ) => {
    const ok = sink.append(chunk);
    const done = typeof encoding === 'function' ? encoding : callback;
    if (done) done();
    return ok;
  }) as typeof process.stdout.write;
  process.stdout.write = intercept(stdoutSink);
  process.stderr.write = intercept(stderrSink);
  console.log = console.info = (...args: unknown[]) => { stdoutSink.append(format(...args) + '\n'); };
  console.warn = console.error = (...args: unknown[]) => { stderrSink.append(format(...args) + '\n'); };
  let restored = false;
  const restore = (): void => {
    if (restored) return;
    restored = true;
    stdoutSink.flush();
    stderrSink.flush();
    process.stdout.write = originalStdout;
    process.stderr.write = originalStderr;
    Object.assign(console, originals);
  };
  return {
    output,
    restore,
    async finish() {
      await new Promise<void>((resolve, reject) => {
        output.once('error', reject);
        output.end(resolve);
      });
      restore();
      await new Promise<void>(resolve => { writeErr('', () => resolve()); });
    },
  };
}
