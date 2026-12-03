import { checkMutationAllowed, timingSafeEqual } from './security';

export interface StudioEnv {
  GITHUB_CLIENT_ID?: string;
  GITHUB_CLIENT_SECRET?: string;
  STUDIO_SESSION_SECRET?: string;
  STUDIO_OWNER_LOGIN?: string;
  /** Server-side credential for publishing. Never sent to a browser. */
  GITHUB_TOKEN?: string;
  STUDIO_DB?: {
    prepare(query: string): {
      bind(...values: unknown[]): {
        all<T = Record<string, unknown>>(): Promise<{ results: T[] }>;
        first<T = Record<string, unknown>>(): Promise<T | null>;
        run(): Promise<{ success: boolean }>;
      };
      all<T = Record<string, unknown>>(): Promise<{ results: T[] }>;
    };
  };
  /** Public site origin, used to judge cross-site requests. */
  PUBLIC_SITE_ORIGIN?: string;
  /**
   * Google OAuth client, used by Search Console (Goal 5) and Business Profile
   * (Goal 8). One client serves both; each service asks for its own scope and
   * stores its own encrypted refresh token.
   */
  GOOGLE_OAUTH_CLIENT_ID?: string;
  GOOGLE_OAUTH_CLIENT_SECRET?: string;
  /** R2 bucket for uploaded images. Absent until the bucket is bound. */
  STUDIO_MEDIA?: {
    put(
      key: string,
      value: ArrayBuffer | Uint8Array,
      options?: { httpMetadata?: { contentType?: string; cacheControl?: string } }
    ): Promise<unknown>;
    get(key: string): Promise<{ body: ReadableStream; httpMetadata?: { contentType?: string } } | null>;
    list(options?: { prefix?: string; limit?: number; cursor?: string }): Promise<{
      objects: Array<{ key: string; size: number; uploaded?: Date | string }>;
      truncated?: boolean;
      cursor?: string;
    }>;
    delete(key: string): Promise<void>;
  };
}

export interface StudioSession {
  login: string;
  name: string;
  avatarUrl: string;
  /** Issued at, Unix seconds. Used for sign-out-everywhere. */
  iat?: number;
  exp: number;
}

const COOKIE_NAME = 'studio_session';
const SESSION_TTL_SECONDS = 60 * 60 * 24 * 7; // 7 days

function base64UrlEncode(bytes: Uint8Array): string {
  let binary = '';
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function base64UrlDecode(str: string): Uint8Array {
  const padded = str.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((str.length + 3) % 4);
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

async function signHmac(payload: string, secret: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const sig = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(payload));
  return base64UrlEncode(new Uint8Array(sig));
}

export async function createSessionCookie(
  user: { login: string; name: string; avatarUrl: string },
  secret: string,
  isSecure: boolean
): Promise<string> {
  const now = Math.floor(Date.now() / 1000);
  const session: StudioSession = {
    login: user.login,
    name: user.name,
    avatarUrl: user.avatarUrl,
    iat: now,
    exp: now + SESSION_TTL_SECONDS,
  };
  const payload = base64UrlEncode(new TextEncoder().encode(JSON.stringify(session)));
  const sig = await signHmac(payload, secret);
  const secureFlag = isSecure ? '; Secure' : '';
  return `${COOKIE_NAME}=${payload}.${sig}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${SESSION_TTL_SECONDS}${secureFlag}`;
}

export function clearSessionCookie(isSecure: boolean): string {
  const secureFlag = isSecure ? '; Secure' : '';
  return `${COOKIE_NAME}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${secureFlag}`;
}

export function parseCookies(header: string | null): Record<string, string> {
  const out: Record<string, string> = {};
  if (!header) return out;
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const k = part.slice(0, idx).trim();
    const v = part.slice(idx + 1).trim();
    if (k) out[k] = v;
  }
  return out;
}

/** The bearer token on a request, if it has one. */
export function readBearer(request: Request): string | null {
  const header = request.headers.get('authorization');
  if (!header) return null;
  const match = /^Bearer\s+(.+)$/i.exec(header.trim());
  return match ? match[1].trim() : null;
}

/**
 * The identity behind any request, web or native.
 *
 * Reads are authenticated the same way mutations are, so one helper covers the
 * whole Studio and no endpoint has to remember that phones exist.
 */
export async function verifyAnySession(request: Request, env: StudioEnv): Promise<StudioSession | null> {
  const bearer = readBearer(request);
  if (bearer) {
    const { verifyToken } = await import('./mobile');
    const check = await verifyToken(env, bearer);
    return check.valid ? check.session : null;
  }
  return verifySession(request, env);
}

