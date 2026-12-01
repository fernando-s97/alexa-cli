import type { Configuration } from '../../application/configuration/contract';
import type { RegistrationRecord } from '../../application/credentials/registration';
import { COMMAND_BY_NAME } from '../../application/operations/catalog';
import { AuthExpiredError, OperationError } from '../../shared/errors';
import { withTimeout } from '../../shared/timeout';
import { invokeCommand } from './invoke';
import { openSession } from './session';
import type { AlexaSession } from './types';

export const VERIFIED_SESSION_TIMEOUT_MS = 30000;

export function stopSession(session: AlexaSession): void {
  try { session.stop?.(); } catch { /* best effort after verified use */ }
}

/** Verify the actual upstream auth callback; session construction alone is not proof. */
export async function openVerifiedSession(
  create: () => AlexaSession, configuration: Configuration, registration: RegistrationRecord,
  signal: AbortSignal, timeoutMs = VERIFIED_SESSION_TIMEOUT_MS,
): Promise<AlexaSession> {
  let allocated: AlexaSession | undefined;
  try {
    return await withTimeout(async deadline => {
      const combined = AbortSignal.any([signal, deadline]);
      const session = await openSession(() => {
        allocated = create();
        return allocated;
      }, registration, configuration.amazon.region, configuration.amazon.language, combined);
      const command = COMMAND_BY_NAME.get('checkAuthentication');
      if (!command || !command.authCallback) throw new OperationError('Authentication verification is unavailable', 'INTERNAL_ERROR');
      if (await invokeCommand(session, command, new Map(), combined) !== true) throw new AuthExpiredError();
      combined.throwIfAborted();
      return session;
    }, timeoutMs, 'Session verification timed out');
  } catch (err) {
    if (allocated) stopSession(allocated);
    throw err;
  }
}

export async function verifyRegistration(
  create: () => AlexaSession, configuration: Configuration, registration: RegistrationRecord, signal: AbortSignal,
): Promise<void> {
  const session = await openVerifiedSession(create, configuration, registration, signal);
  stopSession(session);
}
