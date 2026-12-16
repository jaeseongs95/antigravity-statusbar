# Security Policy

**English** | [한국어](SECURITY.ko.md)

**Please do not report security vulnerabilities through public GitHub issues, pull requests, or discussions.**

## Supported Versions

Security updates are provided for the versions listed below. Users on unsupported versions are advised to upgrade to the latest supported release.

| Version | Supported |
| --- | :---: |
| `6.0.x` | Yes |
| `< 6.0.0` | No |

## Reporting a Vulnerability

Report security vulnerabilities privately through GitHub **Private Vulnerability Reporting**:

1. Open the repository's **Security** tab → **Advisories** → **Report a vulnerability** (`https://github.com/jaeseongs95/antigravity-statusbar/security/advisories/new`).
2. Include the following details to help us triage and reproduce the report:
   - Affected version(s) and environment (OS, Node.js version, Extenra host version, Desktop vs. Remote Web surface)
   - High-level description of the vulnerability class and potential impact
   - Minimal steps to reproduce and any suggested mitigation

## Coordinated Disclosure Process

1. **Acknowledgement**: Maintainers aim to acknowledge receipt within 5 business days.
2. **Private Investigation & Fix**: We validate the report privately, develop and test a fix, and prepare a patched release.
3. **Patch Release & Advisory**: Once the patched version is published, we issue high-level release notes recommending upgrade (without exposing exploit blueprints or internal code paths) and, when applicable, publish a GitHub Security Advisory (GHSA) crediting the reporter unless anonymity is requested.

## Scope Notes

- **In scope**: The `AddonManifest.v4` modular renderer bundle (`runtime/renderer/`) and isolation boundary, local headless Sidecar HTTP API (`127.0.0.1`), host-brokered loopback lease authentication, secret-free `settingsBridge` discovery metadata handling, atomic settings storage, CLI scripts, release archive packager, and plugin installer shipped in this repository.
- **Out of scope**: Unsupported versions (`< 6.0.0`), user-modified installations, or defects solely within third-party hosts or external runtimes outside this repository's control. We still welcome notifications that help improve defensive documentation.

For an architectural overview of trust boundaries, see [Architecture and Trust Boundaries](docs/architecture/overview.md).
