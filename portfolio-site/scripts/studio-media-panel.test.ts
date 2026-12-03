// @vitest-environment jsdom
/**
 * The Media panel, rendered and driven in a real DOM.
 *
 * This is the first Studio screen tested at the browser level rather than the
 * handler level, and it is here because the panel's promise is behavioural: an
 * image that a page still uses must not disappear on one tap. A unit test on the
 * delete endpoint cannot prove the screen asks the right question, in the right
 * order, with the right words.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const HERO = '/uploads/hero-portrait.png';
const UNUSED = '/uploads/unused-shot.png';

const file = (overrides: Partial<Record<string, unknown>> = {}) => ({
  url: HERO,
  folder: 'r2',
  bytes: 240_000,
  uploaded: true,
  unused: false,
  deletable: true,
  usedIn: [{ where: 'Hero · record 1 · portrait', file: 'portfolio-site/src/data/hero.json', pages: ['/'] }],
  ...overrides,
});

interface Call {
  url: string;
  method: string;
  body: unknown;
}

let calls: Call[] = [];

function respond(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
}

/** Routes each request to a canned answer and records what was asked. */
function mockApi(handlers: Record<string, (init: RequestInit) => Response>) {
  vi.stubGlobal('fetch', async (input: RequestInfo | URL, init: RequestInit = {}) => {
    const url = String(input);
    const method = (init.method ?? 'GET').toUpperCase();
    calls.push({ url, method, body: typeof init.body === 'string' ? JSON.parse(init.body) : init.body });
    const key = `${method} ${url}`;
    const handler = handlers[key] ?? handlers[url] ?? handlers[method];
    if (!handler) return respond({ ok: false, message: `unmocked ${key}` }, 500);
    return handler(init);
  });
}

const listWith = (files: unknown[]) =>
  respond({ ok: true, storage: 'r2', count: files.length, unusedCount: 1, files });

let panel: HTMLElement;
let renderMedia: (panel: HTMLElement) => Promise<void>;
let confirmMock: ReturnType<typeof vi.fn>;

beforeEach(async () => {
  calls = [];
  panel = document.createElement('main');
  document.body.appendChild(panel);
  ({ renderMedia } = await import('../src/scripts/studio-media'));
  // A real implementation, not a stub of the global: jsdom refuses to override
  // `confirm` because it must stay non-configurable on Window, which silently
  // leaves the native (always-false) version in place.
  confirmMock = vi.fn(() => false);
  window.confirm = confirmMock as unknown as typeof window.confirm;
});

