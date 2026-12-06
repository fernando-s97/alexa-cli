# Changelog

## Unreleased — 0.1.0 private development candidate

- Shared CLI and stdio MCP core; explicit authentication and external credential commands.
- Authoritative credential reads, verified writes and fail-closed configuration handling.
- The Node minimum in `.nvmrc` is also the exact CI runtime on all three platforms; no project engine-strict.
- Permanent BetterLeaks scan with synthetic positive and negative controls.
- Versioned local observability, causal WRITE_UNCERTAIN diagnostics and no automatic replay.
- Explicit least-privilege launch grants and isolated operator configuration mode.
- Owner-approved Apache-2.0 project license; third-party terms remain applicable.
- Private reproducible package rehearsal, bundled audited runtime graph, offline installation and host metadata staging.
- A session opens only when endpoint discovery returns a supported `alexaApiUrl`. A failed discovery now fails the operation (`UPSTREAM_ERROR`, "Alexa service endpoints are unavailable", or the transport's rate-limit error) and the next operation discovers again, instead of keeping a session whose new-style alarm operations fail until the process restarts.

No public release or compatibility guarantee. Future versions use semantic versioning after the first public release; before V1, contract changes may intentionally break private development consumers. Document meaningful behavior/security changes and upgrade/recovery requirements here. No release automation is enabled by this document.