export async function verifySession(request: Request, env: StudioEnv): Promise<StudioSession | null> {
  const secret = env.STUDIO_SESSION_SECRET?.trim();
  if (!secret) return null;
  const cookies = parseCookies(request.headers.get('cookie'));
  const raw = cookies[COOKIE_NAME];
  if (!raw) return null;
  const dot = raw.indexOf('.');
  if (dot === -1) return null;
  const payload = raw.slice(0, dot);
  const sig = raw.slice(dot + 1);
  const expected = await signHmac(payload, secret);
  // Constant time: a byte-by-byte early return would leak the signature one
  // character at a time.
  if (!timingSafeEqual(sig, expected)) return null;
  try {
    const parsed = JSON.parse(new TextDecoder().decode(base64UrlDecode(payload))) as StudioSession;
    if (!parsed.login || !parsed.exp) return null;
    if (parsed.exp < Math.floor(Date.now() / 1000)) return null;
    const allowedOwner = (env.STUDIO_OWNER_LOGIN || 'leomabuku').toLowerCase();
    if (parsed.login.toLowerCase() !== allowedOwner) return null;
    // `iat` is optional so sessions issued before this change keep working until
    // they expire; new sessions always carry it and can be revoked.
    if (typeof parsed.iat === 'number') {
      const revokedBefore = await revocationCutoff(env);
      if (revokedBefore > 0 && parsed.iat <= revokedBefore) return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

/**
 * When every session issued before this moment stopped being valid.
 *
 * Read on each verification rather than cached: sign-out-everywhere is a
 * deliberate, rare action, and a stale cache would keep a stolen cookie alive.
 * A missing table or database means "nothing revoked", so a D1 hiccup can never
 * lock Leo out of his own Studio.
 */
export async function revocationCutoff(env: StudioEnv): Promise<number> {
  if (!env.STUDIO_DB) return 0;
  try {
    const row = await env.STUDIO_DB.prepare(
      "SELECT value FROM studio_state WHERE key = 'revoked_before'"
    ).first<{ value: string }>();
    const value = Number(row?.value ?? 0);
    return Number.isFinite(value) ? value : 0;
  } catch {
    return 0;
  }
}

export async function writeAuditLog(
  env: StudioEnv,
  actor: string,
  action: string,
  target: string,
  detail?: string
): Promise<void> {
  if (!env.STUDIO_DB) return;
  try {
    await env.STUDIO_DB.prepare(
      'INSERT INTO studio_audit_logs (id, actor, action, target, detail) VALUES (?, ?, ?, ?, ?)'
    )
      .bind(crypto.randomUUID(), actor, action, target, detail ?? null)
      .run();
  } catch {
    // Non-fatal if D1 table isn't initialized yet
  }
}

export function jsonResponse(data: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      ...headers,
    },
  });
}

/**
 * The one guard every mutating Studio endpoint must call.
 *
 * It answers two questions in order: is this the owner, and did this request come
 * from our own site. Endpoints that only check the session are reachable by any
 * page that can make the browser POST a cookie, so having a single helper makes
 * the check impossible to forget and easy to audit.
 *
 * Returns a ready-to-return Response on refusal, or null when the request is
 * allowed. Callers use it as:
 *
 *   const guard = await guardMutation(request, env);
 *   if (!guard.ok) return guard.response;
 *   // guard.session is the verified owner
 */
export type MutationGuard = { ok: true; session: StudioSession } | { ok: false; response: Response };

export async function guardMutation(request: Request, env: StudioEnv): Promise<MutationGuard> {
  // A bearer token is the native app, which has no browser origin. The CSRF
  // check exists because a browser attaches cookies automatically; a header
  // credential cannot be attached by another site, so the threat it defends
  // against does not exist for this path. The token itself is the authorisation.
  const bearer = readBearer(request);
  if (bearer) {
    const { verifyToken } = await import('./mobile');
    const check = await verifyToken(env, bearer);
    if (!check.valid || !check.session) {
      return {
        ok: false,
        response: jsonResponse({ ok: false, error: 'unauthorized', message: check.reason ?? 'Sign in again.' }, 401),
      };
    }
    return { ok: true, session: check.session };
  }

  const session = await verifyAnySession(request, env);
  if (!session) return { ok: false, response: jsonResponse({ ok: false, error: 'unauthorized' }, 401) };

  const verdict = checkMutationAllowed({
    request,
    allowedOrigins: allowedStudioOrigins(request, env),
    publishedOrigin: env.PUBLIC_SITE_ORIGIN,
  });
  if (!verdict.ok) {
    // The refusal is logged: a burst of these is the signal that someone is
    // probing the Studio, which a silent 403 would hide.
    await writeAuditLog(env, session.login, 'security.csrf_refused', new URL(request.url).pathname, verdict.reason);
    return {
      ok: false,
      response: jsonResponse({ ok: false, error: 'forbidden_origin', message: verdict.reason }, 403),
    };
  }
  return { ok: true, session };
}

/**
 * Origins permitted to mutate the Studio.
 *
 * The request's own origin always counts, because Cloudflare serves the Studio
 * from the deployment host as well as the custom domain and both are legitimate.
 * `PUBLIC_SITE_ORIGIN` adds the canonical domain when it differs.
 */
export function allowedStudioOrigins(request: Request, env: StudioEnv): string[] {
  const origins = [new URL(request.url).origin];
  const configured = env.PUBLIC_SITE_ORIGIN?.trim();
  if (configured) origins.push(configured);
  return origins;
}

/** Whether revoking every session is supported in this environment. */
export async function revokeAllSessions(env: StudioEnv, actor: string): Promise<boolean> {
  if (!env.STUDIO_DB) return false;
  const now = Math.floor(Date.now() / 1000);
  try {
    await env.STUDIO_DB.prepare(
      "INSERT INTO studio_state (key, value, updated_at) VALUES ('revoked_before', ?, CURRENT_TIMESTAMP) " +
        'ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = CURRENT_TIMESTAMP'
    )
      .bind(String(now))
      .run();
    await writeAuditLog(env, actor, 'auth.revoke_all', 'studio', `Sessions before ${now} invalidated`);
    return true;
  } catch {
    return false;
  }
}

/**
 * Why a request was refused, in a sentence the app can show.
 *
 * A bare 401 is fine for a browser, which has its own sign-in page. The Android
 * app needs to know whether to send the user to sign in, or to tell them the
 * device was signed out on purpose. Both matter and they are different screens.
 */
export function unauthorizedMessage(request: Request, env: StudioEnv): string {
  if (readBearer(request)) return 'This device is signed out or its sign-in expired. Sign in again.';
  const cookies = parseCookies(request.headers.get('cookie'));
  if (cookies[COOKIE_NAME]) return 'Your session has expired. Sign in to the Studio again.';
  return 'Sign in to the Studio.';
}
