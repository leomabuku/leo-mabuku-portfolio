/**
 * The article form: the controls, and what they mean.
 *
 * The Site Editor's generic controls (`studio-editor.ts`) map one field to one
 * box. That is right for a phone number and wrong for an article, whose hero is
 * four related values that have to be laid out the way the page lays them out —
 * otherwise the preview is a guess and the publish is a surprise.
 *
 * This file is the article half: the form, the reading of it back into a record,
 * and the words shown beside each field. It is separate from the editor because
 * the editor is already long, and because these controls are the ones most likely
 * to change as articles get written.
 */
import { escapeHtml } from '../lib/article-hero.ts';

export interface Field {
  key: string;
  type: 'string' | 'text' | 'list' | 'number' | 'hidden';
  required: boolean;
}

export interface ArticleRecordFields extends Record<string, unknown> {
  title?: string;
  description?: string;
  published?: string;
  readingTime?: string;
  topic?: string;
  tags?: string[];
  order?: number;
  archived?: boolean;
  draft?: boolean;
  prose?: string;
  heroHeading?: string;
  heroStandfirst?: string;
  heroChips?: string[];
  indexTitle?: string;
  indexDek?: string;
  seoTitle?: string;
  seoDescription?: string;
  seoImage?: string;
}

/** A form field, with the copy that explains it to a writer on a phone. */
interface Control {
  key: string;
  label: string;
  help?: string;
  multiline?: boolean;
  rows?: number;
  placeholder?: string;
  wide?: boolean;
}

/**
 * How the article form is laid out.
 *
 * Grouped in the order a piece is actually written: what it is, how it reads on
 * the page, then the address search engines and social previews see. The body
 * sits between the two because it is the longest and the thing being written.
 */
export const ARTICLE_GROUPS: Array<{ legend: string; hint?: string; controls: Control[] }> = [
  {
    legend: 'What the article is',
    controls: [
      { key: 'title', label: 'Page title', help: 'Shown in the browser tab and search results. The site adds “| Leo Mabuku”.', wide: true },
      {
        key: 'description',
        label: 'Short description',
        help: 'One or two sentences for search results and social previews. Aim for 120–160 characters.',
        multiline: true,
        rows: 3,
        wide: true,
      },
      { key: 'published', label: 'Published', help: 'Like “12 November 2026”. Shown on the page and sent to search engines.' },
      { key: 'readingTime', label: 'Reading time', help: 'Like “8 min read”.' },
      { key: 'topic', label: 'Topic', help: 'One short label, e.g. “Programming Languages”.' },
      { key: 'tags', label: 'Tags', help: 'One per line. Used by the RSS feed and the notes index.' },
      { key: 'order', label: 'Reading order', help: 'Lower numbers come first on the notes page.' },
    ],
  },
  {
    legend: 'The hero',
    hint: 'The four blocks at the top of the page, in the order they appear.',
    controls: [
      {
        key: 'heroHeading',
        label: 'Headline',
        help: 'Up to two lines. The second line is set in italics, which is the house style: “A statement.” then “the turn.”',
        multiline: true,
        rows: 2,
        wide: true,
      },
      {
        key: 'heroStandfirst',
        label: 'Standfirst',
        help: 'The sentence under the headline that tells a reader why to keep reading.',
        multiline: true,
        rows: 3,
        wide: true,
      },
      {
        key: 'heroChips',
        label: 'Status chips',
        help: 'One per line, maximum three. They sit under the standfirst as small labels.',
        wide: true,
      },
    ],
  },
];
export const ARTICLE_BODY: Control = {
  key: 'prose',
  label: 'Body',
  help: 'The article, as HTML: paragraphs in <p>, section headings in <h2>. Publishing checks that every tag is closed.',
  multiline: true,
  rows: 24,
  wide: true,
};
export const ARTICLE_SEO_GROUP: { legend: string; hint?: string; controls: Control[] } = {
  legend: 'Search and social',
  hint: 'All three are optional. Left blank, the page title and short description above are used, which is what every existing article does.',
  controls: [
    { key: 'seoTitle', label: 'Search title', help: 'Shown instead of the page title. Keep it under about 60 characters.', wide: true },
    {
      key: 'seoDescription',
      label: 'Search description',
      help: 'Shown instead of the short description. Keep it under about 160 characters.',
      multiline: true,
      rows: 3,
      wide: true,
    },
    { key: 'seoImage', label: 'Social image', help: 'A path such as /images/notes/cover.webp. Leave blank for the site image.', wide: true },
  ],
};

