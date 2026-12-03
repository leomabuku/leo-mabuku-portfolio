/**
 * Shared Google OAuth helpers.
 *
 * Two features need a Google token: Search Console (Goal 5) and Business Profile
 * (Goal 8). They must not each grow their own copy of the token exchange, because
 * two copies of "how do we refresh" is two places for the redirect URI to drift.
 *
 * The refresh token is the sensitive part. It is stored in `studio_state` as an
 * AES-GCM ciphertext keyed from `STUDIO_SESSION_SECRET`, so a read of the table
 * does not hand over Leo's Google account. The token never leaves the server: no
 * route returns it, and the only thing the browser ever receives is whether a
 * connection exists and when it was made.
 */

import type { StudioEnv } from '../session';

export type GoogleService = 'search-console' | 'business-profile';

export interface GoogleTokenRecord {
  refreshToken: string;
  /** Scopes Google granted, which can be narrower than what was asked for. */
  scopes: string[];
  /** When the connection was made, so the UI can say how old it is. */
  connectedAt: string;
  /** The Google account, for display only. */
  email?: string | null;
  /**
   * Seconds until Google expires this refresh token, when Google says so.
   *
   * Google only sends this while the OAuth app is in Testing: the token then dies
   * after seven days. In production (or Personal mode) the field is absent and the
   * token does not expire on a timer. Recording it at connect time is the only
   * honest way to warn before the connection breaks rather than after.
   */
  refreshTokenExpiresIn?: number | null;
}

/**
 * What each service asks for.
 *
 * Search Console uses the read-only webmasters scope; Business Profile needs its
 * own scope and is registered separately so connecting one cannot silently grant
 * the other.
 */
export const GOOGLE_SCOPES: Record<GoogleService, string[]> = {
  'search-console': ['https://www.googleapis.com/auth/webmasters.readonly'],
  'business-profile': ['https://www.googleapis.com/auth/business.manage'],
};

export function scopeString(service: GoogleService): string {
  return ['openid', 'email', ...GOOGLE_SCOPES[service]].join(' ');
}

/** The key a token is stored under. One per service, so they are independent. */
export function tokenKey(service: GoogleService): string {
  return `google-token:${service}:v1`;
}

/* ---------------------------------------------------------------------------
 * Encryption
 *
 * AES-GCM with a key derived from STUDIO_SESSION_SECRET by SHA-256. That secret is
 * already required for sessions to work at all, so this adds no new deployment
 * step; if it is rotated, existing Google connections must be made again, which
 * the UI reports rather than failing obscurely.
 * ------------------------------------------------------------------------- */

async function encryptionKey(secret: string): Promise<CryptoKey> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`google-token:${secret}`));
  return crypto.subtle.importKey('raw', digest, { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);
}

function toBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromBase64Url(text: string): Uint8Array {
  const padded = text.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((text.length + 3) % 4);
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

export async function encryptToken(record: GoogleTokenRecord, secret: string): Promise<string> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await encryptionKey(secret);
  const cipher = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv },
    key,
    new TextEncoder().encode(JSON.stringify(record))
  );
  return `${toBase64Url(iv)}.${toBase64Url(new Uint8Array(cipher))}`;
}

export async function decryptToken(payload: string, secret: string): Promise<GoogleTokenRecord | null> {
  try {
    const [ivPart, bodyPart] = payload.split('.');
    if (!ivPart || !bodyPart) return null;
    const key = await encryptionKey(secret);
    const plain = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: fromBase64Url(ivPart) },
      key,
      fromBase64Url(bodyPart)
    );
    return JSON.parse(new TextDecoder().decode(plain)) as GoogleTokenRecord;
  } catch {
    // A rotated secret or a damaged row. The caller treats this as "not connected".
    return null;
  }
}

/* ---------------------------------------------------------------------------
 * Storage
 * ------------------------------------------------------------------------- */

