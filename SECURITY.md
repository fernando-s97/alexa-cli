# Security policy

This is an independent, unofficial pre-V1 integration. The only reference runtime is the exact version in .nvmrc; other versions are best effort. There is no released supported version, guaranteed maintenance window or security-response SLA yet.

Use [Report a vulnerability](https://github.com/fernando-s97/alexa-cli/security/advisories/new) to submit suspected vulnerabilities privately to the maintainer through GitHub. Do not post exploit payloads, raw credentials, registration, account identifiers, device information, provider logs or private configuration in issues, PRs or Actions. If a private reporting channel is not available, contact the maintainer privately before providing details.

Include the exact commit, platform/architecture, Node/npm version, safe operation/error codes and minimal synthetic reproduction. If a credential might be exposed, stop the affected process and revoke or rotate it with the account/backend owner; do not submit the credential. Do not test on another person's account or physical devices. Never conduct live destructive acceptance.

The local operator must trust the OS account, host client, Node runtime, configured executable(s) and their dependencies. The application has no privilege isolation from other same-user programs. Configuration-only mode can edit application settings but not choose executable code. Only the private, locally provisioned file can supply credential command paths, arguments, and inherited environment names. The app does not claim protection against a compromised host, external backend, arbitrary child descendants or upstream service. See [threat model](docs/wp7-threat-model.md) and [privacy](PRIVACY.md).
