# Alexa CLI and MCP

[![CI](https://github.com/fernando-s97/alexa-cli/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/fernando-s97/alexa-cli/actions/workflows/ci.yml?query=branch%3Amain)
[![License: Apache-2.0](https://img.shields.io/badge/license-Apache--2.0-blue.svg)](LICENSE)
[![OpenSSF Scorecard](https://api.scorecard.dev/projects/github.com/fernando-s97/alexa-cli/badge)](https://scorecard.dev/viewer/?uri=github.com/fernando-s97/alexa-cli)

Independent, unofficial local-first application for Amazon Alexa. This project is not affiliated with, endorsed by, or supported by Amazon. It uses unofficial endpoints and browser authentication, which may change or stop working; review applicable service terms and only use accounts and devices you are authorized to control. The project is pre-V1, private, and licensed under [Apache-2.0](LICENSE); public distribution remains pending the readiness and visibility review. No marketplace submission or public package is available. CLI and MCP stdio share configuration, authentication, authorization and the operation catalog. No cloud deployment or public proxy is required.

## Install

The reference runtime for development, CI and support is Node.js 22.23.5 (see `.nvmrc`). The package declares Node.js >=22.17.0 as an advisory compatibility floor, the lowest release validated by the complete suite and installed package on Linux, macOS and Windows; other versions are best effort and are not certified. Use a security-patched runtime. The project does not impose engine-strict. Consumer npm settings and dependencies may still restrict installation. For reproducible development, use the exact reference runtime. Clone the repository, then:

```sh
npm ci --ignore-scripts
npm run build
npm test
node bin/alexa-cli.js --help
```

Private artifact rehearsal: run `npm run package:verify` after installation. To retain the offline npm archive and host staging directories, set `ALEXA_PRIVATE_ARTIFACT_DIR` to a new absolute local directory. Verify the archive SHA-256 against its integrity metadata before installing it with `npm install --offline --ignore-scripts /absolute/path/to/archive.tgz` in an empty trusted consumer directory. See [private packaging and host status](docs/wp8-private-package.md). The archive is private; do not use public npm name resolution.

Use an absolute Node executable and absolute path to `bin/alexa-cli.js` for consumers. Examples below abbreviate the entry point as `alexa-cli`.

## Configuration and external credential store

Choose a compatible external credential store and provision absolute native executables for its read and write operations. The application does not implement a provider-specific backend, execute a shell, or store credential registration locally.

Example nonsecret configuration (replace both paths with actual executables on your OS):

```json
{
  "schemaVersion": 1,
  "amazon": { "region": "amazon.com.br", "language": "pt-BR" },
  "authentication": { "timeoutSeconds": 300 },
  "credentialStore": {
    "read": { "command": "/absolute/path/to/read", "args": [], "inheritEnv": [] },
    "write": { "command": "/absolute/path/to/write", "args": [], "inheritEnv": [] }
  }
}
```

Reader: exit 0 and emit registration JSON on stdout, or whitespace only for a missing record. Writer: receive registration JSON on stdin and acknowledge with exit 0. The application verifies a write by reading it back and authenticating. Arguments are literal nonsecret strings; explicitly allow only necessary environment variable names. Never place registration or backend tokens in configuration, arguments, tool results or logs. Backend authentication remains the consumer's responsibility.

Use the platform default configuration path, or explicitly select the same absolute path through `--config` or `ALEXA_CONFIG_PATH` for both adapters. Use a private directory and restrictive file permissions; unsafe files, links and ACLs are rejected. Setup never overwrites existing configuration.

POSIX example (input.json contains the complete nonsecret document):
```sh
alexa-cli config validate < input.json
ALEXA_PERMISSIONS=config:write alexa-cli setup < input.json
alexa-cli config status
```

PowerShell example:
```powershell
Get-Content -Raw input.json | alexa-cli config validate
$env:ALEXA_PERMISSIONS = 'config:write'
Get-Content -Raw input.json | alexa-cli setup
Remove-Item Env:ALEXA_PERMISSIONS
alexa-cli config status
```

To replace the configuration, launch a separate trusted configuration-only invocation with `ALEXA_PERMISSIONS=config:write`. Obtain its current revision from `config status` and pass it to `config update --expected-revision REVISION` with the complete replacement JSON on stdin. Conflicts require reading status again.

## Authentication

Run `ALEXA_PERMISSIONS=auth:login alexa-cli login` explicitly (POSIX; on PowerShell set the environment variable for the invocation and remove it afterward). Open the temporary loopback URL printed to stderr in a private browser; Amazon may require human interaction. For a remote consumer, arrange private access to the loopback endpoint outside this application. Never expose it publicly. Login prints only safe state after successful verification and persistence. Cancel with Ctrl-C before a write is dispatched; an uncertain dispatched write is reconciled, not blindly repeated.

Run `alexa-cli auth status` to inspect state and `ALEXA_PERMISSIONS=devices:read alexa-cli getDevices` for a read-only operation. Missing or expired credentials require explicit login. The runtime consults the external store at operation boundaries; MCP does not require a restart after login or rotation.

## MCP stdio

Configure the consumer with an absolute executable and entry point, for example:

```json
{
  "mcpServers": {
    "alexa": {
      "command": "/absolute/path/to/node",
      "args": ["/absolute/path/to/bin/alexa-cli.js", "--mcp", "--config", "/absolute/path/to/config.json"],
      "env": { "ALEXA_PERMISSIONS": "auth:login,auth:cancel,devices:read" }
    }
  }
}
```

On Windows use JSON-escaped absolute Windows paths. No secret belongs in this configuration. Discovery is stable before setup/authentication. Administrative tools remain discoverable: `setup`, `get_config_status`, `validate_config`, `configure`, `login`, `get_auth_status`, `cancel_login`. Invocation requires the applicable permission. Perform setup/update in a trusted configuration-only process, not in an untrusted agent host. MCP login returns an attempt ID and temporary URL; poll `get_auth_status` with `attemptId`, and cancel with `cancel_login` and the same ID. A normal Alexa operation fails safely before configuration and authentication are ready. Successful MCP calls return structured result; errors return JSON text with a code and recovery information.

## Operator-controlled permissions

The default permits only configuration inspection/validation and authentication status. All Alexa operations, login, cancellation and configuration mutation require explicit launch grants. Set `ALEXA_PERMISSIONS` to exact comma-separated permissions from the command reference; no wildcard, unknown names, duplicates or whitespace. Malformed grants deny all operations. The grant is fixed at launch, cannot be modified by tool calls and applies equally to CLI and MCP.

`config:write` must be the sole requested permission; this configuration-only launch permits configuration read/write but no authentication status, credential command or Alexa operation. Only use it from a trusted operator-controlled process: configuration contains executable paths and arguments, and a malicious configuration may execute code when a later operational process uses it. Never enable it in an untrusted agent host. Device Wi-Fi details (`devices:network-read`) and bulk smart-home deletion (`smart-home:delete-all`) have separate grants. Grant sensitive read, physical actions, routines, messages and deletion only when needed. Host approvals remain independent. Stable tool discovery is not authorization.

## Operations and exit codes

See [the command reference](docs/commands.md) and command help. Examples: `getDevices`, `sendSequenceCommand --serialOrName Kitchen --command speak --value hello`, `sendSequenceCommand --serialOrName Kitchen --command textCommand --value hello`. Use `str:20` when a string must not be coerced to a number. Avoid retrying a dispatched mutation when the outcome is uncertain.

| Exit code | Meaning |
| --- | --- |
| 0 | Success |
| 1 | Any other error, including configuration and invalid input |
| 2 | Authentication expired or invalid, or credentials missing |

JSON output is default; use `--output-format pretty` when needed. Help and diagnostics go to stderr; secrets are redacted or suppressed. No implicit browser login or credential refresh occurs on ordinary operations.

## Security and acceptance

Keep provider executables and their dependencies trusted. Application-side synchronization protects configuration and credential write reconciliation, not arbitrary external writers. Same-user code and administrators remain trusted. See [ADR 0002](docs/adr/0002-configuration-and-authentication.md), [WP1](docs/wp1-configuration-credentials.md), [WP2](docs/wp2-authentication-sessions.md) and [consumer acceptance](docs/wp5-consumer-acceptance.md). CI uses synthetic fixtures; a real Amazon account, external provider and consumer host require separate acceptance. No release or deployment is implied.


## Local diagnostics

Diagnostics are local-only and disabled by default. Set `ALEXA_DIAGNOSTICS=error|info|debug` in the process launch environment to enable safe structured events. `ALEXA_DIAGNOSTICS_FORMAT=json` (default) emits versioned newline-delimited JSON to stderr; `text` emits readable lines. Invalid levels disable observation; invalid formats use JSON. CLI result stdout and MCP JSON-RPC stdout remain separate. The application never exports telemetry, creates persistent log files, or uses provider logs. Host software may retain stderr; review host settings before sharing it.

Events contain opaque process/request/attempt/diagnostic IDs, canonical operation names, fixed stages, outcomes, bounded elapsed times and allowlisted reason codes. Info/debug include a low-cardinality per-process summary on orderly shutdown. Sink backpressure or failure drops observations rather than interrupting execution. Debug does not disclose more sensitive fields. Never share raw configuration, registration, command output or host logs without reviewing them.

For `WRITE_UNCERTAIN`, inspect the safe login diagnostic's stage, reason and cause (e.g. `post_write_readback`, `readback_unavailable`, `timeout`). Do not repeat a possibly dispatched write blindly. Use a read-only authentication status check and independently verify the external store. The current subprocess timeout is 15 seconds; it is unchanged pending evidence-based review. The diagnostic does not imply the write failed or succeeded. See [troubleshooting and safe support evidence](docs/troubleshooting.md), [privacy](PRIVACY.md) and [security reporting](SECURITY.md).
