import { z } from 'zod';
import { OperationError } from '../../shared/errors';

const registrationSchema = z.looseObject({
  localCookie: z.string().optional(),
  cookie: z.string().optional(),
  csrf: z.string().optional(),
  amazonPage: z.string().optional(),
  macDms: z.unknown().optional(),
});

export type RegistrationRecord = z.infer<typeof registrationSchema>;

export function parseRegistration(raw: string | undefined): RegistrationRecord {
  if (raw === undefined || raw.trim() === '') {
    throw new OperationError('Credential registration is missing', 'CREDENTIAL_MISSING');
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new OperationError('Credential registration is not valid JSON', 'CREDENTIAL_INVALID');
  }
  const registration = registrationSchema.safeParse(parsed);
  if (!registration.success) {
    throw new OperationError('Credential registration must be a JSON object with valid fields', 'CREDENTIAL_INVALID');
  }
  return registration.data;
}

/** Validate the persisted registration before a session is opened; actual Amazon authentication is separate. */
export function validateStoredRegistration(raw: string): RegistrationRecord {
  const record = parseRegistration(raw);
  if (![record.localCookie, record.cookie].some(value => typeof value === 'string' && value.trim().length > 0)) {
    throw new OperationError('Credential registration is missing required cookie data', 'CREDENTIAL_INVALID');
  }
  return record;
}
