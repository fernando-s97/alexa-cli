import type { CommandSpec } from './commands';
import { invokeCommand } from './invoke';
import { withTimeout } from './timeout';
import type { AlexaSession } from './types';

export const DEFAULT_OPERATION_TIMEOUT_MS = 30_000;

/** Upstream invocation is confined here; transports never invoke library methods. */
export interface AlexaGateway {
  invoke(
    session: AlexaSession,
    operation: CommandSpec,
    input: Readonly<Record<string, unknown>>,
  ): Promise<unknown>;
}

export function createAlexaGateway(timeoutMs = DEFAULT_OPERATION_TIMEOUT_MS): AlexaGateway {
  return {
    invoke: (session, operation, input) => withTimeout(
      () => invokeCommand(session, operation, new Map(Object.entries(input))),
      timeoutMs,
      'Alexa operation timed out; its remote outcome may be unknown',
    ),
  };
}
