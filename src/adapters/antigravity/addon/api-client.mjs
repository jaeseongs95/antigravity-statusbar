/**
 * Sidecar HTTP API client implementing `StatusbarApiPort` (SRP / DIP).
 *
 * AddonManifest.v3 Networking & Security Invariants:
 * - Routes requests through `ctx.net.fetch` (`netFetchImpl`) whenever granted by the host
 *   (Desktop `permissions.net.localLoopback` and Remote Web via Extenra Host Bridge).
 * - Eliminates non-standard userscript XHR probing and plugin-owned remote HTTPS endpoints;
 *   all host network privileges remain behind the host `ctx.net.fetch` broker.
 * - Restricts requests strictly to loopback `http://127.0.0.1|localhost|[::1]:<port>`
 *   (on Remote Web, Extenra transparently proxies `localLoopback` over the paired Host Bridge).
 * - Seals `token` strictly inside closure scope; never writes or returns it on `window`, DOM, or API getters.
 *
 * @typedef {object} StatusbarApiPort
 * @property {(pathname: string, bodyObj?: Record<string, unknown>, externalSignal?: AbortSignal | null) => Promise<Record<string, unknown>>} post
 * @property {() => boolean} isConnected
 * @property {() => boolean} isConfigured
 * @property {() => string} getBaseUrl
 * @property {(cfg: { baseUrl: string, token: string }) => boolean} configure
 * @property {() => boolean} clearConnection
 * @property {() => void} abortAll
 */

/**
 * Creates a loopback-only, closure-sealed Sidecar API client with `AbortSignal.any()` cancellation.
 *
 * @param {{ baseUrl?: string | null, token?: string | null, netFetchImpl?: ((url: string, init?: Record<string, unknown>) => Promise<Record<string, unknown>>) | null, fetchImpl?: typeof fetch | null }} [options]
 * @returns {StatusbarApiPort}
 */
