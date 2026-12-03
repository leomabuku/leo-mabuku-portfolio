/**
 * One place where the Studio talks to its own API.
 *
 * Two reasons this exists rather than calling `fetch` everywhere:
 *
 * 1. **It sends `Origin` explicitly.** Browsers normally add it to same-origin
 *    requests, but older Android WebViews and some in-app browsers do not. The
 *    server refuses any mutation without a trusted origin, so without this a
 *    phone would fail to publish with no useful explanation.
 *
 * 2. **It turns every failure into a sentence.** The Studio's promise is that a
 *    failure is never silent: each call returns `{ ok, status, data, message }`
 *    where `message` is always something Leo can read and act on.
 */

export interface StudioResult<T> {
  ok: boolean;
  status: number;
  data: T | null;
  /** Always readable. Never a bare status code. */
  message: string;
}

const NETWORK_MESSAGE = 'Could not reach the server. Check your connection and try again.';

function explain(status: number, error?: string): string {
  if (status === 401) return 'Your session has expired. Sign in to the Studio again.';
  if (status === 403) return 'The Studio refused that request. Reload the page and try again.';
  if (status === 404) return 'That item no longer exists. It may have been changed in another tab.';
  if (status === 429) return 'Too many attempts. Wait a minute and try again.';
  if (status === 503) return 'That feature is not configured on the server yet.';
  if (status >= 500) return 'The server ran into a problem. Nothing was changed; try again.';
  if (error === 'forbidden_origin') return 'The request came from a different site, so it was refused.';
  return 'The request could not be completed.';
}

/**
 * Calls a Studio endpoint.
 *
 * On success the server's own `message` is preferred, because the server knows
 * what actually happened. On failure a readable explanation is derived from the
 * status so a phone never shows "502".
 */
export async function studioFetch<T = unknown>(
  path: string,
  options: RequestInit = {}
): Promise<StudioResult<T>> {
  const method = (options.method ?? 'GET').toUpperCase();
  const headers = new Headers(options.headers);
  if (method !== 'GET' && method !== 'HEAD') {
    headers.set('Origin', window.location.origin);
    if (!headers.has('Content-Type') && !(options.body instanceof FormData)) {
      headers.set('Content-Type', 'application/json');
    }
    // Cloudflare's WAF and some proxies treat mutation requests without this
    // header as suspicious; it also marks the request as deliberate.
    headers.set('X-Requested-With', 'LeoStudio');
  }

  let response: Response;
  try {
    response = await fetch(path, { ...options, method, headers, credentials: 'same-origin' });
  } catch {
    return { ok: false, status: 0, data: null, message: NETWORK_MESSAGE };
  }

  const data = (await response.json().catch(() => null)) as
    | (T & { message?: string; error?: string })
    | null;

  if (response.ok) {
    return {
      ok: true,
      status: response.status,
      data,
      message: data?.message ?? 'Done.',
    };
  }

  return {
    ok: false,
    status: response.status,
    data,
    message:
      // A server message written for a human wins over a generic one.
      data?.message && !data.message.startsWith('unauthorized')
        ? data.message
        : explain(response.status, data?.error),
  };
}