async function readState(env: StudioEnv, key: string): Promise<string | null> {
  if (!env.STUDIO_DB) return null;
  try {
    const row = await env.STUDIO_DB.prepare('SELECT value FROM studio_state WHERE key = ?')
      .bind(key)
      .first<{ value?: string }>();
    return row?.value ?? null;
  } catch {
    return null;
  }
}

async function writeState(env: StudioEnv, key: string, value: string): Promise<boolean> {
  if (!env.STUDIO_DB) return false;
  try {
    await env.STUDIO_DB.prepare(
      `INSERT INTO studio_state (key, value, updated_at) VALUES (?, ?, datetime('now'))
       ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`
    )
      .bind(key, value)
      .run();
    return true;
  } catch {
    return false;
  }
}

export async function saveGoogleToken(env: StudioEnv, service: GoogleService, record: GoogleTokenRecord): Promise<boolean> {
  const secret = env.STUDIO_SESSION_SECRET?.trim();
  if (!secret) return false;
  return writeState(env, tokenKey(service), await encryptToken(record, secret));
}

export async function loadGoogleToken(env: StudioEnv, service: GoogleService): Promise<GoogleTokenRecord | null> {
  const secret = env.STUDIO_SESSION_SECRET?.trim();
  if (!secret) return null;
  const payload = await readState(env, tokenKey(service));
  if (!payload) return null;
  return decryptToken(payload, secret);
}

export async function clearGoogleToken(env: StudioEnv, service: GoogleService): Promise<boolean> {
  return writeState(env, tokenKey(service), '');
}

/**
 * What the UI is allowed to know about a connection.
 *
 * Deliberately no token and no refresh token: whether one exists, which scopes
 * Google actually granted, and when it was made.
 */
export async function googleConnectionStatus(
  env: StudioEnv,
  service: GoogleService
): Promise<{
  connected: boolean;
  scopes: string[];
  connectedAt: string | null;
  email: string | null;
  /** Every day the connection still has, when Google gave it a deadline. */
  expiresInDays: number | null;
  /** True when the token has a deadline that has passed, i.e. it must be remade. */
  expired: boolean;
}> {
  const record = await loadGoogleToken(env, service);
  const expires = refreshTokenDeadline(record);
  return {
    connected: Boolean(record?.refreshToken),
    scopes: record?.scopes ?? [],
    connectedAt: record?.connectedAt ?? null,
    email: record?.email ?? null,
    expiresInDays: expires ? Math.max(0, Math.ceil((expires.at - Date.now()) / 86_400_000)) : null,
    expired: Boolean(expires && expires.at <= Date.now()),
  };
}

/**
 * When the refresh token dies, if it does.
 *
 * Undefined means Google did not set a deadline — production and Personal mode both
 * leave `refresh_token_expires_in` out. That is a different fact from "expires in
 * 0 days" and the UI must not collapse the two.
 */
export function refreshTokenDeadline(record: GoogleTokenRecord | null): { at: number } | null {
  const seconds = record?.refreshTokenExpiresIn;
  if (!seconds || seconds <= 0 || !record?.connectedAt) return null;
  const started = Date.parse(record.connectedAt);
  if (Number.isNaN(started)) return null;
  return { at: started + seconds * 1000 };
}

/* ---------------------------------------------------------------------------
 * The OAuth exchange
 * ------------------------------------------------------------------------- */

export const AUTH_ENDPOINT = 'https://accounts.google.com/o/oauth2/v2/auth';
export const TOKEN_ENDPOINT = 'https://oauth2.googleapis.com/token';

/** The redirect URI registered on the OAuth client. Derived, never configured twice. */
export function redirectUri(origin: string, service: GoogleService): string {
  return `${origin}/api/studio/google/callback?service=${service}`;
}

export interface TokenResponse {
  access_token?: string;
  refresh_token?: string;
  expires_in?: number;
  /**
   * Present only while the OAuth app is in Testing. Its absence is the signal that
   * the token does not expire on a timer, so it must not be defaulted.
   */
  refresh_token_expires_in?: number;
  scope?: string;
  error?: string;
  error_description?: string;
}

