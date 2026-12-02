# Private MCPB archive rehearsal

Use the official @anthropic-ai/mcpb 2.1.2 tool (https://www.npmjs.com/package/@anthropic-ai/mcpb) in an isolated packaging-only workspace. The preflight resolves an isolated graph, checks public registry sources, disables scripts, runs npm audit and signature checks before executing the CLI, and logs only integrity metadata. The preflight is not a permanent reproducibility gate until the exact tool graph is committed and reviewed. The runtime package graph is unchanged.

The official CLI validates manifest.json, packs an unsigned local .mcpb, and inspects it. Independent ZIP validation rejects traversal/duplicate/symlink entries and oversized expansion, compares the extracted tree against the staged runtime, and launches the extracted executable through the actual SDK over stdio. This is not real Claude Desktop installation or certification. No signing key, account access, release, publication or upload. The archive is generated in the private CI runner and removed.

Sources: https://github.com/modelcontextprotocol/mcpb/blob/main/CLI.md and https://github.com/modelcontextprotocol/mcpb/blob/main/MANIFEST.md (reviewed 2026-12-02).
