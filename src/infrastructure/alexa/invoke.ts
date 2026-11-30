import type { CommandSpec } from '../../application/operations/catalog';
import { AuthExpiredError, CliError, OperationError, isAuthError } from '../../shared/errors';
import type { AlexaSession } from './types';

export async function invokeCommand(
  alexa: AlexaSession,
  command: CommandSpec,
  values: ReadonlyMap<string, unknown>,
  signal?: AbortSignal,
): Promise<unknown> {
  signal?.throwIfAborted();
  const method = alexa[command.name];
  if (typeof method !== 'function') throw new OperationError(`method ${command.name} is not available`, 'UPSTREAM_ERROR');

  for (const item of command.params) {
    if (item.required && !values.has(item.name)) throw new CliError(`missing --${item.name}`);
  }

  const before: unknown[] = [];
  const after: unknown[] = [];
  const leading = command.params.filter((item) => !item.afterCallback);
  let lastProvided = -1;
  leading.forEach((item, index) => {
    if (values.has(item.name)) lastProvided = index;
  });
  for (let index = 0; index <= lastProvided; index += 1) {
    const item = leading[index];
    if (!item) continue;
    before.push(values.has(item.name) ? values.get(item.name) : undefined);
  }
  for (const item of command.params) {
    if (!item.afterCallback || !values.has(item.name)) continue;
    after.push(values.get(item.name));
  }

  if (command.sync) return method.call(alexa, ...before);

  return new Promise((resolve, reject) => {
    let settled = false;
    const abort = (): void => {
      if (settled) return;
      settled = true;
      signal?.removeEventListener('abort', abort);
      reject(signal?.reason ?? new OperationError('Alexa operation canceled', 'TIMEOUT'));
    };
    signal?.addEventListener('abort', abort, { once: true });
    if (signal?.aborted) { abort(); return; }
    const callback = (...args: unknown[]): void => {
      if (settled) return;
      settled = true;
      signal?.removeEventListener('abort', abort);
      if (command.authCallback) {
        const authenticated = args[0];
        const err = args[1];
        if (authenticated === true && !err) resolve(true);
        else if (err && !isAuthError(err) && authenticated !== false) reject(err);
        else reject(new AuthExpiredError());
        return;
      }
      const err = args[0];
      if (err) reject(err);
      else resolve(args[1]);
    };
    try {
      method.call(alexa, ...before, callback, ...after);
    } catch (err) {
      if (!settled) {
        settled = true;
        signal?.removeEventListener('abort', abort);
        reject(err);
      }
    }
  });
}
