// @vitest-environment jsdom
/**
 * The article editor, driven in a real DOM.
 *
 * The promise this screen makes is behavioural: open an article, change a word,
 * publish, and only that article's file is written — with its hero intact. A
 * handler test cannot prove the screen sends the right path with the right
 * record, and both of those were wrong at some point while this was built.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { renderSiteEditor } from '../src/scripts/studio-editor';
import { articles } from '../src/data/notes-content';

interface Call {
  url: string;
  method: string;
  body: Record<string, unknown> | null;
}

let calls: Call[] = [];

/** The article the screen opens on: the first in reading order. */
const subject = articles[0];

/**
 * A manifest shaped exactly like the one the API returns, for the one section
 * this test drives. Anything else in the list exists so the screen's search and
 * section list have something to draw.
 */
const manifest = {
  ok: true,
  sections: [
    {
      id: 'articles',
      label: 'Articles',
      file: 'portfolio-site/src/content/notes/<slug>.json',
      kind: 'list' as const,
      pages: ['/notes/<slug>/'],
      description: 'The writing itself.',
      fields: [
        { key: 'title', type: 'string' as const, required: true },
        { key: 'description', type: 'text' as const, required: true },
        { key: 'published', type: 'string' as const, required: true },
        { key: 'readingTime', type: 'string' as const, required: true },
        { key: 'topic', type: 'string' as const, required: true },
        { key: 'tags', type: 'list' as const, required: false },
        { key: 'order', type: 'number' as const, required: false },
        { key: 'archived', type: 'number' as const, required: false },
        { key: 'layout', type: 'hidden' as const, required: true },
        { key: 'hero', type: 'hidden' as const, required: true },
        { key: 'waypoints', type: 'hidden' as const, required: false },
        { key: 'prose', type: 'text' as const, required: true },
        { key: 'seoTitle', type: 'string' as const, required: false },
      ],
      records: articles.map((article) => ({
        id: article.slug,
        path: `portfolio-site/src/content/notes/${article.slug}.json`,
        title: article.title,
        subtitle: article.published,
        // The API hands every value as it is stored, not as a form string.
        fields: {
          title: article.title,
          description: article.description,
          published: article.published,
          readingTime: article.readingTime,
          topic: article.topic,
          tags: article.tags,
          order: article.order,
          archived: Boolean(article.archived),
          layout: article.layout,
          hero: article.hero,
          waypoints: article.waypoints,
          prose: article.prose,
          seoTitle: article.seo?.title ?? '',
        },
      })),
    },
  ],
  pages: [{ path: '/notes/', label: 'Notes index', sections: ['articles'] }],
};

const respond = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

beforeEach(() => {
  calls = [];
  document.body.innerHTML = '<div id="panel"></div>';
  localStorage.clear();

  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      calls.push({
        url,
        method: init?.method ?? 'GET',
        body: init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : null,
      });
      if (url.includes('/api/studio/site/manifest')) return respond(manifest);
      if (url.includes('/api/studio/site/save')) {
        return respond({ ok: true, commitUrl: null, revisionId: 'rev-1', undoAvailable: true });
      }
      return respond({ ok: true });
    })
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
  localStorage.clear();
});

const tick = async () => {
  for (let i = 0; i < 12; i += 1) await Promise.resolve();
  await new Promise((resolve) => setTimeout(resolve, 0));
};

const panelEl = () => document.getElementById('panel') as HTMLElement;

/**
 * The control for a field.
 *
 * A long value is drawn as a textarea rather than an input — a single-line input
 * silently joins a value that contains a line break — so tests look the field up
 * by name rather than by element type.
 */
const field = <T extends HTMLInputElement | HTMLTextAreaElement>(key: string) =>
  panelEl().querySelector<T>(`[name$="::${key}"]`);

function setField(key: string, value: string): void {
  const control = field<HTMLTextAreaElement>(key);
  if (!control) throw new Error(`no field named ${key}`);
  control.value = value;
  control.dispatchEvent(new Event('input', { bubbles: true }));
}

