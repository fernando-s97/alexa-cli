# WP10 — Readiness review in progress (2026-12-02)

This is a working evidence index, not a release clearance. Issue #26 remains authoritative. No marketplace submission, public artifact, registry publication, deployment or repository visibility change.

## Evidence and residual gates

| Area | Evidence | Remaining gate |
| --- | --- | --- |
| Runtime | PR #28, exact Node 22.23.5 Linux/macOS/Windows; PR #39 advisory floor 22.17.0 complete suite and installed package on Linux/macOS/Windows (22.13.0 failed on Windows) | Repeat final installed artifact/minimum matrix on the final candidate; verify main CI. |
| Security | PR #27 BetterLeaks; PR #31 least privilege, config-only mode and operation inventory | Final upstream semantics/output review, complete metadata/attachment/log/rights audit and final scan. |
| Observability | PRs #29/#30/#32 typed causes, local sink and executable regression; #33 installed regression | Final review of all categories, overhead evidence and support process. |
| Packaging | PR #33 clean offline package, exact runtime graph, repeated pack and uninstall; actual stdio on staged host folders | Official MCPB archive validation, named host acceptance, complete third-party notices, upgrade/rollback and final artifact hashes. |
| Host eligibility | WP6 matrix; OpenAI/Antigravity/registry schema validation; manual local MCP routes | Actual host versions/UI/permission behavior and Cursor plugin specification remain unverified; no partner/marketplace approval. |
| Open-source assets | Proposed README, CONTRIBUTING, SECURITY, PRIVACY, CHANGELOG and templates | Owner selected Apache-2.0 on 2026-12-02; actual third-party license texts and rights/trademark assessment; enable private reporting only by owner. |

## Owner gates (not pre-approved)

- Project license approved by owner: Apache-2.0 (2026-12-02). Confirm contributor ownership/rights and third-party redistribution obligations separately. Neither Apache-2.0 nor MIT grants permission to use Amazon services or trademarks.
- Confirm treatment of personal contributor metadata and any private attachments/logs discovered by final audit; no history rewrite or secret rotation without specific authorization.
- Approve residual real-host/eligibility limitations only after evidence is assembled. Public visibility requires a separate explicit decision; this document does not request immediate publication.

## Proposed repository settings

Keep private during all rehearsals. Require PR review and exact CI/BetterLeaks on main when supported by repository settings; restrict Actions permissions, prevent force pushes and secret disclosure, review collaborators and private vulnerability reporting. Do not enable release/publish workflows or external distribution. No settings were changed by this review.

## Handoff criteria

Final exact candidate tree, all applicable CI and installed tests, final history/metadata exposure audit, license/notice clearance, documented host restrictions, safe diagnostics, performance evidence, owner acceptance and explicit visibility decision. Close #26 only when its full definition of done is met or owner-approved exceptions are documented there.
