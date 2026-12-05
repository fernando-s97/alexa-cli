# Troubleshooting and safe support evidence

Start with node --version and alexa-cli --version. Use the exact .nvmrc reference if reproducing a problem; the minimum is advisory, not a promise of support for every newer runtime. Check the selected absolute configuration path and run alexa-cli config status; status omits the path. Validate the nonsecret JSON before a separate operator-only config:write launch.

| Symptom/code | Safe next action |
| --- | --- |
| CREDENTIAL_COMMANDS_REQUIRED | Stop CLI and MCP and provision `credentialStore` in the private configuration file. Tool input cannot provide it. |
| FORBIDDEN | Check the exact launch grants and host approvals; do not grant config:write to an agent. Restart the process with only the needed capability. |
| CONFIGURATION_REQUIRED / INVALID_CONFIG | Verify the selected file and native permissions in a trusted terminal. Use config validate and operator-only setup/update for typed settings. For a persisted invalid file, stop CLI and MCP and repair it locally. |
| CREDENTIAL_MISSING / AUTH_EXPIRED | Confirm the trusted backend and perform explicit login if authorized. Never send registration to support. |
| CREDENTIAL_INVALID | The stored record could not be used. Inspect the sanitized diagnostic without printing the registration. |
| LOGIN_RESULT_INVALID | Browser login finished, but its result was not a usable registration (stage `candidate_verification`, reason `candidate_invalid`). Nothing was saved, and the stored record and configured reader are not the cause. Start login again; if it repeats, report the stage and reason without the result. |
| Login error with a `writeDisposition` | The attempt reached the credential write and may have replaced the stored registration, whatever the code. Recovery is `get_auth_status` with `retrySafe: false`: reconcile as for WRITE_UNCERTAIN instead of signing in again. |
| Login recovery with `restartBeforeLogin: true` (`cleanup_failed`) | The browser proxy of that login did not close, so the process refuses another login until it restarts. Follow the recovery `operation` first: `get_auth_status` if the login reached the credential write, otherwise `restart`. A CLI process ends on its own; restart the MCP server before calling login again, then follow `retrySafe` as usual. |
| LOGIN_UNAVAILABLE | The MCP server refused this login before starting anything, because an earlier attempt could not close its browser proxy. `cleanupDiagnostic` belongs to that earlier attempt and keeps its write disposition if it reached the write. Follow the recovery, then restart the server before logging in. |
| CREDENTIAL_STORE_UNAVAILABLE | Authentication could not be checked. Inspect read-only auth status and the diagnostic stage and reason. Correct the configured reader rather than signing in again. |
| WRITE_UNCERTAIN | Stop automatic retries. Inspect the stage, reason, cause, write disposition and IDs. Use read-only auth status and verify the external store independently. A matching verified readback can establish readiness; an acknowledgement alone cannot. |
| TIMEOUT | Determine the stage and deadline. A timed-out mutation may have succeeded; do not repeat it unless its effect is known. |
| CONFIGURATION_CONFLICT | Read the latest revision and assess whether the operation is safe to retry. Never assume remote rollback. |

## Credential command contract

Alexa CLI runs the read and write commands from `config.json`. It does not choose the provider or specify where or how it saves the registration. Each configured store holds one registration. A successful login replaces it rather than adding another account.

| What the read command knows | What it returns | What Alexa CLI does |
| --- | --- | --- |
| No registration exists | Exit 0, empty or whitespace-only stdout | Starts explicit login normally. An ordinary operation reports that sign-in is needed. |
| A registration was read | Exit 0, registration JSON on stdout | Validates the record. |
| Reading failed, or the command cannot tell whether the record exists | Nonzero exit status | Reports a store error. If this is the initial read during login, it does not open a browser. |

If login reports `CREDENTIAL_STORE_UNAVAILABLE` at `baseline_read`, inspect the safe diagnostic reason, such as a nonzero exit, timeout, or failure to start the command. Correct the command or its environment before trying again. Do not convert permission, decryption, or other provider errors into empty output; that would report an access failure as a missing registration.

`alexa-cli auth status` is a read-only diagnostic, not a prerequisite for first login. An accessible empty store reports `configuration: ready` and `credentials: missing`. It does not display the registration.

The writer receives registration JSON on stdin and returns exit 0 only after saving it. Alexa CLI reads it back and verifies authentication before reporting success. Keep the registration and provider credentials out of configuration, arguments, tool results, and logs.

## Local diagnostic capture

Enable ALEXA_DIAGNOSTICS=debug and ALEXA_DIAGNOSTICS_FORMAT=json for a short reproduction in a trusted environment. In POSIX, a private temporary directory with umask 077 may be used for stderr capture; in Windows, use a private user directory with appropriate ACLs. Never redirect raw result stdout, registration or provider output into support evidence. CLI stderr may also include the temporary login URL and user-facing error records; do not share the URL. MCP stdout is protocol-only.

Prefer a minimal manually reviewed excerpt containing only schema version, component, stage, outcome, reason, elapsed time, configured limit, dispatch/write disposition and opaque correlation IDs. Remove local paths, account/device identifiers, message/history content, timestamps not needed for diagnosis, all URLs except public documentation and any host-specific private values. Include exact artifact digest or commit, OS/arch, Node/npm version and whether the reproduction used a synthetic or real provider. The project has no automatic support-bundle upload; do not paste entire host logs or enable persistent debug by default. Delete the temporary capture after resolution, and follow host retention policies separately.

The default external command deadline remains 15 seconds. Separate configurable reader/writer deadlines could be useful for slow real backends, but the historical Claude Code incident has no established cause. Until sanitized evidence supports such a change, keep the bounded 15-second behavior and no readback retries. No change to write replay policy. The fixture tests cover the actual 15-second timeout and nonzero exit separately.
