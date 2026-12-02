# Alexa CLI and MCP

Local-first V1 application for Amazon Alexa. CLI and MCP stdio share configuration, authentication, authorization and the operation catalog. No cloud deployment or public proxy is required.

## Install

The reference runtime for development, CI and support is Node.js 22.23.5 (see `.nvmrc`). The package declares Node.js >=22.13.0 as an advisory compatibility floor; other versions are best effort and are not certified. Use a security-patched runtime. The project does not impose engine-strict. Consumer npm settings and dependencies may still restrict installation. For reproducible development, use the exact reference runtime. Clone the repository, then:

```sh
npm ci --ignore-scripts
npm run build
npm test
node bin/alexa-cli.js --help
```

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
alexa-cli setup < input.json
alexa-cli config status
```

PowerShell example:
```powershell
Get-Content -Raw input.json | alexa-cli config validate
Get-Content -Raw input.json | alexa-cli setup
alexa-cli config status
```

To replace the configuration, obtain its current revision from `config status` and pass it to `config update --expected-revision REVISION` with the complete replacement JSON on stdin. Conflicts require reading status again.

## Authentication

Run `alexa-cli login` explicitly. Open the temporary loopback URL printed to stderr in a private browser; Amazon may require human interaction. For a remote consumer, arrange private access to the loopback endpoint outside this application. Never expose it publicly. Login prints only safe state after successful verification and persistence. Cancel with Ctrl-C before a write is dispatched; an uncertain dispatched write is reconciled, not blindly repeated.

Run `alexa-cli auth status` to inspect state and `alexa-cli getDevices` for a read-only operation. Missing or expired credentials require explicit login. The runtime consults the external store at operation boundaries; MCP does not require a restart after login or rotation.

## MCP stdio

Configure the consumer with an absolute executable and entry point, for example:

```json
{
  "mcpServers": {
    "alexa": {
      "command": "/absolute/path/to/node",
      "args": ["/absolute/path/to/bin/alexa-cli.js", "--mcp", "--config", "/absolute/path/to/config.json"]
    }
  }
}
```

On Windows use JSON-escaped absolute Windows paths. No secret belongs in this configuration. Discovery is stable before setup/authentication. Administrative tools: `setup`, `get_config_status`, `validate_config`, `configure`, `login`, `get_auth_status`, `cancel_login`. MCP login returns an attempt ID and temporary URL; poll `get_auth_status` with `attemptId`, and cancel with `cancel_login` and the same ID. A normal Alexa operation fails safely before configuration and authentication are ready. Successful MCP calls return structured result; errors return JSON text with a code and recovery information.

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
