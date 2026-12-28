/**
 * Zero-dependency no-op metadata tag helpers recognized statically by
 * Veridger (`ledger-cli tests-scan`) for linking `node:test` suites and
 * individual tests to server-issued Veridger test case IDs.
 */

/**
 * Declares the Veridger test kind for the enclosing test file.
 * @param {'UNIT' | 'INT' | 'E2E' | 'SEC' | 'UI' | 'CLI' | 'MIG' | 'MANUAL'} _kind
 */
export function veridgerKind(_kind) {
  // Static metadata marker for Veridger tests-scan
}

/**
 * Associates a `node:test` test callback with one or more Veridger test case IDs.
 * @template {Function} T
 * @param {string | string[]} _caseId
 * @param {T} fn
 * @returns {T}
 */
export function veridgerCase(_caseId, fn) {
  return fn;
}
