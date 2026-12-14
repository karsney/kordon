# Security Policy

## Supported Versions

Only the current release series receives security updates.

| Version | Supported |
| --- | --- |
| 1.5.x | Yes |
| < 1.5.0 | No |

## Reporting a Vulnerability

Please report security issues privately through GitHub Security Advisories rather than opening a public issue:

https://github.com/karsney/kordon/security/advisories/new

Include as much detail as needed to reproduce the issue, such as affected component, Kordon version, Windows version, and reproduction steps.

NEVER include invite links, private server URLs, room PINs, tokens, or `.kordon` profile backup files in public issues, pull requests, or discussions. `.kordon` backup files are unencrypted JSON containing your session credentials and saved server invites.

## Response Expectations

Kordon is maintained on a best-effort volunteer basis. We aim to acknowledge private vulnerability reports within 7 days and coordinate a fix or mitigation before public disclosure when confirmed.

## Code Signing Policy

Free code signing provided by [SignPath.io](https://signpath.io/), using a certificate by [SignPath Foundation](https://signpath.org/).

### Build and Signing Governance

- **Source and Build Integrity:** Official Windows installers are built exclusively from this public repository on GitHub-hosted runners (`windows-latest`) via `.github/workflows/release.yml`.
- **Team Roles:** Maintainer, Reviewer, and Approver: `@karsney`.
- **Build Verification:** Every release publishes `SHA256SUMS.txt`, Tauri updater `.sig` signatures, and cryptographic GitHub Build Provenance Attestations (`actions/attest-build-provenance`).

### Privacy Policy

Kordon desktop releases collect zero telemetry, analytics, crash uploads, or usage tracking data. Signaling and optional chat history run only on the server operator's own Cloudflare Workers instance, and all voice, video, and screen sharing streams are encrypted peer-to-peer over WebRTC.
