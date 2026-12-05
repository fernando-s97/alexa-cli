# Dependency review evidence

Recorded 2026-11-30. See [run 46454270609](https://github.com/fernando-s97/alexa-cli/actions/runs/46454270609) and [run 46455434877](https://github.com/fernando-s97/alexa-cli/actions/runs/46455434877).

## Findings
- Existing tree: npm audit reported zero known vulnerabilities; 264 registry signatures and 50 attestations verified; 264 SBOM components.
- Commander tree: npm ci succeeded; npm audit reported zero known vulnerabilities; 265 registry signatures and 50 attestations verified; 265 SBOM components.
- Picomatch 2.3.2 (alexa-cookie2 → http-proxy-middleware → micromatch) and 4.0.7 (typescript-eslint → tinyglobby) confirmed by npm ls. Both include the fixes for [CVE-2026-33671](https://github.com/advisories/GHSA-c2c7-rcm5-vvqj) and [CVE-2026-33672](https://github.com/advisories/GHSA-3v7f-55p6-f55p). [CVE-2026-112366](https://github.com/advisories/GHSA-fc5q-39xc-vjpf) was withdrawn on 2026-11-18. No picomatch override needed for these findings.
- Commander 15.1.0 (MIT; official tj/commander.js repository) has no runtime dependencies and requires Node >=22.12.0. Registry metadata, integrity and lock delta were obtained with npm in CI. Exact lock entry and npm ci verified.
- tRPC 11.32.2 (MIT; official trpc/trpc repository) has a TypeScript peer and optional transport peers. Isolated PoC with Zod 4.6.7 and TS 5.9.3 passed local caller, validation, authorization, and session/effect ordering; audit zero vulnerabilities, three registry signatures, two attestations. It is not a production dependency.
- Existing ESLint 9.39.5 and querystring 0.2.1 generate deprecation warnings. Review ESLint migration separately to avoid combining major tooling changes with this refactor.
- npm https 1.0.0 remains pinned: both alexa-cookie2 5.0.6 and alexa-remote2 8.1.1 declare https ^1.0.0 in the lockfile, so removing the direct pin would not remove the installed package. Node resolves the builtin https for ordinary builtin imports; upstream manifest cleanup would be needed to eliminate the transitive package.

## Controls and limitations
CI uses `npm ci` to check that the manifest agrees with the lockfile and install the committed dependency graph without regenerating the lockfile. It disables automatic lifecycle scripts, runs lint/typecheck/tests, audits high-severity advisories, verifies available signatures/attestations and generates a CycloneDX SBOM. Automated registry provenance/signature checks do not prove that code is safe or that every package has provenance. Complete upstream source/tarball equivalence, maintainer/account history, and detailed audit of the unofficial Alexa integrations have not been established by these checks. Re-review upstream diffs for any dependency update and document any unresolved advisory; never run forced audit fixes blindly.

## Targeted source inspection and byte-equivalence gate

Pinned source tags and resolved commits:
- [alexa-remote v8.1.1](https://github.com/Apollon77/alexa-remote/tree/f97a934c2d98508c4c9e2823930adaf35c710ee7)
- [alexa-cookie v5.0.6](https://github.com/Apollon77/alexa-cookie/tree/260be379d9af47525efc8509c731014848f00221)
- [Commander v15.1.0](https://github.com/tj/commander.js/tree/a5a7dc084d4d2b7932e85ca049c5204e50a2c721)

The annotated tags are unsigned in GitHub metadata; the repository manifests match the pinned versions, MIT license and dependency declarations, and declare no install lifecycle scripts. Targeted review of alexa-remote.js session preparation, stop, authentication, endpoint and HTTP request/retry branches; alexa-cookie.js login/proxy defaults and lib/proxy.js loopback binding; and Commander programmatic registration/dispatch showed two upstream concerns now guarded (second bearer endpoint and hidden 503/throttling retry). The source-equivalence script checks installed runtime JS files of these three packages against 12 exact Git blob hashes from the resolved commits. Its CI result must pass; this is a targeted equivalence check, not full transitive source or maintainer-account audit. Commander has an executable subcommand feature; our adapter only registers in-process actions and does not use that feature.

## Implemented source-equivalence result

[CI run 46457983888](https://github.com/fernando-s97/alexa-cli/actions/runs/46457983888) verified all 12 reviewed installed source blobs (3 alexa-remote2, 2 alexa-cookie2, 7 Commander), 265 registry signatures, 50 attestations and 265 CycloneDX components; npm audit reported zero vulnerabilities. These results are specific to the exact lockfile and run date. The remaining upstream and transitive code were not exhaustively audited.


## V1 security follow-up (2026-12-01)

The WP4 audit flagged CVE-2026-137199 / [GHSA-ghv9-86vm-4v8m](https://github.com/advisories/GHSA-ghv9-86vm-4v8m), Windows command injection in cross-spawn before 7.1.0 on the 7.x line. Both the pinned MCP SDK and ESLint depend transitively on it. Update the lockfile entry and pin the override to 7.1.0; dependency ranges and engines remain unchanged. Registry integrity, tarball URL, dependency ranges, engine and license were obtained with npm view in [CI 46639597464](https://github.com/fernando-s97/alexa-cli/actions/runs/46639597464) because local npm registry DNS was unavailable. The temporary metadata inspection step was removed. Full clean-install, signature, audit and compatibility gates must pass on the updated commit before acceptance.

## TypeScript 7 compiler migration (2026-12-01)

TypeScript 7.0.2 is used for build, typecheck and watch through the exact `typescript-native` npm alias. TypeScript 6.0.3 remains an exact development-only dependency for typescript-eslint's supported JavaScript compiler API; the native 7.0 release does not expose that API. The explicit Node launcher avoids ambiguous npm bin links when both compiler generations are installed. The alias is deliberately not named `@typescript/native` because typescript-eslint 8.74 declares an optional peer under that name requiring the experimental 7.1 API. No runtime dependency or Node version changes, no lifecycle scripts, no relaxed peer checks. See [Microsoft release and side-by-side guidance](https://devblogs.microsoft.com/typescript/announcing-typescript-7-0/) and [supported lint dependencies](https://typescript-eslint.io/users/dependency-versions/). Reassess the TypeScript 6 dependency when the lint ecosystem supports a stable native compiler API. Run `npm run watch` for native file watching; leave experimental worker tuning at defaults until measurements justify it.

ESLint 10.16.0 and typescript-eslint 8.74.0 remain the stable lint toolchain. Use ESLint core's `defineConfig` and `globalIgnores` instead of the deprecated `tseslint.config` helper. Preserve the existing recommended rules and enable type-aware promise checks for source and tests (await-thenable, no-floating-promises); require zero lint warnings. Do not use the experimental 7.1 parser backend. Oxlint with native type-aware rules is a viable future alternative, but not required by TypeScript 7 and would require rule-parity verification. Sources: [typescript-eslint configuration](https://typescript-eslint.io/packages/typescript-eslint/), [parser options](https://typescript-eslint.io/packages/parser/), [Oxlint migration guide](https://oxc.rs/docs/guide/usage/linter/migrate-from-eslint.html).

Top-level `node:test` registrations deliberately discard their completion promises with `void` because the Node test runner owns the lifecycle and reports test failures. Promise checks remain enabled inside test bodies and production code. No test assertions or execution order are changed.

## Targeted advisory updates (2026-12-05)

CI detected two new advisories against the existing dependency graph. Pin the cross-spawn override to 7.1.1 for [GHSA-w3gc-668g-rf8f](https://github.com/advisories/GHSA-w3gc-668g-rf8f) and resolve the compatible minimatch 11.x entries to 11.0.10 for [GHSA-3924-r96c-gp9w](https://github.com/advisories/GHSA-3924-r96c-gp9w). No unrelated versions, direct dependency ranges, or audit thresholds changed. Recheck registry signatures, the offline artifact, and Windows compatibility on the updated lockfile.
