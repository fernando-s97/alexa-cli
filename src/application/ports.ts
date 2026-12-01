import type { CommandSpec } from './operations/catalog';

/** Consumer-owned credential provisioning boundary, with no storage contract. */
export interface CredentialProvider {
  resolve(): string | undefined | Promise<string | undefined>;
}

/** Session values are opaque to application execution. */
export interface SessionManager<S> {
  acquire(): Promise<S>;
  invalidate(session: Promise<S>): void;
  release?(session: Promise<S>): void;
  knownSecrets(): readonly string[];
}

export interface AlexaGateway<S> {
  invoke(session: S, operation: CommandSpec, input: Readonly<Record<string, unknown>>): Promise<unknown>;
}
