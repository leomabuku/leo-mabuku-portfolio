// @vitest-environment jsdom
import { createSessionCookie as createManifestOwnerCookie } from '../functions/api/studio/_lib/session';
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

/**
 * The real manifest, from the real handler.
 *
 * This used to be a hand-written fixture. When the article form moved to typed
 * hero fields, the fixture kept the old shape and the tests failed while the
 * editor was right — a fixture proving itself rather than the product. Asking the
 * endpoint means the test cannot drift from what the Studio actually receives.
 */
const manifest = (await (
  await (
    await import('../functions/api/studio/site/manifest')
  ).onRequestGet({ request: new Request('https://leomabuku.me/api/studio/site/manifest', { headers: { cookie: await createManifestOwnerCookie({ login: 'leomabuku', name: 'Leo', avatarUrl: '' }, 'manifest-test-secret', true) } }), env: { STUDIO_SESSION_SECRET: 'manifest-test-secret' } } as never)
).json()) as {
  ok: boolean;
  sections: Array<{
    id: string;
    label: string;
    file: string;
    kind: 'object' | 'list';
    pages: string[];
    description: string;
    fields: Array<{ key: string; type: string; required: boolean }>;
    records: Array<{ id: string; path?: string; title: string; subtitle?: string; fields: Record<string, unknown> }>;
  }>;
  pages: Array<{ path: string; label: string; sections: string[] }>;
};

/** The article the screen opens on: the first in reading order. */
const subject = articles[0];

/** The articles section as the endpoint sends it. */
const articleSection = manifest.sections.find((section) => section.id === 'articles')!;

/** Everything but the articles, so the sections list still has something in it. */
const otherSections = manifest.sections.filter((section) => section.id !== 'articles');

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
 * Opens the Articles section, which is not the one the editor starts on.
 *
 * The editor's first section is whatever the manifest lists first — the profile —
 * so every article test has to choose Articles first, exactly as Leo does.
 */