/**
 * Exchanges an authorisation code for tokens.
 *
 * `prompt=consent` and `access_type=offline` are what produce a refresh token, and
 * Google only returns one on the first authorisation unless consent is forced —
 * which is why the connect flow always asks for it.
 */
export async function exchangeCode(input: {
  code: string;
  service: GoogleService;
  origin: string;
  clientId: string;
  clientSecret: string;
  fetchImpl?: typeof fetch;
}): Promise<{ ok: true; tokens: TokenResponse } | { ok: false; error: string; message: string }> {
  const fetchImpl = input.fetchImpl ?? fetch;
  try {
    const res = await fetchImpl(TOKEN_ENDPOINT, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        code: input.code,
        client_id: input.clientId,
        client_secret: input.clientSecret,
        redirect_uri: redirectUri(input.origin, input.service),
        grant_type: 'authorization_code',
      }),
      signal: AbortSignal.timeout(10_000),
    });
    const data = (await res.json().catch(() => ({}))) as TokenResponse;
    if (!res.ok || data.error) {
      return {
        ok: false,
        error: data.error ?? `http_${res.status}`,
        message:
          data.error === 'redirect_uri_mismatch'
            ? `Google refused the redirect URI. Register ${redirectUri(input.origin, input.service)} on the OAuth client exactly.`
            : data.error_description ?? 'Google did not return a token.',
      };
    }
    return { ok: true, tokens: data };
  } catch {
    return { ok: false, error: 'network', message: 'Google could not be reached to exchange the code.' };
  }
}

/** A fresh access token from the stored refresh token. */
export async function accessTokenFor(input: {
  refreshToken: string;
  clientId: string;
  clientSecret: string;
  fetchImpl?: typeof fetch;
}): Promise<{ ok: true; token: string; expiresIn: number } | { ok: false; error: string; message: string }> {
  const fetchImpl = input.fetchImpl ?? fetch;
  try {
    const res = await fetchImpl(TOKEN_ENDPOINT, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        refresh_token: input.refreshToken,
        client_id: input.clientId,
        client_secret: input.clientSecret,
        grant_type: 'refresh_token',
      }),
      signal: AbortSignal.timeout(10_000),
    });
    const data = (await res.json().catch(() => ({}))) as TokenResponse;
    if (!res.ok || !data.access_token) {
      return {
        ok: false,
        error: data.error ?? `http_${res.status}`,
        message:
          data.error === 'invalid_grant'
            ? 'Google rejected the stored authorisation. It was revoked or expired, so the connection must be made again.'
            : data.error_description ?? 'Google did not return an access token.',
      };
    }
    return { ok: true, token: data.access_token, expiresIn: data.expires_in ?? 3600 };
  } catch {
    return { ok: false, error: 'network', message: 'Google could not be reached to refresh the access token.' };
  }
}

/** Google hands back the account identity as a signed JWT; the payload is enough for display. */
export function emailFromIdToken(idToken: string | undefined): string | null {
  if (!idToken) return null;
  try {
    const payload = idToken.split('.')[1];
    if (!payload) return null;
    const json = JSON.parse(new TextDecoder().decode(fromBase64Url(payload))) as { email?: unknown };
    return typeof json.email === 'string' ? json.email : null;
  } catch {
    return null;
  }
}

/** Which prices a missing setting needs, named exactly, so the fix is unambiguous. */
export function missingGoogleSecrets(env: StudioEnv): string[] {
  const missing: string[] = [];
  if (!env.GOOGLE_OAUTH_CLIENT_ID?.trim()) missing.push('GOOGLE_OAUTH_CLIENT_ID');
  if (!env.GOOGLE_OAUTH_CLIENT_SECRET?.trim()) missing.push('GOOGLE_OAUTH_CLIENT_SECRET');
  return missing;
}
