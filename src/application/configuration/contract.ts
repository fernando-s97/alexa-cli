import { z } from 'zod';
import { isAmazonPage } from '../../shared/amazon-endpoints';
import { OperationError } from '../../shared/errors';

const nonempty = z.string().min(1).max(4096).refine(s => !s.includes('\0'));
const envName = z.string().max(128).regex(/^[A-Za-z_][A-Za-z0-9_]*$/)
  .refine(s => s.toUpperCase() !== 'ALEXA_REGISTRATION');

export const settingsContract = z.strictObject({
  schemaVersion: z.literal(1),
  amazon: z.strictObject({
    region: z.string().refine(isAmazonPage),
    language: z.string().max(64).regex(/^[A-Za-z]{2,8}(?:-[A-Za-z0-9]{1,8})*$/),
  }),
  authentication: z.strictObject({
    proxyPort: z.number().int().min(1).max(65535).optional(),
    timeoutSeconds: z.number().int().min(1).max(1800).default(300),
  }),
});
export type Settings = z.output<typeof settingsContract>;

export function configurationContract(absolutePath: (value: string) => boolean) {
  const command = z.strictObject({
    command: nonempty.refine(absolutePath),
    args: z.array(z.string().max(8192).refine(s => !s.includes('\0'))).max(128),
    // Names, never values: the environment provisions its own backend authentication.
    inheritEnv: z.array(envName).max(64).default([]),
  });
  return settingsContract.extend({
    credentialStore: z.strictObject({ read: command, write: command }).optional(),
  });
}

export type Configuration = z.output<ReturnType<typeof configurationContract>>;
export type CredentialCommand = NonNullable<Configuration['credentialStore']>['read'];
export type ConfigurationSnapshot = { readonly configuration: Configuration; readonly revision: string };
export interface ConfigurationRepository {
  readonly location: string;
  read(): Promise<ConfigurationSnapshot | undefined>;
  create(configuration: Configuration): Promise<ConfigurationSnapshot>;
  replace(expectedRevision: string, configuration: Configuration): Promise<ConfigurationSnapshot>;
  /** Reserve only this resource for a dependent commit; never reenter this repository from action. */
  withCurrent<T>(expectedRevision: string, action: (snapshot: ConfigurationSnapshot) => Promise<T>): Promise<T>;
}

export class ConfigurationValidationError extends OperationError {
  constructor(readonly fields: readonly string[], readonly revision?: string) {
    super('Configuration does not match the V1 schema', 'INVALID_CONFIG');
  }
}

export function parseConfiguration(input: unknown, absolutePath: (value: string) => boolean): Configuration {
  const parsed = configurationContract(absolutePath).safeParse(input);
  if (!parsed.success) {
    // Never expose values or unrecognized key names in errors.
    throw new ConfigurationValidationError([...new Set(parsed.error.issues.map(issue =>
      issue.path.filter(part => typeof part === 'number' ||
        ['schemaVersion', 'amazon', 'region', 'language', 'authentication', 'proxyPort', 'timeoutSeconds',
          'credentialStore', 'read', 'write', 'command', 'args', 'inheritEnv'].includes(String(part)))
        .map(String).join('.') || '$'))]);
  }
  return parsed.data;
}

export class ConfigurationService {
  constructor(private readonly repository: ConfigurationRepository) {}

  validate(input: unknown): Settings {
    const result = settingsContract.safeParse(input);
    if (!result.success) throw new ConfigurationValidationError(['$']);
    return result.data;
  }

  async status(): Promise<{ state: 'missing' | 'ready' | 'invalid' | 'credential_commands_required'; location: string; revision?: string; fields?: readonly string[] }> {
    try {
      const snapshot = await this.repository.read();
      return snapshot ? { state: snapshot.configuration.credentialStore ? 'ready' : 'credential_commands_required', location: this.repository.location, revision: snapshot.revision }
        : { state: 'missing', location: this.repository.location };
    } catch (err) {
      if (err instanceof ConfigurationValidationError) {
        return { state: 'invalid', location: this.repository.location, revision: err.revision, fields: err.fields };
      }
      throw err;
    }
  }

  setup(input: unknown): Promise<ConfigurationSnapshot> {
    return this.repository.create(this.validate(input));
  }

  async update(expectedRevision: string, input: unknown): Promise<ConfigurationSnapshot> {
    const settings = this.validate(input);
    const current = await this.repository.read();
    if (!current) throw new OperationError('Application setup is required', 'CONFIGURATION_REQUIRED');
    if (current.revision !== expectedRevision) throw new OperationError('Configuration changed', 'CONFIGURATION_CONFLICT');
    const credentialStore = current.configuration.credentialStore;
    // The repository verifies the revision again under the write reservation.
    return this.repository.replace(expectedRevision, { ...settings, ...(credentialStore ? { credentialStore } : {}) });
  }
}
