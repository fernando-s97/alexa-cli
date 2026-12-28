# WP5 — Consumer acceptance protocol

## Owner sign-offs

**2026-12-27 · OpenBot follow-up.** The owner approved the repeat WP5 acceptance for both the CLI and MCP after [PR #73](https://github.com/fernando-s97/alexa-cli/pull/73). The requested baseline was [`500649d`](https://github.com/fernando-s97/alexa-cli/commit/500649d259dd53bf430236b707d844189877e42a) on `main`. The sign-off did not include a run report confirming the exact checkout, environment versions or individual step results. The [automated checks for that baseline](https://github.com/fernando-s97/alexa-cli/actions/runs/52179417698) used synthetic accounts.

**2026-12-01 · Initial acceptance.** The owner confirmed that the CLI and MCP both connected during real consumer testing. That sign-off closed WP5 in [issue #17](https://github.com/fernando-s97/alexa-cli/issues/17). The record omits the tested commit, host and provider versions, individual step results and read-only response. It does not establish that every step below ran or that later revisions have live acceptance.

## Repeating WP5

Use the following protocol for a new consumer run after the implementation and CI checks pass. Keep synthetic results separate from live evidence.

## Preconditions

- Record the tested commit SHA, Node version, OS and consumer/host version. Install from that exact revision with `npm ci --ignore-scripts` and build/test using the pinned runtime.
- The consumer selects and provisions its own external credential store. Supply compatible absolute native read/write executables and literal nonsecret arguments. The writer accepts registration JSON on stdin; the reader returns JSON on stdout, or whitespace only for missing registration. Do not put registration, credentials or provider tokens in configuration, argv, logs, chat or evidence.
- Select one application configuration for both CLI and MCP under the same effective identity. Provision restrictive OS permissions. Use a private browser access route to the temporary loopback address if executing remotely; the application never binds a public interface.
- Confirm the account owner can authenticate in the actual Amazon browser flow, including any challenge. No password, MFA code or browser session is supplied to this repository or CI.

## Acceptance steps

| Step | Action | Evidence required |
|---|---|---|
| 1 | Validate the nonsecret config from stdin and set up the selected path in a separate trusted process with `ALEXA_PERMISSIONS=config:write`. | Safe status/revision; no credential write from validate/status. |
| 2 | Launch MCP with the same path and the required operational grants, such as `auth:login,auth:cancel,devices:read` for login, cancellation and `getDevices`. List tools before login. Invoke a read-only Alexa operation with missing registration. | Stable discovery; recoverable error, no implicit proxy or network effect. |
| 3 | Start explicit login through CLI or MCP. Reach the returned private loopback address through the consumer environment and complete the real Amazon flow. | Temporary URL, state transitions and verified terminal result; no raw registration. |
| 4 | Confirm persisted registration through the application status and invoke a read-only Alexa operation (e.g. getDevices). | Success with sanitized JSON; no restart required for MCP. |
| 5 | Confirm the other adapter sees the same configuration and external credential state. | Equivalent read-only result under the same account. |
| 6 | Verify MCP tool list is unchanged, cancellation/timeout closes the proxy, and failed backend operations expose only safe errors. | Sanitized observations, no credential material. |
| 7 | If feasible in the consumer environment, rotate/reconnect credentials and verify the existing MCP server observes the new authoritative registration. | New successful read-only operation without server restart; no automatic replay of a dispatched mutation. |

Record success/failure per step, relevant safe error codes and the consumer agent's sign-off. Do not mark WP5 complete for synthetic test results or a successful build. A missing provider/browser/host access is an external acceptance blocker, not permission to bypass the gate.

No release, deploy, provider-specific integration, credential export or public proxy bind is implied.
