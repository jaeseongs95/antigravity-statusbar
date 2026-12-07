/**
 * Sidecar CLI entry point for Antigravity Statusbar (Node.js >= 24.0.0).
 *
 * @module sidecars/statusbar/main
 */
import { assertSupportedNodeVersion } from '../../src/core/node-version-guard.mjs';
import { startSidecar } from '../../src/adapters/antigravity/sidecar-entry.mjs';

/**
 * Bootstraps the headless Statusbar sidecar after validating the Node.js runtime baseline.
 *
 * @returns {Promise<void>}
 */
async function main() {
  assertSupportedNodeVersion();
  await startSidecar();
}

main().catch((err) => {
  process.stderr.write(`[antigravity-statusbar] fatal startup error: ${err?.message || String(err)}\n`);
  process.exit(1);
});
