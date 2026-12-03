export interface StudioEnv {
  GITHUB_CLIENT_ID?: string;
  GITHUB_CLIENT_SECRET?: string;
  STUDIO_SESSION_SECRET?: string;
  STUDIO_OWNER_LOGIN?: string;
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
  /** R2 bucket for uploaded images. Absent until the bucket is bound. */
  STUDIO_MEDIA?: {
    put(
      key: string,
      value: ArrayBuffer | Uint8Array,
      options?: { httpMetadata?: { contentType?: string; cacheControl?: string } }
    ): Promise<unknown>;
    get(key: string): Promise<{ body: ReadableStream; httpMetadata?: { contentType?: string } } | null>;
    list(options?: { prefix?: string; limit?: number }): Promise<{
      objects: Array<{ key: string; size: number; uploaded?: Date | string }>;
    }>;
    delete(key: string): Promise<void>;
  };
}

export interface StudioSession {
  login: string;
  name: string;
  avatarUrl: string;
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
  const session: StudioSession = {
    login: user.login,
    name: user.name,
    avatarUrl: user.avatarUrl,
    exp: Math.floor(Date.now() / 1000) + SESSION_TTL_SECONDS,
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
  if (sig !== expected) return null;
  try {
    const parsed = JSON.parse(new TextDecoder().decode(base64UrlDecode(payload))) as StudioSession;
    if (!parsed.login || !parsed.exp || parsed.exp < Math.floor(Date.now() / 1000)) return null;
    const allowedOwner = (env.STUDIO_OWNER_LOGIN || 'leomabuku').toLowerCase();
    if (parsed.login.toLowerCase() !== allowedOwner) return null;
    return parsed;
  } catch {
    return null;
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
