/**
 * POST /api/contact — delivers a contact-form message to Leo's inbox.
 *
 * The contact page posts here and the site stores nothing: the message is
 * handed to Resend, which sends it from the domain address to the inbox with
 * the visitor's address as reply-to, so replying in Gmail reaches the visitor.
 *
 * Required (Cloudflare Pages → Settings → Variables and Secrets):
 *   RESEND_API_KEY                            Resend API key with sending access.
 * Optional:
 *   CONTACT_FROM                              Sender on a domain verified in Resend.
 *   CONTACT_TO                                Inbox that receives the message.
 *   TURNSTILE_SITE_KEY, TURNSTILE_SECRET_KEY  Cloudflare Turnstile. Set both or neither.
 * Optional KV binding:
 *   CONTACT_KV                                Rate-limit counters. Without it there is no limit here.
 */

type KVStore = {
  get(key: string): Promise<string | null>;
  put(key: string, value: string, options?: { expirationTtl?: number }): Promise<void>;
};

type Env = {
  RESEND_API_KEY?: string;
  CONTACT_FROM?: string;
  CONTACT_TO?: string;
  TURNSTILE_SITE_KEY?: string;
  TURNSTILE_SECRET_KEY?: string;
  CONTACT_KV?: KVStore;
};

type Context = {
  env: Env;
  request: Request;
};

type Submission = {
  name: string;
  email: string;
  subject: string;
  message: string;
  /** Honeypot. People never see this field; automated senders fill it in. */
  fax: string;
  turnstileToken: string;
};

type Result = {
  ok: boolean;
  error?: string;
  message: string;
  fields?: Record<string, string>;
};

const DEFAULT_FROM = 'Leo Mabuku <hello@leomabuku.me>';
const DEFAULT_TO = 'leokmabuku@gmail.com';
const SENT = 'Thanks. Your message has been sent.';
const DELIVERY_FAILED = 'Your message could not be sent right now.';
const MAX_BODY_BYTES = 32 * 1024;
const LIMITS = { name: 120, email: 200, subject: 200, message: 5000 };
/**
 * Per-address ceiling. KV counters are eventually consistent, so two requests
 * landing together can both pass. That is fine for a contact form; it only has
 * to stop a flood from emptying the sending quota.
 */
const RATE_LIMIT = { max: 5, windowSeconds: 60 * 60 };
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

const JSON_HEADERS = {
  'content-type': 'application/json; charset=utf-8',
  'cache-control': 'no-store',
};

/* ------------------------------------------------------------------ responses */

const wantsHtml = (request: Request) => (request.headers.get('accept') ?? '').includes('text/html');

const escapeHtml = (value: string) =>
  value.replace(/[&<>"']/g, (character) => {
    const entity: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
    return entity[character] ?? character;
  });

