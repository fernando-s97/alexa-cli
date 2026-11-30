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

The full canonical operation registry, full hexagonal separation, Commander/tRPC selection PoC and audit, operation/output schemas, upstream cancellation and cleanup, complete threat-model hardening, comprehensive QA and final README remain in issue #13. Existing upstream method catalog and callback metadata are retained for now. The existing redaction and stdout interception limitations remain; this increment is not a security sign-off.

Baseline static inspection completed; local registry access failed (EAI_AGAIN), so dependency install, lint, typecheck and test execution were not available. Do not mark baseline/PoC or QA complete until reproducible evidence exists.

## Authorization increment

All 117 existing operations are explicitly assigned to one of 23 known capability groups. The default grants every reviewed group to both adapters. Login is a separate bootstrap operation and is not a MCP tool. Unknown permission or missing policy/exposure metadata fails closed; restrictive policies can be injected by the trusted embedding code and are checked with validated input before any session calls. No role or privilege claims are accepted from tool arguments or CLI flags. This is an in-process policy boundary, not OS isolation. An authenticated local identity model and resource-level policy configuration are intentionally deferred; the policy API receives input and transport but does not assert identity.

| Permission group | Human CLI | Script CLI | MCP |
|---|---|---|---|
| session:read | Allow | Allow | Allow |
| devices:read | Allow | Allow | Allow |
| devices:write | Allow | Allow | Allow |
| devices:delete | Allow | Allow | Allow |
| devices:command | Allow | Allow | Allow |
| account:read | Allow | Allow | Allow |
| history:read | Allow | Allow | Allow |
| media:read | Allow | Allow | Allow |
| media:write | Allow | Allow | Allow |
| lists:read | Allow | Allow | Allow |
| lists:write | Allow | Allow | Allow |
| lists:delete | Allow | Allow | Allow |
| notifications:read | Allow | Allow | Allow |
| notifications:write | Allow | Allow | Allow |
| notifications:delete | Allow | Allow | Allow |
| routines:read | Allow | Allow | Allow |
| routines:execute | Allow | Allow | Allow |
| communications:read | Allow | Allow | Allow |
| communications:write | Allow | Allow | Allow |
| communications:delete | Allow | Allow | Allow |
| smart-home:read | Allow | Allow | Allow |
| smart-home:write | Allow | Allow | Allow |
| smart-home:delete | Allow | Allow | Allow |

## Session and gateway increment

SessionManager owns lazy single-flight initialization and identity-based invalidation. AlexaGateway owns the existing upstream callback invocation and bounds operation waits. Both are injectable into the shared executor for tests. Session initialization and each operation have an independent 30-second default timeout. A timed-out mutation is not automatically retried, and late resolution cannot change the returned result. These limits bound waiting, not remote cancellation: the upstream library may still complete the request. Cleanup and concurrency policy beyond single-flight session initialization remain open; do not claim cancellation or exactly-once semantics.

## Contracts, output and endpoint protection

Each operation now stores its composed Zod input and broad JSON output schema. Per-parameter schemas are constructed once, alongside textual decoding metadata and upstream argument order. MCP exposes an additive object envelope { result } for structured output and retains the original JSON text. Effects are conservative: non-read permission groups are potentially destructive and not assumed idempotent; all operations may interact with the external world. Specific upstream output types and more precise effects need upstream evidence. Ordinary result redaction is structural before serialization; known limitations for arbitrary logs and secrets remain. Configured Amazon domains and returned website endpoints are checked against an explicit retail-domain allowlist; other upstream endpoint handling requires separate review. This restricts previously arbitrary host input intentionally.

## CLI framework selection and isolated tRPC comparison

GitHub Actions run [46454270609](https://github.com/fernando-s97/alexa-cli/actions/runs/46454270609) obtained registry metadata and an npm-generated candidate lock delta. Both candidates are MIT, with no normal dependencies (tRPC has optional peers and a TypeScript peer). Existing and candidate audit reports showed zero vulnerabilities. Existing install had 264 verified registry signatures, 50 verified attestations, 264 SBOM components; Picomatch 2.3.2 and 4.0.7 were present. These are point-in-time automated checks, not complete source audits. Commander 15.1.0 requires Node >=22.12.0; align engines to the supported Node 22 CI baseline. Add only Commander to the production lockfile using its exact npm-generated entry; validate through npm ci and tests. The isolated tRPC 11.32.2 PoC tests createCallerFactory, Zod validation, authorization and effect ordering without an HTTP listener. Do not add it to the production tree until comparative decision and review.

## Physical dependency boundaries (core)

Application operation catalog, schemas, generic executor and ports are now independent of the Alexa SDK and adapters. Security and shared errors are separate layers. The concrete session and gateway implementations satisfy application-owned generic ports; the composition factory wires dependencies. The provider supports asynchronous or synchronous delivery without requiring a vendor. Root reexports are transitional during physical relocation. A recursive architecture test checks prohibited imports and process globals in inner layers.

The Commander compatibility suite detected a global --format collision with setClockTimeFormatSetting. Use --output-format for human presentation; preserve --format as the legacy operation argument. No-command invocation retains exit code 1.

## Physical infrastructure relocation

Concrete Alexa session, callback invocation, login, configuration, gateway, method exclusions and upstream types are under infrastructure/alexa. The environment provider is under infrastructure/credentials. Bootstrap owns the concrete dependency wiring. Root compatibility exports preserve existing internal imports during migration. No upstream implementation has been copied into the application layer.

## Inbound adapter relocation

Commander parsing/text decoding and CLI output mapping live under adapters/cli. The official SDK registration and stdio transport live under adapters/mcp. The executable remains a small entry point. Legacy internal reexports are temporary compatibility surfaces; runtime implementations are in their respective layers. QA exercises all declared MCP operations against the same fixture inputs and compares results and upstream arguments with CLI.

## tRPC decision (accepted after PoC)

The isolated PoC in run [46455434877](https://github.com/fernando-s97/alexa-cli/actions/runs/46455434877) passed with validated input, permission/resource check, no side effects on denial, output schema and local createCallerFactory without a listener. It proves viability. **Do not adopt tRPC as a production dependency for the current scope.** The generic executor is already a small transport-neutral function; Commander and MCP still require registry-driven adapters, and adding tRPC would introduce an additional router/caller/error mapping without removing those responsibilities. Reconsider if the project develops a typed RPC client/server or substantially more middleware. Keep the PoC as evidence; do not install transient packages on every routine CI run. Commander, Zod and official MCP SDK are the runtime stack. CI passed 52 tests in that run, plus audit/signatures/SBOM. This is not a full upstream source audit.

## Compatibility export cleanup

The temporary internal root reexports have been removed after moving all tests to the actual layer modules. The public executable and CLI/MCP contracts are unchanged; the source tree now reflects the intended dependency boundaries.
