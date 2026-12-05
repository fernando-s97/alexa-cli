import { z } from 'zod';
import { ConfigurationService, ConfigurationValidationError, settingsContract, type ConfigurationSnapshot } from '../configuration/contract';
import { AuthenticationService, LoginUnavailableError, RegistrationAuthority } from '../authentication/service';
import type { RegistrationRecord } from '../credentials/registration';
import type { ExecutionResult } from '../executor';
import type { Diagnostic, LoginDiagnostic } from '../../shared/diagnostics';
import { OperationError, type ErrorCode } from '../../shared/errors';
import { defaultPolicy, isKnownPermission, type AuthorizationPolicy, type Permission, type Transport } from '../../security/authorization';
import { deviceNameInput } from '../authentication/device-name';
import { COMMANDS } from '../operations/catalog';
import { safeFailureMessage } from '../../security/output-boundary';

type AdminName = 'setup' | 'get_config_status' | 'validate_config' | 'configure' | 'login' | 'get_auth_status' | 'cancel_login';
export type AdminSpec = {
  name: AdminName;
  description: string;
  permission: Permission;
  input: z.ZodObject<Record<string, z.ZodType>>;
  output: typeof output;
  effects: { readOnlyHint: boolean; destructiveHint: boolean; idempotentHint: boolean; openWorldHint: boolean };
};
const output = z.json();
const id = z.string().min(1).max(128);
function spec(name: AdminName, description: string, permission: Permission, shape: Record<string, z.ZodType>, readOnly: boolean, openWorld: boolean): AdminSpec {
  return { name, description, permission, input: z.strictObject(shape), output,
    effects: { readOnlyHint: readOnly, destructiveHint: !readOnly, idempotentHint: readOnly, openWorldHint: openWorld } };
}
export const ADMIN_COMMANDS = [
  spec('setup', 'Create nonsecret application settings without overwriting a file. The operator provisions credential commands locally, outside tool inputs.', 'config:write', { configuration: settingsContract }, false, false),
  spec('get_config_status', 'Read configuration validity and revision without executing credential commands.', 'config:read', {}, true, false),
  spec('validate_config', 'Validate editable application settings without persisting them.', 'config:read', { configuration: settingsContract }, true, false),
  spec('configure', 'Replace editable application settings using the current revision. Preserves locally provisioned credential commands.', 'config:write', { expectedRevision: id, configuration: settingsContract }, false, false),
  spec('login', 'Start explicit browser authentication only at the operator’s request; return temporary loopback URL and attempt ID. Open privately, poll get_auth_status, and do not repeat a possibly dispatched write.', 'auth:login', { deviceName: deviceNameInput.optional().describe('Label for a new Amazon registration; defaults to the local machine name') }, false, true),
  spec('get_auth_status', 'Read credential/session readiness or the state of a local login attempt. Without an attempt ID, executes the trusted configured reader; does not write or log in.', 'auth:status', { attemptId: id.optional() }, true, true),
  spec('cancel_login', 'Cancel a local login attempt before dispatch; reconcile any already-dispatched write.', 'auth:cancel', { attemptId: id }, false, false),
] as const;
export const ADMIN_BY_NAME: ReadonlyMap<string, AdminSpec> = new Map(ADMIN_COMMANDS.map(item => [item.name, item]));
/** Single discovery source for both adapters; upstream Alexa methods remain separately typed. */
export const OPERATIONS = [...ADMIN_COMMANDS, ...COMMANDS];
if (new Set(OPERATIONS.map(item => item.name)).size !== OPERATIONS.length) throw new Error('Duplicate operation ID');

type SessionStatus = (source: { snapshot: ConfigurationSnapshot; registration: RegistrationRecord }) => 'ready' | 'initializing' | 'not_initialized';
type Dependencies = {
  config: ConfigurationService;
  authority: RegistrationAuthority;
  authentication: AuthenticationService;
  sessionStatus: SessionStatus;
  transport: Transport;
  policy?: AuthorizationPolicy;
};
const safeMessages: Partial<Record<ErrorCode, string>> = {
  INVALID_CONFIG: 'Configuration does not match the V1 schema',
  INVALID_INPUT: 'Invalid operation input',
  CONFIGURATION_REQUIRED: 'Application setup is required',
  CONFIGURATION_CONFLICT: 'Configuration or credentials changed; read status before retrying',
  CONFIGURATION_UNAVAILABLE: 'Configuration storage is unavailable or unsafe',
  CREDENTIAL_COMMANDS_REQUIRED: 'Provision credential commands in the private configuration file',
  CREDENTIAL_MISSING: 'Credential registration is missing; login is required',
  WRITE_UNCERTAIN: 'Credential write could not be verified',
  AUTH_EXPIRED: 'Authentication expired or invalid',
  LOGIN_IN_PROGRESS: 'Login is already in progress',
  LOGIN_CANCELLED: 'Login was cancelled',
  TIMEOUT: 'Operation timed out',
  UPSTREAM_ERROR: 'Alexa integration failed',
};
export function administrativeFailure(code: ErrorCode, diagnostic?: Diagnostic, cleanupDiagnostic?: LoginDiagnostic): ExecutionResult {
  const kind = code === 'FORBIDDEN' ? 'forbidden' :
    ['CREDENTIAL_MISSING', 'AUTH_EXPIRED'].includes(code) ? 'authentication' : 'operation';
  return { ok: false, kind, code, message: safeMessages[code] ?? safeFailureMessage(code, undefined), ...(diagnostic ? { diagnostic } : {}), ...(cleanupDiagnostic ? { cleanupDiagnostic } : {}) };
}
const success = (value: unknown): ExecutionResult => ({ ok: true, json: JSON.stringify(output.parse(value)) });

