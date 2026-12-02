# Contributing

Use the exact Node version in .nvmrc and install with npm ci --ignore-scripts. Work from current main; keep PRs small, in English, and linked to the relevant issue. Run npm run lint, npm run typecheck, npm test, and npm run package:verify. Run node scripts/command-reference.mjs after building when the operation registry changes; update generated docs and tests together. The CI checks upstream contracts, dependency signatures/audit/SBOM, packaging, host schemas and BetterLeaks. Never disable these gates to get a green run.

Prefer shared typed contracts and dependency injection. No separate business behavior for CLI/MCP, no default credential provider, hosted service, implicit authentication, unsafe retry, or backwards-compatibility shim before V1. Test with synthetic providers/accounts; no actual destructive device operation. Include exact commit/platform evidence, describe legitimate platform skips, and distinguish real host tests from synthetic protocol tests.

The project is currently private and no open-source license has been approved. Do not submit external contributions or redistribute the code until the owner has confirmed the licensing terms and contributor rights. No PR or CI step authorizes publication, registry registration, releases, deployment, or changes to visibility.
