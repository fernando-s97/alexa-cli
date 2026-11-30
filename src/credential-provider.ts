import { collectSecrets } from './redact';
import { parseRegistration, type RegistrationRecord } from './session';

/** Input boundary only: storage, retrieval and persistence are owned by the caller. */
export interface CredentialProvider {
  resolve(): string | undefined;
}

export class EnvironmentCredentialProvider implements CredentialProvider {
  constructor(private readonly env: NodeJS.ProcessEnv) {}

  resolve(): string | undefined {
    return this.env.ALEXA_REGISTRATION;
  }
}

export function registrationSecrets(raw: string | undefined): string[] {
  if (!raw) return [];
  try {
    return collectSecrets(JSON.parse(raw), raw);
  } catch {
    return collectSecrets(undefined, raw);
  }
}

export interface ResolvedRegistration {
  registration: RegistrationRecord;
  secrets: readonly string[];
}

export function resolveRegistration(raw: string | undefined): ResolvedRegistration {
  const registration = parseRegistration(raw);
  return { registration, secrets: collectSecrets(registration, raw) };
}
