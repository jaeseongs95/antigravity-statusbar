/**
 * Node.js runtime minimum-version policy and fail-fast guard for Statusbar v4+.
 * Zero external dependencies and strictly vendor-neutral.
 */

export const MIN_NODE_MAJOR = 24;
export const MIN_NODE_RANGE = '>=24.0.0';

const MAX_VERSION_LENGTH = 256;
// Kept standalone (zero imports) because entrypoints hoist this guard before loading submodules.
const UNKNOWN_VERSION_LABEL = 'unknown';
const STRICT_NODE_SEMVER_RE =
  /^v?(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?(?:\+([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?$/;
const NUMERIC_LEADING_ZERO_RE = /^0\d+$/;

/**
 * Checks whether a SemVer 2.0.0 pre-release string contains any numeric-only identifier
 * with a forbidden leading zero (SemVer 2.0.0 §9, e.g. `01`, `00`, `alpha.01`).
 * Alphanumeric identifiers like `01a` or `0-1` and single `0` are valid.
 *
 * @param {string | null} prerelease
 * @returns {boolean}
 */
function hasInvalidNumericPrerelease(prerelease) {
  if (!prerelease) return false;
  for (const identifier of prerelease.split('.')) {
    if (NUMERIC_LEADING_ZERO_RE.test(identifier)) {
      return true;
    }
  }
  return false;
}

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
  const prerelease = match[4] ?? null;
  if (hasInvalidNumericPrerelease(prerelease)) {
    return null;
  }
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
    prerelease,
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
 * Validates whether a version string (without leading `v`) strictly conforms to SemVer 2.0.0,
 * including §9 rejection of numeric-only pre-release identifiers with leading zeros.
 *
 * @param {unknown} versionStr
 * @returns {boolean}
 */
export function isStrictSemver(versionStr) {
  if (typeof versionStr !== 'string') return false;
  const trimmed = versionStr.trim();
  if (!trimmed || trimmed.startsWith('v')) return false;
  return parseNodeSemver(trimmed) !== null;
}

/**
 * Determines whether the current module was invoked directly as a CLI entrypoint,
 * canonicalizing symlinks and Windows NTFS junctions via `realpathSync` (with `resolvePath`
 * fallback) and probing filesystem case equivalence via `statSync` (`dev`/`ino` equality)
 * without OS-name branching.
 *
 * @param {string} entryPath
 * @param {unknown} argv1
 * @param {{
 *   realpathSync?: (p: string) => string,
 *   resolvePath?: (p: string) => string,
 *   statSync?: (p: string, opts?: { bigint?: boolean }) => { dev?: number | bigint, ino?: number | bigint },
 *   caseInsensitive?: boolean,
 * }} [options={}]
 * @returns {boolean}
 */
export function isCliEntrypoint(
  entryPath,
  argv1,
  { realpathSync, resolvePath = (p) => p, statSync, caseInsensitive } = {},
) {
  if (typeof entryPath !== 'string' || !entryPath || typeof argv1 !== 'string' || !argv1) {
    return false;
  }
  const canonicalize = (target) => {
    const resolved = resolvePath(target);
    if (typeof realpathSync === 'function') {
      const nativeRealpath =
        typeof realpathSync.native === 'function' ? realpathSync.native : realpathSync;
      try {
        return nativeRealpath(resolved);
      } catch (err) {
        if (!err || typeof err !== 'object' || typeof err.code !== 'string') {
          throw err;
        }
        return resolved;
      }
    }
    return resolved;
  };
  const left = canonicalize(argv1);
  const right = canonicalize(entryPath);
  if (left === right) {
    return true;
  }
  if (left.toLowerCase() !== right.toLowerCase()) {
    return false;
  }
  if (typeof caseInsensitive === 'boolean') {
    return caseInsensitive;
  }
  if (typeof statSync === 'function') {
    try {
      const leftStat = statSync(left, { bigint: true });
      const rightStat = statSync(right, { bigint: true });
      return Boolean(
        leftStat &&
          rightStat &&
          leftStat.ino !== undefined &&
          rightStat.ino !== undefined &&
          leftStat.ino !== 0 &&
          leftStat.ino !== 0n &&
          leftStat.dev === rightStat.dev &&
          leftStat.ino === rightStat.ino,
      );
    } catch (err) {
      if (!err || typeof err !== 'object' || typeof err.code !== 'string') {
        throw err;
      }
      return false;
    }
  }
  return false;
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
  const display = normalized || UNKNOWN_VERSION_LABEL;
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
