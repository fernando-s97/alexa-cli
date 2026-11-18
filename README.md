# alexa-cli

Thin TypeScript CLI over [alexa-remote2](https://github.com/Apollon77/alexa-remote). Amazon Brazil by default (`amazon.com.br`, `pt-BR`).

## Install

```bash
npm ci --ignore-scripts
npm run build
npm link
```

## Login

The registration data (refresh token, cookie, and `formerRegistrationData`) is read from `ALEXA_REGISTRATION` only. This program does not talk to a secret manager and does not write credentials to disk. Any other secret store works the same way.

`login` prints the new registration JSON only when stdout is not a terminal. Open the `http://127.0.0.1:<port>/` URL from stderr and sign in. The proxy listens on `127.0.0.1` only and shuts down when login finishes or times out.

```bash
alexa-cli login | bws secret edit <secret-id> --value "$(cat)"
```

```bash
bws run -- alexa-cli getDevices
```

Override the defaults with `--amazon-page` / `ALEXA_AMAZON_PAGE` and `--accept-language` / `ALEXA_ACCEPT_LANGUAGE`.

Choose a fixed proxy port with `--proxy-port` or `ALEXA_PROXY_PORT` (the flag wins). The default is a random free port. The proxy still listens only on `127.0.0.1`. The port must be an integer from 1 to 65535.

Value arguments such as `--value 20`, `--value true`, and `--value null` are coerced to a number, boolean, and null. Prefix the text with `str:` to force a literal string: `--value str:20`, `--value str:true`, `--value str:null`.

When Amazon rejects the saved registration, the command exits with code 2. Run `login` again. There is no token refresh.

## Examples

```bash
bws run -- alexa-cli getDevices
bws run -- alexa-cli sendSequenceCommand --serialOrName "Kitchen" --command speak --value "Hello"
bws run -- alexa-cli sendSequenceCommand --serialOrName "Kitchen" --command textCommand --value "what time is it"
bws run -- alexa-cli setDoNotDisturb --serialOrName "Kitchen" --enabled true
bws run -- alexa-cli sendCommand --serialOrName "Kitchen" --command volume --value 20
bws run -- alexa-cli getListsV2
bws run -- alexa-cli getAutomationRoutines --limit 20
bws run -- alexa-cli executeAutomationRoutine --serialOrName "Kitchen" --routine "Good night"
```

Results are JSON on stdout. Human-facing messages go to stderr. `alexa-cli --help` lists every command.

## Exit codes

| Code | Meaning |
| --- | --- |
| 0 | Success |
| 2 | Authentication expired or invalid |
| 1 | Any other error |

Branch on the exit code. Do not parse the message text.

## MCP

`alexa-cli --mcp` serves the same commands as MCP tools on stdin and stdout. It does not open a network port and it has no login tool. Log in with the CLI, then start the server with `ALEXA_REGISTRATION` set. Any secret store works the same way. Restart the server after a new login: the process keeps the registration it was started with. The in-memory session is discarded only when opening that session fails. A session that opened successfully stays cached for the life of the process.

Do not write a Bitwarden access token into the client config. Pass `BWS_ACCESS_TOKEN` through from the environment:

```json
{
  "mcpServers": {
    "alexa": {
      "command": "bash",
      "args": [
        "-c",
        "BWS_ACCESS_TOKEN=\"$BITWARDEN_SECRETS_MANAGER_TOKEN\" exec bws run --project-id <project-id> -- alexa-cli --mcp"
      ]
    }
  }
}
```

## Security notes

`npm audit` reports high-severity picomatch ReDoS findings. They come from `http-proxy-middleware`, which is loaded only while `login` is running, and from `typescript-eslint`, which is a development dependency. Those packages are not overridden.
