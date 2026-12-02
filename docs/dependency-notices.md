# Exact runtime dependency notice review

Evidence: [private notice inspection 46821454460](https://github.com/fernando-s97/alexa-cli/actions/runs/46821454460), locked production graph, 2026-12-02.

| Package | Finding | Treatment |
| --- | --- | --- |
| bufferhelper 0.2.1 | MIT_License exists, previous discovery regex missed it | Include original MIT_License in notice inventory. |
| cookie-signature 1.0.7 | Full MIT grant and copyright in Readme.md | Include original README with pinned SHA-256. |
| isarray 1.0.0 | Full MIT grant and copyright in README.md | Include original README with pinned SHA-256. |
| https 1.0.0 | ISC declaration, only package.json in tarball, no software implementation or copyright/license text | Retain exact original metadata in notice file, assert metadata-only structure, record residual legal review. Node resolves the built-in HTTPS module. Do not fabricate attribution or claim a full ISC text was supplied. Both Alexa upstream packages declare this dependency. |

The project is Apache-2.0 by owner decision. Third-party license terms remain intact. This corrects discovery for three packages and identifies the precise residual metadata-only exception. The package must fail if a new runtime entry lacks reviewed license material. CI compares installed and staged inventory and includes original notice text. This is technical notice preservation, not legal clearance.

The temporary evidence workflow is removed before merging.
