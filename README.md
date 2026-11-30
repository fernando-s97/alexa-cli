# alexa-cli

Thin TypeScript CLI over [alexa-remote2](https://github.com/Apollon77/alexa-remote). Amazon Brazil by default (`amazon.com.br`, `pt-BR`).

## Install

```bash
npm ci --ignore-scripts
npm run build
npm link
```

## Login

Registration data (refresh token, cookie, and formerRegistrationData) is read from `ALEXA_REGISTRATION` only. The caller owns credential storage, retrieval, provisioning, and rotation. The application does not integrate with a particular credential manager and does not write credentials to disk. Any external secret store works if it supplies the registration JSON to the process environment.

The explicit `login` command starts a browser sign-in flow. It prints the new registration JSON only when stdout is not a terminal. Open the loopback URL printed on stderr and sign in. The proxy listens on `127.0.0.1` only and shuts down when login finishes or times out.

A script can explicitly initiate this bootstrap and route its stdout to a protected credential consumer, but Amazon sign-in may require human interaction. Ordinary commands never start login or refresh credentials. Do not put registration data in command-line arguments, shell history, logs, or unprotected files. Do not run login with stdout captured by CI logs. Select a secure output sink according to the environment.

For normal commands, have your launcher inject `ALEXA_REGISTRATION` before invoking the CLI:

```bash
alexa-cli getDevices
```

Override the defaults with `--amazon-page` / `ALEXA_AMAZON_PAGE` and `--accept-language` / `ALEXA_ACCEPT_LANGUAGE`.

Choose a fixed proxy port with `--proxy-port` or `ALEXA_PROXY_PORT` (the flag wins). The default is a random free port. The proxy still listens only on `127.0.0.1`. The port must be an integer from 1 to 65535.

Value arguments such as `--value 20`, `--value true`, and `--value null` are coerced to a number, boolean, and null. Prefix the text with `str:` to force a literal string: `--value str:20`, `--value str:true`, `--value str:null`.

When Amazon rejects the saved registration, the command exits with code 2. Run `login` again. There is no token refresh. Ordinary operation calls and session initialization each have a 30-second wait limit. A timed-out operation is not retried automatically: the remote outcome may be unknown.

## Examples

```bash
alexa-cli getDevices
alexa-cli sendSequenceCommand --serialOrName "Kitchen" --command speak --value "Hello"
alexa-cli sendSequenceCommand --serialOrName "Kitchen" --command textCommand --value "what time is it"
alexa-cli setDoNotDisturb --serialOrName "Kitchen" --enabled true
alexa-cli sendCommand --serialOrName "Kitchen" --command volume --value 20
alexa-cli getListsV2
alexa-cli getAutomationRoutines --limit 20
alexa-cli executeAutomationRoutine --serialOrName "Kitchen" --routine "Good night"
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

`alexa-cli --mcp` serves the same commands as MCP tools on stdin and stdout. It does not open a network port and it has no login tool. Log in with the CLI, then start the server with `ALEXA_REGISTRATION` set. Any secret store works the same way. Restart the server after a new login: the process keeps the registration it was started with. A successfully opened session is reused until an authentication failure invalidates it.

Configure the MCP host to launch the process with the registration supplied through its environment. The following is an illustrative host configuration; exact environment provisioning is host-specific. Do not include literal credentials or credential-manager access tokens in a shared config.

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

The process reuses a successful session while it is valid and discards a failed or rejected session. This does not refresh or rotate the supplied registration. Restart the server after a new login with the newly provisioned credentials.

## Security notes

`npm audit` reports high-severity picomatch ReDoS findings. They come from `http-proxy-middleware`, which is loaded only while `login` is running, and from `typescript-eslint`, which is a development dependency. Those packages are not overridden.
