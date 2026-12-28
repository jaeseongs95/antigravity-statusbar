/**
 * Cross-platform & Windows filesystem path safety guards (SRP).
 *
 * Blocks Windows UNC paths (including mixed-slash `\/host/share` and `/\host\share`
 * which Win32 normalizes to `\\host\share` and triggers outbound SMB/NTLMv2 leaks),
 * Win32 device namespaces (`\\?\`, `\\.\`), drive-relative paths (`C:foo`), NUL bytes,
 * and Windows reserved DOS device names (`CON`, `PRN`, `AUX`, `NUL`, `COM1`–`9`, `LPT1`–`9`).
 */

import fs from 'node:fs';
import path from 'node:path';

import { FS_ERROR_CODE } from '../../core/model/enums.mjs';

export const WINDOWS_DOS_DEVICE_RE = /^(?:con|prn|aux|nul|conin\$|conout\$|clock\$|com[1-9]|lpt[1-9])(?:\s*(?:[.:]|$))/i;
const WINDOWS_RESERVED_BASE_RE = /^(?:CON|PRN|AUX|NUL|CONIN\$|CONOUT\$|CLOCK\$|COM[1-9]|LPT[1-9])$/i;
const LEADING_UNC_OR_DEVICE_RE = /^(?:[\\/]{2}|[\\/]\?|[\\/]\.[\\/])/;
const WINDOWS_DRIVE_RELATIVE_RE = /^[A-Za-z]:(?![\\/])/;
const WINDOWS_DRIVE_PREFIX_RE = /^[A-Za-z]:$/;
const SYSTEM_ROOT_FIRMLINKS = Object.freeze({
  '/var': 'private/var',
  '/tmp': 'private/tmp',
  '/etc': 'private/etc',
});
const MAX_ANCESTOR_HOPS = 256;

function selectPathApiForTarget(targetPath) {
  const raw = typeof targetPath === 'string' ? targetPath : '';
  if (/^[A-Za-z]:[\\/]/.test(raw) || raw.startsWith('\\\\')) {
    return path.win32;
  }
  if (raw.startsWith('/')) {
    return path.posix;
  }
  return path;
}

function isCanonicalSystemRootFirmlinkTarget(cursor, linkTarget) {
  if (typeof linkTarget !== 'string' || !Object.hasOwn(SYSTEM_ROOT_FIRMLINKS, cursor)) {
    return false;
  }
  const expected = SYSTEM_ROOT_FIRMLINKS[cursor];
  return linkTarget === expected || linkTarget === `/${expected}`;
}

function trimTrailingDotsAndSpaces(value) {
  let end = value.length;
  while (end > 0) {
    const ch = value[end - 1];
    if (ch !== '.' && ch !== ' ') break;
    end -= 1;
  }
  return end === value.length ? value : value.slice(0, end);
}

/**
 * Returns true when a single path segment resolves to a Windows reserved DOS device name
 * (including trailing spaces/dots before or after an extension, e.g. `CON..`, `NUL . .`, `COM1 .txt`).
 *
 * @param {unknown} rawSegment
 * @returns {boolean}
 */
export function isWindowsReservedDeviceSegment(rawSegment) {
  if (typeof rawSegment !== 'string') return false;
  const seg = trimTrailingDotsAndSpaces(rawSegment);
  if (!seg) return false;
  const colonIdx = seg.indexOf(':');
  const beforeColon = colonIdx === -1 ? seg : seg.slice(0, colonIdx);
  const dotIdx = beforeColon.indexOf('.');
  const baseRaw = dotIdx === -1 ? beforeColon : beforeColon.slice(0, dotIdx);
  const base = trimTrailingDotsAndSpaces(baseRaw);
  return WINDOWS_RESERVED_BASE_RE.test(base) || WINDOWS_DOS_DEVICE_RE.test(seg);
}

/**
 * Returns true if `rawPath` is empty, non-string, contains NUL bytes, uses a UNC or
 * Win32 device prefix (including mixed-slash variants `\/` and `/\` or normalized UNC roots),
 * is a Windows drive-relative path, or contains a reserved Windows DOS device segment.
 *
 * @param {unknown} rawPath
 * @returns {boolean}
 */
export function isUnsafeWindowsOrUncPath(rawPath) {
  if (typeof rawPath !== 'string') return true;
  const trimmed = rawPath.trim();
  if (!trimmed || trimmed.includes('\0')) return true;
  if (LEADING_UNC_OR_DEVICE_RE.test(trimmed)) return true;
  if (WINDOWS_DRIVE_RELATIVE_RE.test(trimmed)) return true;
  if (path.win32.normalize(trimmed).startsWith('\\\\')) return true;

  const hasLeadingSep = /^[\\/]/.test(trimmed);
  const segments = trimmed.split(/[\\/]+/).filter(Boolean);
  for (let i = 0; i < segments.length; i += 1) {
    const seg = segments[i];
    if (i === 0 && !hasLeadingSep && WINDOWS_DRIVE_PREFIX_RE.test(seg)) continue;
    if (seg.includes(':')) return true;
    if (isWindowsReservedDeviceSegment(seg)) return true;
  }
  return false;
}

/**
 * Validates `rawPath` and its resolved form against `isUnsafeWindowsOrUncPath`,
 * throwing an Error with `errorMessage` if either is unsafe.
 *
 * @param {string} rawPath
 * @param {string} [errorMessage]
 * @param {(p: string) => string} [resolveFn]
 * @returns {string}
 */
