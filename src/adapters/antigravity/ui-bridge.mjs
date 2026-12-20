/**
 * Generates the virtual `/bridge.js` served to the UI webview.
 *
 * Security & Lifecycle (F2, F8, F9):
 * - Captures `?token=` from the initial URL into module closure + sessionStorage
 *   so webview reloads after `history.replaceState` retain authentication (F9).
 * - Immediately strips `?token=` from the URL via `history.replaceState`.
 * - Sends all API calls as `POST /api/*` with `X-Statusbar-Token` header.
 * - Keeps `src/ui/` 100% vendor-neutral without needing `/preload.js` (F2).
 *
 * @param {Window | Record<string, any>} win
 * @param {typeof URL} [URLImpl]
 * @returns {void}
 */
export function installUiBridge(win, URLImpl) {
  'use strict';
  const UrlCtor = URLImpl || URL;
  const STORAGE_KEY = '__statusbar_sidecar_token__';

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
        } catch {
          // sessionStorage may be restricted in sandboxed webviews
        }
        url.searchParams.delete('token');
        const cleanSearch = url.searchParams.toString();
        const cleanUrl = url.pathname + (cleanSearch ? '?' + cleanSearch : '') + url.hash;
        // F5: Isolate history.replaceState in its own try/catch so restricted webviews
        // never clear authToken when replaceState throws.
        try {
          win.history.replaceState(null, '', cleanUrl);
        } catch {
          // ignore restricted history API
        }
      } else {
        try {
          token = win.sessionStorage.getItem(STORAGE_KEY) || '';
        } catch {
          token = '';
        }
      }
    } catch {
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

    const data = await res.json().catch(() => null);
    if (!res.ok) {
      const err = new Error(data?.error?.message || ('HTTP ' + res.status));
      err.status = res.status;
      err.code = data?.error?.code || 'HTTP_ERROR';
      throw err;
    }
    return data;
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
