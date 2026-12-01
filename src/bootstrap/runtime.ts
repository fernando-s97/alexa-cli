import { ConfigurationService, type ConfigurationRepository } from '../application/configuration/contract';
import { AuthenticationService, RegistrationAuthority, type BrowserLogin, type StoreFactory, type VerifyRegistration } from '../application/authentication/service';
import { createAuthoritativeSessionManager } from '../application/authentication/session-manager';
import { createAdministrativeExecutor, ADMIN_BY_NAME } from '../application/administration/operations';
import { createExecutor, type OperationExecutor } from '../application/executor';
import { createAlexaGateway } from '../infrastructure/alexa/gateway';
import { FileConfigurationRepository } from '../infrastructure/configuration/file-repository';
import { isFullyQualifiedPath, resolveConfigurationPath } from '../infrastructure/configuration/path';
import { CommandCredentialStore } from '../infrastructure/credentials/command-store';
import { AlexaBrowserLogin } from '../infrastructure/alexa/browser-login';
import { openVerifiedSession, stopSession, verifyRegistration } from '../infrastructure/alexa/verified-session';
import type { Dependencies } from '../infrastructure/alexa/types';
import type { AuthorizationPolicy, Transport } from '../security/authorization';

export interface RuntimeOptions {
  transport: Transport;
  configPath?: string;
  policy?: AuthorizationPolicy;
  repository?: ConfigurationRepository;
  store?: StoreFactory;
  browser?: BrowserLogin;
  verify?: VerifyRegistration;
  sessionTimeoutMs?: number;
  operationTimeoutMs?: number;
}

export interface ApplicationRuntime extends OperationExecutor {
  waitForLogin(id: string): ReturnType<AuthenticationService['wait']>;
  cancelOwnedLogin(id: string): ReturnType<AuthenticationService['cancel']>;
  shutdown(): Promise<void>;
}

/** Runtime owns exactly one configuration and credential authority per process. */
export function createApplicationRuntime(deps: Pick<Dependencies, 'createAlexaRemote' | 'alexaCookie' | 'env'>, options: RuntimeOptions): ApplicationRuntime {
  const environment = { ...deps.env };
  let selected = options.repository;
  const resolve = () => selected ??= new FileConfigurationRepository(resolveConfigurationPath({
    explicit: options.configPath, env: environment,
  }));
  // Discovery/help never resolve or inspect configuration; the first authorized
  // application effect fixes one repository identity for the process.
  const repository: ConfigurationRepository = {
    get location() { return resolve().location; },
    read: () => resolve().read(),
    create: configuration => resolve().create(configuration),
    replace: (revision, configuration) => resolve().replace(revision, configuration),
    withCurrent: (revision, action) => resolve().withCurrent(revision, action),
  };
  const authority = new RegistrationAuthority(repository, options.store ?? (config => new CommandCredentialStore(config.credentialStore, environment)));
  const configuration = new ConfigurationService(repository, isFullyQualifiedPath);
  const authentication = new AuthenticationService(authority, options.browser ?? new AlexaBrowserLogin(deps.alexaCookie),
    options.verify ?? ((config, registration, signal) => verifyRegistration(deps.createAlexaRemote, config, registration, signal)));
  const sessions = createAuthoritativeSessionManager(authority,
    (source, signal) => openVerifiedSession(deps.createAlexaRemote, source.snapshot.configuration, source.registration, signal, options.sessionTimeoutMs),
    stopSession);
  const alexa = createExecutor({ transport: options.transport, policy: options.policy, sessions, gateway: createAlexaGateway(options.operationTimeoutMs) });
  const admin = createAdministrativeExecutor({ config: configuration, authority, authentication,
    sessionStatus: source => sessions.status(source), transport: options.transport, policy: options.policy });
  return {
    execute: (name, input) => ADMIN_BY_NAME.has(name) ? admin.execute(name, input) : alexa.execute(name, input),
    waitForLogin: id => authentication.wait(id),
    cancelOwnedLogin: id => authentication.cancel(id),
    async shutdown() { try { await authentication.shutdown(); } finally { sessions.shutdown(); } },
  };
}
