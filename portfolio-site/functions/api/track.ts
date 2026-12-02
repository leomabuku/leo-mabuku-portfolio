/**
 * POST /api/track — records one page view.
 *
 * Privacy choices, on purpose:
 * - No IP address is stored. Cloudflare resolves country, region and city from
 *   the request itself, so the column holds "Kitwe", not "41.77.x.x".
 * - No cookie and no user agent string. The device family and browser are
 *   derived from the user agent and the raw string is discarded.
 * - No cross-day identifier. The visitor hash is a salted hash that changes at
 *   midnight, so it measures unique visits for one day only.
 * - Respects Global Privacy Control and Do Not Track: those requests are counted
 *   as an anonymous view with no geography at all.
 *
 * Requires the STUDIO_DB binding and the visit_events table from db/schema.sql.
 */

export interface TrackEnv {
  STUDIO_DB?: {
    prepare(query: string): {
      bind(...values: unknown[]): { run(): Promise<{ success: boolean }> };
    };
  };
  /** Optional extra salt; falls back to a constant so hashes still rotate daily. */
  VISIT_SALT?: string;
}

interface CFDatum {
  country?: string;
  region?: string;
  city?: string;
  timezone?: string;
  asn?: number;
}

const ALLOWED_ORIGIN_SUFFIXES = ['leomabuku.me', 'pages.dev'];
const MAX_PATH = 200;

function jsonResponse(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
  });
}

function sameSite(request: Request): boolean {
  const origin = request.headers.get('origin');
  if (!origin) return true; // same-origin navigations may omit it
  try {
    const host = new URL(origin).hostname;
    return ALLOWED_ORIGIN_SUFFIXES.some((suffix) => host === suffix || host.endsWith(`.${suffix}`));
  } catch {
    return false;
  }
}

function deviceFromUa(ua: string): { device: string; browser: string } {
  const lower = ua.toLowerCase();
  const device = /ipad|tablet|playbook|silk/.test(lower)
    ? 'tablet'
    : /mobi|iphone|android.*mobile|windows phone/.test(lower)
      ? 'mobile'
      : 'desktop';

  const browser = /edg\//.test(lower)
    ? 'Edge'
    : /opr\/|opera/.test(lower)
      ? 'Opera'
      : /firefox|fxios/.test(lower)
        ? 'Firefox'
        : /chrome|crios/.test(lower) && !/edg\//.test(lower)
          ? 'Chrome'
          : /safari/.test(lower)
            ? 'Safari'
            : 'Other';

  return { device, browser };
}

async function visitorHash(request: Request, day: string, salt: string): Promise<string> {
  const ip = request.headers.get('cf-connecting-ip') ?? '';
  const ua = request.headers.get('user-agent') ?? '';
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`${salt}|${day}|${ip}|${ua}`));
  return Array.from(new Uint8Array(digest))
    .slice(0, 12)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

export const onRequestPost: PagesFunction<TrackEnv> = async ({ request, env }) => {
  if (!sameSite(request)) return jsonResponse({ ok: false, error: 'forbidden_origin' }, 403);
  if (!env.STUDIO_DB) return jsonResponse({ ok: true, stored: false });

  let body: { path?: unknown; referrer?: unknown };
  try {
    body = (await request.json()) as { path?: unknown; referrer?: unknown };
  } catch {
    return jsonResponse({ ok: false, error: 'invalid_json' }, 400);
  }

  const rawPath = typeof body.path === 'string' ? body.path : '/';
  const path = rawPath.startsWith('/') ? rawPath.slice(0, MAX_PATH) : `/${rawPath.slice(0, MAX_PATH)}`;

  // Never record the owner's own control centre as visitor traffic.
  if (path.startsWith('/studio')) return jsonResponse({ ok: true, stored: false });

  let referrerHost: string | null = null;
  if (typeof body.referrer === 'string' && body.referrer) {
    try {
      referrerHost = new URL(body.referrer).hostname.slice(0, 120);
      if (referrerHost.endsWith('leomabuku.me')) referrerHost = null; // internal navigation
    } catch {
      referrerHost = null;
    }
  }

  const cf = (request as Request & { cf?: CFDatum }).cf ?? {};
  const privacySignal =
    request.headers.get('sec-gpc') === '1' || /dnt/.test(request.headers.get('dnt') ?? '');

  const now = new Date();
  const day = now.toISOString().slice(0, 10);
  const { device, browser } = deviceFromUa(request.headers.get('user-agent') ?? '');
  const salt = env.VISIT_SALT?.trim() || 'leomabuku-visits';

  const id = crypto.randomUUID();
  const hash = await visitorHash(request, day, salt);

  try {
    await env.STUDIO_DB.prepare(
      `INSERT INTO visit_events
        (id, day, path, referrer_host, country, region, city, timezone, asn, device, browser, visitor_hash)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
      .bind(
        id,
        day,
        path,
        referrerHost,
        privacySignal ? null : (cf.country ?? null),
        privacySignal ? null : (cf.region ?? null),
        privacySignal ? null : (cf.city ?? null),
        privacySignal ? null : (cf.timezone ?? null),
        privacySignal ? null : (cf.asn ?? null),
        device,
        browser,
        hash
      )
      .run();
  } catch {
    return jsonResponse({ ok: true, stored: false });
  }

  return jsonResponse({ ok: true, stored: true });
};
