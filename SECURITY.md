# Security Policy

## Supported versions

Security fixes are provided for the latest released version. Please make sure
you are running the most recent release before reporting an issue.

## Security model

The OctoPrint Log Monitor plugin reads log files produced by OctoPrint and
streams their content to authenticated users through OctoPrint's existing
web interface. The following security assumptions apply:

- **Authentication is provided by OctoPrint.** All plugin routes are served
  through OctoPrint's authenticated web interface under `/plugin/logmonitor/*`.
  The plugin does not implement its own authentication mechanism.
- **The OctoPrint host is trusted.** The plugin runs with the same OS-level
  privileges as OctoPrint itself. If OctoPrint is compromised, the plugin
  offers no additional isolation.
- **Log files may contain sensitive information.** OctoPrint log files can
  contain passwords, API keys, email addresses, and other personal data.
  Access should be restricted to trusted administrators only. The optional
  **Mask sensitive log content** setting (`mask_log_content`) can redact
  common sensitive patterns (API keys, passwords, emails) before they reach
  the browser, but it is not a substitute for proper access control.

### Built-in security controls

| Control                       | Details                                                                                                                                                                                                                                                                                                           |
| ----------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Path traversal prevention** | All file names supplied by API callers pass through the single `_resolve_log_path()` chokepoint, which validates with `validate_filename()` and `is_safe_path()` before any filesystem access. Absolute paths, `..` components, and symlink escapes are rejected with HTTP 400/403 and logged as security events. |
| **File-size guard**           | Files larger than 1 GiB are rejected to prevent memory exhaustion (HTTP 413).                                                                                                                                                                                                                                     |
| **Rate limiting**             | The search endpoint enforces a sliding-window rate limit (10 requests / minute per client IP (Internet Protocol) address) to mitigate abuse (HTTP 429).                                                                                                                                                           |
| **Input validation**          | `offset`, `limit`, severity level strings, and all JSON payloads are validated; bad input returns HTTP 400.                                                                                                                                                                                                       |
| **Generic error responses**   | Internal exception messages, stack traces, and file paths are written to OctoPrint's server log only and are never returned to API callers.                                                                                                                                                                       |
| **Sensitive data masking**    | When `mask_log_content` is enabled in plugin settings, streamed log lines are scanned for API keys, passwords, Bearer tokens, and email addresses and the values are replaced with `[REDACTED]`.                                                                                                                  |
| **Audit logging**             | Path traversal attempts, rate-limit violations, and invalid filename submissions are logged as `[SECURITY]` events in OctoPrint's server log.                                                                                                                                                                     |
| **Thread safety**             | Shared state (alert counters, alert history, tailer references) is protected by `threading.Lock()` instances to prevent race conditions.                                                                                                                                                                          |

### Known limitations

- **No per-user access control beyond OctoPrint roles.** Any authenticated
  OctoPrint user who can reach the plugin's API can read any log file in
  OctoPrint's log directory.
- **WebSocket transport security depends on your OctoPrint deployment.** If
  OctoPrint is served without TLS (HTTP instead of HTTPS), log content is
  transmitted in plaintext. Use a reverse proxy with TLS termination in
  production.
- **Sensitive data masking is best-effort.** The regex patterns cover common
  cases (passwords, API keys, Bearer tokens, email addresses) but cannot
  detect all possible sensitive values. Do not rely on masking as the sole
  protection for highly confidential log data.

## Reporting a vulnerability

**Please do not open a public GitHub issue for security vulnerabilities.**

Report it privately through GitHub's
[private vulnerability reporting](https://github.com/Ajimaru/OctoPrint-LogMonitor/security/advisories/new)
or by email to **ajimaru_gdr [at] pm [dot] me**. Include:

- A description of the vulnerability and its potential impact.
- Steps to reproduce or a proof-of-concept (if safe to share).
- Any suggested mitigations you are aware of.

You will receive an acknowledgement of your report, followed by a status update
once it has been reviewed. If the issue is confirmed, a patch and coordinated
disclosure will follow as quickly as possible.

## Scope

Issues in scope for this project:

- Path traversal or arbitrary file read.
- Authentication bypasses.
- Denial of service via resource exhaustion.
- Information disclosure (internal paths, stack traces, sensitive data).
- Injection attacks, including regex denial of service (ReDoS) and OS command
  injection.

Out of scope:

- Vulnerabilities in OctoPrint itself — please report those to the
  [OctoPrint project](https://github.com/OctoPrint/OctoPrint/security).
- Issues that require physical access to the host machine.
- Social-engineering attacks.
- Vulnerabilities in third-party dependencies — please report those to their
  maintainers.
