import { Writable } from 'node:stream';

/** The protocol/application owns both output channels; untrusted upstream logs are discarded. */
export function installQuietOutput() {
  const originals = { out: process.stdout.write, err: process.stderr.write,
    log: console.log, info: console.info, warn: console.warn, error: console.error };
  const stream = (write: typeof process.stdout.write, target: NodeJS.WriteStream) => new Writable({
    write(chunk, encoding, callback) { write.call(target, chunk, encoding, callback); },
  });
  const output = stream(originals.out, process.stdout);
  const diagnostic = stream(originals.err, process.stderr);
  const drop = ((_chunk: string | Uint8Array, encoding?: BufferEncoding | ((error?: Error | null) => void),
    callback?: (error?: Error | null) => void) => {
    const done = typeof encoding === 'function' ? encoding : callback;
    done?.();
    return true;
  }) as typeof process.stdout.write;
  process.stdout.write = drop;
  process.stderr.write = drop;
  console.log = console.info = console.warn = console.error = () => undefined;
  let restored = false;
  const restore = () => {
    if (restored) return;
    restored = true;
    process.stdout.write = originals.out;
    process.stderr.write = originals.err;
    console.log = originals.log;
    console.info = originals.info;
    console.warn = originals.warn;
    console.error = originals.error;
  };
  return { output, diagnostic, restore,
    async finish() {
      try { await Promise.all([output, diagnostic].map(value => new Promise<void>((resolve, reject) => {
        value.once('error', reject);
        value.end(resolve);
      }))); } finally { restore(); }
    },
  };
}
