import type { StudioEnv } from '../_lib/session';
import { guardMutation, jsonResponse, parseCookies, verifyAnySession } from '../_lib/session';
import { AUTH_ENDPOINT, GOOGLE_SCOPES, missingGoogleSecrets, redirectUri, scopeString, type GoogleService } from '../_lib/google';

/**
 * Enabling an API cannot be checked from here: there is no public "is this API
 * enabled" endpoint, and the project id is not known to the Worker. So the connect
 * step names the library page instead of pretending it can verify it.
 */
export function apiLibraryUrl(): string {
  return 'https://console.cloud.google.com/apis/library/searchconsole.googleapis.com';
}

/**
 * GET /api/studio/google/connect?service=search-console
 *
 * Starts a Google authorisation for one service.
 *
 * Two protections, both needed:
 *
 * - `state` is a random value kept in an HttpOnly, SameSite=Lax cookie, so the
 *   callback can tell a response to a request this Studio made from a request
 *   someone else composed. It is cleared by the callback.
 * - the route requires an owner session, so a stranger cannot start an
 *   authorisation that would attach *their* Google account to Leo's Studio. The
 *   callback checks the same session for the same reason.
 *
 * Nothing here is stored: the code Google returns is exchanged in the callback.
 */

const STATE_COOKIE = 'studio_google_state';
const SERVICE_COOKIE = 'studio_google_service';

export function isGoogleService(value: unknown): value is GoogleService {
  return value === 'search-console' || value === 'business-profile';
}

export async function onRequestGet(context: { request: Request; env: StudioEnv }): Promise<Response> {
  const { request, env } = context;
  const session = await verifyAnySession(request, env);
  if (!session) {
    return jsonResponse(
      { ok: false, error: 'unauthorized', message: 'Sign in to the Studio before connecting Google.' },
      401
    );
  }

  const url = new URL(request.url);
  const service = url.searchParams.get('service');
  if (!isGoogleService(service)) {
    return jsonResponse(
      { ok: false, error: 'unknown_service', message: 'Ask for service=search-console or service=business-profile.' },
      400
    );
  }

  const missing = missingGoogleSecrets(env);
  if (missing.length > 0) {
    return jsonResponse(
      {
        ok: false,
        error: 'not_configured',
        message: `Google is not configured yet. Add ${missing.join(' and ')} in Cloudflare Pages, then reload.`,
        missing,
      },
      503
    );
  }

  const state = crypto.randomUUID();
  const auth = new URL(AUTH_ENDPOINT);
  auth.searchParams.set('client_id', env.GOOGLE_OAUTH_CLIENT_ID!.trim());
  auth.searchParams.set('redirect_uri', redirectUri(url.origin, service));
  auth.searchParams.set('response_type', 'code');
  auth.searchParams.set('scope', scopeString(service));
  // offline + consent is what actually returns a refresh token. Without consent
  // Google returns one only on the very first authorisation, so a reconnect after
  // a revoked token would fail in a way that looks like a broken client.
  auth.searchParams.set('access_type', 'offline');
  auth.searchParams.set('prompt', 'consent');
  auth.searchParams.set('include_granted_scopes', 'true');
  auth.searchParams.set('state', state);

  const secure = url.protocol === 'https:' ? '; Secure' : '';
  const headers = new Headers({ Location: auth.toString() });
  headers.append(
    'Set-Cookie',
    `${STATE_COOKIE}=${state}; Path=/api/studio/google; HttpOnly; SameSite=Lax; Max-Age=600${secure}`
  );
  headers.append(
    'Set-Cookie',
    `${SERVICE_COOKIE}=${service}; Path=/api/studio/google; HttpOnly; SameSite=Lax; Max-Age=600${secure}`
  );

  return new Response(null, { status: 302, headers });
}

/**
 * POST /api/studio/google/connect { service }
 *
 * Disconnects: deletes the stored refresh token. Kept on the same route so there
 * is one place that owns a connection's lifecycle. It is a mutation, so it goes
 * through the same origin and owner guards as every other Studio write.
 */
export async function onRequestPost(context: { request: Request; env: StudioEnv }): Promise<Response> {
  const { request, env } = context;
  const guard = await guardMutation(request, env);
  if (!guard.ok) return guard.response;

  let body: { service?: unknown };
  try {
    body = (await request.json()) as { service?: unknown };
  } catch {
    return jsonResponse({ ok: false, error: 'invalid_json' }, 400);
  }
  if (!isGoogleService(body.service)) {
    return jsonResponse({ ok: false, error: 'unknown_service' }, 400);
  }

  const { clearGoogleToken } = await import('../_lib/google');
  const cleared = await clearGoogleToken(env, body.service);
  if (!cleared) {
    return jsonResponse(
      { ok: false, error: 'not_cleared', message: 'The stored token could not be removed. Try again.' },
      500
    );
  }

  const { writeAuditLog } = await import('../_lib/session');
  await writeAuditLog(env, guard.session.login, 'google.disconnect', body.service, 'Refresh token removed');

  return jsonResponse({
    ok: true,
    service: body.service,
    scopes: GOOGLE_SCOPES[body.service],
    message: `Disconnected ${body.service}. The stored token has been deleted; Google keeps its own copy until you revoke access in your account.`,
  });
}

/** Exported for the callback, which reads the same cookies. */
export const GOOGLE_COOKIES = { state: STATE_COOKIE, service: SERVICE_COOKIE };

/** Reads the state cookie the callback compares against. */
export function readStateCookie(request: Request): string | null {
  return parseCookies(request.headers.get('cookie'))[STATE_COOKIE] ?? null;
}
