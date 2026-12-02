# Troubleshooting and safe support evidence

Start with node --version and alexa-cli --version. Use the exact .nvmrc reference if reproducing a problem; the minimum is advisory, not a promise of support for every newer runtime. Check the selected absolute configuration path and run alexa-cli config status; status omits the path. Validate the nonsecret JSON before a separate operator-only config:write launch.

| Symptom/code | Safe next action |
| --- | --- |
| FORBIDDEN | Check the exact launch grants and host approvals; do not grant config:write to an agent. Restart the process with only the needed capability. |
| CONFIGURATION_REQUIRED / INVALID_CONFIG | Verify the selected file and native permissions in a trusted terminal. Use config validate and operator-only setup/update. |
| CREDENTIAL_MISSING / AUTH_EXPIRED | Confirm the trusted backend and perform explicit login if authorized. Never send registration to support. |
| CREDENTIAL_INVALID / CREDENTIAL_STORE_UNAVAILABLE | Inspect read-only auth status and the sanitized credential diagnostic; correct the external reader without printing its data. |
| WRITE_UNCERTAIN | Stop automatic retries. Inspect the stage, reason, cause, write disposition and IDs. Use read-only auth status and verify the external store independently. A matching verified readback can establish readiness; an acknowledgement alone cannot. |
| TIMEOUT | Determine the stage and deadline. A timed-out mutation may have succeeded; do not repeat it unless its effect is known. |
| CONFIGURATION_CONFLICT | Read the latest revision and assess whether the operation is safe to retry. Never assume remote rollback. |

## Local diagnostic capture

Enable ALEXA_DIAGNOSTICS=debug and ALEXA_DIAGNOSTICS_FORMAT=json for a short reproduction in a trusted environment. In POSIX, a private temporary directory with umask 077 may be used for stderr capture; in Windows, use a private user directory with appropriate ACLs. Never redirect raw result stdout, registration or provider output into support evidence. CLI stderr may also include the temporary login URL and user-facing error records; do not share the URL. MCP stdout is protocol-only.

Prefer a minimal manually reviewed excerpt containing only schema version, component, stage, outcome, reason, elapsed time, configured limit, dispatch/write disposition and opaque correlation IDs. Remove local paths, account/device identifiers, message/history content, timestamps not needed for diagnosis, all URLs except public documentation and any host-specific private values. Include exact artifact digest or commit, OS/arch, Node/npm version and whether the reproduction used a synthetic or real provider. The project has no automatic support-bundle upload; do not paste entire host logs or enable persistent debug by default. Delete the temporary capture after resolution, and follow host retention policies separately.

The default external command deadline remains 15 seconds. Separate configurable reader/writer deadlines could be useful for slow real backends, but the historical Claude Code incident has no established cause. Until sanitized evidence supports such a change, keep the bounded 15-second behavior and no readback retries. No change to write replay policy. The fixture tests cover the actual 15-second timeout and nonzero exit separately.
