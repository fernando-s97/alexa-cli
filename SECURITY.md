# Security policy

This is an independent, unofficial pre-V1 integration. The only reference runtime is the exact version in .nvmrc; other versions are best effort. There is no released supported version, guaranteed maintenance window or security-response SLA yet.

Report suspected vulnerabilities privately to the repository maintainer through GitHub private vulnerability reporting if enabled, or through a private maintainer-approved channel. Do not post exploit payloads, raw credentials, registration, account identifiers, device information, provider logs or private configuration in issues, PRs or Actions. If a private reporting channel is not available, contact the maintainer privately before providing details. Do not assume private vulnerability reporting is enabled.

Include the exact commit, platform/architecture, Node/npm version, safe operation/error codes and minimal synthetic reproduction. If a credential might be exposed, stop the affected process and revoke or rotate it with the account/backend owner; do not submit the credential. Do not test on another person's account or physical devices. Never conduct live destructive acceptance.

The local operator must trust the OS account, host client, Node runtime, configured executable(s) and their dependencies. The application has no privilege isolation from other same-user programs. Configuration-only mode is equivalent to permission to choose executable code for a later operational process. Do not grant it to an untrusted agent. The app does not claim protection against a compromised host, external backend, arbitrary child descendants or upstream service. See [threat model](docs/wp7-threat-model.md) and [privacy](PRIVACY.md).
