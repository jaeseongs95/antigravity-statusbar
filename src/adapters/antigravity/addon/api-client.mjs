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
export function createSidecarApiClient(options = {}) {
  const ownHas = Object.hasOwn;
  const hasOwn = (obj, key) => obj !== null && (typeof obj === 'object' || typeof obj === 'function') && ownHas(obj, key);
  const trimSafe = (raw) => {
    if (typeof raw !== 'string') return '';
    let s = 0;
    let e = raw.length;
    while (s < e) {
      const ch = raw[s];
      if (ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r' || ch === '\f' || ch === '\v' || ch === '\u00a0' || ch === '\ufeff') s += 1;
      else break;
    }
    while (e > s) {
      const ch = raw[e - 1];
      if (ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r' || ch === '\f' || ch === '\v' || ch === '\u00a0' || ch === '\ufeff') e -= 1;
      else break;
    }
    if (s === 0 && e === raw.length) return raw;
    let out = '';
    for (let i = s; i < e; i += 1) out += raw[i];
    return out;
  };

  const optsObj = options && typeof options === 'object' ? options : null;
  const baseUrl = optsObj && ownHas(optsObj, 'baseUrl') ? optsObj.baseUrl : null;
  const token = optsObj && ownHas(optsObj, 'token') ? optsObj.token : null;
  const authMode = optsObj && ownHas(optsObj, 'authMode') ? optsObj.authMode : E.AM.TOKEN;
  const doNet =
    optsObj && ownHas(optsObj, 'netFetchImpl') && typeof optsObj.netFetchImpl === 'function'
      ? optsObj.netFetchImpl
      : null;
  const hasFetchOpt = Boolean(optsObj && ownHas(optsObj, 'fetchImpl'));
  const fetchImpl = hasFetchOpt ? optsObj.fetchImpl : undefined;

  const LOOPBACK_RE = /^http:\/\/(?:127\.0\.0\.1|localhost|\[::1\]):([1-9]\d{0,4})\/?$/;

  function normUrl(raw) {
    if (typeof raw !== 'string') throw new Error(E.CE.IL);
    const t = trimSafe(raw);
    const m = LOOPBACK_RE.exec(t);
    const p = m ? Number(m[1]) : 0;
    if (!m || !Number.isInteger(p) || p < 1 || p > 65535) {
      throw new Error(E.CE.IL);
    }
    if (t.length > 0 && t[t.length - 1] === '/') {
      let stripped = '';
      for (let i = 0; i < t.length - 1; i += 1) stripped += t[i];
      return stripped;
    }
    return t;
  }

  function normTok(raw) {
    if (typeof raw !== 'string') throw new Error(E.CE.IT);
    const trimmed = trimSafe(raw);
    if (trimmed.length < 16 || /[\x00-\x1f\x7f]/.test(raw)) {
      throw new Error(E.CE.IT);
    }
    return trimmed;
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
  const doFetch =
    fetchImpl === null
      ? null
      : typeof fetchImpl === 'function'
        ? fetchImpl
        : typeof fetch === 'function'
          ? fetch
          : null;
  let ctrlsHead = null;
  let connected = false;

  function addCtrl(ctrl) {
    const node = Object.create(null);
    node.ctrl = ctrl;
    node.next = ctrlsHead;
    ctrlsHead = node;
    return node;
  }

  function removeCtrl(target) {
    let prev = null;
    let cur = ctrlsHead;
    while (cur) {
      if (cur === target) {
        if (prev) prev.next = cur.next;
        else ctrlsHead = cur.next;
        cur.next = null;
        return;
      }
      prev = cur;
      cur = cur.next;
    }
  }

  if (aMode === E.AM.BROKER && !doNet) throw brokerReqErr();
  if ((baseUrl !== null && baseUrl !== undefined) || (aMode === E.AM.TOKEN && token !== null && token !== undefined)) {
    bUrl = normUrl(baseUrl);
    sTok = aMode === E.AM.BROKER ? null : normTok(token);
  }

  function abortAll() {
    let cur = ctrlsHead;
    ctrlsHead = null;
    while (cur) {
      const next = cur.next;
      cur.next = null;
      const c = cur.ctrl;
      cur = next;
      try {
        c.abort();
      } catch (err) {
        if (typeof console !== 'undefined' && typeof console.warn === 'function') {
          const errCode = hasOwn(err, 'code') ? err.code : undefined;
          const errName = hasOwn(err, 'name') ? err.name : undefined;
          console.warn('[statusbar] api.abortAll:', errCode || errName || 'ERR');
        }
      }
    }
  }

  function configure(rawCfg = {}) {
    const nextUrl = (hasOwn(rawCfg, 'baseUrl') ? rawCfg.baseUrl : undefined);
    const nextTok = (hasOwn(rawCfg, 'token') ? rawCfg.token : undefined) ?? null;
    const nextMode = (hasOwn(rawCfg, 'authMode') ? rawCfg.authMode : undefined) ?? E.AM.TOKEN;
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
    if (!rawText || !trimSafe(String(rawText))) {
      if (isOkStatus && status !== 204) return Promise.reject(invalidJsonErr(status));
      return Promise.resolve({});
    }
    return resolveStrictJson(() => JSON.parse(rawText), isOkStatus, status);
  }

  async function postBroker(url, tk, m, body, signal) {
    const headers = { 'content-type': 'application/json' };
    if (m !== E.AM.BROKER && tk) headers['x-statusbar-token'] = tk;
    const resp = await doNet(url, { method: 'POST', headers, body, signal });
    const respAborted = (hasOwn(resp, 'aborted') ? resp.aborted : undefined) === true;
    const respReason = (hasOwn(resp, 'reason') ? resp.reason : undefined);
    if (signal?.aborted || respAborted || respReason === E.RE.AB) {
      const e = new Error(E.EN.ABORT_MSG);
      e.name = E.EN.ABORT;
      throw e;
    }
    const rawStatus = (hasOwn(resp, 'status') ? resp.status : undefined);
    const hasRawStatus = rawStatus !== undefined;
    const validStatus =
      !hasRawStatus || (Number.isInteger(rawStatus) && rawStatus > 0);
    const status = hasRawStatus && validStatus ? rawStatus : 0;
    const respOk = (hasOwn(resp, 'ok') ? resp.ok : undefined);
    const isOkStatus = Boolean(
      resp &&
        typeof resp === 'object' &&
        respOk !== false &&
        validStatus &&
        !(status > 0 && (status < 200 || status >= 300)),
    );
    const respJsonFn = (hasOwn(resp, 'json') ? resp.json : undefined);
    const respBodyText = (hasOwn(resp, 'bodyText') ? resp.bodyText : undefined);
    let json = {};
    if (typeof respJsonFn === 'function') {
      json =
        isOkStatus && status === 204
          ? {}
          : await resolveStrictJson(() => resp.json(), isOkStatus, status);
    } else if (typeof respBodyText === 'string') {
      json = await parseStrictJsonObject(respBodyText, isOkStatus, status);
    } else if (isOkStatus && status !== 204) {
      throw invalidJsonErr(status);
    }
    if (!isOkStatus) {
      if (status === 0 || status >= 500 || status === 401 || status === 403) connected = false;
      const errObj = (hasOwn(json, 'error') ? json.error : undefined);
      const jsonErrCode = (hasOwn(errObj, 'code') ? errObj.code : undefined);
      const jsonErrMsg = (hasOwn(errObj, 'message') ? errObj.message : undefined);
      const reason =
        (typeof respReason === 'string' && respReason) ||
        (typeof jsonErrCode === 'string' && jsonErrCode) ||
        E.RE.HE;
      const e = new Error(
        (typeof jsonErrMsg === 'string' && jsonErrMsg) ||
          (typeof respReason === 'string' && respReason) ||
          `HTTP ${status}`,
      );
      if (status > 0) e.status = status;
      e.code = reason;
      const respDiag = (hasOwn(resp, 'diagnostic') ? resp.diagnostic : undefined);
      if (respDiag && typeof respDiag === 'object') e.diagnostic = respDiag;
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
    if (typeof pathname !== 'string' || pathname.length === 0 || pathname[0] !== '/') {
      const e = new Error('Invalid API pathname.');
      e.code = E.CE.IL;
      throw e;
    }
    const ctrl = new AbortController();
    const ctrlNode = addCtrl(ctrl);
    let sig = ctrl.signal;
    let onAbort = null;
    if (externalSignal) {
      if (externalSignal.aborted) {
        removeCtrl(ctrlNode);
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
        const errObj = (hasOwn(json, 'error') ? json.error : undefined);
        const e = new Error((hasOwn(errObj, 'message') ? errObj.message : undefined) || `HTTP ${res.status}`);
        e.status = res.status;
        e.code = (hasOwn(errObj, 'code') ? errObj.code : undefined) || E.RE.HE;
        throw e;
      }
      connected = true;
      return json;
    } catch (err) {
      const errName = (hasOwn(err, 'name') ? err.name : undefined);
      const errMsg = (hasOwn(err, 'message') ? err.message : undefined);
      const errStatus = (hasOwn(err, 'status') ? err.status : undefined);
      const ab = errName === E.EN.ABORT || errMsg === E.EN.ABORT_MSG || sig.aborted;
      if (!ab && (errStatus === undefined || errStatus >= 500 || errStatus === 401 || errStatus === 403)) {
        connected = false;
      }
      throw err;
    } finally {
      removeCtrl(ctrlNode);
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