afterEach(() => {
  panel.remove();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

describe('media panel', () => {
  it('shows every image with its usage', async () => {
    mockApi({ 'GET /api/studio/media/list': () => listWith([file(), file({ url: UNUSED, unused: true, usedIn: [] })]) });
    await renderMedia(panel);

    expect(panel.textContent).toContain('hero-portrait.png');
    expect(panel.textContent).toContain('unused-shot.png');
    expect(panel.textContent).toContain('1 use');
    expect(panel.textContent).toContain('Not used anywhere');
    // The question this screen answers is visible without opening anything.
    expect(panel.textContent).toContain('1 unused');
  });

  it('marks an unused image distinctly so it can be found at a glance', async () => {
    mockApi({ 'GET /api/studio/media/list': () => listWith([file({ url: UNUSED, unused: true, usedIn: [] })]) });
    await renderMedia(panel);
    expect(panel.querySelector('.studio-media-card.is-unused')).not.toBeNull();
  });

  it('offers delete only for uploads, never for repository artwork', async () => {
    mockApi({
      'GET /api/studio/media/list': () =>
        listWith([file(), file({ url: '/images/portrait.webp', folder: 'images', deletable: false, unused: true, usedIn: [] })]),
    });
    await renderMedia(panel);

    const deleteButtons = [...panel.querySelectorAll('[data-media-delete]')].map((b) => b.getAttribute('data-media-delete'));
    expect(deleteButtons).toEqual([HERO]);
    expect(panel.textContent).toContain('Site artwork');
  });

  it('never deletes on one tap: the first request is a dry run', async () => {
    mockApi({
      'GET /api/studio/media/list': () => listWith([file()]),
      'DELETE /api/studio/media/delete': () => respond({ ok: false, error: 'in_use', preview: true, usage: [] }, 409),
    });
    await renderMedia(panel);

    (panel.querySelector('[data-media-delete]') as HTMLButtonElement).click();
    await flush();
    await flush();

    const deletes = calls.filter((call) => call.method === 'DELETE');
    // Exactly one request, and it cannot have deleted anything.
    expect(deletes.length).toBe(1);
    expect((deletes[0].body as { confirm: boolean }).confirm).toBe(false);
  });

  it('deletes nothing at all when the confirmation is refused', async () => {
    mockApi({
      'GET /api/studio/media/list': () => listWith([file()]),
      'DELETE /api/studio/media/delete': () => respond({ ok: false, error: 'in_use', preview: true, usage: file().usedIn }, 409),
    });
    await renderMedia(panel);

    (panel.querySelector('[data-media-delete]') as HTMLButtonElement).click();
    await flush();
    await flush();

    // The question was put to the user and declined.
    expect(confirmMock.mock.calls.length).toBe(1);
    expect(calls.filter((call) => (call.body as { confirm?: boolean } | undefined)?.confirm === true)).toEqual([]);
    expect(panel.textContent).toContain('Nothing was deleted');
  });

  it('explains which page breaks before deleting a used image', async () => {
    mockApi({
      'GET /api/studio/media/list': () => listWith([file()]),
      'DELETE /api/studio/media/delete': () =>
        respond({ ok: false, error: 'in_use', preview: true, usage: file().usedIn }, 409),
    });
    await renderMedia(panel);

    confirmMock.mockReturnValueOnce(true).mockReturnValueOnce(false);
    (panel.querySelector('[data-media-delete]') as HTMLButtonElement).click();
    await flush();
    await flush();

    const questions = confirmMock.mock.calls.map((call) => String(call[0]));
    expect(questions.length).toBeGreaterThanOrEqual(1);
    expect(questions[0]).toContain('broken image');
    expect(questions[0]).toContain('Hero');
  });

  it('sends the confirmed delete only after the question is answered yes', async () => {
    confirmMock.mockReturnValue(true);

    let deleted = false;
    mockApi({
      'GET /api/studio/media/list': () => listWith([file()]),
      'DELETE /api/studio/media/delete': (init) => {
        const confirmed = JSON.parse(String(init.body)).confirm === true;
        if (!confirmed) {
          return respond({ ok: false, error: 'in_use', preview: true, usage: file().usedIn }, 409);
        }
        deleted = true;
        return respond({ ok: true, message: 'Deleted.' });
      },
    });
    await renderMedia(panel);

    (panel.querySelector('[data-media-delete]') as HTMLButtonElement).click();
    await flush();
    await flush();

    const deletes = calls.filter((call) => call.method === 'DELETE');
    expect(deletes.length).toBe(2);
    expect((deletes[0].body as { confirm: boolean }).confirm).toBe(false);
    expect((deletes[1].body as { confirm: boolean }).confirm).toBe(true);
    expect(deleted).toBe(true);
  });

  it('deletes an unused image after one confirmation', async () => {
    confirmMock.mockReturnValue(true);
    let removed = false;

    mockApi({
      'GET /api/studio/media/list': () => listWith([file({ url: UNUSED, unused: true, usedIn: [] })]),
      'DELETE /api/studio/media/delete': (init) =>
        JSON.parse(String(init.body)).confirm === true
          ? ((removed = true), respond({ ok: true, message: 'Deleted. Nothing on the site pointed at it.' }))
          : respond({ ok: false, error: 'confirmation_required', preview: true, usage: [] }, 409),
    });
    await renderMedia(panel);

    (panel.querySelector('[data-media-delete]') as HTMLButtonElement).click();
    await flush();
    await flush();

    expect(confirmMock.mock.calls.length).toBe(1);
    // One question, and the confirmed delete actually went through.
    expect(removed).toBe(true);
  });

  it('shows the server’s refusal in words when a delete is not allowed', async () => {
    confirmMock.mockReturnValue(true);
    mockApi({
      'GET /api/studio/media/list': () => listWith([file({ url: '/images/x.webp', deletable: true, unused: true, usedIn: [] })]),
      'DELETE /api/studio/media/delete': () => respond({ ok: false, error: 'not_deletable', message: 'That image belongs to the site design.' }, 422),
    });
    await renderMedia(panel);
    (panel.querySelector('[data-media-delete]') as HTMLButtonElement).click();
    await flush();
    await flush();

    expect(panel.textContent).toContain('belongs to the site design');
  });

  it('filters to unused images', async () => {
    mockApi({ 'GET /api/studio/media/list': () => listWith([file(), file({ url: UNUSED, unused: true, usedIn: [] })]) });
    await renderMedia(panel);

    (panel.querySelector('[data-media-filter="unused"]') as HTMLButtonElement).click();
    await flush();

    expect(panel.textContent).toContain('unused-shot.png');
    expect(panel.textContent).not.toContain('hero-portrait.png');
  });

  it('refuses an oversized file before uploading, and says why', async () => {
    mockApi({ 'GET /api/studio/media/list': () => listWith([]) });
    await renderMedia(panel);

    const input = panel.querySelector('[data-media-file]') as HTMLInputElement;
    const big = new File([new Uint8Array(10)], 'huge.jpg', { type: 'image/jpeg' });
    Object.defineProperty(big, 'size', { value: 5 * 1024 * 1024 });
    Object.defineProperty(input, 'files', { value: [big] });
    input.dispatchEvent(new Event('change'));
    await flush();

    expect(panel.textContent).toContain('limit is 4 MB');
    expect(calls.filter((call) => call.method === 'POST')).toEqual([]);
  });

  it('refuses a file that is not an image', async () => {
    mockApi({ 'GET /api/studio/media/list': () => listWith([]) });
    await renderMedia(panel);

    const input = panel.querySelector('[data-media-file]') as HTMLInputElement;
    const text = new File(['hello'], 'notes.txt', { type: 'text/plain' });
    Object.defineProperty(input, 'files', { value: [text] });
    input.dispatchEvent(new Event('change'));
    await flush();

    expect(panel.textContent).toContain('Only JPEG, PNG, WebP or AVIF');
    expect(calls.filter((call) => call.method === 'POST')).toEqual([]);
  });

  it('reports a failed listing with a way to retry, not an empty screen', async () => {
    mockApi({ 'GET /api/studio/media/list': () => respond({ ok: false, message: 'Your session has expired.' }, 401) });
    await renderMedia(panel);

    expect(panel.textContent).toContain('Your session has expired');
    expect(panel.querySelector('[data-media-retry]')).not.toBeNull();
  });

  it('shows an empty state that says what to do', async () => {
    mockApi({ 'GET /api/studio/media/list': () => listWith([]) });
    await renderMedia(panel);
    expect(panel.textContent).toContain('No images yet');
  });
});
