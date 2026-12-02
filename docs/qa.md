# V1 QA and acceptance evidence

Authoritative design: [ADR 0002](adr/0002-configuration-and-authentication.md). Track current implementation, latest exact-commit CI and acceptance in [issue #17](https://github.com/fernando-s97/alexa-cli/issues/17). The earlier architecture baseline is historical; its environment-ingress and CLI-only login tests are not V1 requirements.

| Gate | Evidence |
| --- | --- |
| WP1 | [PR #22](https://github.com/fernando-s97/alexa-cli/pull/22), [CI](https://github.com/fernando-s97/alexa-cli/actions/runs/46571275626): 238 passes, zero failures, four platform skips; schema/path, atomic revisions, crash recovery, native POSIX/Windows permissions, bounded subprocess contracts |
| WP2 shared core | [PR #23](https://github.com/fernando-s97/alexa-cli/pull/23), [CI](https://github.com/fernando-s97/alexa-cli/actions/runs/46572344758): 283 passes, zero failures, four platform skips; explicit login, verify/write/readback, conflicts, cancellation/expiry, authoritative rotation and session reuse |
| WP3 adapter cutover | [PR #24](https://github.com/fernando-s97/alexa-cli/pull/24): CLI and MCP real installed library fixtures, stable discovery, policy, strict result schema and text-only errors, executable CLI/stdIO MCP onboarding, legacy removal; [CI 46573034358](https://github.com/fernando-s97/alexa-cli/actions/runs/46573034358): 269 passes, zero failures, four platform-specific skips |
| WP4 | Documentation and registry reference, security boundary review, full CI on all supported OSes; verify exact candidate revision |
| WP5 | [Consumer protocol](wp5-consumer-acceptance.md); real backend, account/browser and host, read-only operation; synthetic tests do not satisfy this gate |

## Reproduction

For reference-runtime CI reproduction, use the exact Node version in .nvmrc (22.23.5). The package declares >=22.13.0; non-reference versions are best effort. Run npm ci --ignore-scripts, node scripts/verify-upstream.mjs, npm run lint, npm run typecheck, npm test, npm audit --audit-level=high. See [supply-chain evidence](supply-chain.md) for additional signature and SBOM checks. CI covers Linux, macOS and Windows. Platform-specific tests skip only where inapplicable. No dependency change is required for V1.

Tests must not access the real Amazon network or real credentials. Executable onboarding exercises the built application and a synthetic external command backend and browser callback, not the consumer's actual provider. A cross-process fixture checks that CLI login and config replacement are observed by a running MCP instance, including missing credentials, revocation, re-login and rejection of obsolete credential ingress. A passing CI is evidence for that commit only, not subsequent changes, upstream API stability or host-specific certification.

## Release boundary

No automatic publish, version bump or deployment. WP5 needs the actual consumer environment, private browser access and compatible external credential commands; record sanitized evidence and sign-off separately. Do not claim full independent security audit, arbitrary executable isolation, remote cancellation, external-store linearizability or universal host compatibility.