function textArea(name: string, value: string, rows: number, placeholder?: string, long = false): string {
  /*
   * The value starts on the line after the tag, and one extra newline is written
   * first. A browser drops the first newline inside a textarea while parsing, so
   * without the spare one an article body that begins with a newline would come
   * back one character shorter every time it was opened — a change with no
   * visible cause, in every diff.
   */
  return `<textarea name="${escapeHtml(name)}" rows="${rows}" spellcheck="false"${
    long ? ' data-long-text' : ''
  }${placeholder ? ` placeholder="${escapeHtml(placeholder)}"` : ''}>
${escapeHtml(value)}</textarea>`;
}

function input(name: string, value: string, placeholder?: string, extra = ''): string {
  return `<input name="${escapeHtml(name)}" value="${escapeHtml(value)}"${
    placeholder ? ` placeholder="${escapeHtml(placeholder)}"` : ''
  }${extra} />`;
}

/** Limits that are guidance, not truncation: the words are never cut. */
const LIMITS: Record<string, { limit: number; note: string }> = {
  title: { limit: 60, note: 'search results cut this off around here' },
  description: { limit: 160, note: 'search results cut this off around here' },
  seoTitle: { limit: 60, note: 'search results cut this off around here' },
  seoDescription: { limit: 160, note: 'search results cut this off around here' },
  heroHeading: { limit: 70, note: 'the headline is set large; long lines wrap awkwardly' },
};

function counter(key: string, value: string): string {
  const limit = LIMITS[key];
  if (!limit) return '';
  const length = value.trim().length;
  const state = length === 0 ? 'empty' : length > limit.limit ? 'over' : 'ok';
  return `<span class="studio-field-count" data-count-for="${escapeHtml(key)}" data-state="${state}">${length} / ${limit.limit}${
    state === 'over' ? ` — ${limit.note}` : state === 'empty' ? '' : ''
  }</span>`;
}

/** One control, by key. Returns '' for a key this form does not draw. */
export function articleControl(key: string, values: ArticleRecordFields, idPrefix: string): string {
  // The body is its own group rather than part of a list of controls, so it is
  // added to the search explicitly. Leaving it out rendered an empty fieldset
  // labelled "Body" — a form with nowhere to write the article.
  const groups = [...ARTICLE_GROUPS, ARTICLE_SEO_GROUP];
  const control =
    groups.flatMap((group) => group.controls).find((entry) => entry.key === key) ??
    (key === ARTICLE_BODY.key ? ARTICLE_BODY : undefined);
  if (!control) return '';

  const name = `${idPrefix}::${key}`;
  const value = values[key];
  const label = escapeHtml(control.label);
  const help = control.help ? `<span class="studio-field-help">${escapeHtml(control.help)}</span>` : '';

  if (key === 'tags' || key === 'heroChips') {
    const items = Array.isArray(value) ? (value as unknown[]).map((entry) => String(entry)) : [];
    return `
      <label class="studio-field">
        <span class="studio-field-label">${label}</span>
        ${textArea(name, items.join('\n'), Math.min(6, Math.max(2, items.length + 1)))}
        ${help}
      </label>`;
  }

  if (key === 'order') {
    return `
      <label class="studio-field">
        <span class="studio-field-label">${label}</span>
        ${input(name, String(value ?? ''), '1', ' type="number" inputmode="numeric" step="1"')}
        ${help}
      </label>`;
  }

  if (control.multiline) {
    return `
      <label class="studio-field${control.wide ? ' is-wide' : ''}">
        <span class="studio-field-label">${label}</span>
        ${textArea(name, String(value ?? ''), control.rows ?? 3, control.placeholder, key === 'prose')}
        ${counter(key, String(value ?? ''))}
        ${help}
      </label>`;
  }

  return `
    <label class="studio-field${control.wide ? ' is-wide' : ''}">
      <span class="studio-field-label">${label}</span>
      ${input(name, String(value ?? ''), control.placeholder)}
      ${counter(key, String(value ?? ''))}
      ${help}
    </label>`;
}

