# First-release provenance

Use this checklist only after the maintainer approves the release tag, exact source commit and list of assets. It does not authorize a release or registry publication.

1. Build the approved assets from the approved commit using the pinned toolchain and the same platform as the [packaging rehearsal](wp8-mcpb-rehearsal.md). The tag must name that same commit. Compare the SHA-256 of each artifact with the corresponding GitHub attestation. Stop if an attestation is missing or a digest differs.
2. For each approved artifact, use a current GitHub CLI with attestation support to download the matching [attestation bundle](https://cli.github.com/manual/gh_attestation_download) and verify the artifact's bytes against it:

   ```sh
   gh attestation download "$asset" --repo fernando-s97/alexa-cli
   gh attestation verify "$asset" \
     --repo fernando-s97/alexa-cli \
     --signer-workflow fernando-s97/alexa-cli/.github/workflows/private-mcpb.yml \
     --source-ref refs/heads/main --source-digest "$approved_sha" \
     --deny-self-hosted-runners --bundle "$bundle"
   ```

   Set `asset` to the approved local archive, `approved_sha` to the approved full source commit, and `bundle` to the downloaded JSON Lines file. Use `refs/heads/main` because the existing workflow attests a build from that branch, not from the tag. Stop if any verification fails.
3. Stage each approved artifact and its verified bundle for the release review. Name the bundle `<artifact>.intoto.jsonl` without changing its contents. OpenSSF Scorecard checks release assets; an attestation stored only in the GitHub registry is not equivalent to a bundle attached to the release. The Scorecard result does not replace the cryptographic verification above.
