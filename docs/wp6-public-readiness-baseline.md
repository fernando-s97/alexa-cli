# WP6 — Public-readiness baseline and verification plan

Status: preliminary, open for review; no readiness or legal clearance claimed.
Reviewed: 2026-12-01. Governing requirements: [issue #26](https://github.com/fernando-s97/alexa-cli/issues/26).
Baseline: [b40fcea24034ddd9a28b161755b81c5cfab0f7f5](https://github.com/fernando-s97/alexa-cli/commit/b40fcea24034ddd9a28b161755b81c5cfab0f7f5), verified as main at inspection. No marketplace publication, registry registration, deployment or visibility change.

## 1. Repository inventory

- Private package 0.1.0; executable bin/alexa-cli.js loads dist/src/cli.js; no clean tarball installation demonstrated. README documents checkout installation and stdio configuration.
- Shared core and configuration/authentication contract: ADR 0002. Generated operation and permission inventory: docs/commands.md. Administrative tools are discoverable before authentication; functional operations require a verified session. Full per-operation classification and security enforcement review belong to WP7.
- Direct runtime dependencies: MCP SDK 1.32.2, alexa-cookie2 5.0.6, alexa-remote2 8.1.1, commander 15.1.0, https 1.0.0, zod 4.6.7. Upstream integration is unofficial. Review whether the npm https package is necessary instead of node:https; do not remove without usage and contract tests.
- Development: native TypeScript 7.0.2 via alias, TypeScript 6.0.3 for lint ecosystem, ESLint 10.16.0, typescript-eslint 8.74.0; preserve the recently migrated compiler unless evidence requires changes.
- CI: Ubuntu primary check (lockfile consistency, upstream verification, lint, typecheck, tests, audit, signatures, SBOM); macOS and Windows compatibility checks (install, upstream, lint, typecheck, tests). Historical results in #26 are not evidence for this revision. No test execution performed in this review.
- Related: #17 accepted baseline, #13 architecture, #11 startup measurement, #15 toolchain. No open PR returned during initial search.
- LICENSE and AGENTS.md root paths returned 404. This is not a full tree or history inventory.

### Lockfile inventory

Parsed all 274 non-root package entries at the baseline. Counts include platform-optional packages and nested copies, not unique projects or guaranteed bundled contents.

| License declaration | Runtime/non-dev | Dev |
| --- | ---: | ---: |
| MIT | 156 | 61 |
| Apache-2.0 | 0 | 34 |
| BSD-2-Clause | 1 | 6 |
| BSD-3-Clause | 2 | 1 |
| ISC | 8 | 3 |
| BlueOak-1.0.0 | 0 | 2 |
| Total | 167 | 107 |

No missing license metadata in this snapshot. This is a metadata inventory, not proof of license compliance. Verify actual license files, notices, SPDX exceptions, package contents, contributor rights and any vendored artifacts before choosing a license or redistributing.

## 2. Runtime investigation

The baseline package and .nvmrc specify exactly 24.22.3; .npmrc enables engine-strict and ignore-scripts. The latter is an independent security control and must remain.

| Dependency | Declared Node engine |
| --- | --- |
| commander 15.1.0 | >=22.12.0 |
| eslint 10.16.0 and several ESLint internals | ^20.19.0 or ^22.13.0 or >=24 |
| MCP SDK 1.32.2 | >=18 |
| alexa-cookie2 / alexa-remote2 | >=16.0.0 |
| native compiler 7.0.2 | >=16.20.0 |
| typescript-eslint 8.74.0 | ^18.18.0 or ^20.9.0 or >=21.1.0 |

22.13.0 is the lowest candidate on the Node 22 line satisfying these declared constraints. A lower line would require at least reconsidering Commander; Node 20 is not a maintained target at review date. Do not infer runtime behavior from metadata. Node 22 remains LTS as of review, but early 22.13.0 does not incorporate subsequent security fixes. Sources: [release status](https://nodejs.org/en/about/previous-releases), [October 2026 security releases](https://nodejs.org/en/blog/vulnerability/october-2026-security-releases). WP9 runtime evidence later raised the advisory floor to 22.17.0 because 22.13.0 failed on Windows ([WP9 runtime evidence](wp9-runtime-rollback.md)).

Proposed experiment: on an isolated branch, remove repository engine-strict while retaining ignore-scripts; audit all direct/transitive engines and actual API usage, runtime-specific tests and native compiler binaries; generate lockfile with npm, run clean install, lint, typecheck, upstream checks and test suite at candidate lower bound and a security-patched exact Node 22 reference. Use disposable, synthetic-only environments for older patch testing. Validate the reference across Linux/macOS/Windows; verify installed package and stdout purity. Record exact Node/npm versions, OS/arch, commit, run IDs, all failures/skips and artifact hashes. Determine the advisory minimum from evidence, not this proposal. Do not introduce a runtime-only rejection or a permanent multi-major matrix. Document minimum vs exact supported reference vs best effort, and review the reference at security updates and before Node 22 EOL.

## 3. Host requirements and evidence matrix

Sources consulted 2026-12-01. Satisfied means documentary baseline evidence only, not a real-host test. Missing means work required; unsupported means out of scope for local-first architecture; externally gated means rights, policy, publication or host access. No surface has been certified.

| Surface | Requirement / applicable route | Baseline assessment | Official source |
| --- | --- | --- | --- |
| OpenAI Codex local / desktop-only plugin | Local stdio launch configuration, plugin manifest, local executor declaration as applicable | Stdio exists; packaging, validation, lifecycle and host tests missing | [Package](https://developers.openai.com/plugins/build/plugins), [Desktop-only](https://developers.openai.com/plugins/deploy/desktop-only) |
| ChatGPT desktop-local plugin | Desktop execution/eligibility and supported manifest; workspace and universal distribution are distinct | Missing package; real desktop support/access not tested; external review gated | [Desktop-only](https://developers.openai.com/plugins/deploy/desktop-only), [Submission](https://developers.openai.com/plugins/deploy/submission) |
| ChatGPT web / cloud-only | Remote reachable MCP for cloud execution, where required | Unsupported by local-only design; no remote workaround | [Submission](https://developers.openai.com/plugins/deploy/submission) |
| Claude Desktop chat | Local MCPB extension, installable bundle and launch metadata | Stdio exists; MCPB and clean install/uninstall evidence missing | [Local MCP](https://support.claude.com/en/articles/10949351-getting-started-with-local-mcp-servers-on-claude-desktop) |
| Claude Code | Plugin manifest and MCP component configuration; local launch | Manual MCP setup documented; plugin package and current revision host tests missing | [Manifest reference](https://code.claude.com/docs/en/plugins/manifest-reference) |
| Claude Cowork | Plugin-local MCP execution; host permissions and actual execution environment | Packaging and host tests missing; do not infer access to local executables/store | [Use plugins](https://support.claude.com/en/articles/13837440-use-plugins-in-claude) |
| Claude web/chat plugin-local MCP | Plugin-local MCP does not execute in chat; Desktop extension is a distinct route | Unsupported for plugin-local route | [Use plugins](https://support.claude.com/en/articles/13837440-use-plugins-in-claude) |
| Cursor | Local command MCP, mcp.json, plugin packaging and trust/approval | Manual stdio route applicable; plugin manifest specifics and local lifecycle unverified; marketplace review out of scope | [MCP](https://cursor.com/docs/mcp), [Marketplace security](https://prod.cursor.com/help/security-and-privacy/marketplace-security) |
| Antigravity App/IDE/CLI | Local stdio where supported, plugin-root mcp_config.json and plugin manifest | Packaging missing; test each surface separately | [MCP](https://antigravity.google/docs/mcp?hl=en), [Build plugins](https://antigravity.google/docs/build-plugins/) |
| MCP Registry | Versioned server.json, namespace/package ownership and registry validation | Metadata missing; public package/registration intentionally out of scope; validate privately where feasible | [Requirements](https://github.com/modelcontextprotocol/registry/blob/main/docs/reference/server-json/official-registry-requirements.md), [Generic metadata](https://github.com/modelcontextprotocol/registry/blob/main/docs/reference/server-json/generic-server-json.md) |
| VS Code/GitHub Copilot | Local stdio launch config and trust/approval | Optional useful manual configuration target; tests and examples missing | [MCP servers](https://code.visualstudio.com/docs/agent-customization/mcp-servers), [Configuration](https://code.visualstudio.com/docs/agents/reference/mcp-configuration) |

Cross-cutting requirements for each applicable local surface: manifest schema validation with pinned tooling; explicit installation/update/uninstall, runtime prerequisite, trusted configuration, authentication lifecycle, operation schemas and annotations, protocol errors, data handling, user control, safety, dependency notices and support contact. None is accepted until WP8/WP9 evidence is recorded; distinguish source review, synthetic protocol tests, clean artifact tests and actual host tests. Public review/eligibility is never inferred from local technical readiness. Further host-specific documentation review remains open, particularly package schema fields, permissions, host-specific lifecycle and acceptance criteria. A Cursor plugin-document URL returned inconsistent redirected content; do not treat it as authoritative evidence until independently confirmed.

## 4. Rights and public exposure

- [Alexa Terms of Use](https://digprjsurvey.amazon.com/csad/help/node/201809740), [Amazon software conditions](https://digprjsurvey.amazon.co.uk/csad/help/node/GLSBYFE9MGKKQXXM) and [Developer Services Agreement](https://developer.amazon.com/support/legal/da) indicate material restrictions and program-specific conditions. Review applicable territory/account terms and distinguish software use, endpoint access, authentication, distribution and branding. These sources do not establish that this unofficial integration is authorized; no legal conclusion or permission to circumvent restrictions.
- Candidate: Apache-2.0 ([OSI text](https://opensource.org/license/apache-2.0)), permissive with explicit contributor patent grant and notice/change obligations, or MIT ([OSI text](https://opensource.org/license/mit)), simpler permissive terms without the same explicit patent provisions. Recommend Apache-2.0 provisionally for contribution clarity, subject to owner approval, actual notice review and rights assessment. Neither grants Amazon API or trademark rights. Do not add LICENSE before approval.
- Baseline commit metadata contains a personal contributor email. Avoid reproducing it here; include author/committer identity in the exposure review. Review linked issues, comments, CI logs/artifacts, attachments, releases, private links and contributor information before visibility changes. Full reachable history, branch/tag inventory, secret scanning, artifact/log review and any remediation are not yet completed.
- Use a private authenticated checkout for the full audit, enumerate reachable refs, run a pinned secret scanner with redacted output, inspect tracked files and review metadata separately. Do not place raw findings in GitHub comments. Revoke/rotate confirmed exposed secrets through the owner; history rewriting requires explicit approval.

## 5. Observability design inputs

Current #26 source review identifies loss of causal detail between command-store, authentication service and LoginStatus. Historical WRITE_UNCERTAIN remains unexplained. Keep high-level error and uncertainty semantics; no extra write or automatic replay.

Proposed shared port: typed, versioned, allowlisted diagnostic events with explicit operation/request and login attempt correlation, safe opaque configuration reference where appropriate, component, stage, outcome, reason, elapsed monotonic duration, configured deadline, and dispatch certainty. Translate only safe subreasons and correlation IDs into CLI/MCP errors/status; stderr JSON-lines or human-readable formatting, never protocol stdout. No persistence or export by default. Use finite event codes/fields and bounded sink behavior, not generic Error serialization. Distinguish application diagnostics from user-facing business results. Define bounded low-cardinality counters and durations; avoid IDs as metric labels.

Evaluate custom minimal typed port versus manual OpenTelemetry API/SDK ([instrumentation](https://opentelemetry.io/docs/languages/js/instrumentation/)). A small local port is the preliminary preference: no collector or SDK required; explicit typed boundaries protect sensitive input. Automatic instrumentation ([zero-code configuration](https://opentelemetry.io/docs/zero-code/js/configuration/)) adds capture/export/resource-detection risks and does not alone explain domain reconciliation. Defer an optional OTel bridge until a concrete requirement and privacy review. Benchmark both if needed; record decision in WP7 ADR.

| Stage | Required diagnostic distinctions |
| --- | --- |
| Command validation / spawn | Invalid path, pre-dispatch cancellation, allowlisted spawn error, unknown dispatch |
| Running reader/writer | Timeout vs cancellation, nonzero exit, signal, stdout/stderr limit, stdin/stream failure |
| Read result | Invalid UTF-8, invalid JSON/schema, empty/missing, unknown |
| Reconciliation | Baseline/precommit read, candidate verification, write acknowledgement/uncertainty, post-write readback, comparison mismatch, post-write auth verification, cleanup |
| Runtime / operation | Startup, config revision/reservation/publication, session reuse/rotation/retirement, policy decision, gateway outcome, shutdown |

Acceptance requires deterministic synthetic fixtures for each taxonomy outcome, independent CLI/MCP processes and concurrent requests, matching readback after uncertain writer, write-then-reader timeout, no secret leakage even in debug, no replay, sink-failure isolation, bounded output and protocol purity. Include safe actionable recovery, read-only status check, test durations/limits, and installed-artifact verification. Do not increase the current 15-second timeout without diagnosis and bounded configuration review. Define retention/permissions and support-bundle workflow before allowing optional persistent output.

## 6. Risks and prioritized exit gates

| Risk | Severity / gate | Action |
| --- | --- | --- |
| Unofficial endpoints, session mechanism and trademark/redistribution rights | Public exposure blocker | Owner/legal assessment; no publication or visibility change |
| Uninspected history, logs and artifacts; contributor metadata | Public exposure blocker | Full redacted audit and owner-approved remediation |
| Arbitrary configured executables and existing broad default access | Security review gate | Threat model, privileged configuration boundary, classify every operation; reconcile ADR 0002 explicitly |
| Uncertain credential write without causal detail | Release blocker | Shared diagnostic taxonomy, regression fixtures and installed artifact tests |
| Runtime claims not backed by cross-platform execution | Release blocker | Candidate/reference investigation and reproducible CI |
| Sensitive physical/destructive/communication/history operations | Security review gate | Enforced policy, safe defaults, explicit opt-in, no destructive real tests |
| Host manifest and runtime variance | Compatibility gate | Per-surface package verification; record inaccessible hosts |
| Missing license approval/notices | Public exposure blocker | Owner choice and contributor/third-party rights review |

Next: finish WP6 source and full exposure inventories; execute runtime experiment with exact evidence; complete host-specific matrix and risk decisions; review proposed license with owner. Then WP7 architecture/security/diagnostic implementation, WP8 private packaging, WP9 exact-revision acceptance, WP10 owner handoff. This document is a preliminary evidence record, not a replacement for the #26 checklist. No WP is marked complete.


## 7. Runtime spike and source verification (2026-12-01)

[Node 22.23.5](https://nodejs.org/en/blog/release/v22.23.5) is the patched reference candidate; [November security release advisory](https://nodejs.org/en/blog/vulnerability/november-2026-security-releases) and [release status](https://nodejs.org/en/about/previous-releases) support investigating maintained Node 22 rather than EOL Node 20. This is not a final reference decision.

Temporary evidence workflow: [run 46751946344](https://github.com/fernando-s97/alexa-cli/actions/runs/46751946344), spike commit c33d0b4edba2281cecc8431d20aa06ede4f55242. Candidate 22.13.0 on Linux, patched 22.23.5 on Linux/macOS/Windows, same baseline dependency graph and synthetic tests. The old project test requires exact Node 24 and engine-strict=true; exclude only that named obsolete policy assertion during the experiment using the [documented test-skip-pattern flag](https://nodejs.org/download/release/v22.13.0/docs/api/cli.html). It must be replaced by a new policy guard in the actual migration, not permanently skipped. Preserve the rest of the suite; record all failures, including possible runtime API incompatibilities masked by Node 24 typings. No acceptance until updated Node typings, advisory engines, lockfile, exact reference, regression guard and normal full CI are validated. The temporary workflow must not become the permanent support matrix.

Host-specific source verification:
- OpenAI [desktop-only](https://developers.openai.com/plugins/deploy/desktop-only): local MCP directory submissions require partner allowlisting; a local package includes its server and dependencies, root mcp.json stdio configuration, and clean desktop installation tests. Local executor usage is restricted to local threads. Classify public submission as externally gated/out of scope, not a requirement to create remote HTTP. [Portable package](https://developers.openai.com/plugins/build/plugins): root plugin.json and mcp.json route; local marketplace metadata and trusted project configuration are separate from workspace publication. Package and test privately only.
- Anthropic [connector surfaces](https://support.claude.com/en/articles/11725091-when-to-use-desktop-and-web-connectors) and [Cowork](https://support.claude.com/en/articles/15520349-use-claude-cowork-on-web-desktop-and-mobile): plugin-local MCP runs in desktop Cowork and Claude Code, not regular chat. Desktop chat uses the extension route. [MCPB manifest](https://github.com/modelcontextprotocol/mcpb/blob/main/MANIFEST.md): validate manifest version, server entry point, launch configuration and platform compatibility; bundle dependencies; test installed extension without a checkout. Claude Code/Desktop settings are separate; never infer shared authorization or machine reachability.
- Cursor [MCP](https://cursor.com/docs/mcp), [manual config](https://cursor.com/guides/coding-agent-mcp), [marketplace security](https://prod.cursor.com/help/security-and-privacy/marketplace-security): custom stdio config is a separate route from reviewed marketplace packages; tool approvals and blocked-server rules remain host controls. Plugin-specific manifest details still need authoritative validation.
- Antigravity [plugin authoring](https://antigravity.google/docs/build-plugins/), [IDE MCP](https://antigravity.google/docs/ide-mcp), [CLI plugins](https://antigravity.google/docs/cli/plugins/): manifest schema https://antigravity.google/schemas/v1/plugin.json, plugin-root mcp_config.json, PLUGIN_ROOT/PLUGIN_DATA expansion, pre-install README. Do not store credential registration in PLUGIN_DATA; use existing external command boundary. Verify each local host surface separately.
- MCP Registry [official requirements](https://github.com/modelcontextprotocol/registry/blob/main/docs/reference/server-json/official-registry-requirements.md), [publisher commands](https://github.com/modelcontextprotocol/registry/blob/main/docs/reference/cli/commands.md), [metadata](https://github.com/modelcontextprotocol/registry/blob/main/docs/reference/server-json/generic-server-json.md): validate server.json offline, distinguish syntactic validation from namespace/package ownership and actual registry availability. Do not use publisher login/publish or register packages.
- VS Code [configuration](https://code.visualstudio.com/docs/agents/reference/mcp-configuration), [trust](https://code.visualstudio.com/docs/agents/run/manage-mcp-servers): use local stdio launch configuration, explicit trust and tool approvals. Host trust is not application authorization.

## 8. Source-confirmed diagnostic gaps (baseline b40fcea)

| Boundary | Current behavior | Required correction and regression |
| --- | --- | --- |
| [Command store](https://github.com/fernando-s97/alexa-cli/blob/b40fcea24034ddd9a28b161755b81c5cfab0f7f5/src/infrastructure/credentials/command-store.ts) lines 29–94 | Invalid path/pre-abort share state; timer and abort use same fail callback; spawn, stream, limit and close events discard reason/exit/signal. | Typed outcome with separate reason, duration, deadline, read/write and dispatch certainty; settle once, preserve bounded output and direct-child cleanup. |
| Command store lines 108–129 and registration validator | Failed reads become CREDENTIAL_STORE_UNAVAILABLE; invalid UTF-8, JSON and schema share CREDENTIAL_INVALID; uncertain write has no cause. | Safe distinct reader/writer reason; preserve missing and invalid states; no payload or exception serialization. |
| [Credential port](https://github.com/fernando-s97/alexa-cli/blob/b40fcea24034ddd9a28b161755b81c5cfab0f7f5/src/application/credentials/store.ts) | Acknowledged/uncertain write union lacks causal metadata. | Carry safe causal information through port without coupling core to subprocess or changing acknowledgement semantics. |
| [Authentication service](https://github.com/fernando-s97/alexa-cli/blob/b40fcea24034ddd9a28b161755b81c5cfab0f7f5/src/application/authentication/service.ts) lines 64–68, 189–224 | Invalid read becomes an unqualified invalid state; post-write read exception collapses into WRITE_UNCERTAIN; missing/invalid/mismatch share a branch. | Distinguish baseline/precommit/candidate/write/readback/comparison/post-write verification; retain cause, correlation and high-level uncertainty. |
| Authentication service lines 203–211 | attempt.dispatched is set before calling store.write; it is a conservative cancellation boundary, not evidence of child spawn or durable write. | Explicitly separate cancellation/reconciliation boundary from known actual dispatch and acknowledgement; never infer side effects from attempt state. |
| Authentication service lines 227–245 | Cleanup failure replaces prior error with UPSTREAM_ERROR, potentially erasing primary failure. | Retain primary and secondary cleanup diagnostic events; preserve existing fail-closed readiness on cleanup failure. |
| [Admin executor](https://github.com/fernando-s97/alexa-cli/blob/b40fcea24034ddd9a28b161755b81c5cfab0f7f5/src/application/administration/operations.ts) lines 99–132 | Login error and status map to code or coarse credential state, losing underlying detail. | Safe diagnostic ID and reason survive login start, wait, polling and status without creating extra reads/writes solely for diagnostics. |
| [Operation executor](https://github.com/fernando-s97/alexa-cli/blob/b40fcea24034ddd9a28b161755b81c5cfab0f7f5/src/application/executor.ts) | ExecutionResult failure has no typed diagnostic metadata; upstream detail can be converted to text and redacted using known secrets. | Review user-facing error minimization separately; never use generic errorText/redact as a diagnostic serializer. |
| [Stdio error mapper](https://github.com/fernando-s97/alexa-cli/blob/b40fcea24034ddd9a28b161755b81c5cfab0f7f5/src/adapters/stdio/errors.ts) | code/message/recovery only; WRITE_UNCERTAIN already has retrySafe=false and get_auth_status recovery. | Retain recovery; add allowlisted structured diagnostic reference, preserve success-only MCP output schema and protocol stdout. |

Regression priority: writer commits then reader times out; writer commits then reader exits nonzero; writer uncertainty with matching verified readback; empty/invalid/mismatched readback; post-write auth failure; primary failure plus cleanup failure. In all scenarios assert exactly one attempted write where appropriate, no replay, safe error and status, privacy, deterministic fixtures and separately launched CLI/MCP correlation. This source review does not identify the historical Claude Code incident's actual cause.


## 9. Executed WP6 evidence (2026-12-01)

### Runtime

[Baseline CI 46751946199](https://github.com/fernando-s97/alexa-cli/actions/runs/46751946199): successful on Linux, macOS, Windows; Node 24 baseline, including lint, typecheck, tests and Linux supply-chain gates. This is not evidence of the production Node 22 migration.

| Experiment | Job | Passed | Failed | Platform skips |
| --- | --- | ---: | ---: | ---: |
| Linux 22.13.0 | [143017179887](https://github.com/fernando-s97/alexa-cli/actions/runs/46751946344/job/143017179887) | 92 | 0 | 1 |
| Linux 22.23.5 | [143017179830](https://github.com/fernando-s97/alexa-cli/actions/runs/46751946344/job/143017179830) | 92 | 0 | 1 |
| Windows 22.23.5 | [143017179858](https://github.com/fernando-s97/alexa-cli/actions/runs/46751946344/job/143017179858) | 91 | 0 | 2 |
| macOS 22.23.5 | [143017179269](https://github.com/fernando-s97/alexa-cli/actions/runs/46751946344/job/143017179269) | Pending | Pending | Pending |

One obsolete exact-runtime assertion was excluded by name from these experiments. Linux skip: native Windows ACL test. Windows skips: two POSIX permission/symlink tests. All completed jobs passed upstream verification, lint, typecheck, build and tests.

[Lockfile preflight 143020427140](https://github.com/fernando-s97/alexa-cli/actions/runs/46752868672/job/143020427140): npm-generated advisory engines and exact @types/node 22.20.7, with undici-types 6.21.0. Linux typecheck/lint/build and synthetic tests passed (91 passed, zero failures, one platform skip; two old policy-specific checks filtered during experiment). Production candidate [PR #28](https://github.com/fernando-s97/alexa-cli/pull/28) is based independently on main; the committed package and lock blob prefixes e6865e9 and c0fcb5e match the npm-generated diff. Full exact-revision CI with no experimental filters, macOS and minimum-runtime confirmation on the revised graph remain required. No public install/support claim yet.

### Private exposure audit

[Run 46752756034](https://github.com/fernando-s97/alexa-cli/actions/runs/46752756034), commit 2473dbea577520e31931b128d03bf9d721cca410. Gitleaks v8.30.1, official [Linux amd64 image](https://github.com/gitleaks/gitleaks/pkgs/container/gitleaks) pinned by digest b109bc5f8f76a38196a3e413704fc5b9e3c32360bce4e4b603bd6f45b3721dbb. Full-depth checkout; read-only mount, network disabled during scanning, no scanner output or report artifact exposed. Both git --all history and checkout scans returned success with zero findings detected. Scope counters: 137 reachable commits, 17 local refs, 82 tracked files, 4 distinct author emails and 3 distinct committer emails (counts only). This is heuristic detection over the runner's fetched refs, not a guarantee of absence of secrets or inspection of unreachable objects, platform data, external attachments or every data category. Re-run on final candidate.

Preliminary metadata inspection enumerated 8 issue and 18 PR records, 26 titles/bodies; simple pattern screen returned no matches for selected token formats, private keys, email addresses, private IPv4 addresses, local user paths or selected attachment links. This screen is not comprehensive. Full discussion/review retrieval did not complete due to connector call limits; remaining PR/issue comments, review attachments, Actions logs/artifacts, releases, settings and personal data require separate review. Do not conclude public exposure is cleared. Contributor email exposure remains an owner review item.

Temporary WP6 investigation and history audit workflows must be removed before the baseline documentation PR is merged, unless a reviewed permanent scan gate is explicitly adopted. The actual production runtime candidate is in separate PR #28; no workflow publishes or deploys.

## 10. Owner decision: Betterleaks (2026-12-01)

Betterleaks replaces Gitleaks as the selected scanner for #26 and subsequent repository secret-scanning gates. The earlier Gitleaks run remains historical evidence, not the acceptance gate. [Betterleaks v1.10.1](https://github.com/betterleaks/betterleaks/releases/tag/v1.10.1) is the current stable release; v2 release candidates are intentionally not selected. The workflow downloads the exact Linux x64 archive from the upstream immutable release and checks the pinned SHA-256 before extraction, uses an empty environment and a network namespace with privileges dropped before scanning, disables live validation by omission, ignores inline suppression markers, rejects discovered ignore/config files at checkout root, and emits only safe outcome messages. The v1 git --log-opts and dir commands are intentional; v2 changes the CLI. [Replacement audit run](https://github.com/fernando-s97/alexa-cli/actions/runs/46794673724) must pass before accepting the scan. A permanent Betterleaks gate is proposed for WP7, with pinned updates and no automatic credential validation or revocation.

Runtime migration [PR #28](https://github.com/fernando-s97/alexa-cli/pull/28), exact head 79a36e8862316ba3e319479533f5caaa8882a4d1: Linux and Windows normal CI passed; macOS was cancelled and its job was requested again in [run 46753481840](https://github.com/fernando-s97/alexa-cli/actions/runs/46753481840). No merge before required evidence.


## 11. Accepted runtime migration and replacement scan evidence (2026-12-01)

- Betterleaks replacement audit [46794673724](https://github.com/fernando-s97/alexa-cli/actions/runs/46794673724) completed successfully. Both reachable history and checkout scans reported zero detected findings; scope: 152 reachable commits, 18 refs, 82 tracked files. This supersedes Gitleaks for acceptance. Repeat on the final public candidate; no live credential validation or raw finding output.
- Runtime PR [#28](https://github.com/fernando-s97/alexa-cli/pull/28), validated head 79a36e8862316ba3e319479533f5caaa8882a4d1: [normal reference CI](https://github.com/fernando-s97/alexa-cli/actions/runs/46753481840) passed after macOS retry (Linux 93 passed/1 platform skip, macOS 93/1, Windows 92/2; zero failures). The [production minimum job](https://github.com/fernando-s97/alexa-cli/actions/runs/46794873195/job/143166372919) checked out that exact head and passed install, lockfile reproduction, upstream verification, lint, typecheck and full npm test at Node 22.13.0 (93 passed, 1 platform skip, zero failures; no experimental test filters). Merged at 23c8a572f75f6962a9f1cf7974430bbc47f87fec after confirming head/base; all 12 changed file blobs match the validated PR head. Main push CI is not confirmed; connector commit workflow listing returned no runs for the merged SHA. Installed artifact remains a separate gate.
- Metadata follow-up retrieved all 8 previously listed issue discussion threads (11 comments) and 18 previously listed PR discussions/reviews (5 comments). Selected pattern screening of those bodies found no token/key/email/path/attachment matches and one private-address-shaped match in PR #20 in an ESLint version discussion. This is limited heuristic screening, not a comprehensive privacy review; newly opened PR #28 and later changes require final review. Releases, attachments, Actions artifacts/logs, contributor identities and distribution rights remain pending.

WP6 remains open; the runtime implementation is merged, but no publication readiness or legal clearance is claimed. No registry publishing, deployment or visibility changes.


## 12. Permanent security gate and WP6 handoff

The temporary runtime and audit workflows have been removed from this branch. Their evidence remains linked above. The permanent Betterleaks workflow runs on pull requests and main pushes, uses full-depth checkout and the previously validated checksum-pinned, offline scanner, and now requires a clean negative control and a synthetic positive control (expected findings exit code 42). No real credential is generated, persisted, sent or validated. A failed control or scan blocks the job. Scan failures require private investigation; do not add blind allowlists. Branch protection enforcement is a separate repository-settings review, not implied by a successful job. Repeat final exposure audit on the actual release candidate.

Technical handoff: the runtime policy and current baseline are established; source-reviewed diagnostic gaps and risk priorities provide enough input to implement the bounded credential diagnostics slice of WP7 while remaining WP6 disclosure/rights review is pending. Do not mark WP6 complete or release-ready. Legal/licensing approval, full platform metadata/settings/artifact review, final host-specific manifest checks and main push CI evidence remain open. Public visibility is blocked. No package publication, account access or external distribution.
