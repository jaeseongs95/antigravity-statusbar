import { RENDERER_ENUMS as E } from './enums.mjs';

/**
 * Sidecar HTTP API client implementing `StatusbarApiPort` (SRP / DIP).
 *
 * AddonManifest.v4 Networking & Security Invariants:
 * - Routes requests through `ctx.net.fetch` (`netFetchImpl`) whenever granted by the host
 *   (Desktop `permissions.net.localLoopback` and Remote Web via Extenra Host Bridge).
 * - Eliminates non-standard userscript XHR probing and plugin-owned remote HTTPS endpoints;
 *   all host network privileges remain behind the host `ctx.net.fetch` broker.
 * - Restricts requests strictly to loopback `http://127.0.0.1|localhost|[::1]:<port>`
 *   (on Remote Web, Extenra transparently proxies `localLoopback` over the paired Host Bridge).
 * - Supports dual auth modes (`authMode: 'broker' | 'token'`):
 *   - `'broker'`: Extenra v5.0.0+ tokenless host-brokered lease auth via `ctx.net.fetch`
 *     (Fail-Closed with `ERR_BROKER_NET_FETCH_REQUIRED` if `netFetchImpl` is absent; omits `x-statusbar-token`).
 *   - `'token'`: Legacy/standalone 256-bit `x-statusbar-token` header sealed strictly inside closure scope.
 *
 * @typedef {object} StatusbarApiPort
 * @property {(pathname: string, bodyObj?: Record<string, unknown>, externalSignal?: AbortSignal | null) => Promise<Record<string, unknown>>} post
 * @property {() => boolean} isConnected
 * @property {() => boolean} isConfigured
 * @property {() => string} getBaseUrl
 * @property {(cfg: { baseUrl: string, token?: string | null, authMode?: 'broker' | 'token' }) => boolean} configure
 * @property {() => boolean} clearConnection
 * @property {() => void} abortAll
 */

/**
 * Creates a loopback-only, closure-sealed Sidecar API client with `AbortSignal.any()` cancellation.
 *
 * @param {{ baseUrl?: string | null, token?: string | null, authMode?: 'broker' | 'token', netFetchImpl?: ((url: string, init?: Record<string, unknown>) => Promise<Record<string, unknown>>) | null, fetchImpl?: typeof fetch | null }} [options]
 * @returns {StatusbarApiPort}
 */
