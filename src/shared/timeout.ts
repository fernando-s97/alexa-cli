import { OperationError } from './errors';

export class OperationTimeoutError extends OperationError {
  constructor(message: string) {
    super(message, 'TIMEOUT');
    this.name = 'OperationTimeoutError';
  }
}

/** Bounds the wait; it cannot guarantee that a remote request was canceled. */
export async function withTimeout<T>(
  work: (signal: AbortSignal) => Promise<T>,
  timeoutMs: number,
  message: string,
): Promise<T> {
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) {
    throw new Error('timeout must be a positive finite number');
  }
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      Promise.resolve().then(() => work(controller.signal)),
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => {
          const error = new OperationTimeoutError(message);
          reject(error);
          controller.abort(error);
        }, timeoutMs);
      }),
    ]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}