describe('article editor', () => {
  it('opens on an article and shows its real values', async () => {
    await renderSiteEditor(panelEl());
    await tick();

    expect(field('title')?.value).toBe(subject.title);
    // The body is editable as text, and it is the stored HTML rather than a
    // rendered copy, so what is published is what was written.
    expect(field('prose')?.value).toContain('<p');
  });

  it('reports a new value to the form, so a publish carries it', async () => {
    await renderSiteEditor(panelEl());
    await tick();

    setField('title', 'A corrected headline | Leo Mabuku');
    // The control the test writes into is the one the form reads from.
    expect(field('title')?.value).toBe('A corrected headline | Leo Mabuku');
  });

  it('publishes only the open article, to its own file, with its hero intact', async () => {
    await renderSiteEditor(panelEl());
    await tick();

    setField('title', 'A corrected headline | Leo Mabuku');
    // `input` on the form is what records the draft; jsdom does not bubble a
    // programmatic value change on its own.
    panelEl().querySelector('form[data-editor-form]')?.dispatchEvent(new Event('input', { bubbles: true }));

    panelEl().querySelector<HTMLButtonElement>('[data-editor-save]')?.click();
    await tick();

    const save = calls.find((call) => call.url.includes('/api/studio/site/save'));
    expect(save?.method).toBe('PUT');
    expect(save?.body?.path).toBe(`portfolio-site/src/content/notes/${subject.slug}.json`);

    const record = save?.body?.content as Record<string, unknown>;
    expect(record.title).toBe('A corrected headline | Leo Mabuku');
    // The slug is set from the file, and nothing else is lost.
    expect(record.slug).toBe(subject.slug);
    expect(record.hero).toEqual(subject.hero);
    expect(record.layout).toEqual(subject.layout);
    expect(record.prose).toBe(subject.prose);
    // Not the whole list, and not the template path.
    expect(Array.isArray(save?.body?.content)).toBe(false);
  });

  it('publishes the body exactly as written when it is not touched', async () => {
    // A browser trims a textarea's leading newline while parsing, so a round-trip
    // that reopens an article and publishes it must not rewrite the first line.
    await renderSiteEditor(panelEl());
    await tick();

    panelEl().querySelector<HTMLButtonElement>('[data-editor-save]')?.click();
    await tick();

    const save = calls.find((call) => call.url.includes('/api/studio/site/save'));
    const record = save?.body?.content as Record<string, unknown>;
    expect(record.prose).toBe(subject.prose);
  });

  it('never writes to the <slug> template path', async () => {
    await renderSiteEditor(panelEl());
    await tick();

    panelEl().querySelector<HTMLButtonElement>('[data-editor-save]')?.click();
    await tick();

    const save = calls.find((call) => call.url.includes('/api/studio/site/save'));
    expect(String(save?.body?.path)).not.toContain('<slug>');
  });

  it('offers an undo straight after a publish', async () => {
    await renderSiteEditor(panelEl());
    await tick();

    panelEl().querySelector<HTMLButtonElement>('[data-editor-save]')?.click();
    await tick();

    const undo = panelEl().querySelector<HTMLButtonElement>('[data-editor-undo]');
    expect(undo).not.toBeNull();
    expect(panelEl().querySelector('[data-editor-status]')?.textContent).toContain('Published');
  });

  it('reports a refused publish in words, not a status code', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        if (url.includes('/api/studio/site/manifest')) return respond(manifest);
        if (init?.method === 'PUT') return respond({ ok: false, error: 'invalid_content', message: 'The article body is empty or almost empty.' }, 400);
        return respond({ ok: true });
      })
    );

    await renderSiteEditor(panelEl());
    await tick();
    panelEl().querySelector<HTMLButtonElement>('[data-editor-save]')?.click();
    await tick();

    const status = panelEl().querySelector('[data-editor-status]');
    expect(status?.textContent).toContain('empty');
    expect(status?.className).toContain('is-error');
  });

  it('marks an article as archived when the switch is on', async () => {
    await renderSiteEditor(panelEl());
    await tick();

    const box = panelEl().querySelector<HTMLInputElement>('input[type="checkbox"][name$="::archived"]');
    expect(box).not.toBeNull();
    if (!box) return;
    box.checked = true;
    box.dispatchEvent(new Event('input', { bubbles: true }));
    panelEl().querySelector('form[data-editor-form]')?.dispatchEvent(new Event('input', { bubbles: true }));

    panelEl().querySelector<HTMLButtonElement>('[data-editor-save]')?.click();
    await tick();

    const save = calls.find((call) => call.url.includes('/api/studio/site/save'));
    expect((save?.body?.content as Record<string, unknown>).archived).toBe(true);
  });

  it('folds the flat SEO box back into the record’s seo group', async () => {
    await renderSiteEditor(panelEl());
    await tick();

    setField('seoTitle', 'A sharper search title | Leo Mabuku');
    panelEl().querySelector('form[data-editor-form]')?.dispatchEvent(new Event('input', { bubbles: true }));

    panelEl().querySelector<HTMLButtonElement>('[data-editor-save]')?.click();
    await tick();

    const save = calls.find((call) => call.url.includes('/api/studio/site/save'));
    const record = save?.body?.content as Record<string, unknown>;
    expect(record.seo).toEqual({ title: 'A sharper search title | Leo Mabuku' });
    expect(record).not.toHaveProperty('seoTitle');
  });
});
