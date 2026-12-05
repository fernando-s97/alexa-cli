import { AsyncLocalStorage } from 'node:async_hooks';
import { randomUUID } from 'node:crypto';
import { performance } from 'node:perf_hooks';
import { OperationError } from './errors';
import type { CredentialReason, LoginReason } from './diagnostics';
import type { ErrorCode } from './errors';

/** Closed vocabulary. All attributes are constructed here, not copied from provider data. */
export const STAGES = [
  'startup', 'shutdown', 'operation', 'config_read', 'config_create', 'config_replace', 'config_reservation',
  'credential_read', 'credential_write', 'login_configuration', 'login_baseline_read', 'login_browser',
  'login_candidate_verification', 'login_precommit_read', 'login_write', 'login_post_write_readback',
  'login_comparison', 'login_post_write_verification', 'login_cleanup', 'login_terminal',
  'session_create', 'session_reuse', 'session_rotate', 'session_retire', 'session_ready', 'session_stop',
  'policy', 'gateway',
] as const;
export type Stage = typeof STAGES[number];
export const OUTCOMES = ['start', 'ok', 'error', 'denied', 'uncertain', 'missing', 'cancelled', 'expired'] as const;
export type Outcome = typeof OUTCOMES[number];
export type LogLevel = 'off' | 'error' | 'info' | 'debug';
export type DiagnosticFormat = 'json' | 'text';
export type EventReason = CredentialReason | LoginReason | ErrorCode;
export type SafeEvent = Readonly<{
  schemaVersion: 1;
  kind: 'event';
  processId: string;
  transport: 'cli' | 'mcp';
  requestId?: string;
  operation?: string;
  attemptId?: string;
  diagnosticId?: string;
  reason?: EventReason;
  stage: Stage;
  outcome: Outcome;
  elapsedMs?: number;
}>;
export type SafeMetrics = Readonly<{
  schemaVersion: 1;
  kind: 'metrics';
  processId: string;
  transport: 'cli' | 'mcp';
  // Fixed cardinality stage/outcome keys, saturating counts and fixed duration buckets.
  counts: Readonly<Record<string, number>>;
  durationBucketsMs: readonly number[];
  durations: Readonly<Record<string, readonly number[]>>;
}>;
export type Observation = SafeEvent | SafeMetrics;
export type ObservationSink = (event: Observation) => void;
export type EventAttributes = {
  elapsedMs?: number;
  attemptId?: string;
  diagnosticId?: string;
  reason?: EventReason;
};
export interface Observer {
  run<T>(operation: string, action: () => Promise<T>): Promise<T>;
  event(stage: Stage, outcome: Outcome, attributes?: EventAttributes): void;
  measure<T>(stage: Stage, action: () => Promise<T>): Promise<T>;
  summary(): void;
}
export const noObserver: Observer = {
  run: (_operation, action) => action(),
  event: () => undefined,
  measure: (_stage, action) => action(),
  summary: () => undefined,
};
const levels = ['off', 'error', 'info', 'debug'] as const;
const buckets = [1, 10, 100, 1000, 15000, 60000, 300000, 2147483647] as const;
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const stageSet = new Set<string>(STAGES);
const outcomeSet = new Set<string>(OUTCOMES);
const reasons = new Set<string>([
  'invalid_path', 'cancelled', 'spawn_failed', 'timeout', 'nonzero_exit', 'terminated',
  'stdout_limit', 'stderr_limit', 'stdout_failure', 'stderr_failure', 'stdin_failure',
  'invalid_utf8', 'invalid_json', 'invalid_schema', 'input_limit', 'invalid_limits', 'unknown',
  'operation_failed', 'candidate_invalid', 'readback_unavailable', 'readback_missing', 'readback_invalid', 'readback_mismatch', 'cleanup_failed',
  'INVALID_INPUT', 'UNKNOWN_OPERATION', 'FORBIDDEN', 'CREDENTIAL_COMMANDS_REQUIRED', 'CREDENTIAL_MISSING', 'CREDENTIAL_INVALID',
  'AUTH_EXPIRED', 'CONFIGURATION_REQUIRED', 'CONFIGURATION_CONFLICT', 'CONFIGURATION_UNAVAILABLE',
  'CREDENTIAL_STORE_UNAVAILABLE', 'WRITE_UNCERTAIN', 'LOGIN_IN_PROGRESS', 'LOGIN_CANCELLED', 'LOGIN_RESULT_INVALID', 'LOGIN_UNAVAILABLE',
  'INVALID_CONFIG', 'TIMEOUT', 'OUTPUT_INVALID', 'UPSTREAM_ERROR', 'INTERNAL_ERROR',
]);
export function failureAttributes(error: unknown): EventAttributes {
  return error instanceof OperationError ? { reason: error.diagnostic?.reason ?? error.code, diagnosticId: error.diagnostic?.id } : { reason: 'unknown' };
}
const increment = (value: number) => Math.min(Number.MAX_SAFE_INTEGER, value + 1);
const duration = (value: number) => Number.isFinite(value) && value >= 0 ? Math.min(2147483647, Math.round(value)) : undefined;

