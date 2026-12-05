# ADR 0002 — Configuration, external credentials and authentication across CLI and MCP

**Status:** accepted system design (owner approval). Implementation tracking and exact CI evidence: [issue #17](https://github.com/fernando-s97/alexa-cli/issues/17). Consumer acceptance remains separate.  
**Related:** #17, #13, PR #18; extends [ADR 0001](0001-shared-local-execution.md).  
**Evidence:** [seven-spike report](../spikes/0002-auth-config-system-design.md). Baseline #14 merged to main at `b0b077f537dacab2010b28fadb36e527a99e3e2a`.

## Context and decision summary

| Concern | Accepted decision |
|---|---|
| Configuration | One versioned nonsecret JSON file, resolved by effective process identity; explicit bootstrap |
| Credentials | Generic external read/write commands, no vendor coupling; incompatible backends are consumer responsibility |
| Authentication | Shared explicit browser login and verified persistence; transport-independent session guard |
| CLI UX | Stable help/commands; explicit setup and login; deterministic exits |
| MCP UX | Stable discovery, explicit nonblocking login, status/cancel, recoverable tool errors |
| Interoperability | Baseline MCP stdio; optional capabilities are enhancements, not requirements |
| Remote login | Application owns loopback proxy lifecycle; environment owns browser and private reachability |
| Concurrency | Resource ownership and integrity guarantees; localized synchronization, no dedicated coordination subsystem |
| Consistency | Read authoritative configuration and credentials at each operation boundary; reuse only matching derived sessions |
| First public release | No legacy compatibility modes or obsolete contracts |

Owner-approved principles are consumer-agnostic contracts, external storage, environment-agnostic login, stable discovery, no provider-specific workarounds, and validation of generic contracts rather than certification of named hosts. Owner additionally confirmed that no initial public version has been released: backward compatibility is not a V1 requirement. Prior code, requirements, and contracts are retained only where they serve the approved design; obsolete ones must be removed, including tests and documentation that enforce them. Decisions below are accepted architectural contracts; illustrative field names and mechanisms remain software-design choices, not implemented APIs. No new daemon, HTTP MCP, vendor adapter, default secret store or agent-specific approval policy.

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

Configuration has an opaque revision identifying the validated snapshot. The repository must provide atomic publication and conditional replacement for cooperating writers: if the expected revision has changed, report conflict rather than silently losing an update. A reader sees a complete valid snapshot or a safe failure, never a partial write. Restrictive permissions, unsafe path/link rejection and platform-specific crash recovery must be tested. Choose localized persistence mechanisms during software design; no separate coordination subsystem. External direct edits do not necessarily participate in this contract; report invalid data or detectable conflicts and document that boundary. No multi-profile framework in V1. Distinct paths may intentionally refer to the same external secret, but the application cannot establish identity or coordinate independent external writers through an opaque command contract.

## 2. Credential command contract

The application-owned port is logically read() -> PRESENT(registration) | MISSING | error; write(registration) -> success | failure | uncertain. Provider implementation runs configured native executable with literal argv and no shell.

- Read: closed stdin, captured bounded UTF-8 stdout; exit 0 and valid registration JSON = PRESENT; exit 0 and empty/whitespace-only output = MISSING; malformed or structurally invalid nonempty data = CREDENTIAL_INVALID; nonzero/spawn/timeout/limit = CREDENTIAL_STORE_UNAVAILABLE. A nonzero backend missing status must be normalized by the consumer's compatible reader. No vendor-specific status mapping or envelope extraction.
- Write: registration JSON on stdin only, close stdin; exit 0 is acknowledgement, not proof of durable commit. Read back and verify semantic registration equality and valid session before reporting connected. Nonzero, timeout or killed process may have committed; treat ambiguous state as uncertain, reread and reconcile rather than automatic retry or silent rollback.
- Bound time, stdout/stderr, input and child lifecycle. Never return raw child output/errors, env or registration to tools, ordinary CLI results or diagnostics. Child inherits only documented environment required for compatible backend execution; no injection of registration into argv/environment. Do not use plaintext credential temp files. Do not promise sandboxing arbitrary executable or guaranteed remote cancellation. Operator supplies compatible noninteractive commands and protects their authorization.
- Only the operator provisions credential executable wiring by editing the private configuration file locally. The CLI and MCP settings grant cannot set executable paths, arguments, or inherited environment names. Choose trusted programs; native invocation is not a sandbox. No transport-derived identity or human-only gate. Preserve existing deny-by-default for unknown capabilities and owner-approved full default access; classify config read/write and login/status/cancel explicitly, never infer from tool name or accept privilege claims in input.

## 3. Authentication lifecycle and concurrency

Independent dimensions: config validity, persisted credential presence/validity, current session readiness, and explicit login attempt. Attempt scoped to process, resolved path and config revision. Return opaque attempt ID, nonsecret loopback URL, expiry and state. At most one active attempt per process and selected configuration; return its status or LOGIN_IN_PROGRESS on duplicate start. Independently launched processes sharing the same configuration must not commit incompatible writes or report an unverified registration as connected. Prefer avoiding conflicting explicit login/commit attempts or rejecting contention within the relevant resource boundary. A proxy port conflict is a recoverable failure. Never launch a duplicate proxy in the same process or run login implicitly. Do not introduce a daemon, global lock manager, process coordinator or distributed protocol.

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

The existing verified session may remain usable during reauthentication while its generation/config remain valid; do not treat pending login as authenticated. Cancel is best-effort before persistence; after write dispatch, reconcile instead of claiming rollback. Guard attempts against late or duplicate callbacks and superseded configuration revisions. Configuration replacement and login persistence must have defined ordering for cooperating consumers of the same configuration. A stale attempt must not write using a superseded configuration; report conflict or cancellation before dispatch, or reconcile if an external write is already in flight. Configuration changes invalidate relevant sessions and stale attempts. A new registration invalidates derived sessions at the next credential read. Release proxy resources, timers and any localized synchronization resources on every terminal path. A dead CLI process cannot be polled; CLI login waits, MCP start returns promptly and status/cancel apply to the active server process. No daemon or durable attempt state.

For normal operations: validate input and policy before config/store/network effects, resolve current config revision, acquire authenticated session via existing single-flight manager, invoke once, sanitize and return. Accepted V1 consistency policy: read current config and credential generation at operation boundary (no long-lived credential-store cache initially); reuse live session when config revision and credential value match. Compare internally only; never expose credential-derived identifiers. Revalidate against Amazon when establishing a session; invalidate on upstream authentication rejection. Never automatically replay a dispatched mutation after auth rejection, timeout or uncertain result. This trades a subprocess read per operation for simple rotation visibility and no restart; optimize only with measured evidence while preserving the agreed consistency guarantees (review an ADR if guarantees change). A concurrent mutation already dispatched cannot be revoked retroactively by config change. Do not promise cross-process shared in-memory session or immediate upstream revocation visibility.

Each configured store holds one registration, shared by CLI and MCP. No multi-account profiles. An explicit login that commits successfully replaces the previous registration, even if another process completed its login after the current browser attempt started. An occupied commit reservation or superseded configuration can still reject a write before dispatch. Missing credentials do not block first login. An unavailable reader or invalid stored value is a storage problem: report a safe diagnostic instead of launching another login.

### Accepted decision: concurrency-aware without a dedicated coordination subsystem

The application must be concurrency-aware even when CLI and MCP are independently launched processes. It does not require simultaneous use as a feature, a shared in-memory singleton, daemon, process coordinator, global lock manager or distributed coordination protocol. Model ownership and isolate state first; guarantee integrity at the appropriate resource boundary.

| State | Authority | Scope |
|---|---|---|
| Nonsecret configuration | Configuration repository | Persistent selected configuration |
| Persisted registration | External credential store | Consumer-selected secret |
| Login attempt | Authentication service | Local process and configuration snapshot |
| Active session | Session manager | Local process, derived from authoritative config and credentials |

| Scenario | Required guarantee |
|---|---|
| Independent operations and reads | May proceed concurrently; no unnecessary global serialization |
| Concurrent session initialization | Coalesce redundant initialization within one process; stale completion cannot replace a newer session |
| Concurrent configuration updates | Atomic complete publication; reject revision conflicts, no silent lost updates for cooperating writers |
| Concurrent authentication | No inconsistent local persistence or false connected status; reject conflicting commits or reconcile uncertain outcomes |
| Config changes during login | Stale attempt cannot dispatch a write under superseded config among cooperating writers; handle already-dispatched effects explicitly |
| Credential rotation during session | Read authoritative registration at each operation boundary; reacquire session when value/revision changes |
| Cancellation, timeout or failure | Clean up owned resources; no implicit replay or claimed rollback of uncertain external effects |

The generic read/write command contract does not provide compare-and-swap, transactional rollback, or globally unique secret identity. The application's guarantees cover cooperating access through the same selected configuration. The consumer owns coordination of independent external writers and distinct configurations that alias one secret. Verify the registration read back after writing; detect mismatch and report uncertainty rather than claim success. A later external change may still occur; next operation re-evaluates authoritative state. Do not promise external-store linearizability or exactly-once mutations.

Read and validation policies belong to the shared application boundary, not to individual CLI/MCP operations. Configuration and credential values each have one authoritative source; cached sessions are derived. No particular decorator, mutex, OS lock API, class hierarchy or dependency is prescribed by this ADR. Local synchronization, atomic publication and optimistic conflict checks are permissible implementation mechanisms; verify their safety and platform behavior in implementation PRs.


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

Implementation sequence after architecture acceptance: config + generic credential port; shared auth/session; CLI and MCP adapters; removal of obsolete paths, docs, QA and README acceptance. Open separate reviewable PRs with dependency order. The then-current Node 24.22.3 pin was superseded by the runtime decision in ADR 0001 and issue #26; no dependency change was required for the original architecture. #17 remains open until implementation acceptance; no automatic release. Exact SDK/Commander CI passed after experimental schema correction: [run 46534098396](https://github.com/fernando-s97/alexa-cli/actions/runs/46534098396), Linux 66/66, macOS 68/68, Windows 66/66 (200 test executions). Evidence is for the synthetic contract fixture and baseline regressions, not implementation of these proposed interfaces. That run validates the superseded workaround. The owner-approved text-only error mapping has a revised fixture; its CI passed in [run 46540782845](https://github.com/fernando-s97/alexa-cli/actions/runs/46540782845): Linux 66/66, macOS 68/68, Windows 66/66.


### Public-readiness authorization amendment (#26, 2026-12-02)

The former broad default is superseded for the public candidate. Discovery remains stable; invocation uses explicit operator launch grants, with default config inspection and auth status only. Configuration-only mode requires the sole config:write grant and cannot invoke the credential store, browser or Alexa. Operational grants are fixed at launch, never supplied in tool input. No transport identity inference. Device network details and bulk smart-home deletion have separate grants. This is an intentional pre-V1 contract change, not a compatibility shim.


### Typed settings and local credential wiring boundary (#50 preparation)

CLI stdin and MCP tool inputs now share a strict settings schema carrying only Amazon and login options. MCP lists that schema, and the shared executor validates it for both adapters: input outside it, including `credentialStore` or an unknown nested key, returns INVALID_INPUT JSON without repeating key names or values. The full schema is used only for the operator-owned private configuration file. Command paths, argv, and inherited environment names are trusted local wiring, never tool inputs. A settings-only file reports `credential_commands_required` until the operator edits the private file with CLI and MCP stopped. Status without an attempt ID then runs no reader, but it still reports the process's login attempt and its diagnostics, so an uncertain write stays visible to a client that lost the attempt ID. Tool updates preserve the wiring and compare the complete file revision before replacement. Invalid persisted files must be repaired locally. Existing launch grants and verification remain unchanged pending separate review of the broader #50 request.