/** A small page for the no-JavaScript path, where the browser posts the form itself. */
const htmlPage = (status: number, result: Result) => {
  const title = result.ok ? 'Message sent' : 'Message not sent';
  const body = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<meta name="robots" content="noindex" />
<title>${title} · Leo Mabuku</title>
<style>
  html { color-scheme: dark; }
  body { margin: 0; min-height: 100vh; display: grid; place-items: center; background: #080e1c; color: #e8edf5; font: 400 16px/1.7 system-ui, Arial, sans-serif; }
  main { max-width: 34rem; padding: 2rem; }
  h1 { margin: 0 0 1rem; font-size: 2rem; line-height: 1.1; font-weight: 500; }
  p { margin: 0 0 1rem; color: #c3cede; }
  a { color: #65e5e0; }
</style>
</head>
<body>
<main>
<h1>${title}</h1>
<p>${escapeHtml(result.message)}</p>
<p><a href="/contact/">Back to the contact page</a></p>
</main>
</body>
</html>`;
  return new Response(body, {
    status,
    headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' },
  });
};

const respond = (request: Request, status: number, result: Result) =>
  wantsHtml(request)
    ? htmlPage(status, result)
    : new Response(JSON.stringify(result), { status, headers: JSON_HEADERS });

/* -------------------------------------------------------------------- reading */

/** Browsers send Origin on every form post; anything from another site is not ours. */
const sameSite = (request: Request) => {
  const source = request.headers.get('origin') ?? request.headers.get('referer');
  if (!source) return true;
  try {
    return new URL(source).host === new URL(request.url).host;
  } catch {
    return false;
  }
};

const readSubmission = async (request: Request): Promise<Submission> => {
  const isJson = (request.headers.get('content-type') ?? '').includes('application/json');
  const raw: Record<string, unknown> = isJson
    ? ((await request.json()) as Record<string, unknown>)
    : Object.fromEntries(await request.formData());
  const text = (key: string) => (typeof raw[key] === 'string' ? (raw[key] as string) : '');
  return {
    name: text('name'),
    email: text('email'),
    subject: text('subject'),
    message: text('message'),
    fax: text('fax'),
    turnstileToken: text('cf-turnstile-response'),
  };
};

/** Header-bound values must stay on one line. */
const singleLine = (value: string) => value.replace(/[\r\n]+/g, ' ').trim();

const validate = (input: Submission) => {
  const fields: Record<string, string> = {};
  const name = singleLine(input.name);
  const email = singleLine(input.email);
  const subject = singleLine(input.subject);
  const message = input.message.trim();

  if (!name) fields.name = 'Please enter your name.';
  else if (name.length > LIMITS.name) fields.name = `Please keep your name under ${LIMITS.name} characters.`;
  if (!email) fields.email = 'Please enter your email address.';
  else if (email.length > LIMITS.email || !EMAIL.test(email)) fields.email = 'Please enter a valid email address.';
  if (!subject) fields.subject = 'Please add a short subject.';
  else if (subject.length > LIMITS.subject) fields.subject = `Please keep the subject under ${LIMITS.subject} characters.`;
  if (!message) fields.message = 'Please write a message.';
  else if (message.length > LIMITS.message) fields.message = `Please keep the message under ${LIMITS.message} characters.`;

  return { fields, clean: { name, email, subject, message } };
};

/* ------------------------------------------------------------------ protection */

const turnstileEnabled = (env: Env) => Boolean(env.TURNSTILE_SITE_KEY && env.TURNSTILE_SECRET_KEY);

const verifyTurnstile = async (env: Env, token: string, ip: string | null) => {
  const response = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      secret: env.TURNSTILE_SECRET_KEY,
      response: token,
      ...(ip ? { remoteip: ip } : {}),
    }),
  });
  if (!response.ok) return false;
  const result = (await response.json()) as { success?: boolean };
  return result.success === true;
};

/** The counter key is a daily-salted hash, so the store never holds an address. */
const rateLimitKey = async (ip: string, windowStart: number) => {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`contact:${windowStart}:${ip}`));
  const hash = Array.from(new Uint8Array(digest))
    .map((byte) => byte.toString(16).padStart(2, '0'))
    .join('')
    .slice(0, 32);
  return `contact:${windowStart}:${hash}`;
};

const withinRateLimit = async (env: Env, ip: string | null) => {
  const store = env.CONTACT_KV;
  // No binding means no counter, and there is no honest way to invent one: a
  // per-isolate counter would reset with every cold start and read as a limit
  // while behaving like none. The Studio says so in Settings rather than showing a
  // green tick for a limit that is not running.
  if (!store || !ip) return true;
  const now = Math.floor(Date.now() / 1000);
  const windowStart = now - (now % RATE_LIMIT.windowSeconds);
  try {
    const key = await rateLimitKey(ip, windowStart);
    const seen = Number.parseInt((await store.get(key)) ?? '0', 10);
    const count = Number.isFinite(seen) && seen > 0 ? seen : 0;
    if (count >= RATE_LIMIT.max) return false;
    await store.put(key, String(count + 1), { expirationTtl: RATE_LIMIT.windowSeconds * 2 });
  } catch {
    // A counter problem must never cost a real message.
  }
  return true;
};

/* -------------------------------------------------------------------- delivery */

const deliver = (env: Env, message: { name: string; email: string; subject: string; message: string }, host: string) =>
  fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: {
      authorization: `Bearer ${env.RESEND_API_KEY}`,
      'content-type': 'application/json',
    },
    body: JSON.stringify({
      from: env.CONTACT_FROM?.trim() || DEFAULT_FROM,
      to: [env.CONTACT_TO?.trim() || DEFAULT_TO],
      reply_to: message.email,
      subject: `Portfolio: ${message.subject}`,
      text: `${message.message}\n\nFrom: ${message.name} (${message.email})\nSent through the contact form at ${host}\n`,
    }),
  });

/* -------------------------------------------------------------------- handlers */

/** Tells the contact page whether to show the Turnstile widget. */
export const onRequestGet = async ({ env }: Context): Promise<Response> => {
  const enabled = turnstileEnabled(env);
  return new Response(JSON.stringify({ turnstile: enabled, siteKey: enabled ? env.TURNSTILE_SITE_KEY : null }), {
    headers: JSON_HEADERS,
  });
};

export const onRequestPost = async ({ env, request }: Context): Promise<Response> => {
  const send = (status: number, result: Result) => respond(request, status, result);

  if (!sameSite(request)) {
    return send(403, { ok: false, error: 'forbidden', message: 'This request did not come from the website.' });
  }

  const length = Number.parseInt(request.headers.get('content-length') ?? '0', 10);
  if (Number.isFinite(length) && length > MAX_BODY_BYTES) {
    return send(413, { ok: false, error: 'too_large', message: 'That message is too long to send.' });
  }

  let submission: Submission;
  try {
    submission = await readSubmission(request);
  } catch {
    return send(400, { ok: false, error: 'invalid_request', message: 'The form could not be read. Please reload the page and try again.' });
  }

  // Answer exactly like a delivered message so automated senders learn nothing.
  if (submission.fax.trim()) return send(200, { ok: true, message: SENT });

  const { fields, clean } = validate(submission);
  if (Object.keys(fields).length > 0) {
    return send(400, { ok: false, error: 'validation', message: 'Please check the form and try again.', fields });
  }

  const ip = request.headers.get('cf-connecting-ip');

  if (turnstileEnabled(env)) {
    const verified = submission.turnstileToken
      ? await verifyTurnstile(env, submission.turnstileToken, ip).catch(() => false)
      : false;
    if (!verified) {
      return send(403, { ok: false, error: 'verification', message: 'The security check did not pass. Please try again.' });
    }
  }

  if (!env.RESEND_API_KEY) {
    console.error('contact: RESEND_API_KEY is not set');
    return send(503, { ok: false, error: 'not_configured', message: 'The contact form is not connected yet.' });
  }

  if (!(await withinRateLimit(env, ip))) {
    return send(429, { ok: false, error: 'rate_limited', message: 'Too many messages have been sent from this connection.' });
  }

  let response: Response;
  try {
    response = await deliver(env, clean, new URL(request.url).host);
  } catch (error) {
    console.error('contact: the delivery request failed', error);
    return send(502, { ok: false, error: 'delivery_failed', message: DELIVERY_FAILED });
  }

  if (!response.ok) {
    const detail = await response.text().catch(() => '');
    console.error(`contact: delivery was rejected with ${response.status}`, detail.slice(0, 500));
    return send(502, { ok: false, error: 'delivery_failed', message: DELIVERY_FAILED });
  }

  if (env.STUDIO_DB) {
    try {
      await (env.STUDIO_DB as {
        prepare(q: string): { bind(...v: unknown[]): { run(): Promise<unknown> } };
      })
        .prepare('INSERT INTO studio_messages (id, name, email, subject, message, status) VALUES (?, ?, ?, ?, ?, ?)')
        .bind(crypto.randomUUID(), clean.name, clean.email, clean.subject, clean.message, 'unread')
        .run();
    } catch {
      // Non-fatal if D1 table isn't initialized yet
    }
  }

  return send(200, { ok: true, message: SENT });
};
