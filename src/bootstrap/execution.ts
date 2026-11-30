import type { AuthorizationPolicy, Transport } from '../security/authorization';
import { createExecutor, type OperationExecutor } from '../application/executor';
import type { AlexaGateway, CredentialProvider, SessionManager } from '../application/ports';
import { createAlexaGateway } from '../infrastructure/alexa/gateway';
import { createSessionManager } from '../infrastructure/alexa/session-manager';
import { EnvironmentCredentialProvider } from '../infrastructure/credentials/environment-provider';
import type { AlexaSession, Dependencies } from '../infrastructure/alexa/types';

export type { ExecutionResult, OperationExecutor } from '../application/executor';

type ExecutionDependencies = Pick<Dependencies, 'createAlexaRemote' | 'env'>;

export interface ExecutionOptions {
  transport?: Transport;
  policy?: AuthorizationPolicy;
  sessions?: SessionManager<AlexaSession>;
  gateway?: AlexaGateway<AlexaSession>;
  sessionTimeoutMs?: number;
  operationTimeoutMs?: number;
}

/** Composition factory: only this layer knows concrete session and gateway implementations. */
export function createOperationExecutor(
  deps: ExecutionDependencies,
  flags: ReadonlyMap<string, string> = new Map(),
  credentials: CredentialProvider = new EnvironmentCredentialProvider(deps.env),
  options: ExecutionOptions = {},
): OperationExecutor {
  return createExecutor({
    transport: options.transport ?? 'cli',
    policy: options.policy,
    sessions: options.sessions ?? createSessionManager(deps, flags, credentials, options.sessionTimeoutMs),
    gateway: options.gateway ?? createAlexaGateway(options.operationTimeoutMs),
  });
}
