import type { CommandSpec } from './operations/catalog';

/** Session values are opaque to application execution. */
export interface SessionManager<S> {
  acquire(): Promise<S>;
  invalidate(session: Promise<S>): void;
  release(session: Promise<S>): void;
  knownSecrets(): readonly string[];
}

export interface AlexaGateway<S> {
  invoke(session: S, operation: CommandSpec, input: Readonly<Record<string, unknown>>): Promise<unknown>;
}
