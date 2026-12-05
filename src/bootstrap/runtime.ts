import { ConfigurationService, type ConfigurationRepository } from '../application/configuration/contract';
import { AuthenticationService, RegistrationAuthority, type BrowserLogin, type StoreFactory, type VerifyRegistration } from '../application/authentication/service';
import { createAuthoritativeSessionManager } from '../application/authentication/session-manager';
import { administrativeFailure, createAdministrativeExecutor, ADMIN_BY_NAME, OPERATIONS } from '../application/administration/operations';
import { createExecutor, type OperationExecutor } from '../application/executor';
import { createAlexaGateway } from '../infrastructure/alexa/gateway';
import { FileConfigurationRepository } from '../infrastructure/configuration/file-repository';
import { resolveConfigurationPath } from '../infrastructure/configuration/path';
import { CommandCredentialStore } from '../infrastructure/credentials/command-store';
import { AlexaBrowserLogin } from '../infrastructure/alexa/browser-login';
import { openVerifiedSession, stopSession, verifyRegistration } from '../infrastructure/alexa/verified-session';
import type { Dependencies } from '../infrastructure/alexa/types';
import { createLaunchPolicy, type AuthorizationPolicy, type Transport } from '../security/authorization';
import { createObserver, noObserver, parseLogLevel, failureAttributes, type ObservationSink } from '../shared/observability';
import { performance } from 'node:perf_hooks';
import { OperationError } from '../shared/errors';
import { isBoundedInput } from '../security/input-boundary';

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
  observationSink?: ObservationSink;
}

export interface ApplicationRuntime extends OperationExecutor {
  waitForLogin(id: string): ReturnType<AuthenticationService['wait']>;
  cancelOwnedLogin(id: string): ReturnType<AuthenticationService['cancel']>;
  shutdown(): Promise<void>;
}

/** Runtime owns exactly one configuration and credential authority per process. */
export function createApplicationRuntime(deps: Pick<Dependencies, 'createAlexaRemote' | 'alexaCookie' | 'env'>, options: RuntimeOptions): ApplicationRuntime {
  const environment = { ...deps.env };
  const observer = options.observationSink ? createObserver(options.transport, new Set(OPERATIONS.map(op => op.name)),
    parseLogLevel(environment.ALEXA_DIAGNOSTICS), options.observationSink) : noObserver;
  observer.event('startup', 'ok');
  let selected = options.repository;
  const resolve = () => selected ??= new FileConfigurationRepository(resolveConfigurationPath({
    explicit: options.configPath, env: environment,
  }));
  // Discovery/help never resolve or inspect configuration; the first authorized
  // application effect fixes one repository identity for the process.
  const repository: ConfigurationRepository = {
    get location() { return resolve().location; },
    read: () => observer.measure('config_read', () => resolve().read()),
    create: configuration => observer.measure('config_create', () => resolve().create(configuration)),
    replace: (revision, configuration) => observer.measure('config_replace', () => resolve().replace(revision, configuration)),
    withCurrent: (revision, action) => observer.measure('config_reservation', () => resolve().withCurrent(revision, action)),
  };
  const store: StoreFactory = options.store ?? (config => {
    if (!config.credentialStore) throw new OperationError('Provision credential commands in the private configuration file', 'CREDENTIAL_COMMANDS_REQUIRED');
    return new CommandCredentialStore(config.credentialStore, environment);
  });
  const authority = new RegistrationAuthority(repository, config => {
    const inner = store(config);
    return {
      async read(signal) {
        const start = performance.now();
        observer.event('credential_read', 'start');
        try {
          const result = await inner.read(signal);
          observer.event('credential_read', result.state === 'missing' ? 'missing' : 'ok', { elapsedMs: performance.now() - start });
          return result;
        } catch (error) {
          observer.event('credential_read', 'error', { elapsedMs: performance.now() - start, ...failureAttributes(error) });
          throw error;
        }
      },
      async write(registration, signal) {
        const start = performance.now();
        observer.event('credential_write', 'start');
        try {
          const result = await inner.write(registration, signal);
          observer.event('credential_write', result.state === 'uncertain' ? 'uncertain' : 'ok',
            { elapsedMs: performance.now() - start, ...(result.state === 'uncertain' ? { diagnosticId: result.diagnostic?.id, reason: result.diagnostic?.reason } : {}) });
          return result;
        } catch (error) {
          observer.event('credential_write', 'error', { elapsedMs: performance.now() - start, ...failureAttributes(error) });
          throw error;
        }
      },
    };
  });
  const configuration = new ConfigurationService(repository);
  const authentication = new AuthenticationService(authority, options.browser ?? new AlexaBrowserLogin(deps.alexaCookie),
    options.verify ?? ((config, registration, signal) => verifyRegistration(deps.createAlexaRemote, config, registration, signal)), observer);
  const sessions = createAuthoritativeSessionManager(authority,
    (source, signal) => openVerifiedSession(deps.createAlexaRemote, source.snapshot.configuration, source.registration, signal, options.sessionTimeoutMs),
    stopSession, observer);
  const actualPolicy = options.policy ?? createLaunchPolicy(environment.ALEXA_PERMISSIONS);
  const policy: AuthorizationPolicy = { allows(permission, context, input) {
    const allowed = actualPolicy.allows(permission, context, input);
    observer.event('policy', allowed ? 'ok' : 'denied');
    return allowed;
  } };
  const actualGateway = createAlexaGateway(options.operationTimeoutMs);
  const alexa = createExecutor({ transport: options.transport, policy, sessions,
    gateway: { invoke: (session, operation, input) => observer.measure('gateway', () => actualGateway.invoke(session, operation, input)) } });
  const admin = createAdministrativeExecutor({ config: configuration, authority, authentication,
    sessionStatus: source => sessions.status(source), transport: options.transport, policy });
  return {
    execute: (name, input) => observer.run(name, async () => {
      const start = performance.now();
      observer.event('operation', 'start');
      try {
        const result = !isBoundedInput(input) ? administrativeFailure('INVALID_INPUT') :
          await (ADMIN_BY_NAME.has(name) ? admin.execute(name, input) : alexa.execute(name, input));
        observer.event('operation', result.ok ? 'ok' : result.kind === 'forbidden' ? 'denied' : 'error',
          { elapsedMs: performance.now() - start, ...(result.ok ? {} : { diagnosticId: result.diagnostic?.id, reason: result.diagnostic?.reason ?? result.code }) });
        return result;
      } catch (error) {
        observer.event('operation', 'error', { elapsedMs: performance.now() - start, ...failureAttributes(error) });
        throw error;
      }
    }),
    waitForLogin: id => authentication.wait(id),
    cancelOwnedLogin: id => authentication.cancel(id),
    async shutdown() {
      try { await observer.measure('shutdown', async () => { try { await authentication.shutdown(); } finally { sessions.shutdown(); } }); }
      finally { observer.summary(); }
    },
  };
}
