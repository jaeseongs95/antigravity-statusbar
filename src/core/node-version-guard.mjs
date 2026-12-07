/**
 * Node.js runtime minimum-version policy and fail-fast guard for Statusbar v4+.
 * Zero external dependencies and strictly vendor-neutral.
 */

export const MIN_NODE_MAJOR = 24;
export const MIN_NODE_RANGE = '>=24.0.0';

const MAX_VERSION_LENGTH = 256;
const STRICT_NODE_SEMVER_RE =
  /^v?(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?(?:\+([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?$/;

/**
 * @typedef {object} NodeVersionCheckResult
 * @property {boolean} ok - Whether the detected Node.js version satisfies the SemVer `>= <minMajor>.0.0` requirement.
 * @property {number | null} major - Parsed major version number, or `null` when malformed.
 * @property {string} version - Raw version string inspected.
 * @property {number} minMajor - Required minimum Node.js major version.
 * @property {string | null} reason - Error code (`ERR_UNSUPPORTED_NODE_VERSION`) when unsupported, otherwise `null`.
 * @property {string | null} message - Human-readable diagnostic message when unsupported, otherwise `null`.
 */

/**
 * Strictly parses a SemVer 2.0.0 Node.js version string with full end-anchor validation.
 * Rejects trailing garbage (e.g. `24.0.0garbage`), 4-part versions (`24.0.0.1`), and leading zeros.
 *
 * @param {unknown} versionStr
 * @returns {{ major: number, minor: number, patch: number, prerelease: string | null, build: string | null } | null}
 */
function parseNodeSemver(versionStr) {
  if (typeof versionStr !== 'string') return null;
  const trimmed = versionStr.trim();
  if (!trimmed || trimmed.length > MAX_VERSION_LENGTH) return null;
  const match = STRICT_NODE_SEMVER_RE.exec(trimmed);
  if (!match) return null;
  const major = Number.parseInt(match[1], 10);
  const minor = Number.parseInt(match[2], 10);
  const patch = Number.parseInt(match[3], 10);
  if (
    !Number.isSafeInteger(major) ||
    !Number.isSafeInteger(minor) ||
    !Number.isSafeInteger(patch)
  ) {
    return null;
  }
  return {
    major,
    minor,
    patch,
    prerelease: match[4] ?? null,
    build: match[5] ?? null,
  };
}

/**
 * Parses the major version number from a strict SemVer Node.js version string
 * (e.g. `"24.19.0"`, `"v24.19.0"`, or `"25.1.0-nightly"`). Returns `null` for malformed strings.
 *
 * @param {unknown} versionStr
 * @returns {number | null}
 */
export function parseNodeMajor(versionStr) {
  const parsed = parseNodeSemver(versionStr);
  return parsed ? parsed.major : null;
}

/**
 * Evaluates whether a Node.js runtime version satisfies the SemVer `>= <minMajor>.0.0` baseline.
 * Pre-releases of `<minMajor>.0.0` (e.g. `24.0.0-pre`, `24.0.0-rc.1`) precede `<minMajor>.0.0`
 * under SemVer 2.0.0 and are rejected.
 *
 * @param {string} [versionStr=process.versions.node]
 * @param {number} [minMajor=MIN_NODE_MAJOR]
 * @returns {NodeVersionCheckResult}
 */
export function checkNodeVersion(versionStr = process.versions.node, minMajor = MIN_NODE_MAJOR) {
  const normalized = typeof versionStr === 'string' ? versionStr.trim() : '';
  const parsed = parseNodeSemver(normalized);
  const major = parsed ? parsed.major : null;
  const satisfies =
    parsed !== null &&
    (parsed.major > minMajor ||
      (parsed.major === minMajor && (parsed.minor > 0 || parsed.patch > 0 || !parsed.prerelease)));
  if (satisfies) {
    return Object.freeze({
      ok: true,
      major,
      version: normalized,
      minMajor,
      reason: null,
      message: null,
    });
  }
  const display = normalized || 'unknown';
  return Object.freeze({
    ok: false,
    major,
    version: display,
    minMajor,
    reason: 'ERR_UNSUPPORTED_NODE_VERSION',
    message: `Statusbar runtime requires Node.js >= ${minMajor}.0.0 (detected: ${display}). Please upgrade Node.js to v${minMajor} LTS or newer.`,
  });
}

/**
 * Asserts that the current or provided Node.js version meets the minimum supported major version.
 * Throws an `Error` with `.code = 'ERR_UNSUPPORTED_NODE_VERSION'` when unsupported.
 *
 * @param {string} [versionStr=process.versions.node]
 * @param {number} [minMajor=MIN_NODE_MAJOR]
 * @returns {NodeVersionCheckResult}
 */
export function assertSupportedNodeVersion(versionStr = process.versions.node, minMajor = MIN_NODE_MAJOR) {
  const result = checkNodeVersion(versionStr, minMajor);
  if (!result.ok) {
    const err = new Error(result.message);
    err.code = result.reason;
    throw err;
  }
  return result;
}

/**
 * Entrypoint fail-fast guard executed before dynamically importing implementation modules.
 * In CLI mode (`isCli === true`), prints a uniform diagnostic line to `stderr` and exits with code 1.
 * In programmatic import mode (`isCli === false`), rethrows the `ERR_UNSUPPORTED_NODE_VERSION` error.
 *
 * @param {{
 *   label: string,
 *   isCli: boolean,
 *   versionStr?: string,
 *   minMajor?: number,
 *   stderrWrite?: (msg: string) => void,
 *   exit?: (code: number) => never,
 * }} options
 * @returns {NodeVersionCheckResult}
 */
export function enforceEntrypointNodeVersion({
  label,
  isCli,
  versionStr = process.versions.node,
  minMajor = MIN_NODE_MAJOR,
  stderrWrite = (msg) => process.stderr.write(msg),
  exit = (code) => process.exit(code),
}) {
  try {
    return assertSupportedNodeVersion(versionStr, minMajor);
  } catch (err) {
    if (!isCli) throw err;
    stderrWrite(`[${label}] failed: ${err?.message || String(err)}\n`);
    return exit(1);
  }
}