export function resolveSafeLocalPath(rawPath, errorMessage = FS_ERROR_CODE.UNSAFE_PATH, resolveFn = path.resolve) {
  if (isUnsafeWindowsOrUncPath(rawPath)) {
    throw new Error(errorMessage);
  }
  const resolved = resolveFn(rawPath);
  if (isUnsafeWindowsOrUncPath(resolved)) {
    throw new Error(errorMessage);
  }
  return resolved;
}

/**
 * Walks every existing path segment from filesystem root to `targetPath` using `lstatSync`
 * directly (never `existsSync`), throwing `ERR_SYMLINK_FORBIDDEN` if any ancestor or leaf
 * segment is a symlink/NTFS junction and `ERR_NOT_A_DIRECTORY` if any intermediate ancestor
 * segment is a non-directory (eliminating Windows `ENOENT` vs POSIX `ENOTDIR` divergence).
 *
 * @param {string} targetPath
 * @param {{ lstatSync?: Function, readlinkSync?: Function }} [fsApi=fs]
 * @returns {void}
 */
export function assertNoSymlinkAncestors(targetPath, fsApi = fs) {
  const pathApi = selectPathApiForTarget(targetPath);
  const resolved = pathApi.resolve(targetPath);
  const parsed = pathApi.parse(resolved);
  const tail = resolved.slice(parsed.root.length);
  const segments = tail.split(/[\\/]+/).filter(Boolean);
  if (segments.length > MAX_ANCESTOR_HOPS) {
    throw new Error(FS_ERROR_CODE.PATH_TOO_DEEP);
  }

  let cursor = parsed.root;
  for (let i = 0; i < segments.length; i += 1) {
    cursor = pathApi.join(cursor, segments[i]);
    let st;
    try {
      st = fsApi.lstatSync(cursor);
    } catch (err) {
      if (err && err.code === FS_ERROR_CODE.ENOENT) {
        break;
      }
      throw err;
    }
    if (st && st.isSymbolicLink()) {
      if (i === 0 && Object.hasOwn(SYSTEM_ROOT_FIRMLINKS, cursor) && typeof fsApi.readlinkSync === 'function') {
        let target = null;
        try {
          target = fsApi.readlinkSync(cursor);
        } catch (readlinkErr) {
          if (readlinkErr?.code !== FS_ERROR_CODE.EINVAL && readlinkErr?.code !== FS_ERROR_CODE.ENOENT) {
            throw readlinkErr;
          }
        }
        if (isCanonicalSystemRootFirmlinkTarget(cursor, target)) {
          continue;
        }
      }
      throw new Error(FS_ERROR_CODE.SYMLINK_FORBIDDEN);
    }
    if (i < segments.length - 1 && st && typeof st.isDirectory === 'function' && !st.isDirectory()) {
      const err = new Error(`${FS_ERROR_CODE.NOT_A_DIRECTORY}: ${cursor}`);
      err.code = FS_ERROR_CODE.ENOTDIR;
      throw err;
    }
  }
}

/**
 * Asynchronous counterpart of `assertNoSymlinkAncestors` using `fs.promises.lstat`
 * so async request handlers and publishers never block the event loop.
 *
 * @param {string} targetPath
 * @param {{ lstat?: Function, readlink?: Function }} [fspApi=fs.promises]
 * @returns {Promise<void>}
 */
export async function assertNoSymlinkAncestorsAsync(
  targetPath,
  fspApi = fs.promises,
) {
  const pathApi = selectPathApiForTarget(targetPath);
  const resolved = pathApi.resolve(targetPath);
  const parsed = pathApi.parse(resolved);
  const tail = resolved.slice(parsed.root.length);
  const segments = tail.split(/[\\/]+/).filter(Boolean);
  if (segments.length > MAX_ANCESTOR_HOPS) {
    throw new Error(FS_ERROR_CODE.PATH_TOO_DEEP);
  }

  let cursor = parsed.root;
  for (let i = 0; i < segments.length; i += 1) {
    cursor = pathApi.join(cursor, segments[i]);
    let st;
    try {
      st = await fspApi.lstat(cursor);
    } catch (err) {
      if (err && err.code === FS_ERROR_CODE.ENOENT) {
        break;
      }
      throw err;
    }
    if (st && st.isSymbolicLink()) {
      if (i === 0 && Object.hasOwn(SYSTEM_ROOT_FIRMLINKS, cursor) && typeof fspApi.readlink === 'function') {
        let target = null;
        try {
          target = await fspApi.readlink(cursor);
        } catch (readlinkErr) {
          if (readlinkErr?.code !== FS_ERROR_CODE.EINVAL && readlinkErr?.code !== FS_ERROR_CODE.ENOENT) {
            throw readlinkErr;
          }
        }
        if (isCanonicalSystemRootFirmlinkTarget(cursor, target)) {
          continue;
        }
      }
      throw new Error(FS_ERROR_CODE.SYMLINK_FORBIDDEN);
    }
    if (i < segments.length - 1 && st && typeof st.isDirectory === 'function' && !st.isDirectory()) {
      const err = new Error(`${FS_ERROR_CODE.NOT_A_DIRECTORY}: ${cursor}`);
      err.code = FS_ERROR_CODE.ENOTDIR;
      throw err;
    }
  }
}
