# Alexa CLI

A local, credential-provider-agnostic TypeScript application for managing Alexa devices, media, smart home resources, routines, notifications, lists, and communications. It exposes the same application operations through a command-line interface for people and scripts and a Model Context Protocol (MCP) server for AI agents.

> **Important:** The application runs locally, but Alexa operations communicate with Amazon services through the unofficial [alexa-remote2](https://github.com/Apollon77/alexa-remote) integration. It is not an offline Alexa implementation or an official Amazon product. Upstream changes may affect behavior.

## Contents

- [Requirements and installation](#requirements-and-installation)
- [Authentication and credential provisioning](#authentication-and-credential-provisioning)
- [CLI usage](#cli-usage)
- [Automation and output contracts](#automation-and-output-contracts)
- [MCP integration](#mcp-integration)
- [Authorization and capabilities](#authorization-and-capabilities)
- [Configuration reference](#configuration-reference)
- [Security and privacy](#security-and-privacy)
- [Architecture and development](#architecture-and-development)
- [Testing and supply chain](#testing-and-supply-chain)
- [Migration and troubleshooting](#migration-and-troubleshooting)

## Requirements and installation

- Node.js **24.22.3 (LTS)**, the single supported runtime for local development and CI on Linux, macOS and Windows. The exact version is pinned in `.nvmrc` and package engines; npm rejects incompatible runtimes. With nvm, use `nvm install` and `nvm use` from the repository root.
- npm and Git for installation from this private source repository.
- An Amazon account with Alexa resources and a means of provisioning registration data.

```sh
npm ci --ignore-scripts
npm run build
npm link
alexa-cli --help
alexa-cli --version
```

The npm lockfile pins the dependency tree; lifecycle scripts are disabled. Run commands from the repository root during development. The executable can also be invoked as `node bin/alexa-cli.js` after building.

## Authentication and credential provisioning

Authentication to Amazon and authorization to execute local operations are separate concerns. The application accepts registration JSON through the **ALEXA_REGISTRATION** environment variable. The consumer owns credential storage, retrieval, provisioning, rotation, and revocation. Any external secret store or operating-system mechanism may supply this variable. The application has no credential-manager dependency, never writes registration to disk, and does not refresh registration automatically. The upstream library can obtain short-lived bearer access tokens when required by Alexa APIs using the supplied registration.

### First-time login

The explicit `alexa-cli login` command starts a local browser authentication proxy bound to `127.0.0.1`. Open the URL printed on stderr and complete Amazon sign-in, including any MFA that Amazon requires. A successful login exports the registration JSON to stdout; the application refuses to export it directly to a terminal.

**Select a protected credential consumer before launching login.** Route stdout directly to that consumer, which must accept registration through a protected input channel and persist it securely. No universal credential-store command is supplied because this depends on your environment. Do not use shell command substitution to pass the registration as a command-line argument. Do not run login when stdout is captured in logs or a shared terminal recording.

A script may explicitly initiate the login flow and consume its protected output. Amazon sign-in may require human interaction; this is not a promise of unattended login. Ordinary CLI commands and MCP calls never start the login flow or refresh credentials automatically. A non-terminal output destination is necessary, but not sufficient, to keep exported credentials confidential.

### Provision registration for each environment

| Environment | Provisioning owner |
| --- | --- |
| macOS / Windows | Your chosen OS credential mechanism, secret store, or trusted launcher |
| Linux | Your chosen secret service, service manager, or trusted launcher |
| CI / containers | The platform's secret injection mechanism |
| MCP | The MCP host or launcher |

Configure the chosen mechanism to inject the complete JSON document into the process environment as `ALEXA_REGISTRATION`. Do not paste actual secrets into the command history, command-line arguments, project configuration, source control, or examples. Environment variables are an input contract, not a secure vault: processes with sufficient local privileges may read them.

Once the environment is provisioned:

```sh
alexa-cli getDevices
alexa-cli checkAuthentication
```

When authentication expires, repeat the explicit login and update your external credential storage. The normal command exits with code 2 when Amazon rejects registration.

## CLI usage

```sh
alexa-cli --help
alexa-cli getDevices --help
alexa-cli getDevices
alexa-cli sendSequenceCommand --serialOrName "Kitchen" --command speak --value "Hello"
alexa-cli sendSequenceCommand --serialOrName "Kitchen" --command textCommand --value "what time is it"
alexa-cli setDoNotDisturb --serialOrName "Kitchen" --enabled true
alexa-cli sendCommand --serialOrName "Kitchen" --command volume --value 20
alexa-cli getListsV2
alexa-cli getAutomationRoutines --limit 20
alexa-cli executeAutomationRoutine --serialOrName "Kitchen" --routine "Good night"
```

The examples require externally provisioned registration and resources matching the names in the examples. Commands that speak, run routines, or control devices can have real-world effects; use a fixture or an appropriate test device when validating changes.

Help is generated by Commander from the operation catalog. See the [complete command reference](docs/commands.md) for the current names, permissions, and argument types. Existing flat command names remain supported.

### Argument decoding

- Accept `--name value` and `--name=value`.
- Text remains text. Numeric and boolean arguments are validated; booleans use `true` or `false`.
- JSON arguments accept objects or arrays. JSON-or-text arguments accept literal text, objects, or arrays.
- Value arguments interpret `20`, `true`, `false`, and `null` as typed values. Use `str:20`, `str:true`, or `str:null` to force literal strings.
- Quote arguments according to your shell. Use `--name=value` when a literal value begins with a long-option prefix.
- Unknown options, missing required arguments, and invalid typed input fail before Alexa session initialization.

## Automation and output contracts

JSON on stdout is the default for every ordinary operation, including interactive terminals. Diagnostics and help go to stderr. `--json` makes the default explicit. Use `--output-format pretty` for indented JSON intended for a person; do not confuse this with the existing `--format` argument used by some Alexa operations.

```sh
alexa-cli getDevices --json
alexa-cli getDevices --output-format pretty
```

Exit codes:

| Code | Meaning |
| --- | --- |
| 0 | Success |
| 2 | Authentication expired or invalid |
| 1 | Any other error |

Missing or malformed registration retains the legacy code 1. Branch on exit codes rather than error prose. Do not parse pretty output as newline-delimited JSON. Normal operations never prompt, launch a browser, or refresh registration. A session initialization and each operation have separate 30-second wait limits. The pinned library's 503/throttling retry branch is disabled at the integration boundary. A timeout does not prove the remote request was canceled; the effect may be unknown. Do not automatically retry non-idempotent operations.

## MCP integration

Run a local stdio server with `alexa-cli --mcp` (or `alexa-cli mcp`). It does not open an MCP network listener. Configure your host to provision `ALEXA_REGISTRATION` into the process environment, outside the tool input or model context.

Illustrative host configuration (syntax and environment injection depend on the host):

```json
{
  "mcpServers": {
    "alexa": {
      "command": "alexa-cli",
      "args": ["--mcp"]
    }
  }
}
```

No login tool is exposed. The MCP server registers all application operations allowed by the default policy, with canonical input schemas, descriptions, output schemas, and conservative effect annotations. Legacy JSON text content is preserved. Successful calls also return an object in structuredContent with a single `result` property containing the corresponding JSON value. Execution errors use MCP tool error semantics and additive structured error codes; SDK-level validation errors remain protocol-defined. Only protocol messages belong on stdout; diagnostics are routed to stderr.

The server lazily creates and reuses a session; authentication rejection invalidates the cached session. Restart the server after a new login, with the new registration supplied by your host. A session is never refreshed automatically.

## Authorization and capabilities

The default policy grants all explicitly declared permissions equally to humans, scripts, and MCP agents. Each operation declares authentication requirements, exposure, capability, input/output schema, and effect annotations in the same catalog. Unclassified or unknown operations are not allowed. Trusted embedding code may inject a narrower authorization policy; the normal executable does not provide a privilege-changing flag. The checks are applied at invocation, before establishing a session.

| Capability | Human CLI | Script CLI | MCP |
| --- | --- | --- | --- |
| Devices, media, smart home, routines | Allow | Allow | Allow |
| Notifications, alarms, lists | Allow | Allow | Allow |
| Account, history, communications | Allow | Allow | Allow |
| Destructive operations | Allow | Allow | Allow |
| Check authentication | Allow | Allow | Allow |
| Explicit registration bootstrap | Allow | Initiate only; interaction may be needed | Not applicable |
| Internal credential/raw HTTP/session methods | Not exposed | Not exposed | Not exposed |

MCP annotations communicate potential effects; they are not permission checks. Hosts may apply their own approval mechanisms. The default policy is intentionally full-access: do not expose the server to untrusted agents or launchers. A same-user process with unrestricted shell, filesystem, and credential access may bypass in-process restrictions. Strong isolation requires OS accounts, sandboxing, or restricted external credential provisioning. See [architecture and security design](docs/architecture.md).

## Configuration reference

| Setting | CLI option | Environment variable | Default / behavior |
| --- | --- | --- | --- |
| Registration JSON | None | ALEXA_REGISTRATION | Required for ordinary operations |
| Amazon page | --amazon-page | ALEXA_AMAZON_PAGE | amazon.com.br; approved Amazon retail domains only |
| Accept language | --accept-language | ALEXA_ACCEPT_LANGUAGE | pt-BR |
| Login proxy port | --proxy-port | ALEXA_PROXY_PORT | Random free loopback port; explicit 1–65535 |
| Login timeout (ms) | --timeout | ALEXA_LOGIN_TIMEOUT_MS | 300000 |
| Output format | --output-format | None | json; pretty optional |

For ordinary CLI operations, Amazon page precedence is explicit flag, environment, registration metadata, then default. Language uses flag, environment, then default. MCP uses the corresponding environment/registration/default values without CLI overrides. Login has no existing registration fallback for page. Explicit proxy port and timeout override their environment values.

## Security and privacy

The program sends Alexa operation inputs and authentication material to Amazon services as required by the integration. Operation results may contain private device, household, message, history, or account data. It does not provide a persistent data store or credential store. Ordinary outputs sanitize known secret values and recognized credential fields; explicit login output intentionally contains registration. Redaction is defense in depth, not a guarantee that arbitrary upstream data or arbitrary library diagnostics cannot contain sensitive values. Restrict access to the process, logs, and MCP host accordingly.

Configured Amazon retail domains, both returned service endpoints, and the pinned Alexa transport destination are checked against an explicit domain allowlist. Other upstream service behavior remains subject to the unofficial library's implementation. The application never accepts arbitrary remote HTTP paths as tools. The login proxy is loopback-only, subject to timeout and cleanup. No automatic refresh or resident push connection is enabled.

## Architecture and development

```mermaid
flowchart TD
  H[Human] --> CLI[Commander CLI]
  S[Script] --> CLI
  A[Agent] --> MCP[Official MCP SDK / stdio]
  CLI --> E[Shared executor]
  MCP --> E
  E --> R[Operation registry / Zod]
  E --> P[Authorization policy]
  E --> SM[Session Manager port]
  E --> G[Alexa Gateway port]
  SM --> C[Externally provisioned registration]
  G --> X[Alexa infrastructure]
  X --> AM[Amazon services]
```

- `src/application/`: operation contracts, execution, application-owned ports.
- `src/security/`: authorization and result sanitization.
- `src/infrastructure/`: Alexa and credential-provider implementations.
- `src/adapters/`: CLI and MCP interfaces.
- `src/bootstrap/`: explicit dependency wiring.

Add an operation once to the registry, classify its capability and effects, define its schema and upstream mapping, regenerate the reference, and extend fixture coverage. Do not duplicate business logic in the transport adapters. See the [ADR](docs/adr/0001-shared-local-execution.md), [architecture](docs/architecture.md), and [command reference](docs/commands.md).

## Testing and supply chain

```sh
npm ci --ignore-scripts
node scripts/verify-upstream.mjs
npm run lint
npm run typecheck
npm test
npm audit --audit-level=high
npm audit signatures
npm sbom --sbom-format=cyclonedx
```

Tests use mocked Alexa interactions and an SDK MCP client; they do not require real credentials. Dependencies are pinned exactly, scripts are disabled on installation, and the CI actions are pinned by commit SHA. Dependency updates require review, particularly the unofficial Alexa integrations.

The previous picomatch advisory warning was reassessed on 2026-11-30: the installed 2.3.2 and 4.0.7 versions contain the fixes for the two relevant March 2026 advisories; the subsequent advisory was withdrawn. The actual CI audit reported zero known vulnerabilities at that time. See [dependency evidence](docs/supply-chain.md) and [QA and acceptance evidence](docs/qa.md). This is not a guarantee of safety; re-audit on dependency updates.

## Migration and troubleshooting

| Symptom | Action |
| --- | --- |
| Missing / malformed ALEXA_REGISTRATION | Configure the external launcher to supply complete registration JSON |
| Authentication expired | Explicit login, external rotation, then restart the server or rerun the command |
| Unknown command or flag | Use --help and the generated command reference |
| Invalid Amazon page or returned service endpoint | Verify the supported region; do not bypass domain validation |
| Operation times out | Treat remote outcome as unknown; check device state before retrying |
| MCP client cannot initialize | Confirm executable path, stdio transport, injected environment, and protocol-only stdout |

Existing flat commands, option names, default JSON, exit codes and MCP tool names are retained. This refactor adds typed input checks, an output envelope for structured MCP clients, explicit authorization, wait limits and domain restrictions. Legacy CLI callers passing primitive JSON to object/array parameters must supply an object or array. The project standardizes on Node 24.22.3; other Node versions are not supported. See [migration and rollback notes](docs/architecture.md#migration-and-rollback) before upgrading automated consumers.

No package publication or deployment is implied by this source repository.
