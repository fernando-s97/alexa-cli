# Alexa CLI and MCP

[![CI](https://github.com/fernando-s97/alexa-cli/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/fernando-s97/alexa-cli/actions/workflows/ci.yml?query=branch%3Amain)
[![License: Apache-2.0](https://img.shields.io/badge/license-Apache--2.0-blue.svg)](LICENSE)
[![OpenSSF Scorecard](https://api.scorecard.dev/projects/github.com/fernando-s97/alexa-cli/badge)](https://scorecard.dev/viewer/?uri=github.com/fernando-s97/alexa-cli)

Control Amazon Alexa from a terminal or an MCP client. Both use the same configuration, sign-in, and command catalog. The application runs locally; it does not need a cloud deployment or public proxy.

This is an independent, unofficial project. Amazon does not endorse or support it. It uses unofficial interfaces that can change without notice. Review applicable service terms and use only accounts and devices you are authorized to control.

## Quick start

### 1. Build from source

Use a maintained Node.js version at or above the minimum in [`.nvmrc`](.nvmrc). CI tests that minimum on Linux, macOS, and Windows. No public package or marketplace listing is available. The npm package called `alexa-cli` belongs to an unrelated project.

```sh
git clone https://github.com/fernando-s97/alexa-cli.git
cd alexa-cli
```

```sh
npm ci
npm run build
```

```sh
node bin/alexa-cli.js --help
```

The build does not add an `alexa-cli` command to your PATH, so the examples in this README run `node bin/alexa-cli.js` from the checkout directory. Other documentation writes `alexa-cli` for the same command. Use absolute executable and entry-point paths when configuring a client.

### 2. Configure Alexa and credential storage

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

Reader: exit 0 and emit registration JSON on stdout, or whitespace only for a missing record. Writer: receive registration JSON on stdin and acknowledge with exit 0. The application verifies a write by reading it back and authenticating. Arguments are literal nonsecret strings; explicitly allow only necessary environment variable names. Never place registration or backend tokens in configuration, arguments, tool results or logs. Backend authentication remains the consumer's responsibility. See the [credential command contract](docs/troubleshooting.md#credential-command-contract).

Use the platform default configuration path, or explicitly select the same absolute path through `--config` or `ALEXA_CONFIG_PATH` for both adapters. Use a private directory and restrictive file permissions; unsafe files, links and ACLs are rejected. Setup never overwrites existing configuration.

POSIX example (input.json contains the complete nonsecret document):
```sh
node bin/alexa-cli.js config validate < input.json
ALEXA_PERMISSIONS=config:write node bin/alexa-cli.js setup < input.json
node bin/alexa-cli.js config status
```

PowerShell example:
```powershell
Get-Content -Raw input.json | node bin/alexa-cli.js config validate
$env:ALEXA_PERMISSIONS = 'config:write'
Get-Content -Raw input.json | node bin/alexa-cli.js setup
Remove-Item Env:ALEXA_PERMISSIONS
node bin/alexa-cli.js config status
```

### 3. Sign in and list your devices

On macOS or Linux:

```sh
ALEXA_PERMISSIONS=auth:login node bin/alexa-cli.js login
ALEXA_PERMISSIONS=devices:read node bin/alexa-cli.js getDevices
```

In PowerShell:

```powershell
$env:ALEXA_PERMISSIONS = 'auth:login'
node bin/alexa-cli.js login
$env:ALEXA_PERMISSIONS = 'devices:read'
node bin/alexa-cli.js getDevices
Remove-Item Env:ALEXA_PERMISSIONS
```

Open the temporary URL printed to stderr in a private browser. Amazon may require you to sign in manually. For a remote consumer, arrange private access to the loopback endpoint outside this application. Never expose it publicly.

The first login needs no existing credential and no separate status check. Each configured store holds one registration. A successful explicit login replaces the previous registration rather than adding another account. CLI and MCP read the registration at operation boundaries, so MCP does not need a restart after login or rotation. No ordering of concurrent login attempts is guaranteed.

If credentials are missing or expired, run `login` explicitly. If the store cannot be read, fix the configured reader rather than signing in again. If login reports `LOGIN_RESULT_INVALID`, the browser returned an unusable result and nothing was saved; start login again. If its recovery is `restart`, the browser proxy did not close: a CLI process ends on its own, but restart an MCP server before its next login. `node bin/alexa-cli.js auth status` is available for diagnosis; it is not part of the normal login flow.

**Optional:** use `login --device-name "Office Mac"` with the login grant, or pass `{"deviceName":"Office Mac"}` to MCP `login`. The name applies to new registrations only. It must be 1–64 characters with no control characters. Without a label, Alexa CLI uses the short hostname of the machine running the process or falls back to `alexa-cli`. To avoid sharing a hostname, pass a generic label. Amazon controls how the name appears in the account.

Cancel CLI login with Ctrl-C before a write is dispatched. If the result of a dispatched write is unknown, inspect it rather than repeating it.

## Connect an MCP client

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

On Windows use JSON-escaped absolute Windows paths. No secret belongs in this configuration. Discovery is stable before setup/authentication. Administrative tools remain discoverable: `setup`, `get_config_status`, `validate_config`, `configure`, `login`, `get_auth_status`, `cancel_login`. Invocation requires the applicable permission. Perform setup/update in a trusted configuration-only process, not in an untrusted agent host. MCP login returns an attempt ID and temporary URL; poll `get_auth_status` with `attemptId`, and cancel with `cancel_login` and the same ID. A failed attempt reports its code, recovery and safe diagnostic in that status. Once an attempt reaches the credential write, its recovery is a status check whatever the code. Otherwise, if its browser proxy did not close, recovery is `restart`: the server refuses login until it restarts. A normal Alexa operation fails safely before configuration and authentication are ready. Successful MCP calls return structured result; errors return JSON text with a code and recovery information.

## Command reference

| Task | Command |
| --- | --- |
| Sign in | `node bin/alexa-cli.js login` |
| Inspect authentication state | `node bin/alexa-cli.js auth status` |
| List devices | `node bin/alexa-cli.js getDevices` |
| Make an Echo speak | `node bin/alexa-cli.js sendSequenceCommand --serialOrName Kitchen --command speak --value hello` |
| Send a text command to Alexa | `node bin/alexa-cli.js sendSequenceCommand --serialOrName Kitchen --command textCommand --value hello` |

Launch with the applicable [permission](#operator-controlled-permissions). See the full [command and permission reference](docs/commands.md) or command help. Use `str:20` when a value must remain a string instead of a number.

### Output and exit codes

Results use JSON by default. Use `--output-format pretty` for a human-readable display. Help and diagnostics go to stderr, separate from CLI results and MCP protocol messages.

| Exit code | Meaning |
| --- | --- |
| 0 | Success |
| 1 | Any other error, including invalid input, configuration errors, or unreadable or invalid stored credentials |
| 2 | Authentication expired or invalid upstream, or no stored credential |

Ordinary operations do not start browser login or refresh credentials implicitly.

## Operator-controlled permissions

The default permits only configuration inspection/validation and authentication status. All Alexa operations, login, cancellation and configuration mutation require explicit launch grants. Set `ALEXA_PERMISSIONS` to exact comma-separated permissions from the command reference; no wildcard, unknown names, duplicates or whitespace. Malformed grants deny all operations. The grant is fixed at launch, cannot be modified by tool calls and applies equally to CLI and MCP.

`config:write` must be the sole requested permission; this configuration-only launch permits configuration read/write but no authentication status, credential command or Alexa operation. Only use it from a trusted operator-controlled process: configuration contains executable paths and arguments, and a malicious configuration may execute code when a later operational process uses it. Never enable it in an untrusted agent host. Device Wi-Fi details (`devices:network-read`) and bulk smart-home deletion (`smart-home:delete-all`) have separate grants. Grant sensitive read, physical actions, routines, messages and deletion only when needed. Host approvals remain independent. Stable tool discovery is not authorization.

To replace the configuration, launch a separate trusted configuration-only invocation with `ALEXA_PERMISSIONS=config:write`. Obtain its current revision from `config status` and pass it to `config update --expected-revision REVISION` with the complete replacement JSON on stdin. Conflicts require reading status again.

## Troubleshooting

Diagnostics are local-only and disabled by default. Set `ALEXA_DIAGNOSTICS=error|info|debug` in the process launch environment to enable safe structured events. `ALEXA_DIAGNOSTICS_FORMAT=json` (default) emits versioned newline-delimited JSON to stderr; `text` emits readable lines. Invalid levels disable observation; invalid formats use JSON. CLI result stdout and MCP JSON-RPC stdout remain separate. The application never exports telemetry, creates persistent log files, or uses provider logs. Host software may retain stderr; review host settings before sharing it.

Events contain opaque process/request/attempt/diagnostic IDs, canonical operation names, fixed stages, outcomes, bounded elapsed times and allowlisted reason codes. Info/debug include a low-cardinality per-process summary on orderly shutdown. Sink backpressure or failure drops observations rather than interrupting execution. Debug does not disclose more sensitive fields. Never share raw configuration, registration, command output or host logs without reviewing them.

For `WRITE_UNCERTAIN`, inspect the safe login diagnostic's stage, reason and cause (e.g. `post_write_readback`, `readback_unavailable`, `timeout`). Do not repeat a possibly dispatched write blindly. Use a read-only authentication status check and independently verify the external store. The current subprocess timeout is 15 seconds; it is unchanged pending evidence-based review. The diagnostic does not imply the write failed or succeeded. See [troubleshooting and safe support evidence](docs/troubleshooting.md), [privacy](PRIVACY.md) and [security reporting](SECURITY.md).

## Security and acceptance

Keep provider executables and their dependencies trusted. Application-side synchronization protects configuration and credential write reconciliation, not arbitrary external writers. Same-user code and administrators remain trusted. See [ADR 0002](docs/adr/0002-configuration-and-authentication.md), [WP1](docs/wp1-configuration-credentials.md), [WP2](docs/wp2-authentication-sessions.md) and [consumer acceptance](docs/wp5-consumer-acceptance.md). CI uses synthetic fixtures; a real Amazon account, external provider and consumer host require separate acceptance. No release or deployment is implied.
