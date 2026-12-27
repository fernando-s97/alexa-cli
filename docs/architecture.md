# V1 architecture and security

[ADR 0002](adr/0002-configuration-and-authentication.md) is authoritative for configuration, credentials and authentication. [ADR 0001](adr/0001-shared-local-execution.md) records the original shared core and historical choices; conflicting decisions are superseded. [Issue #17](https://github.com/fernando-s97/alexa-cli/issues/17) tracks implementation gates.

## Ownership and dependency boundaries

```mermaid
flowchart TD
  CLI[CLI / Commander] --> App[Shared application runtime]
  MCP[MCP / stdio] --> App
  App --> Policy[Input and authorization]
  App --> Config[Configuration repository port]
  App --> Store[Credential store port]
  App --> Auth[Explicit login service]
  App --> Sessions[Derived session manager]
  Auth --> Browser[Temporary loopback browser adapter]
  Sessions --> Alexa[Verified Alexa session and gateway]
  Config --> File[Private nonsecret configuration file]
  Store --> Commands[Consumer-provisioned native executables]
  Commands --> Backend[Consumer-selected external store]
```

Bootstrap injects infrastructure into application-owned ports. No service locator, HTTP MCP, provider SDK, default secret backend, credential file, global coordinator or host-specific adapter. CLI and MCP use one operation registry and authorization vocabulary. The public-readiness policy supersedes the prior permissive baseline: default local inspection only, explicit launch grants for operational capabilities, isolated configuration-only mode; see the WP7 threat model. Trusted embedding may inject its own policy. Transport identity is not user identity.

## Operation and login lifecycle

```mermaid
sequenceDiagram
  participant T as CLI or MCP
  participant E as Executor
  participant C as Configuration authority
  participant R as External registration
  participant S as Session manager
  participant A as Alexa gateway
  T->>E: Operation + input
  E->>E: Validate and authorize
  E->>C: Read current revision
  E->>R: Read authoritative registration
  E->>S: Acquire matching derived session
  S->>A: Verify on initialization
  E->>A: Invoke once
  A-->>E: Result or failure
  E->>E: Sanitize and release session lease
  E-->>T: Safe result/error
```

Matching config revisions and semantic registrations coalesce initialization. Rotation retires old sessions without invalidating newer ones; already-started operations can finish under their acquired lease. No long-lived credential-store cache. No implicit login or replay of dispatched mutations. A local timeout cannot guarantee remote cancellation.

Explicit login is process-local: start, pending browser callback, verify, persist, read back/reconcile, verify again, ready or terminal failure. The private loopback URL is not a remotely accessible service. CLI waits; MCP returns an attempt ID and supports status and cancellation. The config reservation checks the revision before dispatch. The store must be readable, but a valid registration written by an earlier login does not block replacement. Cancellation after dispatch reconciles rather than claiming rollback. Independent stores/paths and noncooperating external writers are outside this consistency guarantee. No daemon or durable login attempt.

## Configuration and credential boundary

One nonsecret versioned document per selected absolute path. Setup cannot overwrite, update is conditional, status/validate never write or run credential commands. File publication uses a resource-local reservation, private same-directory temporary file and atomic rename. Unsafe POSIX ownership, permissions, ancestors/links and Windows DACLs are rejected. Process-death recovery fails closed; stop all writers before removing an orphan reservation. No automatic stale lock break, network filesystem guarantee or full power-loss durability claim.

The native executable receives literal argv and bounded stdin/stdout/stderr. Reader exit zero plus whitespace means missing; valid JSON means present. Writer acknowledgement is insufficient: readback and upstream verification are required. Uncertain effects never trigger blind retry. Only permitted environment names are inherited. Executable configuration is a privileged capability, not a sandbox. Backend tokens and provider authorization remain with the consumer.

## Output and error contracts

The MCP adapter derives discovery schemas from the operation registry. It uses the SDK request handlers for `tools/list` and `tools/call` to keep argument validation in the shared runtime. The SDK checks the protocol envelope. The runtime checks the original arguments before recursive parsing or side effects, including finite numbers, size and depth limits, and own `__proto__` keys that record parsers could discard. An invalid argument returns `INVALID_INPUT` without echoing caller-supplied names or values. A well-formed request with an invalid configuration document returns `INVALID_CONFIG` after authorization. Unknown tools and unsupported task requests are protocol errors.

Canonical operation inputs and broad JSON output schemas avoid inventing undocumented method-specific upstream types. Administrative operations have classified schemas and permissions. CLI success is JSON stdout, errors are safe JSON stderr (0 success, 2 authentication, 1 other); help is stderr. MCP success includes required structured result plus JSON text; execution failure is isError:true with JSON TextContent only. Recovery metadata distinguishes known pre-dispatch effects from unknown outcomes. SDK-level protocol errors remain separate. Untrusted upstream console and stream diagnostics are suppressed; results use field/value redaction. Arbitrary unknown secrets cannot be recognized reliably.

## Threat model

| Threat | Control | Residual risk |
| --- | --- | --- |
| Registration leak | No raw export or credential environment ingestion; bounded subprocess channels; no application secret files; redaction/suppressed diagnostics | Trusted provider and same-user code may access secrets |
| Arbitrary executable | Explicit config:write capability, absolute native executable and literal args, restricted inherited env | Trusted operator must select trustworthy executables; no sandbox |
| Config overwrite or path redirection | Conditional atomic publication, revision checks, native permissions and link checks | Noncooperating writers, same-user/admin access, unsupported filesystems |
| Concurrent or stale login | Local ownership, revision reservation, authoritative read, replacement, readback and verification | Generic external store has no CAS; independent writers not coordinated |
| Unexpected remote effects | Explicit authentication, validate/authorize before effects, no mutation replay | Remote requests may outlive local timeout; no rollback |
| Destination abuse | Approved Amazon domains, both service endpoints checked, pinned transport validation | Upstream changes require review |
| Tool privilege escalation | Known permission and exposure required; input cannot claim authority | Host approvals and OS isolation belong to consumer |
| Dependency compromise | Exact pins, ignore-scripts, audit, targeted upstream source verification | Not a complete transitive source audit |
| Unofficial integration | Encapsulated upstream behavior, fixtures and separate live consumer gate | Amazon may change authentication or response semantics |

The pinned upstream httpsGetCall wrapper suppresses automatic 503/throttling retries and validates effective host. Callback HTTP status fidelity is limited; recognizable rate-limit bodies are rejected. Upstream refresh is disabled; short-lived bearer token acquisition is distinct. Stop is best effort and does not cancel arbitrary in-flight requests.

## Verification and recovery

[QA](qa.md), [WP1](wp1-configuration-credentials.md), [WP2](wp2-authentication-sessions.md), [consumer acceptance](wp5-consumer-acceptance.md). CI uses the Node minimum from `.nvmrc` on Linux, macOS, and Windows (ADR 0001 / issue #26). A source rollback must restore the matching lockfile and rebuild; stop running processes first. Rollback cannot undo an already-dispatched Alexa operation or external credential write. No earlier public contract or migration shim is required. No release or deployment is implied.
