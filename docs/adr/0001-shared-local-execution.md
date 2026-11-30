# ADR 0001 — Shared local execution

Status: accepted product direction; implementation and framework PoC in progress.

Parent specification: [issue #13](https://github.com/fernando-s97/alexa-cli/issues/13).
Baseline commit: `addced4601799cc9a6818a51b6dc56c082dbf50f` (tree `ec30cff1d6d403bc9d7d3af98a517acdd90d153d`).

## Decision

CLI and stdio MCP are inbound adapters of a single local application. Normal operations share a validated execution boundary, session management and safe results. Consumers own credential storage and provision registration externally; the application consumes an environment-based registration contract, with an injectable provider boundary. Explicit CLI login may be initiated by a script but can require human interaction. No MCP login, implicit login, credential writes, or auto-refresh. All intentionally exposed application capabilities remain available to humans, scripts and MCP by default; future explicit policy restrictions must be transport-independent. Transport is not proof of local identity.

```mermaid
flowchart TD
  Human --> CLI
  Script --> CLI
  Agent --> MCP
  CLI --> Executor
  MCP --> Executor
  Executor --> Contracts[Shared Zod validation]
  Executor --> Session[Shared session lifecycle]
  Session --> Credentials[External credential provisioning]
  Session --> Gateway[Alexa integration]
```

## Initial increment

Centralize existing schema mapping and operation execution; reject malformed input before session bootstrap; share session reuse and invalidate rejected sessions without retrying the operation; keep CLI JSON, exit codes and MCP names. Preserve legacy value decoding; JSON object/array arguments now use the existing MCP object/array validation in CLI too (previous CLI parsing accepted arbitrary JSON primitives). This is an explicit compatibility delta requiring review before merge. Remove vendor-specific credential instructions and unsafe argv example. No package changes in this increment.

## Deferred / acceptance gates

The canonical operation registry, declarative permission matrix, full hexagonal separation, Commander/tRPC selection PoC and audit, operation/output schemas, timeouts, complete threat-model hardening, comprehensive QA and final README remain in issue #13. Existing upstream method catalog and callback metadata are retained for now. The existing redaction and stdout interception limitations remain; this increment is not a security sign-off.

Baseline static inspection completed; local registry access failed (EAI_AGAIN), so dependency install, lint, typecheck and test execution were not available. Do not mark baseline/PoC or QA complete until reproducible evidence exists.