export function createSidecarApiClient({
  baseUrl = null,
  token = null,
  authMode = E.AM.TOKEN,
  netFetchImpl = null,
  fetchImpl,
} = {}) {

  const LOOPBACK_RE = /^http:\/\/(?:127\.0\.0\.1|localhost|\[::1\]):([1-9]\d{0,4})\/?$/;

  function normUrl(raw) {
    if (typeof raw !== 'string') throw new Error(E.CE.IL);
    const t = raw.trim();
    const m = LOOPBACK_RE.exec(t);
    const p = m ? Number(m[1]) : 0;
    if (!m || !Number.isInteger(p) || p < 1 || p > 65535) {
      throw new Error(E.CE.IL);
    }
    return t.endsWith('/') ? t.slice(0, -1) : t;
  }

  function normTok(raw) {
    if (typeof raw !== 'string' || raw.trim().length < 16 || /[\x00-\x1f\x7f]/.test(raw)) {
      throw new Error(E.CE.IT);
    }
    return raw.trim();
  }

  function normMode(raw) {
    if (raw === undefined || raw === null || raw === E.AM.TOKEN) return E.AM.TOKEN;
    if (raw === E.AM.BROKER) return E.AM.BROKER;
    throw new Error(E.RE.IAM);
  }

  function brokerReqErr() {
    const e = new Error(E.RE.BNF);
    e.code = E.RE.BNF;
    return e;
  }

  let bUrl = '';
  let sTok = null;
  let aMode = normMode(authMode);
  const doNet = typeof netFetchImpl === 'function' ? netFetchImpl : null;
  const doFetch =
    fetchImpl === null
      ? null
      : typeof fetchImpl === 'function'
        ? fetchImpl
        : typeof fetch === 'function'
          ? fetch
          : null;
  const ctrls = new Set();
  let connected = false;

  if (aMode === E.AM.BROKER && !doNet) throw brokerReqErr();
  if ((baseUrl !== null && baseUrl !== undefined) || (aMode === E.AM.TOKEN && token !== null && token !== undefined)) {
    bUrl = normUrl(baseUrl);
    sTok = aMode === E.AM.BROKER ? null : normTok(token);
  }

  function abortAll() {
    for (const c of ctrls) {
      try {
        c.abort();
      } catch (err) {
        if (typeof console !== 'undefined' && typeof console.warn === 'function') {
          console.warn('[statusbar] api.abortAll:', err?.code || err?.name || 'ERR');
        }
      }
    }
    ctrls.clear();
  }

  function configure({ baseUrl: nextUrl, token: nextTok = null, authMode: nextMode = E.AM.TOKEN } = {}) {
    const m = normMode(nextMode);
    if (m === E.AM.BROKER && !doNet) throw brokerReqErr();
    const u = normUrl(nextUrl);
    const tk = m === E.AM.BROKER ? null : normTok(nextTok);
    if (u === bUrl && tk === sTok && m === aMode) return false;
    abortAll();
    bUrl = u;
    sTok = tk;
    aMode = m;
    connected = false;
    return true;
  }

  function clearConnection() {
    const had = Boolean(bUrl || sTok);
    abortAll();
    bUrl = '';
    sTok = null;
    aMode = E.AM.TOKEN;
    connected = false;
    return had;
  }

  function isConfigured() {
    return Boolean(bUrl && (aMode === E.AM.BROKER ? doNet : sTok));
  }

  function getBaseUrl() {
    return bUrl;
  }

  function invalidJsonErr(status, cause) {
    const e = new Error(E.RE.IJ, cause !== undefined ? { cause } : undefined);
    e.code = E.RE.IJ;
    if (status > 0) e.status = status;
    return e;
  }

  async function resolveStrictJson(loadFn, isOkStatus, status) {
    let parsed;
    try {
      parsed = await loadFn();
    } catch (parseErr) {
      if (isOkStatus) throw invalidJsonErr(status, parseErr);
      return {};
    }
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed;
    if (isOkStatus) throw invalidJsonErr(status);
    return {};
  }

  function parseStrictJsonObject(rawText, isOkStatus, status) {
    if (!rawText || !String(rawText).trim()) {
      if (isOkStatus && status !== 204) return Promise.reject(invalidJsonErr(status));
      return Promise.resolve({});
    }
    return resolveStrictJson(() => JSON.parse(rawText), isOkStatus, status);
  }

  async function postBroker(url, tk, m, body, signal) {
    const headers = { 'content-type': 'application/json' };
    if (m !== E.AM.BROKER && tk) headers['x-statusbar-token'] = tk;
    const resp = await doNet(url, { method: 'POST', headers, body, signal });
    if (signal?.aborted || resp?.aborted === true || resp?.reason === E.RE.AB) {
      const e = new Error(E.EN.ABORT_MSG);
      e.name = E.EN.ABORT;
      throw e;
    }
    const hasRawStatus =
      Boolean(resp && typeof resp === 'object' && Object.hasOwn(resp, 'status')) &&
      resp.status !== undefined;
    const validStatus =
      !hasRawStatus || (Number.isInteger(resp.status) && resp.status > 0);
    const status = hasRawStatus && validStatus ? resp.status : 0;
    const isOkStatus = Boolean(
      resp &&
        resp.ok !== false &&
        validStatus &&
        !(status > 0 && (status < 200 || status >= 300)),
    );
    let json = {};
    if (typeof resp?.json === 'function') {
      json =
        isOkStatus && status === 204
          ? {}
          : await resolveStrictJson(() => resp.json(), isOkStatus, status);
    } else if (typeof resp?.bodyText === 'string') {
      json = await parseStrictJsonObject(resp.bodyText, isOkStatus, status);
    } else if (isOkStatus && status !== 204) {
      throw invalidJsonErr(status);
    }
    if (!isOkStatus) {
      if (status === 0 || status >= 500 || status === 401 || status === 403) connected = false;
      const reason = resp?.reason || json?.error?.code || E.RE.HE;
      const e = new Error(json?.error?.message || resp?.reason || `HTTP ${status}`);
      if (status > 0) e.status = status;
      e.code = reason;
      if (resp?.diagnostic && typeof resp.diagnostic === 'object') e.diagnostic = resp.diagnostic;
      throw e;
    }
    connected = true;
    return json;
  }

  async function post(pathname, bodyObj, externalSignal) {
    if (aMode === E.AM.BROKER && !doNet) throw brokerReqErr();
    if (!bUrl || (aMode === E.AM.TOKEN && !sTok)) {
      const e = new Error('Sidecar connection is not configured.');
      e.code = E.RE.SC;
      throw e;
    }
    const ctrl = new AbortController();
    ctrls.add(ctrl);
    let sig = ctrl.signal;
    let onAbort = null;
    if (externalSignal) {
      if (externalSignal.aborted) {
        ctrls.delete(ctrl);
        const e = new Error(E.EN.ABORT_MSG);
        e.name = E.EN.ABORT;
        throw e;
      }
      if (typeof AbortSignal !== 'undefined' && externalSignal instanceof AbortSignal && AbortSignal.any) {
        sig = AbortSignal.any([ctrl.signal, externalSignal]);
      } else if (typeof externalSignal.addEventListener === 'function') {
        onAbort = () => ctrl.abort();
        externalSignal.addEventListener('abort', onAbort, { once: true });
      }
    }
    const url = `${bUrl}${pathname}`;
    const tk = sTok;
    const m = aMode;
    const payload = JSON.stringify(bodyObj || {});
    try {
      if (doNet) return await postBroker(url, tk, m, payload, sig);
      if (!doFetch) {
        const e = new Error('No permitted network transport available.');
        e.code = E.RE.NU;
        throw e;
      }
      const res = await doFetch(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-statusbar-token': tk },
        body: payload,
        signal: sig,
      });
      const json =
        res.status === 204
          ? {}
          : typeof res.text === 'function'
            ? await parseStrictJsonObject(await res.text(), res.ok, res.status)
            : await resolveStrictJson(() => res.json(), res.ok, res.status);
      if (!res.ok) {
        if (res.status >= 500 || res.status === 401 || res.status === 403) connected = false;
        const e = new Error(json?.error?.message || `HTTP ${res.status}`);
        e.status = res.status;
        e.code = json?.error?.code || E.RE.HE;
        throw e;
      }
      connected = true;
      return json;
    } catch (err) {
      const ab = err?.name === E.EN.ABORT || err?.message === E.EN.ABORT_MSG || sig.aborted;
      if (!ab && (err?.status === undefined || err.status >= 500 || err.status === 401 || err.status === 403)) {
        connected = false;
      }
      throw err;
    } finally {
      ctrls.delete(ctrl);
      if (onAbort && externalSignal && typeof externalSignal.removeEventListener === 'function') {
        externalSignal.removeEventListener('abort', onAbort);
      }
    }
  }

  function isConnected() {
    return connected;
  }

  return Object.freeze({
    post,
    isConnected,
    isConfigured,
    getBaseUrl,
    configure,
    clearConnection,
    abortAll,
  });
}
