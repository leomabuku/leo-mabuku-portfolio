/**
 * The contact endpoint is the only part of the site that can send mail, so its
 * rules are tested directly: what it accepts, what it refuses, and exactly
 * what it hands to the delivery provider.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { onRequestGet, onRequestPost } from '../functions/api/contact';

type Env = Parameters<typeof onRequestPost>[0]['env'];

const ENDPOINT = 'https://leomabuku.me/api/contact';
const RESEND = 'https://api.resend.com/emails';
const SITEVERIFY = 'https://challenges.cloudflare.com/turnstile/v0/siteverify';

const valid = {
  name: 'Chanda Mwale',
  email: 'chanda@example.com',
  subject: 'Graduate role',
  message: 'Hello Leo,\n\nI saw your portfolio and would like to talk about a role.',
};

const env: Env = { RESEND_API_KEY: 'test-key' };

const fetchMock = vi.fn<(input: RequestInfo | URL, init?: RequestInit) => Promise<Response>>();

type PostOptions = {
  origin?: string;
  accept?: string;
  ip?: string;
  contentType?: string;
  contentLength?: string;
  withEnv?: Env;
};

const post = (body: unknown, options: PostOptions = {}) => {
  const headers = new Headers({
    'content-type': options.contentType ?? 'application/json',
    accept: options.accept ?? 'application/json',
  });
  if (options.origin) headers.set('origin', options.origin);
  if (options.ip) headers.set('cf-connecting-ip', options.ip);
  if (options.contentLength) headers.set('content-length', options.contentLength);
  const request = new Request(ENDPOINT, {
    method: 'POST',
    headers,
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });
  return onRequestPost({ env: options.withEnv ?? env, request });
};

const callsTo = (url: string) => fetchMock.mock.calls.filter(([target]) => target === url);

const sentEmail = () => {
  const [call] = callsTo(RESEND);
  if (!call) throw new Error('No email was sent');
  return JSON.parse(call[1]?.body as string) as Record<string, unknown>;
};

const accepted = () => new Response(JSON.stringify({ id: 'resend-id' }), { status: 200 });

beforeEach(() => {
  fetchMock.mockReset();
  fetchMock.mockResolvedValue(accepted());
  vi.stubGlobal('fetch', fetchMock);
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe('contact endpoint: configuration', () => {
  it('asks for no security widget until Turnstile is configured', async () => {
    const response = await onRequestGet({ env: {}, request: new Request(ENDPOINT) });
    await expect(response.json()).resolves.toEqual({ turnstile: false, siteKey: null });
  });

  it('stays off when only one half of the Turnstile pair is set', async () => {
    const response = await onRequestGet({
      env: { TURNSTILE_SECRET_KEY: 'secret' },
      request: new Request(ENDPOINT),
    });
    await expect(response.json()).resolves.toEqual({ turnstile: false, siteKey: null });
  });

  it('publishes the site key when Turnstile is configured', async () => {
    const response = await onRequestGet({
      env: { TURNSTILE_SITE_KEY: 'site-key', TURNSTILE_SECRET_KEY: 'secret' },
      request: new Request(ENDPOINT),
    });
    await expect(response.json()).resolves.toEqual({ turnstile: true, siteKey: 'site-key' });
  });

  it('says so plainly when no delivery key is set', async () => {
    const response = await post(valid, { withEnv: {} });
    expect(response.status).toBe(503);
    await expect(response.json()).resolves.toMatchObject({ ok: false, error: 'not_configured' });
    expect(callsTo(RESEND)).toHaveLength(0);
  });
});

describe('contact endpoint: delivery', () => {
  it('emails the message to the inbox with the visitor as reply-to', async () => {
    const response = await post(valid);

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toMatchObject({ ok: true });
    expect(callsTo(RESEND)).toHaveLength(1);
    expect(fetchMock.mock.calls[0][1]?.headers).toMatchObject({ authorization: 'Bearer test-key' });
    expect(sentEmail()).toEqual({
      from: 'Leo Mabuku <hello@leomabuku.me>',
      to: ['leokmabuku@gmail.com'],
      reply_to: 'chanda@example.com',
      subject: 'Portfolio: Graduate role',
      text: `${valid.message}\n\nFrom: Chanda Mwale (chanda@example.com)\nSent through the contact form at leomabuku.me\n`,
    });
  });

  it('uses the sender and inbox configured for the project', async () => {
    await post(valid, {
      withEnv: { RESEND_API_KEY: 'test-key', CONTACT_FROM: 'Forms <forms@leomabuku.me>', CONTACT_TO: 'inbox@example.com' },
    });
    expect(sentEmail()).toMatchObject({ from: 'Forms <forms@leomabuku.me>', to: ['inbox@example.com'] });
  });

  it('answers a plain form post with a page a person can read', async () => {
    const response = await post(new URLSearchParams(valid).toString(), {
      contentType: 'application/x-www-form-urlencoded',
      accept: 'text/html,application/xhtml+xml',
    });

    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toContain('text/html');
    const page = await response.text();
    expect(page).toContain('<h1>Message sent</h1>');
    expect(page).toContain('Back to the contact page');
    expect(sentEmail()).toMatchObject({ reply_to: 'chanda@example.com' });
  });

  it('keeps line breaks out of the subject', async () => {
    await post({ ...valid, subject: 'Hello\r\nBcc: victim@example.com' });
    expect(sentEmail().subject).toBe('Portfolio: Hello Bcc: victim@example.com');
  });

  it('reports a provider rejection without repeating its detail', async () => {
    fetchMock.mockResolvedValue(new Response('{"message":"API key is invalid"}', { status: 401 }));

    const response = await post(valid);

    expect(response.status).toBe(502);
    const body = await response.json();
    expect(body).toMatchObject({ ok: false, error: 'delivery_failed' });
    expect(JSON.stringify(body)).not.toContain('test-key');
  });

  it('reports a network failure the same way', async () => {
    fetchMock.mockRejectedValue(new Error('network down'));
    const response = await post(valid);
    expect(response.status).toBe(502);
    await expect(response.json()).resolves.toMatchObject({ ok: false, error: 'delivery_failed' });
  });
});

describe('contact endpoint: what it refuses', () => {
  it('names every empty field and sends nothing', async () => {
    const response = await post({ name: '', email: '', subject: '', message: '' });

    expect(response.status).toBe(400);
    const body = await response.json();
    expect(body.error).toBe('validation');
    expect(Object.keys(body.fields)).toEqual(['name', 'email', 'subject', 'message']);
    expect(callsTo(RESEND)).toHaveLength(0);
  });

  it('rejects an address that cannot receive a reply', async () => {
    const response = await post({ ...valid, email: 'chanda@example' });
    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toMatchObject({ fields: { email: 'Please enter a valid email address.' } });
  });

  it('rejects a message longer than the form allows', async () => {
    const response = await post({ ...valid, message: 'a'.repeat(5001) });
    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toMatchObject({ fields: { message: expect.stringContaining('5000') } });
  });

  it('rejects a body far larger than any real message', async () => {
    const response = await post(valid, { contentLength: '40000' });
    expect(response.status).toBe(413);
    expect(callsTo(RESEND)).toHaveLength(0);
  });

  it('rejects a post sent from another site', async () => {
    const response = await post(valid, { origin: 'https://not-leomabuku.example' });
    expect(response.status).toBe(403);
    expect(callsTo(RESEND)).toHaveLength(0);
  });

  it('rejects a body it cannot read', async () => {
    const response = await post('{"name":', { contentType: 'application/json' });
    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toMatchObject({ error: 'invalid_request' });
  });
});

describe('contact endpoint: automated senders', () => {
  it('answers a filled trap exactly like a delivered message, and sends nothing', async () => {
    const response = await post({ ...valid, fax: 'https://spam.example' });

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toMatchObject({ ok: true });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('requires a Turnstile token once Turnstile is configured', async () => {
    const withTurnstile: Env = { ...env, TURNSTILE_SITE_KEY: 'site-key', TURNSTILE_SECRET_KEY: 'secret' };
    const response = await post(valid, { withEnv: withTurnstile });

    expect(response.status).toBe(403);
    await expect(response.json()).resolves.toMatchObject({ error: 'verification' });
    expect(callsTo(RESEND)).toHaveLength(0);
  });

  it('delivers when Turnstile confirms the token', async () => {
    fetchMock.mockImplementation(async (input) =>
      input === SITEVERIFY ? new Response(JSON.stringify({ success: true }), { status: 200 }) : accepted(),
    );
    const withTurnstile: Env = { ...env, TURNSTILE_SITE_KEY: 'site-key', TURNSTILE_SECRET_KEY: 'secret' };

    const response = await post({ ...valid, 'cf-turnstile-response': 'token' }, { withEnv: withTurnstile, ip: '203.0.113.7' });

    expect(response.status).toBe(200);
    expect(JSON.parse(callsTo(SITEVERIFY)[0][1]?.body as string)).toEqual({ secret: 'secret', response: 'token', remoteip: '203.0.113.7' });
    expect(callsTo(RESEND)).toHaveLength(1);
  });

  it('sends nothing when Turnstile rejects the token', async () => {
    fetchMock.mockImplementation(async (input) =>
      input === SITEVERIFY ? new Response(JSON.stringify({ success: false }), { status: 200 }) : accepted(),
    );
    const withTurnstile: Env = { ...env, TURNSTILE_SITE_KEY: 'site-key', TURNSTILE_SECRET_KEY: 'secret' };

    const response = await post({ ...valid, 'cf-turnstile-response': 'token' }, { withEnv: withTurnstile });

    expect(response.status).toBe(403);
    expect(callsTo(RESEND)).toHaveLength(0);
  });
});

describe('contact endpoint: rate limit', () => {
  const memory = new Map<string, string>();
  const store = {
    get: vi.fn(async (key: string) => memory.get(key) ?? null),
    put: vi.fn(async (key: string, value: string) => {
      memory.set(key, value);
    }),
  };
  const limited: Env = { ...env, CONTACT_KV: store };

  beforeEach(() => {
    memory.clear();
    store.get.mockClear();
    store.put.mockClear();
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-02T10:15:00Z') });
  });

  it('allows five messages an hour from one address and refuses the sixth', async () => {
    for (let attempt = 0; attempt < 5; attempt += 1) {
      expect((await post(valid, { withEnv: limited, ip: '203.0.113.7' })).status).toBe(200);
    }
    const response = await post(valid, { withEnv: limited, ip: '203.0.113.7' });

    expect(response.status).toBe(429);
    await expect(response.json()).resolves.toMatchObject({ error: 'rate_limited' });
    expect(callsTo(RESEND)).toHaveLength(5);
  });

  it('counts each address separately', async () => {
    for (let attempt = 0; attempt < 5; attempt += 1) await post(valid, { withEnv: limited, ip: '203.0.113.7' });
    const response = await post(valid, { withEnv: limited, ip: '198.51.100.4' });
    expect(response.status).toBe(200);
  });

  it('never stores the address itself, and expires its counters', async () => {
    await post(valid, { withEnv: limited, ip: '203.0.113.7' });

    expect(memory.size).toBe(1);
    for (const key of memory.keys()) expect(key).not.toContain('203.0.113.7');
    expect(store.put).toHaveBeenCalledWith([...memory.keys()][0], '1', { expirationTtl: 7200 });
  });

  it('still delivers when the counter store is unavailable', async () => {
    store.get.mockRejectedValueOnce(new Error('KV is down'));
    expect((await post(valid, { withEnv: limited, ip: '203.0.113.7' })).status).toBe(200);
  });

  it('does not limit a request that carries no address, as in local development', async () => {
    for (let attempt = 0; attempt < 6; attempt += 1) {
      expect((await post(valid, { withEnv: limited })).status).toBe(200);
    }
    expect(store.get).not.toHaveBeenCalled();
  });
});
