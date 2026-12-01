# ADR 0002 — Configuration, external credentials and authentication across CLI and MCP

**Status:** proposed for design review; implementation and final acceptance pending.  
**Related:** #17, #13, PR #18; extends [ADR 0001](0001-shared-local-execution.md).  
**Evidence:** [seven-spike report](../spikes/0002-auth-config-system-design.md). Baseline #14 merged to main at `b0b077f537dacab2010b28fadb36e527a99e3e2a`.

## Context and decision summary

| Concern | Proposed decision |
|---|---|
| Configuration | One versioned nonsecret JSON file, resolved by effective process identity; explicit bootstrap |
| Credentials | Generic external read/write commands, no vendor coupling; incompatible backends are consumer responsibility |
| Authentication | Shared explicit browser login and verified persistence; transport-independent session guard |
| CLI UX | Stable help/commands; explicit setup and login; deterministic exits |
| MCP UX | Stable discovery, explicit nonblocking login, status/cancel, recoverable tool errors |
| Interoperability | Baseline MCP stdio; optional capabilities are enhancements, not requirements |
| Remote login | Application owns loopback proxy lifecycle; environment owns browser and private reachability |

Owner-approved principles are consumer-agnostic contracts, external storage, environment-agnostic login, stable discovery, no provider-specific workarounds, and validation of generic contracts rather than certification of named hosts. Owner additionally confirmed that no initial public version has been released: backward compatibility is not a V1 requirement. Prior code, requirements, and contracts are retained only where they serve the approved design; obsolete ones must be removed, including tests and documentation that enforce them. Details below are proposed design decisions, not implemented APIs. No new daemon, HTTP MCP, vendor adapter, default secret store or agent-specific approval policy.

## 1. Configuration contract

Illustrative persisted schema (defaults are proposed, not hardcoded backend assumptions):

```json
{
  "schemaVersion": 1,
  "amazon": { "region": "amazon.com.br", "language": "pt-BR" },
  "authentication": { "proxyPort": 8080, "timeoutSeconds": 300 },
  "credentialStore": {
    "read": { "command": "/absolute/path/to/reader", "args": [] },
    "write": { "command": "/absolute/path/to/writer", "args": [] }
  }
}
```

The port may be omitted for dynamic loopback allocation. Validate region against the existing Amazon allowlist, language, integer port and bounded timeout. Executables are absolute native paths; argv is a bounded string array. Reject unknown fields, NUL bytes, unsupported schema versions and secrets intentionally placed in configuration. Cannot recognize all arbitrary secrets supplied by a trusted consumer; document that args are nonsecret. No shell interpretation, cwd discovery or tool-selected config file path.

Resolve one path: absolute --config > absolute ALEXA_CONFIG_PATH > platform convention (XDG absolute or ~/.config, macOS Application Support, Windows LOCALAPPDATA). Invalid explicit overrides fail closed. Same selected file for both adapters when launched with same identity/options. Missing file is not created by ordinary commands or discovery. Setup creates a complete valid config; status/validate never write; update replaces a complete valid config using expected revision. Return safe status, revision and missing/invalid field paths without executing the credential commands just to validate schema. For existing config, setup must not silently overwrite. Direct provisioning remains supported for automation.

Use a content-derived revision over canonical validated nonsecret configuration. Under a per-config OS-released lock (or equally safe verified equivalent), re-read and compare expected revision, then write temporary file in same directory with restrictive permissions and atomically replace. Reject unsafe path ownership/link conditions; platform-specific ACL and crash durability must be tested. Never report persistence success before replacement. External edits do not participate in application locking; consumer owns that boundary. No multi-profile framework in V1. Distinct processes may intentionally select distinct files; callers selecting the same external secret across files must coordinate.

## 2. Credential command contract

The application-owned port is logically read() -> PRESENT(registration) | MISSING | error; write(registration) -> success | failure | uncertain. Provider implementation runs configured native executable with literal argv and no shell.

- Read: closed stdin, captured bounded UTF-8 stdout; exit 0 and valid registration JSON = PRESENT; exit 0 and empty/whitespace-only output = MISSING; malformed or structurally invalid nonempty data = CREDENTIAL_INVALID; nonzero/spawn/timeout/limit = CREDENTIAL_STORE_UNAVAILABLE. A nonzero backend missing status must be normalized by the consumer's compatible reader. No vendor-specific status mapping or envelope extraction.
- Write: registration JSON on stdin only, close stdin; exit 0 is acknowledgement, not proof of durable commit. Read back and verify semantic registration equality and valid session before reporting connected. Nonzero, timeout or killed process may have committed; treat ambiguous state as uncertain, reread and reconcile rather than automatic retry or silent rollback.
- Bound time, stdout/stderr, input and child lifecycle. Never return raw child output/errors, env or registration to tools, ordinary CLI results or diagnostics. Child inherits only documented environment required for compatible backend execution; no injection of registration into argv/environment. Do not use plaintext credential temp files. Do not promise sandboxing arbitrary executable or guaranteed remote cancellation. Operator supplies compatible noninteractive commands and protects their authorization.
- Configuration of an executable is a privileged capability; authorized consumers of either adapter may configure it. Permission is not proof the chosen program is trustworthy. No transport-derived identity or human-only gate. Preserve existing deny-by-default for unknown capabilities and owner-approved full default access; classify config read/write and login/status/cancel explicitly, never infer from tool name or accept privilege claims in input.

