/**
 * Sidecar CLI entry point for Antigravity Statusbar (Node.js >= 24.0.0).
 *
 * Validates the Node.js runtime baseline BEFORE dynamically importing any
 * implementation modules so ESM static import hoisting can never crash ahead
 * of `assertSupportedNodeVersion()`.
 *
 * @module sidecars/statusbar/main
 */
import { assertSupportedNodeVersion } from '../../src/core/node-version-guard.mjs';

/**
 * Bootstraps the headless Statusbar sidecar after validating the Node.js runtime baseline.
 *
 * @returns {Promise<void>}
 */
async function main() {
  assertSupportedNodeVersion();
  const { startSidecar } = await import('../../src/adapters/antigravity/sidecar-entry.mjs');
  await startSidecar();
}

main().catch((err) => {
  process.stderr.write(`[antigravity-statusbar] fatal startup error: ${err?.message || String(err)}\n`);
  process.exit(1);
});
