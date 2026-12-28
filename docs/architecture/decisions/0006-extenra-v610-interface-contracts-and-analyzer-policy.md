# ADR-0006: Extenra `v6.1.0` Interface Contracts, `AnalyzerPolicyV1`, and `TestHarnessV1` Alignment

- **Status**: Accepted
- **Date**: 2026-12-28
- **Related**: [ADR-0005](0005-modular-renderer-bundle-addon-manifest-v4.md)

## Context

Extenra `v6.1.0` introduced formal interface contracts and isolation hardening across the addon platform:

1. **`AnalyzerPolicyV1`** (`ag-addon check --policy 1 --format json|text`): Enforces strict cross-module static analysis diagnostics (`EXA-*`), rejecting dynamic rest-parameter forwarding, parameter-mutating DOM helpers, recursive DOM tree traversal that overflows fixed-point depth, and dynamic computed property dispatch.
2. **Closed Shadow DOM Overlay Encapsulation & Public `TestHarnessV1`**: Encapsulates overlay chrome and canvas bodies behind closed Shadow DOM boundaries and exposes stable snapshot/action APIs (`getOverlays`, `triggerOverlayNode`, `getToasts`, `getMountedArtifactSummary`, `markHostIgnored`) rather than internal `data-addon-host-*` DOM markers.
3. **Native CommonJS Loading in `mountPluginDir()`**: Loads modular `rendererBundle` entry files directly via Node's native `require()` without dynamic `vm.compileFunction` wrappers. Because `antigravity-statusbar` declares `"type": "module"` in its root `package.json`, `.js` files under `runtime/renderer/` require a local CommonJS package boundary.

## Decision

1. **Zero-Diagnostic `AnalyzerPolicyV1` Compliance**:
   - Replace dynamic rest-parameter adapters (`bindOpt`, `appendAll`, `call`) with explicit static bindings and direct DOM appends.
   - Replace recursive DOM walks (`indexSurfaceNodes`, `singleDesc`) with bounded iterative stacks and explicit `for..of` loops.
   - Partition large mutable controller state containers into focused sub-objects and eliminate spread-wrapped parameter helpers (`wrapCanvasHandle`).
   - Emit `runtime/renderer/package.json` (`{ "type": "commonjs" }`) inside the deterministic modular bundle so native Node `require()` resolves `runtime/renderer/index.js` as CommonJS inside an ESM repository.
2. **Public Host Contract & `TestHarnessV1` Decoupling**:
   - Remove all direct `data-addon-host-*` attribute checks from production renderer modules, relying solely on `ctx.dom.isElementInsideIgnored(...)` and owned node references.
   - Migrate SDK parity tests to `TestHarnessV1` public APIs and assert zero leaked mounted artifacts on `disposePlugin()`.
   - Set `compatibility.minHostVersion` to `"6.1.0"` and pin CI to Extenra `v6.1.0` with `ag-addon check --policy 1 --format text`.

## Consequences

- **Positive**: `ag-addon check --policy 1` passes with `ok: true` and zero diagnostics across all 13 bundle files, `mountPluginDir()` executes natively on both Desktop and Remote Web surfaces, and overlay chrome/isolation changes in future Extenra releases no longer break statusbar runtime code or tests.
- **Trade-offs**: Upgrading to `antigravity-statusbar` `v6.1.0` requires Extenra `>= 6.1.0` and a one-time Merkle SHA-256 trust pin approval.
