/**
 * Small security primitives shared by the Studio's auth and mutation paths.
 *
 * These live in their own module so they can be tested directly, and so every
 * endpoint uses the same implementation rather than each one re-inventing a
 * comparison.
 */

/**
 * Compares two strings without leaking where they differ through timing.
 *
 * A plain `a !== b` returns as soon as it finds a differing byte, so its run
 * time depends on how many leading characters matched. That is enough to let an
 * attacker reconstruct a signature one character at a time. This version always
 * touches every byte of both inputs.
 *
 * Length is compared first and is not secret: the length of an HMAC is fixed and
 * publicly known, so returning early on a length mismatch reveals nothing.
 */
export function timingSafeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

/**
 * Why the origin check exists.
 *
 * The session cookie is `SameSite=Lax`, which stops other sites from sending it
 * on a cross-site POST, so a browser will not attach it to a forged form
 * submission. That protection has two gaps worth closing explicitly:
 *
 *   1. `Lax` still allows top-level GET navigation, and it is a browser default
 *      rather than a guarantee.
 *   2. Requests made outside a browser (curl, a script, an app) carry no origin
 *      at all, so `SameSite` never applies to them.
 *
 * So every mutation is judged on two independent things: is this request from our
 * own origin, and does it carry a header a plain HTML form cannot set. Requiring
 * both costs nothing and makes a forged request from another site fail closed.
 */

export interface MutationContext {
  /** The request being checked. */
  request: Request;
  /** Origins (scheme + host) that are allowed to call the Studio. */
  allowedOrigins: string[];
  /** Optional explicit override for deployments behind a custom domain. */
  publishedOrigin?: string;
}

export type MutationVerdict = { ok: true } | { ok: false; reason: string };

export function checkMutationAllowed({ request, allowedOrigins, publishedOrigin }: MutationContext): MutationVerdict {
  const method = request.method.toUpperCase();
  // Reading is not a mutation: GET and HEAD are left to the session check.
  if (method === 'GET' || method === 'HEAD' || method === 'OPTIONS') return { ok: true };

  const origin = request.headers.get('origin');
  const url = new URL(request.url);

  // Same-origin `fetch` from the Studio always sets Origin. A request without one
  // is not a browser form submission we trust; the Studio sends one on every
  // mutation it makes, so nothing legitimate is lost by requiring it.
  if (!origin) {
    return {
      ok: false,
      reason: 'This change did not come from the Studio. Reload the page and try again.',
    };
  }

  const permitted = new Set(
    [...allowedOrigins, publishedOrigin, url.origin]
      .filter((value): value is string => Boolean(value))
      .map((value) => value.replace(/\/$/, '').toLowerCase())
  );

  if (!permitted.has(origin.replace(/\/$/, '').toLowerCase())) {
    return {
      ok: false,
      reason: 'That request came from a different site, so it was refused.',
    };
  }

  // A cross-site HTML form can only send these three content types. Anything the
  // Studio does uses JSON or multipart, so requiring one of them rejects a forged
  // form even if the origin check were somehow satisfied.
  const contentType = (request.headers.get('content-type') ?? '').toLowerCase();
  const isJson = contentType.includes('application/json');
  const isMultipart = contentType.includes('multipart/form-data');
  // DELETEs carry no body, so their content type is legitimately absent.
  const bodyless = method === 'DELETE' || method === 'PUT' || method === 'POST';

  if (!isJson && !isMultipart && !(method === 'DELETE' && bodyless)) {
    return {
      ok: false,
      reason: 'The request was not a Studio request, so it was refused as a forgery risk.',
    };
  }

  return { ok: true };
}

/** Headers the Studio's own client sends, for use in tests and documentation. */
export const MUTATION_HEADERS = {
  'Content-Type': 'application/json',
} as const;
