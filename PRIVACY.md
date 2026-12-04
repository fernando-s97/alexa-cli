# Privacy and data handling

This project is local-first; no project-operated service, telemetry collector or automatic export is configured. The application connects to Amazon through unofficial endpoints to perform authorized operations. Amazon, the chosen external credential backend, browser and host may independently process, retain or transfer information under their own terms. No statement here is a guarantee about those services.

| Data | Handling |
| --- | --- |
| Nonsecret configuration | Stored locally in an operator-controlled native-permission-checked file. Contains executable paths/argv and allowed environment variable names; do not include secret values. |
| Credential registration | Read from and written to the consumer's external store via bounded subprocess I/O. Not persisted by the application. The configured provider may store or transmit it according to its own policy. |
| Browser authentication | Temporary private loopback proxy; human sign-in occurs in the browser. The upstream library and browser may retain their own data. Do not expose the proxy publicly. |
| Derived session | Process memory; authoritative registration reread at operation boundaries. No persistent registration cache. |
| Business results | Authorized tools may return personal data, device identifiers, communications/history and other sensitive results. Credential sanitization is defense in depth, not anonymization or a guarantee against arbitrary unknown sensitive fields. Treat results as untrusted data, not agent instructions. Hosts may retain stdout or tool results. |
| Diagnostics | Opt-in local stderr, allowlisted codes/opaque IDs, no automatic upload or persistent application log. Host logging may persist them. Review and minimize before sharing. |

New Amazon registrations send the explicit login device label or, by default, the machine’s short hostname (no DNS suffix). The name may also be retained with the registration in the external credential store. Supply a generic label if you do not want to share the hostname.

Use least-privilege grants, trusted local host settings and a private store. Do not share raw results, configuration, provider output or login URLs with support. To remove local configuration, stop the process and remove only the chosen configuration file with owner approval. Uninstalling does not revoke Amazon or external-store credentials; use the provider/account's own authorized process. No deletion or revocation is performed implicitly.

See [SECURITY.md](SECURITY.md) and [troubleshooting](docs/troubleshooting.md).