export function parseLogLevel(value: unknown): LogLevel {
  return typeof value === 'string' && (levels as readonly string[]).includes(value) ? value as LogLevel : 'off';
}

export function createObserver(transport: 'cli' | 'mcp', operations: ReadonlySet<string>,
                               level: LogLevel, sink: ObservationSink): Observer {
  if (level === 'off') return noObserver;
  const scope = new AsyncLocalStorage<{ requestId: string; operation: string }>();
  const processId = randomUUID();
  const counts: Record<string, number> = Object.create(null) as Record<string, number>;
  const durations: Record<string, number[]> = Object.create(null) as Record<string, number[]>;
  const deliver = (event: Observation) => { try { sink(event); } catch { /* diagnostics never change operation semantics */ } };
  let summarized = false;
  const event: Observer['event'] = (stage, outcome, attributes = {}) => {
    if (!stageSet.has(stage) || !outcomeSet.has(outcome)) return;
    const key = stage + ':' + outcome;
    counts[key] = increment(counts[key] ?? 0);
    const elapsedMs = attributes.elapsedMs === undefined ? undefined : duration(attributes.elapsedMs);
    if (elapsedMs !== undefined) {
      const histogram = durations[stage] ??= buckets.map(() => 0);
      const index = buckets.findIndex(bound => elapsedMs <= bound);
      histogram[index] = increment(histogram[index]);
    }
    if (level === 'error' && !['error', 'denied', 'uncertain'].includes(outcome)) return;
    if (level === 'info' && outcome === 'start') return;
    const active = scope.getStore();
    const safe: SafeEvent = { schemaVersion: 1, kind: 'event', processId, transport, stage, outcome,
      ...(active ? { requestId: active.requestId, operation: active.operation } : {}),
      ...(typeof attributes.attemptId === 'string' && uuid.test(attributes.attemptId) ? { attemptId: attributes.attemptId } : {}),
      ...(typeof attributes.diagnosticId === 'string' && uuid.test(attributes.diagnosticId) ? { diagnosticId: attributes.diagnosticId } : {}),
      ...(attributes.reason && reasons.has(attributes.reason) ? { reason: attributes.reason } : {}),
      ...(elapsedMs !== undefined ? { elapsedMs } : {}) };
    deliver(safe);
  };
  return {
    run(operation, action) {
      return scope.run({ requestId: randomUUID(), operation: operations.has(operation) ? operation : 'unknown' }, action);
    },
    event,
    async measure(stage, action) {
      const start = performance.now();
      event(stage, 'start');
      try {
        const result = await action();
        event(stage, 'ok', { elapsedMs: performance.now() - start });
        return result;
      } catch (error) {
        event(stage, 'error', { elapsedMs: performance.now() - start, ...failureAttributes(error) });
        throw error;
      }
    },
    summary() {
      if (summarized || level === 'error') return;
      summarized = true;
      deliver({ schemaVersion: 1, kind: 'metrics', processId, transport,
        counts: { ...counts }, durationBucketsMs: [...buckets],
        durations: Object.fromEntries(Object.entries(durations).map(([key, values]) => [key, [...values]])) });
    },
  };
}