## 3. Authentication lifecycle and concurrency

Independent dimensions: config validity, persisted credential presence/validity, current session readiness, and explicit login attempt. Attempt scoped to process, resolved path and config revision. Return opaque attempt ID, nonsecret loopback URL, expiry and state. At most one active attempt per config path among cooperating processes; if an identical attempt already exists in same process return its status or explicit LOGIN_IN_PROGRESS. Separate-process lock contention returns safe busy error. Never launch duplicate proxy or run login implicitly. Use a lock primitive with safe process-death release or prove stale recovery; no indefinite lock across consumer failure.

```mermaid
stateDiagram-v2
  [*] --> Idle
  Idle --> Pending: explicit login
  Pending --> Cancelled: cancel / disconnect / shutdown
  Pending --> Expired: deadline
  Pending --> Verifying: browser callback
  Verifying --> Persisting: candidate accepted
  Verifying --> Failed: invalid candidate
  Persisting --> Ready: write + readback + session validated
  Persisting --> Reconcile: uncertain outcome
  Reconcile --> Ready: verified matching registration
  Reconcile --> Failed: mismatch / unavailable
```

The existing verified session may remain usable during reauthentication while its generation/config remain valid; do not treat pending login as authenticated. Cancel is best-effort before persistence; after write dispatch, reconcile instead of claiming rollback. Guard attempts against late/duplicate callbacks, invalid revision and stale generation. Config update serialized against login commit; changes invalidate relevant session and stale attempts. Release proxy resources, timers and locks on every terminal path. A dead CLI process cannot be polled; CLI login waits, MCP start returns promptly and status/cancel apply to the active server process. No daemon or durable attempt state.

For normal operations: validate input and policy before config/store/network effects, resolve current config revision, acquire authenticated session via existing single-flight manager, invoke once, sanitize and return. Proposed V1 consistency policy: read current config and credential generation at operation boundary (no long-lived credential-store cache initially); reuse live session when config revision and credential value match. Compare internally only; never expose credential-derived identifiers. Revalidate against Amazon when establishing a session; invalidate on upstream authentication rejection. Never automatically replay a dispatched mutation after auth rejection, timeout or uncertain result. This trades a subprocess read per operation for simple rotation visibility and no restart; optimize only with measured evidence and bounded staleness ADR. A concurrent mutation already dispatched cannot be revoked retroactively by config change. Do not promise cross-process shared in-memory session or immediate upstream revocation visibility.

### Open design review: resource ownership and source of truth

Multiple independently launched CLI/MCP processes may resolve the same configuration path when running as the same OS identity; independent paths may also target the same external secret. This is a possible deployment topology, not a requirement for a daemon or global coordination service. The owner requested a simpler model that avoids concurrent mutable state by construction. Review the previously proposed per-path locking and revision mechanism before implementation; distinguish independent sessions and read-only operations from conflicting explicit writes. Do not assume a logical service is a process-wide or cross-process singleton. The credential store is authoritative for persisted credentials; a session is derived state and configuration is authoritative for nonsecret settings. Centralize access/guard semantics at the application boundary. Read-at-every-operation remains an acceptable V1 policy to be finalized independently of code patterns such as decorators, SOLID and dependency injection. No specific pattern or lock implementation is mandated by this review.

## 4. Public capabilities and recovery

Names proposed; use the approved canonical operation catalog as a functional baseline, not as a backward-compatibility obligation. Review identifiers and schemas against the V1 design. Administrative capabilities share contracts rather than generating shell commands.

| Capability | CLI proposal | MCP proposal | Requires Alexa session |
|---|---|---|---|
| Setup | setup | setup | No |
| Config status/validation | config status / validate | get_config_status / validate_config | No |
| Config replace | config update | configure | No |
| Connect | login (wait) | login (start) | No |
| Status | auth status | get_auth_status | No |
| Cancel attempt | Ctrl-C while waiting | cancel_login | No |
| Alexa operations | existing commands | existing tools | Yes |

MCP setup receives structured config from agent; user interaction only if agent needs missing information. CLI can read validated nonsecret JSON from stdin in deterministic mode; optional wizard is presentation, not separate behavior. Proposed V1 CLI contract: JSON stdout, stderr diagnostics and exits 0 success, 2 authentication, 1 other failure. Retain these only on their merits. Help/version/discovery have no config/store/network side effects. Do not confuse MCP host registration with application setup.

### Error contract