async function openArticles(): Promise<void> {
  await renderSiteEditor(panelEl());
  await tick();
  panelEl().querySelector<HTMLButtonElement>('[data-section="articles"]')?.click();
  await tick();
}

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
    await openArticles();

    expect(field('title')?.value).toBe(subject.title);
    // The hero arrives as text, not markup: the form is where a writer edits it.
    expect(field('heroHeading')?.value).toContain('From an idea');
    // The body is editable as text, and it is the stored HTML rather than a
    // rendered copy, so what is published is what was written.
    expect(field('prose')?.value).toContain('<p');
  });

  it('reports a new value to the form, so a publish carries it', async () => {
    await openArticles();

    setField('title', 'A corrected headline | Leo Mabuku');
    // The control the test writes into is the one the form reads from.
    expect(field('title')?.value).toBe('A corrected headline | Leo Mabuku');
  });

  it('publishes only the open article, to its own file, with its hero intact', async () => {
    await openArticles();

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
    // The hero is rebuilt from the typed fields, and comes out byte-identical.
    expect(record.hero).toEqual(subject.hero);
    expect(record.layout).toEqual(subject.layout);
    expect(record.prose).toBe(subject.prose);
    // Not the whole list, and not the template path.
    expect(Array.isArray(save?.body?.content)).toBe(false);
  });

  it('publishes the body exactly as written when it is not touched', async () => {
    // A browser trims a textarea's leading newline while parsing, so a round-trip
    // that reopens an article and publishes it must not rewrite the first line.
    await openArticles();

    panelEl().querySelector<HTMLButtonElement>('[data-editor-save]')?.click();
    await tick();

    const save = calls.find((call) => call.url.includes('/api/studio/site/save'));
    const record = save?.body?.content as Record<string, unknown>;
    expect(record.prose).toBe(subject.prose);
  });

  it('never writes to the <slug> template path', async () => {
    await openArticles();

    panelEl().querySelector<HTMLButtonElement>('[data-editor-save]')?.click();
    await tick();

    const save = calls.find((call) => call.url.includes('/api/studio/site/save'));
    expect(String(save?.body?.path)).not.toContain('<slug>');
  });

  it('offers an undo straight after a publish', async () => {
    await openArticles();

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

    await openArticles();
    panelEl().querySelector<HTMLButtonElement>('[data-editor-save]')?.click();
    await tick();

    const status = panelEl().querySelector('[data-editor-status]');
    expect(status?.textContent).toContain('empty');
    expect(status?.className).toContain('is-error');
  });

  it('marks an article as archived when the switch is on', async () => {
    await openArticles();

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
    await openArticles();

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


describe('creating a new article', () => {
  /** The address the stubbed create endpoint hands back. */
  const NEW_SLUG = 'field-notes-from-kitwe';

  /**
   * A manifest-shaped response, plus a create endpoint that answers like the real
   * one, and a save endpoint that records what it was asked to write.
   */
  function stubCreate(options: { fail?: boolean } = {}): void {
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
        if (url.includes('/api/studio/notes/create')) {
          if (options.fail) {
            return respond({ ok: false, error: 'github_ref_update_failed', message: 'Something else was published while this was being saved, so nothing changed. Try again.' }, 409);
          }
          return respond({
            ok: true,
            slug: NEW_SLUG,
            path: `portfolio-site/src/content/notes/${NEW_SLUG}.json`,
            title: 'Field notes from Kitwe',
            order: articleSection.records.length + 1,
            revisionId: 'rev-create',
            undo: {
              restores: 'the article index, so the article leaves the notes page and the feed',
              leaves: `the file portfolio-site/src/content/notes/${NEW_SLUG}.json, which keeps the writing and any published URL`,
            },
          });
        }
        if (url.includes('/api/studio/site/save')) {
          return respond({ ok: true, revisionId: 'rev-1', undoAvailable: true });
        }
        return respond({ ok: true });
      })
    );
  }

  /** Opens the dialog, types a title and submits it. */
  async function createArticle(title: string): Promise<void> {
    panelEl().querySelector<HTMLButtonElement>('[data-new-article]')?.click();
    await tick();
    const input = panelEl().querySelector<HTMLInputElement>('input[name="workingTitle"]');
    if (!input) throw new Error('no working title field');
    input.value = title;
    input.dispatchEvent(new Event('input', { bubbles: true }));
    panelEl().querySelector<HTMLFormElement>('[data-new-article-form]')?.dispatchEvent(
      new Event('submit', { bubbles: true, cancelable: true })
    );
    await tick();
  }

  it('offers a New article button on the articles screen', async () => {
    stubCreate();
    await openArticles();
    expect(panelEl().querySelector('[data-new-article]')).not.toBeNull();
  });

  it('shows the web address as the title is typed', async () => {
    stubCreate();
    await openArticles();
    panelEl().querySelector<HTMLButtonElement>('[data-new-article]')?.click();
    await tick();

    const input = panelEl().querySelector<HTMLInputElement>('input[name="workingTitle"]');
    if (!input) throw new Error('no working title field');
    input.value = 'Field notes from Kitwe';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    await tick();

    expect(panelEl().querySelector('[data-new-article-url]')?.textContent).toContain('/notes/field-notes-from-kitwe/');
  });

  it('creates the article, then opens it in the editor', async () => {
    stubCreate();
    await openArticles();
    await createArticle('Field notes from Kitwe');

    const create = calls.find((call) => call.url.includes('/api/studio/notes/create'));
    expect(create?.method).toBe('POST');
    expect(create?.body?.title).toBe('Field notes from Kitwe');

    // The dialog closes and the new article is the one being edited.
    const sheet = panelEl().querySelector<HTMLElement>('[data-new-article-sheet]');
    expect(sheet?.hidden).toBe(true);

    const openTab = panelEl().querySelector('[data-record][aria-selected="true"]');
    expect(openTab?.getAttribute('data-record')).toBe(NEW_SLUG);

    const title = field('title');
    expect(title?.value).toBe('Field notes from Kitwe');
  });

  it('says nothing is live yet, and what an undo would leave behind', async () => {
    stubCreate();
    await openArticles();
    await createArticle('Field notes from Kitwe');

    const status = panelEl().querySelector('[data-editor-status]')?.textContent ?? '';
    expect(status).toContain(`/notes/${NEW_SLUG}/`);
    expect(status).toContain('Nothing is on the public site yet');
    expect(status).toContain('file is at');
  });

  it('opens the new article as a draft, with the switch to publish it', async () => {
    stubCreate();
    await openArticles();
    await createArticle('Field notes from Kitwe');

    const draftBox = panelEl().querySelector<HTMLInputElement>(`input[type="checkbox"][name="${NEW_SLUG}::draft"]`);
    expect(draftBox).not.toBeNull();
    expect(draftBox?.checked).toBe(true);
    expect(panelEl().querySelector('[data-editor-preview]')?.textContent).toContain('no page for this yet');
  });

  it('sends the draft flag, so a first publish takes it off the site', async () => {
    stubCreate();
    await openArticles();
    await createArticle('Field notes from Kitwe');

    const draftBox = panelEl().querySelector<HTMLInputElement>(`input[type="checkbox"][name="${NEW_SLUG}::draft"]`);
    if (!draftBox) throw new Error('no draft switch');
    draftBox.checked = false;
    draftBox.dispatchEvent(new Event('input', { bubbles: true }));
    panelEl().querySelector<HTMLButtonElement>('[data-editor-save]')?.click();
    await tick();

    const save = calls.find((call) => call.url.includes('/api/studio/site/save'));
    const record = save?.body?.content as Record<string, unknown>;
    // Cleared, not dropped: the file has to say it is no longer a draft.
    expect(record.draft).toBe(false);
  });

  it('publishes the new article to its own file once it has been written', async () => {
    stubCreate();
    await openArticles();
    await createArticle('Field notes from Kitwe');

    setField('heroHeading', 'Field notes\nfrom Kitwe');
    setField('heroStandfirst', 'What a week of water readings taught me about measuring things properly.');
    setField(
      'prose',
      '<p>' +
        'A paragraph long enough to be published, because the publish path refuses a body that is empty or nearly empty. ' +
        'It only has to be real writing, not good writing, for this test to mean something.' +
        '</p>'
    );
    panelEl().querySelector('form[data-editor-form]')?.dispatchEvent(new Event('input', { bubbles: true }));

    panelEl().querySelector<HTMLButtonElement>('[data-editor-save]')?.click();
    await tick();

    const save = calls.find((call) => call.url.includes('/api/studio/site/save'));
    expect(save?.body?.path).toBe(`portfolio-site/src/content/notes/${NEW_SLUG}.json`);

    const record = save?.body?.content as Record<string, unknown>;
    expect(record.slug).toBe(NEW_SLUG);
    // The typed hero became the markup the page reads.
    expect((record.hero as Record<string, unknown>).headingRaw).toBe('<h1>Field notes<br><em>from Kitwe</em></h1>');
    expect((record.hero as Record<string, unknown>).standfirstRaw).toContain('water readings');
    expect(String(record.prose)).toContain('A paragraph long enough');
    expect(record.layout).toBeTruthy();
  });

  it('offers an undo after the first publish, as for any other', async () => {
    stubCreate();
    await openArticles();
    await createArticle('Field notes from Kitwe');

    panelEl().querySelector('form[data-editor-form]')?.dispatchEvent(new Event('input', { bubbles: true }));
    panelEl().querySelector<HTMLButtonElement>('[data-editor-save]')?.click();
    await tick();

    expect(panelEl().querySelector('[data-editor-undo]')).not.toBeNull();
  });

  it('keeps the dialog open and explains a refused creation', async () => {
    stubCreate({ fail: true });
    await openArticles();
    await createArticle('Field notes from Kitwe');

    const status = panelEl().querySelector('[data-new-article-status]')?.textContent ?? '';
    expect(status).toContain('nothing changed');
    expect(panelEl().querySelector<HTMLElement>('[data-new-article-sheet]')?.hidden).toBe(false);
  });

  it('refuses an empty title without calling the server', async () => {
    stubCreate();
    await openArticles();
    await createArticle('  ');

    expect(calls.some((call) => call.url.includes('/api/studio/notes/create'))).toBe(false);
    expect(panelEl().querySelector('[data-new-article-status]')?.textContent).toContain('working title');
  });
});
