import type { StudioEnv } from '../_lib/session';
import { parseCookies, verifyAnySession, writeAuditLog } from '../_lib/session';
import { timingSafeEqual } from '../_lib/security';
import {
  emailFromIdToken,
  exchangeCode,
  saveGoogleToken,
  scopeString,
  type GoogleService,
  type GoogleTokenRecord,
} from '../_lib/google';

/**
 * GET /api/studio/google/callback?code=…&state=…&service=…
 *
 * The return leg of the Google authorisation.
 *
 * The refresh token arrives here and is stored encrypted; it is never put in a
 * cookie, a URL or a response body. Google's `scope` in the token response is
 * what was actually granted, which can be narrower than what was asked for, so it
 * is recorded rather than assumed.
 *
 * Failures redirect to the Studio with a short reason, because a redirect cannot
 * carry a JSON error and the panel needs something to show.
 */

const STATE_COOKIE = 'studio_google_state';
const SERVICE_COOKIE = 'studio_google_service';

/**
 * Google reports a disabled API as this string, both in the authorisation error
 * and in the token exchange. It is the single most likely failure right after the
 * first attempt, because creating the OAuth client does not enable the API.
 */
const API_DISABLED = 'access_denied_and_api_not_enabled';

export function searchConsoleApiUrl(): string {
  return 'https://console.cloud.google.com/apis/library/searchconsole.googleapis.com';
}

function redirectTo(origin: string, service: string, outcome: string): Response {
  const target = new URL(`${origin}/studio/`);
  target.searchParams.set('section', 'analytics');
  target.searchParams.set('google', outcome);
  target.searchParams.set('service', service);
  const secure = new URL(origin).protocol === 'https:' ? '; Secure' : '';
  const headers = new Headers({ Location: target.toString() });
  // Both cookies are single-use. Clear both with the same Secure attribute used
  // when they were set, or a stale service selection can survive the callback.
  headers.append('Set-Cookie', `${STATE_COOKIE}=; Path=/api/studio/google; HttpOnly; SameSite=Lax; Max-Age=0${secure}`);
  headers.append('Set-Cookie', `${SERVICE_COOKIE}=; Path=/api/studio/google; HttpOnly; SameSite=Lax; Max-Age=0${secure}`);
  return new Response(null, { status: 302, headers });
}

export async function onRequestGet(context: { request: Request; env: StudioEnv }): Promise<Response> {
  const { request, env } = context;
  const url = new URL(request.url);
  const origin = url.origin;

  const session = await verifyAnySession(request, env);
  if (!session) return redirectTo(origin, 'unknown', 'not_signed_in');

  const cookies = parseCookies(request.headers.get('cookie'));
  const service = url.searchParams.get('service') ?? cookies[SERVICE_COOKIE] ?? '';
  if (service !== 'search-console' && service !== 'business-profile') {
    return redirectTo(origin, 'unknown', 'unknown_service');
  }
  const typed = service as GoogleService;

  const state = url.searchParams.get('state');
  const expected = cookies[STATE_COOKIE];
  if (!state || !expected || !timingSafeEqual(state, expected)) {
    await writeAuditLog(env, session.login, 'google.connect', typed, 'State mismatch');
    return redirectTo(origin, typed, 'state_mismatch');
  }

  // Google reports a refusal (Leo cancelled, or the property is not his) as an
  // error parameter rather than a non-2xx, so it is checked before the code.
  const googleError = url.searchParams.get('error');
  if (googleError) {
    await writeAuditLog(env, session.login, 'google.connect', typed, `Google returned ${googleError}`);
    if (googleError === API_DISABLED) return redirectTo(origin, typed, 'api_disabled');
    return redirectTo(origin, typed, googleError === 'access_denied' ? 'cancelled' : 'refused');
  }

  const code = url.searchParams.get('code');
  const clientId = env.GOOGLE_OAUTH_CLIENT_ID?.trim();
  const clientSecret = env.GOOGLE_OAUTH_CLIENT_SECRET?.trim();
  const sessionSecret = env.STUDIO_SESSION_SECRET?.trim();
  if (!code || !clientId || !clientSecret || !sessionSecret) {
    return redirectTo(origin, typed, 'not_configured');
  }

  const exchange = await exchangeCode({ code, service: typed, origin, clientId, clientSecret });
  if (!exchange.ok) {
    await writeAuditLog(env, session.login, 'google.connect', typed, exchange.error);
    return redirectTo(origin, typed, 'exchange_failed');
  }

  if (!exchange.tokens.refresh_token) {
    // Possible when consent was not shown afresh. Saying so is better than storing
    // a token that will silently stop working at the end of the hour.
    await writeAuditLog(env, session.login, 'google.connect', typed, 'No refresh token returned');
    return redirectTo(origin, typed, 'no_refresh_token');
  }

  const granted = (exchange.tokens.scope ?? '').split(' ').filter(Boolean);
  const record: GoogleTokenRecord = {
    refreshToken: exchange.tokens.refresh_token,
    scopes: granted.length > 0 ? granted : scopeString(typed).split(' '),
    connectedAt: new Date().toISOString(),
    email: emailFromIdToken(exchange.tokens.id_token),
    refreshTokenExpiresIn: exchange.tokens.refresh_token_expires_in ?? null,
  };

  const saved = await saveGoogleToken(env, typed, record);
  if (!saved) {
    await writeAuditLog(env, session.login, 'google.connect', typed, 'Token could not be stored');
    return redirectTo(origin, typed, 'not_saved');
  }

  await writeAuditLog(
    env,
    session.login,
    'google.connect',
    typed,
    `Connected${record.email ? ` as ${record.email}` : ''} with ${record.scopes.length} scope(s)`
  );
  // A token with a deadline gets its own word, so the screen can say "expires in 7
  // days, here is how to fix it" on the way in rather than a week later.
  const testing = Boolean(exchange.tokens.refresh_token_expires_in);
  return redirectTo(origin, typed, testing ? 'connected_testing' : 'connected');
}