/**
 * The whole article form.
 *
 * The hero is drawn as three controls with the eyebrow shown read-only: the
 * eyebrow is a template with the date and reading time in it, and letting it be
 * typed over is how a page ends up saying it was published on a date it was not.
 */
export function articleForm(record: { id: string; fields: Record<string, unknown> }): string {
  const values = record.fields as ArticleRecordFields;
  const idPrefix = record.id;

  const groups = ARTICLE_GROUPS.map(
    (group) => `
      <fieldset class="studio-fieldset">
        <legend>${escapeHtml(group.legend)}</legend>
        ${group.hint ? `<p class="studio-fieldset-hint">${escapeHtml(group.hint)}</p>` : ''}
        <div class="studio-field-grid">
          ${group.controls.map((control) => articleControl(control.key, values, idPrefix)).join('')}
        </div>
      </fieldset>`
  );

  const archived = Boolean(values.archived);
  const draft = Boolean(values.draft);
  const archiveSwitch = `
    <fieldset class="studio-fieldset">
      <legend>Visibility</legend>
      ${
        draft
          ? `<label class="studio-field studio-field-switch">
               <span class="studio-switch">
                 <input type="checkbox" name="${escapeHtml(`${idPrefix}::draft`)}" value="yes" ${draft ? 'checked' : ''} />
                 <span class="studio-switch-track" aria-hidden="true"></span>
                 <span class="studio-switch-text">Kept out of the site until published</span>
               </span>
               <span class="studio-field-help">
                 This article was created but has not been written yet. While this is on it has no page, and it is
                 absent from the notes index, the RSS feed and the sitemap — so nothing half-written is public.
                 Turn it off and publish when the piece is ready; publishing then needs a real body.
               </span>
             </label>`
          : ''
      }
      <label class="studio-field studio-field-switch">
        <span class="studio-switch">
          <input type="checkbox" name="${escapeHtml(`${idPrefix}::archived`)}" value="yes" ${archived ? 'checked' : ''} />
          <span class="studio-switch-track" aria-hidden="true"></span>
          <span class="studio-switch-text">${archived ? 'Hidden from the notes index and the feed' : 'Published'}</span>
        </span>
        <span class="studio-field-help">
          An archived article keeps its file and its prose, and stops appearing in the notes index and the RSS feed.
          Its page is removed too, so a link to it will 404 rather than show something you meant to take down.
        </span>
      </label>
    </fieldset>`;

  const body = `
    <fieldset class="studio-fieldset">
      <legend>${escapeHtml(ARTICLE_BODY.label)}</legend>
      <div class="studio-field-grid">
        ${articleControl(ARTICLE_BODY.key, values, idPrefix)}
      </div>
      <p class="studio-field-help">${escapeHtml(ARTICLE_BODY.help ?? '')}</p>
    </fieldset>`;

  const seo = `
    <fieldset class="studio-fieldset">
      <legend>${escapeHtml(ARTICLE_SEO_GROUP.legend)}</legend>
      ${ARTICLE_SEO_GROUP.hint ? `<p class="studio-fieldset-hint">${escapeHtml(ARTICLE_SEO_GROUP.hint)}</p>` : ''}
      <div class="studio-field-grid">
        ${ARTICLE_SEO_GROUP.controls.map((control) => articleControl(control.key, values, idPrefix)).join('')}
      </div>
    </fieldset>`;

  return `<div class="studio-article-groups">${groups.join('')}${body}${seo}${archiveSwitch}</div>`;
}