export function createSidecarApiClient({
  baseUrl = null,
  token = null,
  netFetchImpl = null,
  fetchImpl,
} = {}) {
  const LOOPBACK_RE = /^http:\/\/(?:127\.0\.0\.1|localhost|\[::1\]):(\d{1,5})\/?$/;

  function normalizeValidatedBaseUrl(rawUrl) {
    if (typeof rawUrl !== 'string') {
      throw new Error('ERR_INVALID_LOOPBACK_BASE_URL');
    }
    const trimmed = rawUrl.trim();
    const loopbackMatch = LOOPBACK_RE.exec(trimmed);
    if (loopbackMatch) {
      const port = Number(loopbackMatch[1]);
      if (!Number.isInteger(port) || port < 1 || port > 65535) {
        throw new Error('ERR_INVALID_LOOPBACK_BASE_URL');
      }
      return trimmed.endsWith('/') ? trimmed.slice(0, -1) : trimmed;
    }
    throw new Error('ERR_INVALID_LOOPBACK_BASE_URL');
  }

  function normalizeValidatedToken(rawToken) {
    if (typeof rawToken !== 'string' || rawToken.trim().length < 16) {
      throw new Error('ERR_INVALID_SIDECAR_TOKEN');
    }
    return rawToken.trim();
  }

  let normalizedBaseUrl = '';
  let sealedToken = '';
  const doNetFetch = typeof netFetchImpl === 'function' ? netFetchImpl : null;
  const doFetch =
    fetchImpl === null
      ? null
      : typeof fetchImpl === 'function'
        ? fetchImpl
        : typeof fetch === 'function'
          ? fetch
          : null;
  const activeControllers = new Set();
  let connected = false;

  if ((baseUrl !== null && baseUrl !== undefined) || (token !== null && token !== undefined)) {
    normalizedBaseUrl = normalizeValidatedBaseUrl(baseUrl);
    sealedToken = normalizeValidatedToken(token);
  }

  function abortAll() {
    for (const c of activeControllers) {
      try {
        c.abort();
      } catch {}
    }
    activeControllers.clear();
  }

  function configure({ baseUrl: nextUrl, token: nextToken }) {
    const validatedUrl = normalizeValidatedBaseUrl(nextUrl);
    const validatedToken = normalizeValidatedToken(nextToken);
    if (validatedUrl === normalizedBaseUrl && validatedToken === sealedToken) {
      return false;
    }
    abortAll();
    normalizedBaseUrl = validatedUrl;
    sealedToken = validatedToken;
    connected = false;
    return true;
  }

  function clearConnection() {
    const hadConn = Boolean(normalizedBaseUrl || sealedToken);
    abortAll();
    normalizedBaseUrl = '';
    sealedToken = '';
    connected = false;
    return hadConn;
  }

  function isConfigured() {
    return Boolean(normalizedBaseUrl && sealedToken);
  }

  function getBaseUrl() {
    return normalizedBaseUrl;
  }

  async function postViaNetBroker(targetUrl, targetToken, payloadText, signal) {
    if (signal && signal.aborted) {
      const abortErr = new Error('aborted');
      abortErr.name = 'AbortError';
      throw abortErr;
    }
    const resp = await doNetFetch(targetUrl, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-statusbar-token': targetToken,
      },
      body: payloadText,
      signal,
    });
    if ((signal && signal.aborted) || resp?.aborted === true || resp?.reason === 'ERR_NET_ABORTED') {
      const abortErr = new Error('aborted');
      abortErr.name = 'AbortError';
      throw abortErr;
    }
    const status = typeof resp?.status === 'number' ? resp.status : 0;
    let json = {};
    if (typeof resp?.json === 'function') {
      try {
        const parsed = await resp.json();
        if (parsed && typeof parsed === 'object') {
          json = parsed;
        }
      } catch {
        json = {};
      }
    } else {
      const rawText = typeof resp?.bodyText === 'string' ? resp.bodyText : '';
      if (rawText) {
        try {
          json = JSON.parse(rawText);
        } catch {
          json = {};
        }
      }
    }
    if (!resp || resp.ok === false || (status > 0 && (status < 200 || status >= 300))) {
      if (status === 0 || status >= 500 || status === 401 || status === 403) {
        connected = false;
      }
      const reason = resp?.reason || json?.error?.code || 'HTTP_ERROR';
      const err = new Error(json?.error?.message || resp?.reason || `HTTP ${status}`);
      if (status > 0) err.status = status;
      err.code = reason;
      throw err;
    }
    connected = true;
    return json;
  }

  async function post(pathname, bodyObj, externalSignal) {
    if (!normalizedBaseUrl || !sealedToken) {
      const err = new Error('Sidecar connection is not configured.');
      err.code = 'ERR_SIDECAR_NOT_CONFIGURED';
      throw err;
    }
    const ctrl = new AbortController();
    activeControllers.add(ctrl);
    let activeSignal = ctrl.signal;
    let onAbort = null;
    if (externalSignal) {
      if (externalSignal.aborted) {
        activeControllers.delete(ctrl);
        const abortErr = new Error('aborted');
        abortErr.name = 'AbortError';
        throw abortErr;
      }
      if (typeof AbortSignal !== 'undefined' && externalSignal instanceof AbortSignal && AbortSignal.any) {
        activeSignal = AbortSignal.any([ctrl.signal, externalSignal]);
      } else if (typeof externalSignal.addEventListener === 'function') {
        onAbort = () => ctrl.abort();
        externalSignal.addEventListener('abort', onAbort, { once: true });
      }
    }
    const targetBase = normalizedBaseUrl;
    const targetToken = sealedToken;
    const targetUrl = `${targetBase}${pathname}`;
    const payloadText = JSON.stringify(bodyObj || {});
    try {
      if (doNetFetch) {
        return await postViaNetBroker(targetUrl, targetToken, payloadText, activeSignal);
      }
      if (!doFetch) {
        const err = new Error('No permitted network transport available.');
        err.code = 'ERR_NET_UNAVAILABLE';
        throw err;
      }
      const res = await doFetch(targetUrl, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-statusbar-token': targetToken,
        },
        body: payloadText,
        signal: activeSignal,
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        if (res.status >= 500 || res.status === 401 || res.status === 403) {
          connected = false;
        }
        const err = new Error(json?.error?.message || `HTTP ${res.status}`);
        err.status = res.status;
        err.code = json?.error?.code || 'HTTP_ERROR';
        throw err;
      }
      connected = true;
      return json;
    } catch (err) {
      const isAborted = err?.name === 'AbortError' || err?.message === 'aborted' || activeSignal.aborted;
      if (!isAborted && (err?.status === undefined || err.status >= 500 || err.status === 401 || err.status === 403)) {
        connected = false;
      }
      throw err;
    } finally {
      activeControllers.delete(ctrl);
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
