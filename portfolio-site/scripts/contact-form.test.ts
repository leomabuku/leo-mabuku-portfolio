// @vitest-environment jsdom
/**
 * The contact form only sends when the page's own entry point starts it, so
 * these tests go through `initExperience` the way BaseLayout does.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { destroyExperience, initExperience } from '../src/scripts/experience';

const markup = `
  <form class="contact-form" action="/api/contact" method="post" data-contact-email="hello@leomabuku.me">
    <label>Your name<input name="name" maxlength="120" required /></label>
    <label>Your email<input name="email" type="email" maxlength="200" required /></label>
    <label>Opportunity or subject<input name="subject" maxlength="200" required /></label>
    <label>Message<textarea name="message" rows="5" maxlength="5000" required></textarea></label>
    <div class="form-trap" aria-hidden="true"><label>Leave this field empty<input name="fax" tabindex="-1" autocomplete="off" /></label></div>
    <div class="form-turnstile" data-turnstile hidden></div>
    <button class="button" type="submit"><span data-submit-label>Send message</span></button>
    <p class="form-status" aria-live="polite"></p>
  </form>
`;

const mediaQuery = (query: string) =>
  ({
    matches: false,
    media: query,
    onchange: null,
    addEventListener: () => {},
    removeEventListener: () => {},
    addListener: () => {},
    removeListener: () => {},
    dispatchEvent: () => false,
  }) as unknown as MediaQueryList;

const fetchMock = vi.fn<(input: RequestInfo | URL, init?: RequestInit) => Promise<Response>>();

let postResponse: () => Promise<Response>;
let endpointConfig: { turnstile: boolean; siteKey: string | null };

const fill = (values: Record<string, string>) => {
  for (const [name, value] of Object.entries(values)) {
    const field = document.querySelector<HTMLInputElement | HTMLTextAreaElement>(`[name="${name}"]`);
    if (!field) throw new Error(`No field named ${name}`);
    field.value = value;
  }
};

const submit = () =>
  document.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));

const status = () => document.querySelector<HTMLElement>('.form-status')!;
const button = () => document.querySelector<HTMLButtonElement>('button[type="submit"]')!;
const posts = () => fetchMock.mock.calls.filter(([, init]) => init?.method === 'POST');
const postedBody = () => JSON.parse(posts()[0][1]?.body as string) as Record<string, string>;

const message = { name: 'Chanda', email: 'chanda@example.com', subject: 'Graduate role', message: 'Hello Leo' };
const json = (body: unknown, status: number) => new Response(JSON.stringify(body), { status });

beforeEach(() => {
  document.body.innerHTML = markup;
  vi.stubGlobal('matchMedia', mediaQuery);
  postResponse = async () => json({ ok: true, message: 'Thanks. Your message has been sent.' }, 200);
  endpointConfig = { turnstile: false, siteKey: null };
  fetchMock.mockReset();
  fetchMock.mockImplementation(async (_input, init) =>
    init?.method === 'POST' ? postResponse() : json(endpointConfig, 200),
  );
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => {
  destroyExperience();
  document.body.innerHTML = '';
  delete window.turnstile;
  vi.unstubAllGlobals();
});

describe('contact form', () => {
  it('sends the message to the endpoint and confirms it in place', async () => {
    initExperience();
    fill(message);

    submit();

    await vi.waitFor(() => expect(status().dataset.state).toBe('sent'));
    expect(status().textContent).toBe('Thanks. Your message has been sent.');
    expect(posts()[0][0]).toBe('http://localhost:3000/api/contact');
    expect(postedBody()).toEqual({ ...message, fax: '', 'cf-turnstile-response': '' });
    expect(document.querySelector<HTMLInputElement>('[name="name"]')!.value).toBe('');
    expect(button().disabled).toBe(false);
    expect(button().textContent).toContain('Send message');
  });

  it('keeps what the visitor wrote and offers the direct address when delivery fails', async () => {
    postResponse = async () => json({ ok: false, error: 'not_configured', message: 'The contact form is not connected yet.' }, 503);
    initExperience();
    fill(message);

    submit();

    await vi.waitFor(() => expect(status().dataset.state).toBe('error'));
    expect(status().textContent).toContain('The contact form is not connected yet.');
    const link = status().querySelector('a');
    expect(link?.getAttribute('href')).toBe('mailto:hello@leomabuku.me');
    expect(link?.textContent).toBe('hello@leomabuku.me');
    expect(document.querySelector<HTMLInputElement>('[name="name"]')!.value).toBe('Chanda');
    expect(button().disabled).toBe(false);
  });

  it('shows the field message the server returns, with nothing else', async () => {
    postResponse = async () =>
      json(
        {
          ok: false,
          error: 'validation',
          message: 'Please check the form and try again.',
          fields: { email: 'Please enter a valid email address.' },
        },
        400,
      );
    initExperience();
    fill(message);

    submit();

    await vi.waitFor(() => expect(status().dataset.state).toBe('error'));
    expect(status().textContent).toBe('Please enter a valid email address.');
    expect(status().querySelector('a')).toBeNull();
  });

  it('reports a lost connection instead of looking as if the message went out', async () => {
    postResponse = async () => {
      throw new Error('offline');
    };
    initExperience();
    fill(message);

    submit();

    await vi.waitFor(() => expect(status().dataset.state).toBe('error'));
    expect(status().textContent).toContain('Your message could not be sent right now.');
    expect(status().querySelector('a')?.getAttribute('href')).toBe('mailto:hello@leomabuku.me');
  });

  it('will not send a second time while the first is still going out', async () => {
    let release: (value: Response) => void = () => {};
    postResponse = () => new Promise<Response>((resolve) => (release = resolve));
    initExperience();
    fill(message);

    submit();
    submit();

    expect(posts()).toHaveLength(1);
    expect(button().disabled).toBe(true);
    expect(button().textContent).toContain('Sending…');
    expect(status().textContent).toBe('Sending your message…');

    release(json({ ok: true, message: 'Thanks. Your message has been sent.' }, 200));
    await vi.waitFor(() => expect(status().dataset.state).toBe('sent'));
  });

  it('shows the security widget when the endpoint asks for one, and forwards its token', async () => {
    endpointConfig = { turnstile: true, siteKey: 'site-key' };
    const turnstile = { render: vi.fn(() => 'widget-1'), reset: vi.fn(), remove: vi.fn() };
    window.turnstile = turnstile;
    initExperience();

    const slot = document.querySelector<HTMLElement>('[data-turnstile]')!;
    await vi.waitFor(() => expect(slot.hidden).toBe(false));
    expect(turnstile.render).toHaveBeenCalledWith(slot, { sitekey: 'site-key', theme: 'dark' });

    // The real widget adds this hidden field itself.
    const token = document.createElement('input');
    token.type = 'hidden';
    token.name = 'cf-turnstile-response';
    token.value = 'token';
    slot.append(token);
    fill(message);
    submit();

    await vi.waitFor(() => expect(status().dataset.state).toBe('sent'));
    expect(postedBody()['cf-turnstile-response']).toBe('token');
    expect(turnstile.reset).toHaveBeenCalledWith('widget-1');

    destroyExperience();
    expect(turnstile.remove).toHaveBeenCalledWith('widget-1');
  });

  it('leaves the widget hidden when the endpoint needs none', async () => {
    initExperience();
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalled());
    expect(document.querySelector<HTMLElement>('[data-turnstile]')!.hidden).toBe(true);
    expect(document.querySelector('script[data-turnstile-script]')).toBeNull();
  });

  it('stops handling the form once the page is torn down', () => {
    initExperience();
    destroyExperience();
    fill(message);

    submit();

    expect(posts()).toHaveLength(0);
  });
});