export function createAdministrativeExecutor({ config, authority, authentication, sessionStatus, transport, policy = defaultPolicy }: Dependencies) {
  return {
    async execute(name: string, input: Record<string, unknown>): Promise<ExecutionResult> {
      const operation = ADMIN_BY_NAME.get(name);
      if (!operation) return administrativeFailure('UNKNOWN_OPERATION');
      const validated = operation.input.safeParse(input);
      if (!validated.success) return administrativeFailure('INVALID_INPUT');
      try {
        if (!isKnownPermission(operation.permission) || !policy.allows(operation.permission, { transport }, validated.data)) {
          return administrativeFailure('FORBIDDEN');
        }
        const value = validated.data;
        switch (operation.name) {
          case 'get_config_status': {
            const current = await config.status();
            return success({ state: current.state, ...(current.revision ? { revision: current.revision } : {}),
              ...(current.fields ? { fields: current.fields } : {}) });
          }
          case 'validate_config': config.validate(value.configuration); return success({ state: 'valid' });
          case 'setup': {
            const created = await config.setup(value.configuration);
            return success({ state: 'credential_commands_required', revision: created.revision });
          }
          case 'configure': {
            const updated = await config.update(String(value.expectedRevision), value.configuration);
            return success({ state: updated.configuration.credentialStore ? 'ready' : 'credential_commands_required', revision: updated.revision });
          }
          case 'login': {
            const started = await authentication.start(typeof value.deviceName === 'string' ? value.deviceName : undefined);
            if (started.error) return administrativeFailure(started.error, started.diagnostic, started.cleanupDiagnostic);
            return success(started);
          }
          case 'cancel_login': return success(authentication.cancel(String(value.attemptId)));
          case 'get_auth_status': {
            if (typeof value.attemptId === 'string') {
              const attempt = authentication.getStatus(value.attemptId);
              return attempt ? success(attempt) : administrativeFailure('INVALID_INPUT');
            }
            const attempt = authentication.getStatus();
            let configuration = 'missing', credentials = 'unknown', session = 'not_initialized';
            let snapshot: ConfigurationSnapshot | undefined;
            let diagnostic: Diagnostic | undefined;
            try { snapshot = await authority.repository.read(); }
            catch (err) {
              if (!(err instanceof ConfigurationValidationError)) throw err;
              configuration = 'invalid';
            }
            if (snapshot) {
              configuration = snapshot.configuration.credentialStore ? 'ready' : 'credential_commands_required';
              try {
                if (!snapshot.configuration.credentialStore) return success({ configuration, credentials, session });
                const stored = await authority.store(snapshot.configuration).read();
                credentials = stored.state;
                if (stored.state === 'present') session = sessionStatus({ snapshot, registration: stored.registration });
              } catch (err) {
                if (!(err instanceof OperationError)) throw err;
                diagnostic = err.diagnostic;
                if (err.code === 'CREDENTIAL_INVALID') credentials = 'invalid';
                else if (err.code === 'CREDENTIAL_STORE_UNAVAILABLE') credentials = 'unavailable';
                else throw err;
              }
            }
            return success({ configuration, credentials, session, ...(attempt ? { attempt } : {}), ...(diagnostic ? { diagnostic } : {}) });
          }
        }
      } catch (err) {
        // A refused login has no diagnostic of its own; it names the earlier attempt's failed cleanup.
        if (err instanceof LoginUnavailableError) return administrativeFailure(err.code, undefined, err.cleanupDiagnostic);
        return administrativeFailure(err instanceof OperationError ? err.code : 'INTERNAL_ERROR', err instanceof OperationError ? err.diagnostic : undefined);
      }
    },
  };
}
