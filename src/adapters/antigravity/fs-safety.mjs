/**
 * Cross-platform & Windows filesystem path safety guards (SRP).
 *
 * Blocks Windows UNC paths (including mixed-slash `\/host/share` and `/\host\share`
 * which Win32 normalizes to `\\host\share` and triggers outbound SMB/NTLMv2 leaks),
 * Win32 device namespaces (`\\?\`, `\\.\`), drive-relative paths (`C:foo`), NUL bytes,
 * and Windows reserved DOS device names (`CON`, `PRN`, `AUX`, `NUL`, `COM1`–`9`, `LPT1`–`9`).
 */

export const WINDOWS_DOS_DEVICE_RE = /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i;
const LEADING_UNC_OR_DEVICE_RE = /^(?:[\\/]{2}|[\\/][?.][\\/])/;
const WINDOWS_DRIVE_RELATIVE_RE = /^[A-Za-z]:(?![\\/])/;
const WINDOWS_DRIVE_PREFIX_RE = /^[A-Za-z]:$/;

/**
 * Returns true if `rawPath` is empty, non-string, contains NUL bytes, uses a UNC or
 * Win32 device prefix (including mixed-slash variants `\/` and `/\`), is a Windows
 * drive-relative path, or contains a reserved Windows DOS device segment.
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

  const segments = trimmed.split(/[\\/]+/).filter(Boolean);
  for (let i = 0; i < segments.length; i += 1) {
    const seg = segments[i];
    if (i === 0 && WINDOWS_DRIVE_PREFIX_RE.test(seg)) continue;
    if (WINDOWS_DOS_DEVICE_RE.test(seg)) return true;
  }
  return false;
}
