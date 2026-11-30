# QA and acceptance evidence

Product specification: [issue #13](https://github.com/fernando-s97/alexa-cli/issues/13). Implementation and review: [PR #14](https://github.com/fernando-s97/alexa-cli/pull/14). Check the latest commit's CI before approving; a prior run is not evidence for later code.

## Work package traceability

| Phase | Implemented evidence | Remaining review |
| --- | --- | --- |
| 1 — Baseline / ADR | Recorded source baseline, inventory, product boundaries, architecture, threat model and regression suite | Baseline pre-change installation could not run locally; CI evidence is incremental |
| 2 — Framework / dependencies | Commander adoption, isolated tRPC PoC and explicit non-adoption decision; npm metadata and lock delta, audits, signatures, SBOM and targeted source verification | Full transitive source/maintainer audit not claimed |
| 3 — Contracts | One registry with canonical Zod inputs, JSON result schema, permissions, effects and exposure; generated command reference and completeness checks | Method-specific upstream response schemas remain broad |
| 4 — Shared pipeline | Typed default full grants, injection of narrower policy, validate and deny before session; normalized errors, redaction | Local trusted embedding, not authenticated OS principal or external isolation |
| 5 — Infrastructure | Vendor-agnostic environment provider, explicit login, session/gateway ports, single-flight, invalidation, timeouts, abort and no hidden retries | Remote cancel/rollback and complete upstream HTTP status fidelity unavailable |
| 6 — CLI | Commander-generated commands/help, old names/flags, JSON/stderr and exit-code regression, pretty output, version | Review intentional input/domain/runtime changes |
| 7 — MCP | SDK stdio, catalog parity, JSON text plus structured results/errors, conservative annotations, protocol framing and concurrency fixtures | Host-specific configuration and approval prompts require actual host verification |
| 8 — QA / security | 60 tests on Linux/Node 22 in historical runs and targeted real installed upstream transport fixture; CI security gates | Current CI pins Node 24.22.3 on Linux, macOS and Windows; check latest PR run |
| 9 — Documentation | English README, ADR, generated reference, architecture/threat model, migration and rollback, supply-chain evidence | Owner approval and live migration verification before adoption; no release or merge performed |

## Acceptance scenarios

- Human CLI, deterministic scripts and MCP list/call the same 117 functional operations; tests compare arguments and results using isolated fixtures rather than live devices.
- Invalid input, unknown operations, and policy denial are rejected before session creation or invocation.
- Missing registration does not cause implicit login; auth rejection invalidates the cached session and retains the legacy authentication exit code.
- Concurrent acquisition shares session initialization; timeout settles locally, suppresses late initialization and does not retry the mutation.
- CLI stdout stays JSON; MCP stdout stays protocol-only; known credential fields and values including split diagnostic writes are sanitized.
- Explicit login is CLI-only, uses a loopback proxy, requires a protected sink and cleans up on tested termination paths.
- Installed upstream request fixture rejects arbitrary hosts and verifies the hidden retry path is disabled.
- The registry-generated reference stays synchronized; tests exercise command aliases, help, config precedence and value decoding.

## Recorded CI evidence

| Run | Result |
| --- | --- |
| [46454270609](https://github.com/fernando-s97/alexa-cli/actions/runs/46454270609) | 47 tests; baseline and candidate dependency metadata/audit |
| [46455434877](https://github.com/fernando-s97/alexa-cli/actions/runs/46455434877) | 52 tests; Commander lock and isolated tRPC PoC |
| [46455644170](https://github.com/fernando-s97/alexa-cli/actions/runs/46455644170) | Layer separation and full operation parity |
| [46457983888](https://github.com/fernando-s97/alexa-cli/actions/runs/46457983888) | 60/60 tests; lint/typecheck; 12 upstream blobs, audit 0 vulnerabilities, 265 signatures, 50 attestations, SBOM 265 |

Reproduce from an exact checked-out revision: `npm ci --ignore-scripts`, `node scripts/verify-upstream.mjs`, `npm run lint`, `npm run typecheck`, `npm test`, `npm audit --audit-level=high`, `npm audit signatures`, `npm sbom --sbom-format=cyclonedx`.

## Release boundary

The package remains private at 0.1.0; no publish/deployment/version bump is implied by the refactor. Follow the [migration and rollback guide](architecture.md#migration-and-rollback). A final review should consider Node minimum, stricter JSON object/array input, destination allowlists, wait limits and retry behavior, conservative output/effect schemas and full-access default. No real credentials or destructive live operations were used. Do not claim a complete independent security audit or remote cancellation. Real account/region/host behavior and consumer-controlled credential launchers require environment-specific acceptance.

## Runtime policy follow-up

Historical [run 46459097346](https://github.com/fernando-s97/alexa-cli/actions/runs/46459097346) passed 60 tests in all four jobs (Linux/22 and /24, macOS/22, Windows/22). Following owner feedback, only Node 24.22.3 is supported going forward. The version consistency test adds coverage for the exact .nvmrc pin, package engines, lockfile engines, current test process, npm engine-strict and CI setup. Historical multi-version results are retained as evidence, not a continuing support promise.

## Onboarding follow-up

The README now includes a clean-machine walkthrough, exact runtime selection, direct executable smoke checks, temporary protected Bash/Zsh and PowerShell registration capture, read-only automation, absolute-path MCP templates, troubleshooting, update and removal. The onboarding test extracts the actual documented shell blocks and invokes the built CLI with test-only preloaded fixtures, exercising successful and failed login without real network calls. CI exercises Bash on Linux, Bash/Zsh on macOS, and PowerShell on Windows. Real browser authentication, installation of Node itself on a clean user machine, and host-specific MCP environment injection remain manual acceptance steps; no real credentials are required for these tests.

The MCP onboarding test also parses the actual documented JSON templates, substitutes absolute fixture paths, and connects through the official SDK stdio client with an externally supplied fixture environment. It checks tool discovery, authentication and the first read-only call. This verifies the transport configuration pattern, not each third-party host's launch or credential integration.