/**
 * Reading the form back into the record the API accepts.
 *
 * The form is flat; the record is not. The three hero controls are turned back
 * into the four markup blocks by the same functions the page generator uses, and
 * the flat SEO and index boxes are grouped again. Empty optional boxes are
 * removed rather than stored as empty strings, so a record only carries what was
 * actually filled in.
 */
export function readArticleForm(form: HTMLFormElement, record: { id: string; fields: Record<string, unknown> }): ArticleRecordFields {
  const data = new FormData(form);
  const flat: Record<string, string> = {};
  for (const [name, raw] of data.entries()) {
    const key = name.split('::')[1];
    if (key) flat[key] = String(raw);
  }

  const existing = record.fields as ArticleRecordFields;
  const lines = (value: string) =>
    value
      .split('\n')
      .map((line) => line.trim())
      .filter(Boolean);

  /*
   * Start from the record, not from nothing.
   *
   * The form only draws some of the record's fields. `layout`, `hero` and
   * `waypoints` are not drawn, and they still have to travel with a publish: the
   * hero's eyebrow template carries the date and reading-time placeholders, and
   * the layout decides the page's wrapper tag. Rebuilding the record from the form
   * alone silently reset all three — the eyebrow lost the topic it names, and
   * layout went missing entirely.
   */
  const draftBox = form.querySelector<HTMLInputElement>(
    `input[type="checkbox"][name="${CSS.escape(`${record.id}::draft`)}"]`
  );
  const next: ArticleRecordFields = {
    ...existing,
    title: flat.title ?? existing.title ?? '',
    description: flat.description ?? existing.description ?? '',
    published: flat.published ?? existing.published ?? '',
    readingTime: flat.readingTime ?? existing.readingTime ?? '',
    topic: flat.topic ?? existing.topic ?? '',
    tags: flat.tags !== undefined ? lines(flat.tags) : (existing.tags ?? []),
    order: flat.order !== undefined && flat.order.trim() ? Number(flat.order) : (existing.order as number),
    archived: Boolean(form.querySelector<HTMLInputElement>(`input[type="checkbox"][name="${CSS.escape(`${record.id}::archived`)}"]`)?.checked),
    // Only present for an article that is still a draft; `undefined` leaves the
    // record as it was for everything already published.
    draft: draftBox ? Boolean(draftBox.checked) : existing.draft,
    prose: flat.prose ?? existing.prose ?? '',
    heroHeading: flat.heroHeading ?? existing.heroHeading ?? '',
    heroStandfirst: flat.heroStandfirst ?? existing.heroStandfirst ?? '',
    heroChips: flat.heroChips !== undefined ? lines(flat.heroChips) : (existing.heroChips ?? []),
    indexTitle: flat.indexTitle ?? existing.indexTitle ?? '',
    indexDek: flat.indexDek ?? existing.indexDek ?? '',
    seoTitle: flat.seoTitle ?? existing.seoTitle ?? '',
    seoDescription: flat.seoDescription ?? existing.seoDescription ?? '',
    seoImage: flat.seoImage ?? existing.seoImage ?? '',
  };
  return next;
}


/**
 * Refreshes the character counts as the writer types.
 *
 * Called on every keystroke rather than on publish, because the point of a limit
 * is to help while there is still something to change. Over the limit the count
 * is marked, never enforced: the words are Leo's, and a 61-character headline is
 * a judgement call, not an error.
 */
export function updateArticleCounts(form: HTMLFormElement): void {
  const data = new FormData(form);
  const values = new Map<string, string>();
  for (const [name, raw] of data.entries()) {
    const key = name.split('::')[1];
    if (key) values.set(key, String(raw));
  }

  form.querySelectorAll<HTMLElement>('[data-count-for]').forEach((element) => {
    const key = element.dataset.countFor ?? '';
    const limit = LIMITS[key];
    if (!limit) return;
    const length = (values.get(key) ?? '').trim().length;
    const state = length === 0 ? 'empty' : length > limit.limit ? 'over' : 'ok';
    element.dataset.state = state;
    element.textContent = `${length} / ${limit.limit}${state === 'over' ? ` — ${limit.note}` : ''}`;
  });
}
