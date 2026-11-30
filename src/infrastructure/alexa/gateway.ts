import type { AlexaGateway } from '../../application/ports';
import { invokeCommand } from './invoke';
import { withTimeout } from '../../shared/timeout';
import type { AlexaSession } from './types';

export const DEFAULT_OPERATION_TIMEOUT_MS = 30_000;


export function createAlexaGateway(timeoutMs = DEFAULT_OPERATION_TIMEOUT_MS): AlexaGateway<AlexaSession> {
  return {
    invoke: (session, operation, input) => withTimeout(
      () => invokeCommand(session, operation, new Map(Object.entries(input))),
      timeoutMs,
      'Alexa operation timed out; its remote outcome may be unknown',
    ),
  };
}
