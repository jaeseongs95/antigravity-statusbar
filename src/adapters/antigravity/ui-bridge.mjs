/**
 * Generates the virtual `/bridge.js` served to the UI webview.
 *
 * Security & Lifecycle:
 * - Captures `?token=` from the initial URL into module closure + sessionStorage
 *   so webview reloads after `history.replaceState` retain authentication.
 * - Immediately strips `?token=` from the URL via `history.replaceState`.
 * - Sends all API calls as `POST /api/*` with `X-Statusbar-Token` header.
 * - Keeps `src/ui/` 100% vendor-neutral without needing `/preload.js`.
 *
 * @param {Window | Record<string, any>} win
 * @param {typeof URL} [URLImpl]
 * @returns {void}
 */
export function installUiBridge(win, URLImpl) {
  'use strict';
  const UrlCtor = URLImpl || URL;
  const STORAGE_KEY = '__statusbar_sidecar_token__';
  const BRIDGE_ERROR_CODE = Object.freeze({
    INVALID_JSON_RESPONSE: 'ERR_INVALID_JSON_RESPONSE',
    HTTP_ERROR: 'HTTP_ERROR',
  });

  const logWarn = (scope, err) => {
    if (win && win.console && typeof win.console.warn === 'function') {
      win.console.warn('[statusbar-bridge] ' + scope + ':', err && err.message ? err.message : String(err));
    }
  };

  function captureToken() {
    let token = '';
    try {
      const url =
        typeof UrlCtor.parse === 'function'
          ? UrlCtor.parse(win.location.href)
          : new UrlCtor(win.location.href);
      const fromQuery = url ? url.searchParams.get('token') : null;
      if (fromQuery && fromQuery.length >= 16) {
        token = fromQuery;
        try {
          win.sessionStorage.setItem(STORAGE_KEY, token);
        } catch (storageErr) {
          logWarn('sessionStorage.setItem', storageErr);
        }
        url.searchParams.delete('token');
        const cleanSearch = url.searchParams.toString();
        const cleanUrl = url.pathname + (cleanSearch ? '?' + cleanSearch : '') + url.hash;
        // Isolate history.replaceState in its own try/catch so restricted webviews
        // never clear authToken when replaceState throws.
        try {
          win.history.replaceState(null, '', cleanUrl);
        } catch (historyErr) {
          logWarn('history.replaceState', historyErr);
        }
      } else {
        try {
          token = win.sessionStorage.getItem(STORAGE_KEY) || '';
        } catch (storageErr) {
          logWarn('sessionStorage.getItem', storageErr);
          token = '';
        }
      }
    } catch (urlErr) {
      logWarn('captureToken', urlErr);
      token = '';
    }
    return token;
  }

  const authToken = captureToken();

  async function request(endpoint, body, signal) {
    if (typeof endpoint !== 'string' || !endpoint.startsWith('/api/')) {
      throw new Error('Invalid API endpoint');
    }
    const headers = {
      'content-type': 'application/json',
    };
    if (authToken) {
      headers['x-statusbar-token'] = authToken;
    }

    const fetchImpl = typeof win.fetch === 'function' ? win.fetch.bind(win) : fetch;
    const res = await fetchImpl(endpoint, {
      method: 'POST',
      headers,
      body: JSON.stringify(body ?? {}),
      credentials: 'omit',
      cache: 'no-store',
      signal,
    });

    let data = null;
    if (res.status !== 204) {
      try {
        data = await res.json();
      } catch (parseErr) {
        if (res.ok) {
          const err = new Error(BRIDGE_ERROR_CODE.INVALID_JSON_RESPONSE, { cause: parseErr });
          err.status = res.status;
          err.code = BRIDGE_ERROR_CODE.INVALID_JSON_RESPONSE;
          throw err;
        }
        data = null;
      }
    }
    if (!res.ok) {
      const err = new Error(data?.error?.message || ('HTTP ' + res.status));
      err.status = res.status;
      err.code = data?.error?.code || BRIDGE_ERROR_CODE.HTTP_ERROR;
      throw err;
    }
    if (res.status !== 204 && (!data || typeof data !== 'object' || Array.isArray(data))) {
      const err = new Error(BRIDGE_ERROR_CODE.INVALID_JSON_RESPONSE);
      err.status = res.status;
      err.code = BRIDGE_ERROR_CODE.INVALID_JSON_RESPONSE;
      throw err;
    }
    return data === null ? {} : data;
  }

  Object.defineProperty(win, '__STATUSBAR_HOST_BRIDGE__', {
    value: Object.freeze({
      hasToken: () => Boolean(authToken),
      request,
    }),
    writable: false,
    configurable: false,
  });
}

/**
 * Renders the self-contained `/bridge.js` script payload served to the UI webview.
 *
 * @returns {string}
 */
export function renderUiBridgeScript() {
  return `(${installUiBridge.toString()})(window, URL);\n`;
}
