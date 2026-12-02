# WP8 private package rehearsal

No public artifact, npm publish, registry registration, release or visibility change. The repository and generated package remain private.

Run `npm ci --ignore-scripts` then `npm run package:verify` at the reference Node version. The script compiles in a fresh temporary directory, stages only runtime JavaScript, bin, command reference and generated third-party inventory, and installs the locked production graph from the existing npm cache without lifecycle scripts. The package bundles direct runtime dependencies and their resolved runtime tree, rather than relying on root-only npm overrides to apply in a downstream consumer. It validates the physical runtime graph against the committed lock, then verifies the clean installed graph matches the staged one. This deliberately does not publish or depend on ownership of a public npm name.

Two pack runs on the same staged tree must have identical SHA-256 and npm integrity; dry-run file inventory must satisfy an allowlist. Offline install into an empty consumer directory with an empty npm cache, executable shim, help/version, default-denied operation, missing config status, real stdio protocol discovery and denial, and uninstall are required. The package is generated and removed in the isolated CI job. Only sanitized digest, size, runtime/platform and aggregate inventory evidence is logged. Cross-platform archive hashes may differ; repeated pack in one environment is the required reproducibility check.

The generated notices file inventories declared licenses and copies original license/notice file contents from each exact installed runtime package. Missing files are listed in sanitized CI evidence; this does not establish legal permission or satisfy every redistribution obligation. The project license was approved as Apache-2.0 on 2026-12-02; the exact text and original available third-party notices are included in the packaged artifact. Package identity and missing dependency notices remain separate public-readiness checks. No test-only preload, source tree, internal issue/audit documentation or credential data is deliberately included at the package root.

Future host bundles must use the same audited package tree and single version source, validate host-specific manifests and distinguish schema/stdio tests from actual installation and use in the named host. Do not submit to marketplaces or create registry credentials.


## Host staging and validation (2026-12-02)

The private artifact rehearsal generates host-specific directories from the same installed dependency tree. The application version and advisory runtime floor come from package.json, never from independent handwritten versions. Each launch is exercised using the actual SDK over stdio with locally resolved host variables; this is protocol-level rehearsal, not real host execution.

| Surface | Generated route | Source / limitation |
| --- | --- | --- |
| OpenAI Codex / ChatGPT desktop-local | root plugin.json + mcp.json, Agent Plugins 1.0.0, local stdio | [Portable packaging](https://developers.openai.com/plugins/build/plugins), [desktop-only eligibility](https://developers.openai.com/plugins/deploy/desktop-only). No partner allowlisting claimed; cloud execution unsupported. |
| Claude Code / supported Cowork desktop | .claude-plugin/plugin.json and .mcp.json, CLAUDE_PLUGIN_ROOT and nonsecret user-config permission setting | [Manifest reference](https://code.claude.com/docs/en/plugins/manifest-reference). Actual CLI validation and desktop/Cowork install not executed here. |
| Claude Desktop | MCPB 0.3 manifest and staged runtime folder | [Manifest](https://github.com/modelcontextprotocol/mcpb/blob/main/MANIFEST.md), [MCPB CLI](https://github.com/modelcontextprotocol/mcpb/blob/main/CLI.md). Bundle archive and real desktop installation remain separate gates. |
| Antigravity App/IDE/CLI | root plugin.json and mcp_config.json, PLUGIN_ROOT local launch | [Authoring](https://antigravity.google/docs/build-plugins/). Real host install and individual surface execution not tested. |
| Cursor editor/CLI | manual mcp.json configuration | [Official MCP docs](https://cursor.com/docs/mcp). Full marketplace plugin manifest requirements not independently confirmed; do not invent a compatibility claim. |
| VS Code | manual MCP configuration | [VS Code MCP docs](https://code.visualstudio.com/docs/agent-customization/mcp-servers). Real host not tested. |
| MCP Registry | server.json custom installation metadata | [Registry metadata](https://github.com/modelcontextprotocol/registry/blob/main/docs/reference/server-json/generic-server-json.md). No public package identifier, download location, namespace ownership or publication claimed. |

OpenAI, Antigravity and Registry JSON schemas are retrieved from official versioned URLs only for the explicit schema-validation step; evidence includes the exact SHA-256 of each response. No external schema references are fetched. The offline package rehearsal itself has no network-dependent host validation. No host-specific runtime fallback, account credential or config-write grant is shipped. Operators must supply a trusted Node executable and provision the same private external store/configuration independently; packaged servers default to no Alexa capabilities. Do not put credentials in host configuration or plugin folders. For manual templates replace both absolute path placeholders and select the minimal explicit permissions before loading them.

To retain the private npm archive, integrity metadata and generated host staging directories locally, set ALEXA_PRIVATE_ARTIFACT_DIR to a new absolute directory when invoking npm run package:verify. Do not place it in a public/shared folder or commit it. Without the explicit variable all rehearsal files are removed. No upload, install into an actual host or publication is performed.

Installed diagnostic regression invokes the packaged executable, with test-only Amazon/provider fixtures outside the archive. It tests committed write plus readback timeout/nonzero exit, matching readback after uncertain writer, independent CLI/MCP and no automatic replay. It is not proof of Amazon or host compatibility.
