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
The CI verifies the committed lockfile, disables lifecycle scripts, runs lint/typecheck/tests, audits high-severity advisories, verifies available signatures/attestations and generates a CycloneDX SBOM. Automated registry provenance/signature checks do not prove that code is safe or that every package has provenance. Complete upstream source/tarball equivalence, maintainer/account history, and detailed audit of the unofficial Alexa integrations have not been established by these checks. Re-review upstream diffs for any dependency update and document any unresolved advisory; never run forced audit fixes blindly.
