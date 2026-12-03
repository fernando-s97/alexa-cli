# ADR 0001 — Shared local execution

Status: accepted historical architecture, implemented and merged in PR #14. [ADR 0002](0002-configuration-and-authentication.md) supersedes all incompatible credential, authentication, adapter and compatibility decisions. The environment-injection and export flow below is historical, not a supported V1 interface.

Source requirements: [issue #13](https://github.com/fernando-s97/alexa-cli/issues/13).
Baseline commit: `addced4601799cc9a6818a51b6dc56c082dbf50f` (tree `ec30cff1d6d403bc9d7d3af98a517acdd90d153d`).

## Context and decision

CLI and stdio MCP are inbound adapters of one local application. The canonical operation registry supplies Zod inputs, JSON outputs, exposure, permissions, effects and descriptions. A shared executor validates and authorizes before acquiring an opaque session or invoking the gateway. The core owns generic ports; bootstrap explicitly injects concrete Alexa and credential implementations. There is no application HTTP listener, service locator, remote MCP server or credential persistence.

The architecture and migration are described in [architecture.md](../architecture.md). The public command reference is generated from the registry and checked by tests.

## Alternatives and rationale

| Alternative | Decision and rationale |
| --- | --- |
| Legacy custom argument parser | Replaced by Commander for programmatic registration, options, help and version support. |
| Commander 15.1.0 | Adopted; no runtime dependencies and an exact reviewed lock entry. Preserves flat operation names and legacy argument decoding. Requires Node >=22.12.0. |
| tRPC 11.32.2 | Viable but not adopted: the local caller PoC passed Zod input/output, authorization/resource guards, context and effect ordering without HTTP. Adding a router/caller/error mapping in production would duplicate responsibilities already handled by the small transport-neutral executor and would not remove the need for CLI/MCP adapters. Reconsider if requirements expand to a typed RPC client/server or substantially more middleware. |
| Zod 4.6.7 / official MCP SDK 1.32.2 | Retained; canonical contract validation and stdio protocol, respectively. |
| Credential-manager integration | Rejected; a trusted consumer owns credential storage and injects registration. No vendor dependency or disk storage. |

PoC evidence: [CI run 46455434877](https://github.com/fernando-s97/alexa-cli/actions/runs/46455434877). The isolated source is `scripts/trpc-poc.mjs`; it is not a production dependency or routine CI install. To reproduce in a disposable directory, copy the script into that directory, install the exact packages with `npm install --ignore-scripts --save-exact @trpc/server@11.32.2 zod@4.6.7 typescript@5.9.3`, then run `node trpc-poc.mjs`. Discard the directory afterward.

## Credentials and lifecycle

External provisioning through ALEXA_REGISTRATION is the default adapter for an injectable sync/async provider. Explicit CLI login uses a loopback proxy, requires a protected non-terminal sink and may require interactive Amazon authentication even when initiated by a script. It is never an MCP tool or implicit ordinary operation. Registration refresh is disabled; upstream short-lived bearer token acquisition is distinct.

Session initialization is lazy, single-flight and identity-invalidated on authentication rejection. Initialization and invocation each have a 30-second wait limit. Local abort prevents late provider initialization and ignores late responses; upstream stop is best-effort. No remote cancellation, rollback, serialization of all requests or exactly-once guarantee. The pinned transport's 503/throttling retry branch is suppressed and destination hosts are validated.

## Authorization

All 117 reviewed functional operations are granted by default across 23 permissions. Unknown operations and missing permission/exposure metadata fail closed. A trusted embedding policy can restrict by validated input; a CLI flag or tool argument cannot assert privileges. Transport is not identity. Strong same-user isolation and a configurable authenticated principal model are outside the current scope.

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

Explicit registration bootstrap is CLI-only. Internal credential, raw transport and session methods remain excluded. The gateway retains upstream callback-shape metadata distinct from authorization. Output schemas are intentionally broad JSON because heterogeneous undocumented upstream responses do not justify fabricated types. Effect annotations are conservative, not enforcement.

## Compatibility and consequences

- Preserve flat CLI and MCP operation names, existing flags, default compact JSON, stderr diagnostics/help, exit codes 0/1/2 and exact `--mcp` entry point; `mcp` is an additive alias.
- Runtime policy: see the 2026-12-01 superseding decision below. `--output-format pretty` is additive and does not collide with the existing operation-specific `--format` flag.
- CLI object/array parameters reject arbitrary JSON primitives, in alignment with the prior MCP contract.
- Restrict Amazon domain/endpoint inputs and transport destinations; enforce the independent wait limits and suppress hidden retries. These are intentional security/compatibility changes.
- MCP structured result/error envelopes and annotations are additive; legacy JSON text is retained.
- Ordinary output sanitizes recognized credential fields and known values; bounded diagnostic buffering protects known fragmented values but cannot recognize arbitrary unknown secrets. Login intentionally exports sensitive registration to the chosen sink.

## Verification and remaining limits

[QA and acceptance evidence](../qa.md) records the tests and product acceptance gates. [Supply-chain evidence](../supply-chain.md) records exact package review, audits, signatures, attestations, SBOM and the targeted upstream source equivalence gate. CI run [46457983888](https://github.com/fernando-s97/alexa-cli/actions/runs/46457983888) passed 60 tests, lint, typecheck and source verification on Linux/Node 22. All runtime package additions are limited to Commander. The local execution environment could not reach the npm registry, so actual package installs and executable checks were performed in GitHub Actions.

Review the compatibility changes and residual risks before merging. No live Amazon account, real devices, publication, deployment or merge was used. Complete transitive source audit and real host/account validation are not established by fixture tests or registry signatures.

### Runtime standardization (historical owner decision, 2026-11-30; superseded below)

The owner requested one Node version. Pin 24.22.3 (Krypton LTS, November 11 security release: https://nodejs.org/en/blog/release/v24.22.3). Node 24 has already passed the previous Linux compatibility job and remains supported until April 2028; Node 26 is a newer LTS but has not been exercised in this repository. Keep OS coverage while removing the multi-version runtime matrix. Future security updates must update the exact pins together and pass CI. The existing @types/node 22 package is a conservative compile-time API surface, not a second runtime; its upgrade belongs to dependency review rather than this runtime-only change.

### Runtime compatibility and reference support (historical owner policy, 2026-12-01; superseded below)

[Issue #26](https://github.com/fernando-s97/alexa-cli/issues/26) supersedes the earlier exact-engine/engine-strict policy. The selected candidate reference is Node 22.23.5, pinned in .nvmrc and checked by normal CI on Linux, macOS and Windows. The package declares >=22.17.0 as an advisory lower bound (raised from the initial 22.13.0 candidate after it failed native file identity tests on Windows; see [WP9 runtime evidence](../wp9-runtime-rollback.md)); consumer settings and dependency engines may still restrict installation. Outside the exact reference, use is best effort, not supported/certified. No version-only runtime blockade. Keep ignore-scripts and all independent security checks. Review security patches and lifecycle at each update; use a patched runtime rather than an old lower-bound release for ordinary operation.

Evidence: [runtime spike](https://github.com/fernando-s97/alexa-cli/actions/runs/46751946344) passed on Linux 22.13.0 and Linux/Windows 22.23.5; macOS pending at the time of this proposal. [npm lockfile and typings preflight](https://github.com/fernando-s97/alexa-cli/actions/runs/46752868672) passed with Node 22 typings on Linux. The old policy-specific tests were excluded only from the spikes, not from normal CI. The production candidate requires a full clean CI run with updated tests and exact reference on all three platforms. A clean installed-artifact test remains a WP8/WP9 gate. No additional major is promised.


### One Node baseline (2026-12-03)

The minimum in `.nvmrc` is the single CI runtime on Linux, macOS, and Windows. The package and lockfile declare the same advisory lower bound without engine-strict. Use a security-patched Node release at or above the floor for day-to-day use. The regular CI jobs preserve the platform checks; the separate WP9 workflow retains only the rollback rehearsal.
