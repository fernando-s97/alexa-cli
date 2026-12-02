import type { CredentialDiagnostic } from '../../shared/diagnostics';
import type { RegistrationRecord } from './registration';

export type CredentialRead =
  | { readonly state: 'missing' }
  | { readonly state: 'present'; readonly registration: RegistrationRecord };

export type CredentialWrite =
  | { readonly state: 'acknowledged' }
  | { readonly state: 'uncertain'; readonly diagnostic?: CredentialDiagnostic };

/** Application-owned storage boundary. Acknowledgement is not verified authentication. */
export interface CredentialStore {
  read(signal?: AbortSignal): Promise<CredentialRead>;
  write(registration: RegistrationRecord, signal?: AbortSignal): Promise<CredentialWrite>;
}