Shared outcome is an exclusive success or failure branch. Safe failures expose stable code, message, optional recovery capability and retrySafe (only when known no business effect occurred). Suggested mapping: CONFIGURATION_REQUIRED -> setup; INVALID_CONFIG -> configure; CREDENTIAL_MISSING/AUTH_EXPIRED -> login; CREDENTIAL_INVALID -> login or configuration correction according to cause; STORE_UNAVAILABLE/WRITE_UNCERTAIN -> reconcile/check status; FORBIDDEN/INVALID_INPUT -> correct request, never elevate; TIMEOUT/UPSTREAM_ERROR -> unknown outcome unless proven pre-dispatch. Choose a consistent V1 error taxonomy; fixture names are illustrative, not compatibility obligations. CLI and MCP map shared errors independently without changing semantics.

**Owner-approved MCP mapping (2026-11-30):** follow the documented [MCP tool execution error pattern](https://modelcontextprotocol.io/specification/2025-11-25/server/tools#error-handling). Keep the required success-only outputSchema, return structuredContent matching it on success plus serialized JSON text for MCP consumer interoperability, not legacy product compatibility. On application failure return isError:true and a TextContent block containing safe serialized application error JSON; omit structuredContent entirely. Protocol errors are reserved for protocol-level failures. The JSON inside TextContent is our application contract (not a standard MCP error schema).

Example failure:
```json
{
  "isError": true,
  "content": [
    {
      "type": "text",
      "text": "{\"error\":{\"code\":\"AUTHENTICATION_REQUIRED\",\"message\":\"Connect the Amazon account with login before retrying.\",\"recovery\":{\"operation\":\"login\",\"retrySafe\":true}}}"
    }
  ]
}
```

**Evidence and alternatives:** pinned SDK rejected structuredContent.error against result-only schema (CI 46533537150, -32602); upstream [SDK issue #2748](https://github.com/modelcontextprotocol/typescript-sdk/issues/2748) documents v1/v2 divergence and omission of structuredContent on error as a compatible approach. Optional result/error schema passed CI 46534098396 but weakens schema-level guarantees and is superseded; do not remove outputSchema or migrate SDK solely for this issue. Keep core success/failure strongly typed and perform mapping in MCP adapter only. Baseline #14 still emits structured errors against its result-only schema, so production correction belongs in the implementation PR. The revised fixture verifies required result, absence of structuredContent on failures, readable code/message/recovery, stable discovery and successful structured result; CI passed: [run 46540782845](https://github.com/fernando-s97/alexa-cli/actions/runs/46540782845), Linux 66/66, macOS 68/68, Windows 66/66 (200 executions, zero failures).

No mandatory URL elicitation or tool list change; optional elicitation is version/capability-negotiated and never substitutes for guard. Login links must be temporary, safe and usable via environment-provided private routing; no arbitrary public bind. The protocol contract does not guarantee host UX or consumer autonomy.

## 5. V1 cutover and acceptance

**Owner-approved: no backward compatibility.** No prior public release exists. The configured credential store is the sole authoritative source of persisted registration. Remove the legacy ALEXA_REGISTRATION ingestion path, raw registration export in CLI, and obsolete credential-related flags, environment inputs, models, tests and documentation where they conflict with the V1 design. Do not provide a legacy mode or silent fallback. Login returns nonsecret status and persists via the configured write contract. Retain the configuration-path override and other justified nonsecret inputs as intentional V1 contracts, not as legacy support. Review old requirements and code against the new architecture rather than deleting useful capabilities solely because they predate it. No user migration path or compatibility shim is required; repository rollback remains a development/recovery concern and cannot undo external mutations.

| Gate | Required evidence |
|---|---|
| Configuration | precedence/missing/invalid paths, schema validation, atomic update, races, permissions/links, no discovery effects |
| Storage | synthetic roundtrip, missing/invalid/nonzero/timeout/limit, literal argv, readback/uncertain writes, output secrecy |
| Session | single-flight, rotation/config generation, explicit login, cancel/expiry, duplicate and late callback, no replay |
| CLI | actual Commander help/parse, machine output, exit codes, setup/login guard |
| MCP | pinned client + server, stable list, required success schema, textual execution error contract, pre-dispatch guard, optional-capability absence, real stdio regression |
| Security | capability enforcement and no sensitive output; trust boundaries and residual risks documented |
| Consumer acceptance | owner agent installs/configures on its environment and tests selected backend, browser and read-only Alexa calls; separate from architecture gate |

Implementation sequence after design review: config + generic credential port; shared auth/session; CLI and MCP adapters; removal of obsolete paths, docs, QA and README acceptance. Open separate reviewable PRs with dependency order. Keep Node 24.22.3 pin; no dependency change required for the architecture. #17 remains open until implementation acceptance; no automatic release. Exact SDK/Commander CI passed after experimental schema correction: [run 46534098396](https://github.com/fernando-s97/alexa-cli/actions/runs/46534098396), Linux 66/66, macOS 68/68, Windows 66/66 (200 test executions). Evidence is for the synthetic contract fixture and baseline regressions, not implementation of these proposed interfaces. That run validates the superseded workaround. The owner-approved text-only error mapping has a revised fixture; its CI passed in [run 46540782845](https://github.com/fernando-s97/alexa-cli/actions/runs/46540782845): Linux 66/66, macOS 68/68, Windows 66/66.
