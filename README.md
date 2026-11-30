# Alexa CLI

A local, credential-provider-agnostic TypeScript application for managing Alexa devices, media, smart home resources, routines, notifications, lists, and communications. It exposes the same application operations through a command-line interface for people and scripts and a Model Context Protocol (MCP) server for AI agents.

> **Important:** The application runs locally, but Alexa operations communicate with Amazon services through the unofficial [alexa-remote2](https://github.com/Apollon77/alexa-remote) integration. It is not an offline Alexa implementation or an official Amazon product. Upstream changes may affect behavior.

## Contents

- [Getting started](#getting-started)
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
- [Updating and uninstalling](#updating-and-uninstalling)

## Getting started

This walkthrough takes a new user from a clean machine to a read-only authenticated command, then to an MCP client. The project is installed from source, not from the public npm registry. You need Git, access to this private repository, an Amazon account with Alexa resources, a browser, and Node.js 24.22.3. No credentials are needed to build the project or run the automated tests.

### Step 1 — Obtain the source

Install Git using [the official Git downloads](https://git-scm.com/downloads). Authenticate to GitHub using your normal trusted Git credential mechanism; do not put access tokens into the clone URL. In a terminal:

```sh
git clone https://github.com/fernando-s97/alexa-cli.git
cd alexa-cli
```

If you are reviewing an unmerged pull request, check out its head **before** installing dependencies. For example, to review PR #14:

```sh
git fetch origin pull/14/head
git switch --detach FETCH_HEAD
```

For normal use after merge, stay on main. The detached checkout is intended for review; it does not modify main.

### Step 2 — Install the exact Node runtime

| Platform | Setup |
| --- | --- |
| macOS / Linux (Bash or Zsh) | With [nvm](https://github.com/nvm-sh/nvm) installed according to its instructions, run `nvm install` then `nvm use` in the cloned repository. Both read .nvmrc. Alternatively install the exact release from Node.js. |
| Windows (PowerShell 7 recommended) | Use the Windows installer for your architecture from the [Node.js 24.22.3 release directory](https://nodejs.org/dist/v24.22.3/). Close and reopen the terminal after installation. If using a version manager, select 24.22.3 explicitly. |

The [official Node.js release directory](https://nodejs.org/dist/v24.22.3/) also provides macOS and Linux builds; choose the correct OS and CPU architecture. Use the published checksums if installing a downloaded binary. The required version is fixed, not merely a minimum.

```sh
node --version
npm --version
```

Expected Node output: `v24.22.3`. If different, correct your PATH or version manager before continuing. npm ships with Node; do not bypass engine checks.

### Step 3 — Build and verify the installation

From the repository root, on any supported OS:

```sh
npm ci --ignore-scripts
npm run build
node bin/alexa-cli.js --help
node bin/alexa-cli.js --version
```

The commands must succeed. Help lists available operations and the version command currently prints `0.1.0`. Help is intentionally written to stderr. No account or network connection to Amazon is needed for either command. Installing dependencies requires npm registry access.

The direct `node bin/alexa-cli.js` invocation works without a global installation; use it throughout this walkthrough. If desired, run `npm link` from the repository root and then use `alexa-cli` instead. This is optional, requires a writable npm global prefix, and depends on its executable directory being on PATH. Do not use elevated privileges solely to create the link.

### Step 4 — Sign in and execute the first read-only commands

Choose a private terminal that is not being recorded or traced (disable shell tracing, e.g. `set +x`, before capture). The examples below hold registration temporarily in the current shell environment, not on disk. They do not require or select a particular secret manager. Environment variables are still sensitive; child processes inherit them and sufficiently privileged local processes may read them. Use a dedicated shell, not a shared session.

The login process prints a loopback URL to stderr. Open that URL in a browser on the same machine, complete Amazon sign-in and any MFA, then return to the terminal. The default login timeout is five minutes; set a longer timeout on the login command if needed. The default Amazon page is amazon.com.br and language is pt-BR. For another account region, set the appropriate page and language consistently at login and operation time (see [configuration reference](#configuration-reference)).

**macOS / Linux — Bash or Zsh**

<!-- onboarding:posix -->
```bash
unset ALEXA_REGISTRATION
if registration="$(node bin/alexa-cli.js login)" && [ -n "$registration" ]; then
  export ALEXA_REGISTRATION="$registration"
  unset registration
  if node bin/alexa-cli.js checkAuthentication; then
    node bin/alexa-cli.js getDevices
  fi
else
  unset registration ALEXA_REGISTRATION
  printf '%s\n' 'Login failed; retry before continuing.' >&2
fi
```
<!-- /onboarding:posix -->

**Windows — PowerShell 7**

<!-- onboarding:powershell -->
```powershell
Remove-Item Env:ALEXA_REGISTRATION -ErrorAction SilentlyContinue
$registration = & node bin/alexa-cli.js login
$loginExit = $LASTEXITCODE
if ($loginExit -eq 0 -and $registration) {
    $env:ALEXA_REGISTRATION = $registration -join "`n"
    Remove-Variable registration
    & node bin/alexa-cli.js checkAuthentication
    if ($LASTEXITCODE -eq 0) {
        & node bin/alexa-cli.js getDevices
    }
} else {
    Remove-Variable registration -ErrorAction SilentlyContinue
    Remove-Item Env:ALEXA_REGISTRATION -ErrorAction SilentlyContinue
    [Console]::Error.WriteLine('Login failed; retry before continuing.')
}
```
<!-- /onboarding:powershell -->

Run only the block for your shell. Capture is by shell assignment, not by passing the JSON as an external command argument. Do not run the bare login command in a terminal, echo the registration, use shell tracing, redirect to an unprotected file, or paste credentials into a command or chat. Failed login clears the temporary credential rather than silently using an older registration.

Expected: authentication prints JSON `true`, and getDevices prints JSON representing the available devices. An empty account may have no devices; a nonzero exit indicates failure. No device mutation occurs. Results may contain private account/device data; do not publish them. See [troubleshooting](#migration-and-troubleshooting) if either operation fails.

### Step 5 — Run further commands or connect MCP

Keep this dedicated shell open to reuse its temporary environment. For example:

```sh
node bin/alexa-cli.js getDevices --output-format pretty
node bin/alexa-cli.js getListsV2
```

For an agent, continue to [MCP setup with absolute paths](#configure-an-mcp-host-with-absolute-paths). Start the host with the registration environment already supplied, or arrange for a trusted launcher to supply it; an already running GUI application will not inherit changes made in this terminal.

### Step 6 — End the temporary session

When finished, shut down any MCP host/server you launched from this shell before clearing the environment. Clearing the parent environment does not revoke Amazon registration or erase credentials from already running children.

Bash / Zsh:

```bash
unset ALEXA_REGISTRATION
```

PowerShell:

```powershell
Remove-Item Env:ALEXA_REGISTRATION -ErrorAction SilentlyContinue
```

Close the dedicated shell. For repeated use without a fresh login, use a protected external credential store or trusted launcher as described below. This project does not persist the registration itself.

## Requirements and installation

- Node.js **24.22.3 (LTS)**, the single supported runtime for local development and CI on Linux, macOS and Windows. The exact version is pinned in `.nvmrc` and package engines; npm rejects incompatible runtimes. With nvm, use `nvm install` and `nvm use` from the repository root.
- npm and Git for installation from this private source repository.
- An Amazon account with Alexa resources and a means of provisioning registration data.

```sh
npm ci --ignore-scripts
npm run build
node bin/alexa-cli.js --help
node bin/alexa-cli.js --version
```

The npm lockfile pins the dependency tree; lifecycle scripts are disabled. Run commands from the repository root during development. The executable can also be invoked as `node bin/alexa-cli.js` after building.

## Authentication and credential provisioning

Authentication to Amazon and authorization to execute local operations are separate concerns. The application accepts registration JSON through the **ALEXA_REGISTRATION** environment variable. The consumer owns credential storage, retrieval, provisioning, rotation, and revocation. Any external secret store or operating-system mechanism may supply this variable. The application has no credential-manager dependency, never writes registration to disk, and does not refresh registration automatically. The upstream library can obtain short-lived bearer access tokens when required by Alexa APIs using the supplied registration.

### First-time login

The explicit `alexa-cli login` command starts a local browser authentication proxy bound to `127.0.0.1`. Open the URL printed on stderr and complete Amazon sign-in, including any MFA that Amazon requires. A successful login exports the registration JSON to stdout; the application refuses to export it directly to a terminal.

**Select a protected credential consumer before launching login.** For temporary use, the [Getting started](#step-4--sign-in-and-execute-the-first-read-only-commands) examples capture the JSON in the shell without printing it. For persistent use, route stdout directly to a consumer that accepts registration through a protected input channel and persists it securely. No universal credential-store command is supplied because this depends on your environment. Do not use shell command substitution to pass the registration as a command-line argument. Do not run login when stdout is captured in logs or a shared terminal recording.

A script may explicitly initiate the login flow and consume its protected output. Amazon sign-in may require human interaction; this is not a promise of unattended login. Ordinary CLI commands and MCP calls never start the login flow or refresh credentials automatically. A non-terminal output destination is necessary, but not sufficient, to keep exported credentials confidential.

### Provision registration for each environment

| Environment | Provisioning owner |
| --- | --- |
| macOS / Windows | Your chosen OS credential mechanism, secret store, or trusted launcher |
| Linux | Your chosen secret service, service manager, or trusted launcher |
| CI / containers | The platform's secret injection mechanism |
| MCP | The MCP host or launcher |

Configure the chosen mechanism to inject the complete JSON document into the process environment as `ALEXA_REGISTRATION`. Do not paste actual secrets into the command history, command-line arguments, project configuration, source control, or examples. Environment variables are an input contract, not a secure vault: processes with sufficient local privileges may read them.

Once the environment is provisioned, run from the repository root:

```sh
node bin/alexa-cli.js getDevices
node bin/alexa-cli.js checkAuthentication
```

When authentication expires, repeat the explicit login and update your external credential storage. The normal command exits with code 2 when Amazon rejects registration.

## CLI usage

The examples in this section use the optional linked executable. If you did not run npm link, replace alexa-cli with node bin/alexa-cli.js from the repository root (including in help and automation commands).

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

Missing or malformed registration retains the legacy code 1. Branch on exit codes rather than error prose. The following examples assume the repository root and a previously provisioned environment. Do not parse pretty output as newline-delimited JSON. Normal operations never prompt, launch a browser, or refresh registration. A session initialization and each operation have separate 30-second wait limits. The pinned library's 503/throttling retry branch is disabled at the integration boundary. A timeout does not prove the remote request was canceled; the effect may be unknown. Do not automatically retry non-idempotent operations.

### Read-only automation examples

Use an already provisioned environment; these scripts never initiate login. Bash / Zsh:

```bash
node bin/alexa-cli.js getDevices
status=$?
case "$status" in
  0) ;; # stdout contains the JSON result
  2) printf '%s\n' 'Authentication rejected; provision fresh registration.' >&2 ;;
  *) printf '%s\n' 'Alexa operation failed.' >&2 ;;
esac
# In a standalone script, propagate the status with: exit "$status"
```

PowerShell:

```powershell
& node bin/alexa-cli.js getDevices
$status = $LASTEXITCODE
switch ($status) {
    0 { }
    2 { [Console]::Error.WriteLine('Authentication rejected; provision fresh registration.') }
    default { [Console]::Error.WriteLine('Alexa operation failed.') }
}
# In a standalone script, propagate the status with: exit $status
```

Do not retry automatically after a timeout or ambiguous mutation outcome. An explicit bootstrap can be initiated by an automation script using the protected capture described above, but sign-in may require a person.

## MCP integration

Run a local stdio server with `alexa-cli --mcp` (or `alexa-cli mcp`). It does not open an MCP network listener. Configure your host to provision `ALEXA_REGISTRATION` into the process environment, outside the tool input or model context.

### Configure an MCP host with absolute paths

1. Complete the build and the first read-only authenticated command above.
2. From the repository root, run these commands in any supported shell. They print paths only, not registration:

```sh
node -p "process.execPath"
node -p "require('node:path').resolve('bin/alexa-cli.js')"
```

3. In your MCP-capable host, add a **local stdio** server named alexa. For hosts with an mcpServers JSON configuration, use the following templates and replace both paths with the ones printed on your machine. Keep the exact Node runtime path, especially when using a version manager. Do not put credentials in this JSON.

macOS / Linux (illustrative paths):

<!-- onboarding:mcp-posix -->
```json
{
  "mcpServers": {
    "alexa": {
      "command": "/absolute/path/to/node",
      "args": ["/absolute/path/to/alexa-cli/bin/alexa-cli.js", "--mcp"]
    }
  }
}
```
<!-- /onboarding:mcp-posix -->

Windows (illustrative paths; forward slashes avoid JSON backslash escaping):

<!-- onboarding:mcp-windows -->
```json
{
  "mcpServers": {
    "alexa": {
      "command": "C:/Program Files/nodejs/node.exe",
      "args": ["C:/Users/you/alexa-cli/bin/alexa-cli.js", "--mcp"]
    }
  }
}
```
<!-- /onboarding:mcp-windows -->

4. Launch or restart the host from the provisioned shell if it supports terminal launching and environment inheritance. On Windows/macOS, starting an app from the Start menu, Finder, or an already-running instance does not guarantee it inherits the shell environment. For those hosts, configure their documented secure environment injection mechanism or a trusted external launcher. Host configuration and launch commands vary; do not store literal registration in a shared config. If a launcher is used, ensure it starts the pinned Node executable with the absolute entry point and forwards stdio unchanged.
5. In the host, verify that the server connects and exposes tools such as getDevices and checkAuthentication. Invoke checkAuthentication and then getDevices with empty argument objects; expect true and a device result, respectively. Successful tool discovery alone does not prove authentication: sessions initialize lazily on invocation.
6. If no tools appear, check the host's server diagnostics, absolute paths, build, and stdio settings. If discovery works but calls fail, check the inherited credential environment and region. Restart the server after changing registration.

For users who chose the optional npm link and whose host can resolve the executable on PATH, this shorter configuration is also possible (host-specific):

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
| Git clone returns 403 / 404 | Verify repository access and GitHub authentication; this repository is private |
| node not found or unsupported version / EBADENGINE | Reopen the terminal, select Node 24.22.3, and check node --version; do not bypass engine-strict |
| npm ci fails with registry/network error | Check network, npm registry and organizational proxy settings; do not disable TLS verification or lifecycle protections |
| Cannot find dist/src/cli.js | Run npm ci --ignore-scripts and npm run build from the repository root |
| alexa-cli not found or npm link permission error | Use node bin/alexa-cli.js directly from the repository root; npm link is optional |
| Login refuses terminal output | Use the appropriate protected capture block in Getting started; do not pipe to a display/log |
| Login proxy URL does not open / timeout | Open the printed loopback URL locally; verify the browser, proxy port and account region; adjust --timeout in milliseconds if necessary |
| Missing / malformed ALEXA_REGISTRATION | Repeat the capture or configure the external launcher to supply complete registration JSON; never print the variable to debug it |
| Authentication expired | Explicit login, external rotation, then restart the server or rerun the command |
| Unknown command or flag | Use --help and the generated command reference |
| Invalid Amazon page or returned service endpoint | Verify the supported region; do not bypass domain validation |
| Operation times out | Treat remote outcome as unknown; check device state before retrying |
| MCP client cannot initialize | Confirm executable path, stdio transport, injected environment, and protocol-only stdout |

Existing flat commands, option names, default JSON, exit codes and MCP tool names are retained. This refactor adds typed input checks, an output envelope for structured MCP clients, explicit authorization, wait limits and domain restrictions. Legacy CLI callers passing primitive JSON to object/array parameters must supply an object or array. The project standardizes on Node 24.22.3; other Node versions are not supported. See [migration and rollback notes](docs/architecture.md#migration-and-rollback) before upgrading automated consumers.

## Updating and uninstalling

For a normal main checkout, stop running MCP processes first, then from the repository root run:

```sh
git pull --ff-only
npm ci --ignore-scripts
npm run build
node bin/alexa-cli.js --version
npm test
```

If reviewing a detached PR checkout, repeat the fetch and detached switch in Step 1 instead of git pull, then reinstall and rebuild. If .nvmrc changes, select the new exact version before npm ci. Review migration notes and rerun the first read-only check before using automated consumers. Restart the MCP host/server so it uses the rebuilt code and the intended registration.

To uninstall, stop any MCP processes and remove their host configuration. If you opted into npm link, remove the global link with `npm unlink -g alexa-cli`. Delete the cloned directory if you no longer need it. Clear the environment in each shell and remove or revoke credentials through your own storage/account mechanisms if desired. Deleting the application alone does not revoke Amazon registration.

No package publication or deployment is implied by this source repository.
