# Architecture, security and migration

Source of product requirements: [issue #13](https://github.com/fernando-s97/alexa-cli/issues/13). The [ADR](adr/0001-shared-local-execution.md) records decisions and verification evidence. This document describes the implementation, not a claim that every upstream response shape is formally specified.

## Context and boundaries

```mermaid
flowchart TD
  Person[Human] --> CLI
  Script[Deterministic script] --> CLI
  Agent[LLM host] --> MCP[MCP stdio]
  CLI --> App[Local application]
  MCP --> App
  Store[Consumer-owned credential store] --> Launcher[Trusted launcher]
  Launcher --> App
  App --> Amazon[Amazon Alexa services]
```

The process is local; outbound Amazon requests are remote. Explicit browser registration is a CLI-only bootstrap. No credential storage, implicit login, background refresh, HTTP application API, or remote MCP server.

```mermaid
flowchart TB
  Bootstrap[Bootstrap] --> Inbound[CLI / MCP adapters]
  Bootstrap --> Infra[Infrastructure]
  Inbound --> Core[Application executor and operation contracts]
  Infra --> Ports[Application-owned generic ports]
  Core --> Ports
  Core --> Policy[Security and shared errors]
```

## Operation execution and contracts

```mermaid
sequenceDiagram
  participant T as CLI or MCP adapter
  participant E as Executor
  participant P as Policy
  participant S as Session Manager
  participant G as Gateway
  T->>E: Operation ID and decoded input
  E->>E: Validate canonical Zod schema
  E->>P: Check exposure and capability
  alt Invalid or denied
    E-->>T: Safe error; no session/network call
  else Allowed
    E->>S: Acquire lazy authenticated session
    S-->>E: Opaque session
    E->>G: Invoke classified upstream operation
    G-->>E: Result or error
    E->>E: Redact, validate JSON output, encode
    E-->>T: Shared result/error
  end
```

The default grants the 23 reviewed capability groups across 117 operations. Exposure, permission and effect metadata are distinct. The operation registry is the single source for the CLI, MCP and command reference. The upstream library exposes heterogeneous results, so the canonical output contract is a broad JSON value, not invented method-specific types. The MCP structured object envelope is additive; text JSON remains compatible. Read-only and destructive/idempotency annotations are conservative and must not be treated as enforcement.

## Session and error lifecycle

```mermaid
stateDiagram-v2
  [*] --> Idle
  Idle --> Initializing: allowed operation
  Initializing --> Ready: success
  Initializing --> Idle: rejected or timed out
  Ready --> Ready: successful operation
  Ready --> Idle: recognized authentication rejection
  Ready --> Ready: operation timeout, no automatic retry
```

One CLI invocation creates its own executor; an MCP process shares one. Initialization is single-flight. An older rejected promise cannot invalidate a newer session. A 30-second wait limit does not cancel or roll back a remote mutation. Concurrent requests can overlap; callers must not assume remote ordering or exactly-once execution. Upstream cancellation and lifecycle guarantees are limited by alexa-remote2.

The credential provider accepts supplied registration; it is not a storage interface. Authorization policy is injectable from trusted embedding code and checks validated input. Transport identity alone does not authenticate a local principal.

## Threat model

| Threat / boundary | Mitigation | Residual risk |
| --- | --- | --- |
| Secret disclosure through ordinary output | Structural credential field masking and known-value redaction | Arbitrary unknown secrets or unrecognized diagnostics may escape heuristics |
| Credential exposure through explicit login | Non-TTY export, protected consumer, no secret argv, loopback proxy | Consumer owns safe sink and external storage |
| Arbitrary destination | Approved Amazon retail domains, both service endpoints and pinned transport destination validation | Future upstream behavior and real region compatibility require review |
| Untrusted tool arguments | Strict canonical schema, fixed operation catalog, no shell interpolation | Opaque upstream JSON inputs have limited semantic validation |
| Privilege escalation | Explicit known permission and exposure checked per invocation | Same-user code/credential access bypasses in-process enforcement |
| Destructive/opaque operation | Conservative metadata, no automatic retry, full default policy explicitly documented | Host or consumer is responsible for additional approvals and isolation |
| Dependency compromise | Exact pins, lockfile, ignore-scripts, audits, signatures, CI and upstream review | Automated verification is not a complete source audit |
| Unofficial Amazon integration | Encapsulated session and callback details, mocked regression tests | Upstream API changes may invalidate behavior |

## Migration and rollback

1. Retain the previous commit or release and lockfile; do not copy registration into a repository.
2. Select the exact Node.js 24.22.3 runtime declared in .nvmrc and install with npm ci --ignore-scripts. Future runtime upgrades change .nvmrc and both package engine entries together.
3. Validate help, command flags, JSON results, exit codes, MCP list/call, and externally provisioned registration against fixtures.
4. Verify region selection, strict object/array parameter inputs, new 30-second wait limits and structured MCP envelope. Keep existing --format semantics; human output uses --output-format.
5. If a regression occurs, stop MCP, revert the refactor commit(s) through a reviewed change, reinstall the previous exact lockfile and rebuild. Restart with existing externally provisioned credentials if still valid.
6. Never assume that a software rollback reverses an Alexa operation already sent to Amazon.

## QA evidence and limitations

See [QA and acceptance evidence](qa.md). Run lint, typecheck, tests and audit gates on the exact revision under review. No real Alexa credentials or destructive live operations are needed. Test catalog completeness, input validation, authorization, session reuse, protocol framing, structured output, secret sanitization, config precedence, and login cleanup. Do not label broad JSON schemas as fully specified upstream API response contracts. Platform-specific host configuration and real account behavior require separate environment-specific verification.

### Stable internal error codes

The shared execution boundary distinguishes INVALID_INPUT, UNKNOWN_OPERATION, FORBIDDEN, CREDENTIAL_MISSING, CREDENTIAL_INVALID, AUTH_EXPIRED, INVALID_CONFIG, TIMEOUT, OUTPUT_INVALID, UPSTREAM_ERROR and INTERNAL_ERROR. Legacy CLI exit codes and error text remain; MCP execution errors include an additive structured error with code and safe message (SDK-level validation errors remain protocol-defined). Local abort signals prevent late provider resolution from starting a new session and stop processing late callback responses; they cannot cancel arbitrary remote requests.

CLI and MCP share process-scoped diagnostic routing: original stdout is reserved for results/protocol, complete diagnostic lines are redacted before stderr, oversized lines are dropped, and ordinary CLI output is flushed before exit. Unknown secret content and logs without recognized values remain a residual risk. Login is an explicit special export path.

### Pinned transport source review

The upstream `httpsGetCall` implementation retries 503 and throttling responses unless `flags.isRetry` is set. The gateway's session initialization installs a narrow wrapper that validates the effective host, sets that flag, and rejects recognizable top-level rate-limit error payloads. Both websiteApiUrl and alexaApiUrl are checked before storing upstream endpoints. The upstream implementation does not expose all HTTP response status codes through its callback; a JSON error body can still be reported as a normal result. The wrapper does not claim complete HTTP status fidelity or remote cancellation. Registration refresh is disabled; short-lived bearer access-token acquisition inside the upstream library is distinct. Session invalidation calls the upstream stop method best-effort (clears refresh timer/push connection, not in-flight HTTP requests).
