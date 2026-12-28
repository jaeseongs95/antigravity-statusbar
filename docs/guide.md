# Documentation Index

**English** | [한국어](guide.ko.md) · [README](../README.md)

Use this index to find the right document for your goal. Each document serves one purpose based on the Diátaxis structure.

## Tutorials (Learn by doing)

- [Getting Started](tutorials/getting-started.md) — Install `antigravity-statusbar`, approve its Extenra trust pin, and verify live context and quota metrics.

## How-to Guides (Solve a specific task)

- [Installation Guide](guides/installation.md) — Install, upgrade, approve trust pins, and pair with Remote Web.
- [Operations Guide](guides/operations.md) — Manage custom statusbar buttons, back up or restore settings, and troubleshoot common issues.
- [Migration Guide](guides/migration.md) — Upgrade from legacy v2 setups or migrate peer plugins from `window.statusbarAddons` to `ctx.ui.registerStatusItem`.

## Reference (Exact technical facts)

- [CLI Reference](reference/cli.md) — Commands, flags, environment precedence, and exit behavior for all scripts.
- [Configuration Reference](reference/configuration.md) — Environment variables, `settings.json` schema, limit bounds, and manifest settings.
- [API Reference](reference/api.md) — Local Sidecar HTTP endpoints, `host.statusbar` delegation contract, and domain error codes.

## Explanation & Architecture (Understand why)

- [Core Concepts](architecture/concepts.md) — 4-tier soft context limits, pure silent `/compact`, subagent protection, and guarded auto-resume.
- [Architecture and Trust Boundaries](architecture/overview.md) — Hexagonal module layout, 3-Tier UI surfaces, data flow, and security boundaries.
- [Architecture Decision Records](architecture/decisions/README.md) — Immutable records of key design decisions.
- [Security Policy](../SECURITY.md) — Supported versions and private vulnerability reporting process.
