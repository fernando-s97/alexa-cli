# WP10 — Source and host readiness

[Issue #26](https://github.com/fernando-s97/alexa-cli/issues/26) tracks exact candidate and main CI, artifact digests, outstanding host evidence and owner acceptance. The repository is public following the [owner decision and exposure audit in #41](https://github.com/fernando-s97/alexa-cli/issues/41). Distribution artifacts are rehearsed locally and in CI.

| Review area | Evidence and limits |
| --- | --- |
| Eligibility and rights | The [WP6 matrix](wp6-public-readiness-baseline.md) records sources, local versus hosted routes and third-party access requirements. The owner approved Apache-2.0 and accepted the residual unofficial-service and naming risks in #41. The [notice inventory](dependency-notices.md) records the metadata-only ISC case. Registry submission, marketplace approval and public package distribution are outside scope. |
| Operation safety | The [threat model and operation inventory](wp7-threat-model.md) classifies account, household, communication, physical and bulk effects. [#40](https://github.com/fernando-s97/alexa-cli/pull/40) covers permission-aware descriptions, conservative retry hints and bounded application input. MCP framing and SDK validation occur before the application boundary. |
| Diagnosis | The [troubleshooting guide](troubleshooting.md) covers safe correlation, uncertain writes and read-only recovery. The installed-package gate runs the credential-diagnostics suite against the installed executable. The [startup benchmark](startup-benchmark.md) records synthetic first/warm read timings with debug enabled and disabled. |
| Runtime and recovery | [#39](https://github.com/fernando-s97/alexa-cli/pull/39) records Windows failure at 22.13.0 and full minimum-runtime acceptance at 22.17.0. The current CI reference is the minimum in `.nvmrc`. Rollback replaces exact private revisions and preserves synthetic configuration; both packages identify as 0.1.0. |
| Host coverage | The [host matrix](wp8-private-package.md) identifies the package and launch route per host. The [MCPB rehearsal](wp8-mcpb-rehearsal.md) validates the archive. SDK discovery, default denial, local host CLI checks, desktop UI installation and live account operation are separate evidence. See #26 for the final candidate results. |
| Live consumer | [#17](https://github.com/fernando-s97/alexa-cli/issues/17) records the owner's live acceptance via CLI and MCP. The sign-off does not identify a host version or artifact digest. Attribute it to that baseline. |

## Historical working checklist

The table and proposed settings below predate the owner-approved public transition in #41.

## Evidence and residual gates

| Area | Evidence | Remaining gate |
| --- | --- | --- |
| Runtime | PR #28, exact Node 22.23.5 Linux/macOS/Windows; PR #39 advisory floor 22.17.0 complete suite and installed package on Linux/macOS/Windows (22.13.0 failed on Windows) | Verify the final main CI run, including installed-package checks on all three platforms. |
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
