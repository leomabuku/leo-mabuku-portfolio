import { studioFetch } from './studio-api.ts';
import { heroFromFields, heroToFields } from '../lib/article-hero.ts';
import { articleForm, readArticleForm, updateArticleCounts, type ArticleRecordFields } from './studio-article-fields.ts';

/**
 * Site Editor: pick an existing section of the portfolio, change what is really
 * there, preview it, publish.
 *
 * The section list and its records come from /api/studio/site/manifest, which is
 * generated from the data files themselves. So the editor shows exactly what the
 * site contains, not a hand-written approximation.
 */

interface Field {
  key: string;
  type: 'string' | 'text' | 'list' | 'number' | 'hidden';
  required: boolean;
}

/**
 * Form fields that are really one nested value in the file.
 *
 * The article record has `seo: { title, description, image }` and
 * `index: { title, dek }`. A form control is flat, so the manifest exposes them
 * as `seoTitle` and so on, and this map folds them back where they belong before
 * a publish. A key that is not here is written as it is typed.
 */
const NESTED_KEYS: Record<string, [string, string]> = {
  seoTitle: ['seo', 'title'],
  seoDescription: ['seo', 'description'],
  seoImage: ['seo', 'image'],
  indexTitle: ['index', 'title'],
  indexDek: ['index', 'dek'],
};

/**
 * Flat form values → the record the file holds.
 *
 * Three things happen here, and all three have caused a bug when they were
 * missed: the SEO and index boxes are grouped back into their nested objects, the
 * three typed hero fields are turned into the four markup blocks the page reads
 * (by the same functions the page itself uses), and the derived fields the form
 * does not own are dropped so they cannot go stale in the file.
 */
function foldNested(values: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = { ...values };

  for (const [flat, [group, key]] of Object.entries(NESTED_KEYS)) {
    const typed = out[flat];
    delete out[flat];
    if (typeof typed !== 'string') continue;
    const trimmed = typed.trim();
    if (!trimmed) {
      // A box emptied on purpose removes the override, so the page falls back to
      // its own title and description rather than to a blank one.
      const current = out[group] as Record<string, unknown> | undefined;
      if (current) {
        const next = { ...current };
        delete next[key];
        if (Object.keys(next).length === 0) delete out[group];
        else out[group] = next;
      }
      continue;
    }
    out[group] = { ...((out[group] as Record<string, unknown> | undefined) ?? {}), [key]: trimmed };
  }

  const heading = typeof out.heroHeading === 'string' ? out.heroHeading : undefined;
  const standfirst = typeof out.heroStandfirst === 'string' ? out.heroStandfirst : undefined;
  const chips = Array.isArray(out.heroChips) ? (out.heroChips as unknown[]).map(String) : undefined;
  delete out.heroHeading;
  delete out.heroStandfirst;
  delete out.heroChips;

  if (heading !== undefined || standfirst !== undefined || chips !== undefined) {
    const existingHero = (out.hero as Record<string, unknown> | undefined) ?? {};
    const previous = heroToFields({
      headingRaw: String(existingHero.headingRaw ?? ''),
      standfirstRaw: String(existingHero.standfirstRaw ?? ''),
      chipsRaw: String(existingHero.chipsRaw ?? ''),
    });
    const built = heroFromFields({
      heading: heading ?? previous.heading,
      standfirst: standfirst ?? previous.standfirst,
      chips: chips ?? previous.chips,
    });
    /*
     * The eyebrow keeps its stored template: it holds the date and reading-time
     * placeholders, and it is not edited by hand. It is set *after* the spread,
     * because `built` always carries its own eyebrow and spreading it last put
     * the generic one back — which quietly dropped the topic from the eyebrow of
     * every article that named one.
     */
    out.hero = {
      ...built,
      eyebrowRaw:
        typeof existingHero.eyebrowRaw === 'string' && existingHero.eyebrowRaw.trim()
          ? existingHero.eyebrowRaw
          : built.eyebrowRaw,
    };
  }

  // `isoDate` is derived from `published` when the record is read. Storing a
  // stale copy would mean a corrected date never reaches structured data.
  delete out.isoDate;
  return out;
}

interface Record {
  id: string;
  title: string;
  subtitle?: string;
  fields: Record<string, unknown>;
  /**
   * The file this record lives in, when it has one of its own.
   *
   * Articles are one file each; every other section is one file for the whole
   * list. Without this, publishing an article would write the article's fields
   * over the section's file, which is how a template placeholder becomes a
   * commit that overwrites real content.
   */
  path?: string;
}

interface Section {
  id: string;
  label: string;
  file: string;
  kind: 'object' | 'list';
  pages: string[];
  description: string;
  fields: Field[];
  records: Record[];
}

interface Manifest {
  ok: boolean;
  sections: Section[];
  pages: Array<{ path: string; label: string; sections: string[] }>;
}

function escapeHtml(str: string): string {
  return str.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function labelFor(key: string): string {
  return key
    .replace(/([A-Z])/g, ' $1')
    .replace(/^./, (c) => c.toUpperCase())
    .replace(/\bUrl\b/g, 'URL')
    .trim();
}

/** True for the fields that hold an image path rather than prose. */
function isImageField(key: string, value: unknown): boolean {
  if (/^(portrait|avatar|image|photo|ogImage|poster)$/i.test(key)) return true;
  const text = String(value ?? '');
  return /^\/(?:images|uploads)\//.test(text) && /\.(?:png|jpe?g|webp|avif|svg)$/i.test(text);
}

/** Human-readable field control for one value. */
function fieldControl(field: Field, value: unknown, idPrefix: string): string {
  const name = `${idPrefix}::${field.key}`;
  const label = escapeHtml(labelFor(field.key));

  /**
   * An archive switch, not a text field.
   *
   * "Archived" decides whether an article appears in the index and the feed, and
   * a mistyped value ("Yes", "true", "archvied") would be read as "not archived"
   * and quietly publish something Leo thought he had taken down. A checkbox
   * cannot be mistyped.
   */
  if (field.key === 'archived') {
    const on = /^(yes|true|on|1)$/i.test(String(value ?? ''));
    return `
      <label class="studio-field studio-field-switch">
        <span class="studio-field-label">${label}</span>
        <span class="studio-switch">
          <input type="checkbox" name="${escapeHtml(name)}" value="yes" ${on ? 'checked' : ''} />
          <span class="studio-switch-track" aria-hidden="true"></span>
          <span class="studio-switch-text">${on ? 'Hidden from the notes index and the feed' : 'Published'}</span>
        </span>
        <span class="studio-field-help">
          An archived article keeps its file and its prose, and stops appearing in the notes index and the RSS feed.
          Its page is removed too, so a link to it will 404 rather than show something you meant to take down.
        </span>
      </label>`;
  }

  if (field.type === 'hidden') return '';

  if (field.type === 'list') {
    const items = Array.isArray(value) ? (value as unknown[]).map((v) => String(v)) : [];
    return `
      <label class="studio-field">
        <span class="studio-field-label">${label}</span>
        <textarea name="${escapeHtml(name)}" rows="${Math.min(8, Math.max(2, items.length))}" spellcheck="false">${escapeHtml(
          items.join('\n')
        )}</textarea>
        <span class="studio-field-help">One entry per line.</span>
      </label>`;
  }

  /**
   * A number gets a number input, so a phone shows the numeric keypad and the
   * value is compared as a number rather than as the text "1".
   */
  if (field.type === 'number') {
    return `
      <label class="studio-field">
        <span class="studio-field-label">${label}</span>
        <input type="number" inputmode="numeric" step="1" name="${escapeHtml(name)}" value="${escapeHtml(
          String(value ?? '')
        )}" />
        <span class="studio-field-help">Lower numbers come first on the notes page.</span>
      </label>`;
  }

  if (field.type === 'text') {
    /*
     * Long text keeps its exact leading and trailing whitespace.
     *
     * The article bodies and heroes are HTML written by hand, indented and
     * starting with a newline. A browser trims a textarea's first newline when
     * it *parses* the markup, so an opening newline is written twice — once to
     * survive the parse, once as the real one. Without this, opening an article
     * and publishing it without touching the body rewrote the start of every
     * paragraph in the diff.
     */
    const text = String(value ?? '');
    const rows = Math.min(18, Math.max(3, Math.ceil(text.length / 70)));
    return `
      <label class="studio-field">
        <span class="studio-field-label">${label}</span>
        <textarea name="${escapeHtml(name)}" rows="${rows}" spellcheck="false"${
          text.length > 400 ? ' data-long-text' : ''
        }>
${escapeHtml(text)}</textarea>
      </label>`;
  }

  // Image fields get an upload control, so a portrait can be replaced from a
  // phone without a repository path in mind.
  if (isImageField(field.key, value)) {
    return `
      <label class="studio-field studio-field-image">
        <span class="studio-field-label">${label}</span>
        <input name="${escapeHtml(name)}" value="${escapeHtml(String(value ?? ''))}" data-image-input />
        <span class="studio-field-help">Path under the site, for example /uploads/portrait-2026-12-03.jpg.</span>
        <span class="studio-image-actions">
          <button type="button" class="studio-btn secondary" data-image-upload="${escapeHtml(name)}">
            <i class="ph ph-upload-simple" aria-hidden="true"></i><span>Upload new image</span>
          </button>
          <button type="button" class="studio-btn secondary" data-image-library="${escapeHtml(name)}">
            <i class="ph ph-images" aria-hidden="true"></i><span>Choose existing</span>
          </button>
          <input type="file" accept="image/jpeg,image/png,image/webp,image/avif" data-image-file="${escapeHtml(name)}" hidden />
        </span>
        <span class="studio-image-status" data-image-status="${escapeHtml(name)}"></span>
        <span class="studio-image-preview" data-image-preview="${escapeHtml(name)}"></span>
      </label>`;
  }

  // Why a line break forces a textarea, not just long text:
  // a single-line <input> cannot hold a newline, so a value like
  // "From a question.\nTo a working system." is silently joined when the editor
  // round-trips it. Opening the hero and pressing Publish was enough to damage
  // the headline. Anything that contains a line break, or might, must be a
  // textarea.
  const text = String(value ?? '');
  const isLong = text.length > 70;
  const multiline = text.includes('\n') || isLong;
  return `
    <label class="studio-field">
      <span class="studio-field-label">${label}</span>
      ${
        multiline
          ? `<textarea name="${escapeHtml(name)}" rows="${text.includes('\n') && !isLong ? 2 : 3}">${escapeHtml(text)}</textarea>`
          : `<input name="${escapeHtml(name)}" value="${escapeHtml(text)}" />`
      }
    </label>`;
}

export async function renderSiteEditor(panel: HTMLElement): Promise<void> {
  panel.innerHTML = '<h2>Site Editor</h2><p class="studio-muted">Reading the site…</p>';

  const res = await fetch('/api/studio/site/manifest');
  const manifest = (await res.json().catch(() => null)) as Manifest | null;

  if (!manifest?.ok) {
    panel.innerHTML =
      '<h2>Site Editor</h2><p class="studio-muted">Could not read the site data. Sign in again, then retry.</p>';
    return;
  }

  let activeSectionId = manifest.sections[0]?.id ?? '';
  let activeRecordId: string | null = null;
  let query = '';
  /**
   * Pending edits, keyed by section id.
   *
   * Persisted to localStorage as well as held in memory, because on a phone a
   * tab can be discarded at any moment and an unpublished edit was previously
   * lost without warning. Drafts are per-browser and cleared on publish or
   * discard, so nothing stale can outlive the content it describes.
   */
  const DRAFT_KEY = 'leo-studio-drafts-v1';
  const drafts = new Map<string, unknown>();

  function loadDrafts(): void {
    try {
      const raw = localStorage.getItem(DRAFT_KEY);
      if (!raw) return;
      const parsed = JSON.parse(raw) as Record<string, unknown>;
      for (const [sectionId, value] of Object.entries(parsed)) drafts.set(sectionId, value);
    } catch {
      /* storage disabled or corrupt: start clean rather than fail to load */
    }
  }

  function persistDrafts(): void {
    try {
      if (drafts.size === 0) {
        localStorage.removeItem(DRAFT_KEY);
        return;
      }
      localStorage.setItem(DRAFT_KEY, JSON.stringify(Object.fromEntries(drafts)));
    } catch {
      /* quota or private mode: drafts stay in memory only */
    }
  }

  loadDrafts();

  const sectionById = (id: string) => manifest.sections.find((s) => s.id === id) ?? manifest.sections[0];

  function currentContent(section: Section): unknown {
    if (drafts.has(section.id)) return drafts.get(section.id);
    return section.kind === 'object' ? section.records[0]?.fields : section.records.map((r) => r.fields);
  }

  /** The record a section opens on, or the one that was selected. */
  function activeRecord(section: Section): Record | undefined {
    return activeRecordId ? section.records.find((r) => r.id === activeRecordId) : section.records[0];
  }

  /**
   * Where a publish writes to.
   *
   * A section with record paths publishes the *record's* own file, because that
   * is where that record really lives. A section without them publishes the
   * section's single file, as it always has.
   */
  function publishPath(section: Section, record?: Record): string {
    if (record?.path) return record.path;
    if (section.records.some((r) => r.path)) {
      // The section is per-record (articles) but no record is chosen yet.
      throw new Error('Choose an article first.');
    }
    return section.file;
  }

  function draw(): void {
    const section = sectionById(activeSectionId);
    const content = currentContent(section);
    const dirty = drafts.has(section.id);
    const record = activeRecord(section);

    const sectionList = manifest.sections
      .filter((s) => !query || `${s.label} ${s.pages.join(' ')}`.toLowerCase().includes(query))
      .map(
        (s) => `
        <button type="button" class="studio-section-btn" data-section="${escapeHtml(s.id)}"
          aria-current="${s.id === section.id ? 'true' : 'false'}">
          <span>${escapeHtml(s.label)}</span>
          <span class="studio-section-count">${s.records.length}</span>
        </button>`
      )
      .join('');

    const recordTabs =
      section.kind === 'list'
        ? `<div class="studio-record-tabs" role="tablist" aria-label="${escapeHtml(section.label)} records">
             ${section.records
               .map(
                 (r) => `<button type="button" role="tab" data-record="${escapeHtml(r.id)}"
                   aria-selected="${r.id === record?.id}">${escapeHtml(r.title)}</button>`
               )
               .join('')}
           </div>`
        : '';

    const editable = record?.fields ?? {};
    /*
     * An article is not a list of unrelated fields, so it does not get the
     * generic controls. Its form is laid out the way the page is: what the piece
     * is, then the hero as it reads, then the body, then what search engines see.
     * Building that out of one-box-per-field controls would put the headline in
     * the same column as the reading time.
     *
     * Note that `hidden` fields are absent from both forms: the layout flags and
     * the waypoints travel with the record so a publish cannot erase them, but
     * they are not drawn, because a textarea holding a whole hero invites exactly
     * the edit the preview cannot show.
     */
    const isArticleSection = section.id === 'articles';
    const fields =
      isArticleSection && record
        ? articleForm(record)
        : section.fields
            .filter((f) => f.type !== 'hidden' && f.key in editable)
            .map((f) => fieldControl(f, editable[f.key], record?.id ?? 'record'))
            .join('');

    panel.innerHTML = `
      <h2>Site Editor</h2>
      <p class="studio-muted" style="margin-bottom:1.25rem;">
        Choose a real section of the site, edit what is there, check the preview, then publish.
        Publishing commits the file to GitHub and Cloudflare Pages redeploys.
      </p>

      <div class="studio-editor-shell">
        <aside class="studio-editor-sections">
          <input type="search" data-editor-search placeholder="Find a section…" aria-label="Find a section"
            value="${escapeHtml(query)}" />
          <div class="studio-section-list">${sectionList}</div>
          <div class="studio-editor-pages">
            <p class="studio-eyebrow" style="margin:0 0 0.4rem;">Pages on the site</p>
            ${manifest.pages
              .map(
                (p) =>
                  `<button type="button" class="studio-page-chip" data-page-section="${
                    p.sections[0] ?? ''
                  }">${escapeHtml(p.label)}</button>`
              )
              .join('')}
          </div>
        </aside>

        <section class="studio-editor-main">
          <div class="studio-editor-head">
            <div>
              <h3>${escapeHtml(section.label)}</h3>
              <p class="studio-muted">${escapeHtml(section.description)}</p>
              <p class="studio-editor-meta">${section.pages.map(escapeHtml).join(' · ')}</p>
            </div>
            <div class="studio-editor-actions">
              ${
                isArticleSection
                  ? `<button type="button" class="studio-btn secondary" data-new-article>
                       <i class="ph ph-plus" aria-hidden="true"></i><span>New article</span>
                     </button>`
                  : ''
              }
              ${dirty ? '<span class="studio-badge">Unsaved draft</span>' : ''}
              <button type="button" class="studio-btn secondary" data-editor-reset ${dirty ? '' : 'disabled'}>Discard</button>
              <button type="button" class="studio-btn secondary" data-editor-preview-open>
                <i class="ph ph-eye" aria-hidden="true"></i><span>Preview</span>
              </button>
              <button type="button" class="studio-btn" data-editor-save>Publish to site</button>
            </div>
          </div>

          <div class="studio-editor-body">
            <div class="studio-editor-form">
              ${recordTabs}
              <form data-editor-form>${fields}</form>
              <p class="studio-editor-status" data-editor-status></p>
            </div>
            <div class="studio-editor-preview">
              <div class="studio-preview-head">
                <p class="studio-eyebrow" style="margin:0;">Preview</p>
                <div class="studio-preview-devices" role="group" aria-label="Preview width">
                  <button type="button" data-preview-width="mobile" aria-pressed="false">Phone</button>
                  <button type="button" data-preview-width="desktop" aria-pressed="true">Desktop</button>
                </div>
              </div>
              <div data-editor-preview></div>
            </div>
          </div>
        </section>
        ${
          isArticleSection
            ? `<div class="studio-new-article" data-new-article-sheet hidden>
                 <form data-new-article-form>
                   <div class="studio-new-article-head">
                     <p class="studio-eyebrow" style="margin:0;">New article</p>
                     <button type="button" class="studio-btn secondary" data-new-article-close>
                       <i class="ph ph-x" aria-hidden="true"></i><span>Cancel</span>
                     </button>
                   </div>
                   <label class="studio-field">
                     <span class="studio-field-label">Working title</span>
                     <input name="workingTitle" required maxlength="120" placeholder="What I learned building the water map" />
                     <span class="studio-field-help">
                       This becomes the page title. The web address is made from it as you type.
                     </span>
                   </label>
                   <p class="studio-new-article-url" data-new-article-url>
                     Web address: <code>/notes/…</code>
                   </p>
                   <label class="studio-field">
                     <span class="studio-field-label">Topic</span>
                     <input name="topic" maxlength="60" placeholder="Programming Languages" />
                     <span class="studio-field-help">One short label. You can change it later.</span>
                   </label>
                   <p class="studio-field-help">
                     This creates the article as a draft with a starting headline, then opens it here.
                     A draft has no page and is not in the notes index, the feed or the sitemap, so nothing
                     half-written is public. Write it, turn the draft switch off, and publish.
                   </p>
                   <p class="studio-editor-status" data-new-article-status></p>
                   <div class="studio-new-article-actions">
                     <button type="submit" class="studio-btn" data-new-article-create>Create the article</button>
                   </div>
                 </form>
               </div>`
            : ''
        }
        <div class="studio-preview-sheet" data-preview-sheet hidden>
          <div class="studio-preview-sheet-bar">
            <p class="studio-eyebrow" style="margin:0;">Preview before publishing</p>
            <div class="studio-preview-devices" role="group" aria-label="Preview width">
              <button type="button" data-sheet-width="mobile" aria-pressed="false">Phone</button>
              <button type="button" data-sheet-width="desktop" aria-pressed="true">Desktop</button>
            </div>
            <button type="button" class="studio-btn secondary" data-sheet-close>
              <i class="ph ph-x" aria-hidden="true"></i><span>Close</span>
            </button>
          </div>
          <div class="studio-preview-sheet-body" data-sheet-body></div>
          <p class="studio-muted" style="margin:0.6rem 0 0;font-size:0.8rem;">
            This is the wording as it will appear on leomabuku.me. Publishing sends it to GitHub as a commit; Cloudflare Pages deploys it a minute or two later.
          </p>
        </div>
      </div>
    `;

    bind(section);
    updatePreview(section, record);
  }

  /**
   * The values as the form shows them.
   *
   * `FormData` only carries checked boxes, so an article that has just been
   * un-archived would keep `archived: true` from the record and the switch would
   * silently do nothing. The box is therefore set explicitly from its own state.
   */
  function readForm(form: HTMLFormElement, section: Section, record: Record): Record<string, unknown> {
    const next: Record<string, unknown> = { ...record.fields };
    const data = new FormData(form);
    for (const field of section.fields) {
      if (field.key === 'archived') {
        const box = form.querySelector<HTMLInputElement>(`input[type="checkbox"][name="${CSS.escape(`${record.id}::archived`)}"]`);
        if (box) next.archived = box.checked;
      }
      if (field.key === 'draft') {
        // Present only while the article is a draft, so a published article keeps
        // no `draft` key at all rather than gaining `draft: false`.
        const box = form.querySelector<HTMLInputElement>(`input[type="checkbox"][name="${CSS.escape(`${record.id}::draft`)}"]`);
        if (box) next.draft = box.checked;
      }
    }

    for (const [name, raw] of data.entries()) {
      const key = name.split('::')[1];
      if (!key) continue;
      const field = section.fields.find((f) => f.key === key);
      const value = String(raw);
      if (field?.key === 'archived' || field?.key === 'draft') {
        // Handled above, from the checkbox state rather than the value sent.
        continue;
      } else if (field?.key === 'order') {
        const parsed = Number(value);
        next[key] = Number.isFinite(parsed) ? parsed : record.fields[key];
      } else if (field?.type === 'list') {
        next[key] = value
          .split('\n')
          .map((v) => v.trim())
          .filter(Boolean);
      } else {
        next[key] = value;
      }
    }
    return next;
  }

  /**
   * Renders the section the way the public site would show it, using the same
   * type scale, serif headings and spacing. It is a faithful mock rather than an
   * iframe, so it costs nothing and works offline, and every value comes from the
   * live form rather than a saved copy.
   */
  function updatePreview(section: Section, record?: Record): void {
    const target = panel.querySelector<HTMLElement>('[data-editor-preview]');
    const form = panel.querySelector<HTMLFormElement>('[data-editor-form]');
    if (!target || !form || !record) return;

    const values = readForm(form, section, record);
    const text = (key: string, fallback = '') =>
      typeof values[key] === 'string' && String(values[key]).trim() ? String(values[key]) : fallback;
    const list = (key: string) => (Array.isArray(values[key]) ? (values[key] as string[]) : []);

    let body = '';

    if (section.id === 'hero') {
      const headline = text('headline').split('\n');
      const focus = headline.pop() ?? '';
      const lead = headline.join(' ');
      const highlight = text('highlightBody').split('\n');
      body = `
        <div class="pv-hero">
          <p class="pv-eyebrow">${escapeHtml(text('eyebrow'))}</p>
          <h4 class="pv-h1">${escapeHtml(lead)}${focus ? `<br/><em>${escapeHtml(focus)}</em>` : ''}</h4>
          <p class="pv-lede">${escapeHtml(text('description'))}</p>
          <div class="pv-hero-actions">
            <span class="pv-hero-btn">${escapeHtml(text('primaryCtaLabel'))}</span>
            <span class="pv-hero-link">${escapeHtml(text('secondaryCtaLabel'))} ↗</span>
          </div>
          <div class="pv-hero-badge">
            <strong>${escapeHtml(text('highlightTitle'))}</strong>
            <small>${escapeHtml(highlight[0] ?? '')}</small>
          </div>
          <figure class="pv-hero-portrait">
            <img src="${escapeHtml(text('portrait', '/images/portrait.webp'))}" alt="${escapeHtml(text('portraitAlt'))}" loading="lazy" />
            <figcaption>${escapeHtml(text('captionName'))} · ${escapeHtml(text('captionRole'))}</figcaption>
          </figure>
        </div>`;
    } else if (section.id === 'profile') {
      body = `
        <p class="pv-eyebrow">Available</p>
        <h4 class="pv-h1">${escapeHtml(text('name'))}</h4>
        <p class="pv-lede">${escapeHtml(text('intro'))}</p>
        <p class="pv-line"><span class="pv-pin">◎</span> ${escapeHtml(text('location'))}</p>
        <ul class="pv-contact">
          <li><span>Email</span><strong>${escapeHtml(text('email'))}</strong></li>
          <li><span>GitHub</span><strong>${escapeHtml(text('github'))}</strong></li>
          <li><span>LinkedIn</span><strong>${escapeHtml(text('linkedin'))}</strong></li>
        </ul>
        <p class="pv-note">${escapeHtml(text('availability'))}</p>`;
    } else if (section.id === 'projects') {
      body = `
        <article class="pv-card">
          <p class="pv-eyebrow">${escapeHtml(list('category').join(' · '))}</p>
          <h4 class="pv-h2">${escapeHtml(text('name'))}</h4>
          <p class="pv-lede">${escapeHtml(text('shortDescription'))}</p>
          <p class="pv-meta">${escapeHtml(text('year'))} · ${escapeHtml(text('status'))}</p>
          <div class="pv-tags">${list('technologies')
            .map((t) => `<span>${escapeHtml(t)}</span>`)
            .join('')}</div>
          <p class="pv-note">${escapeHtml(text('problem')).slice(0, 220)}</p>
        </article>`;
    } else if (section.id === 'experience') {
      body = `
        <h4 class="pv-h2">${escapeHtml(text('title'))}</h4>
        <p class="pv-meta">${escapeHtml(text('organisation'))} · ${escapeHtml(text('period'))}</p>
        <p class="pv-lede">${escapeHtml(text('summary'))}</p>
        <ul class="pv-list">${list('bullets')
          .slice(0, 4)
          .map((b) => `<li>${escapeHtml(b)}</li>`)
          .join('')}</ul>`;
    } else if (section.id === 'education') {
      body = `
        <h4 class="pv-h2">${escapeHtml(text('qualification'))}</h4>
        <p class="pv-meta">${escapeHtml(text('institution'))} · ${escapeHtml(text('period'))}</p>
        <p class="pv-lede">${escapeHtml(text('detail'))}</p>`;
    } else if (section.id === 'articles') {
      // Articles are the one section whose "preview" is the actual page: the
      // headline, the standfirst and the opening of the body, in the site's
      // type. A key/value list would tell Leo nothing about whether the piece
      // reads well.
      const prose = text('prose');
      const opening = (prose.match(/<p[^>]*>([\s\S]*?)<\/p>/i)?.[1] ?? prose).replace(/<[^>]+>/g, ' ').trim();
      const heading = text('title');
      const archived = values.archived === true || /^(yes|true)$/i.test(String(values.archived ?? ''));
      body = `
        <p class="pv-eyebrow">Notes · ${escapeHtml(text('topic'))} · ${escapeHtml(text('published'))} · ${escapeHtml(text('readingTime'))}</p>
        <h4 class="pv-h1">${escapeHtml(heading.replace(/\s\|\sLeo Mabuku$/, ''))}</h4>
        <p class="pv-lede">${escapeHtml(text('description'))}</p>
        <div class="pv-tags">${list('tags')
          .map((tag) => `<span>${escapeHtml(tag)}</span>`)
          .join('')}</div>
        <p class="pv-note">${escapeHtml(opening).slice(0, 460)}${opening.length > 460 ? '…' : ''}</p>
        ${
          archived
            ? '<p class="pv-note"><strong>Archived.</strong> This article is not in the notes index or the feed, and its page is not built.</p>'
            : ''
        }
        ${
          values.draft === true
            ? '<p class="pv-note"><strong>Draft.</strong> There is no page for this yet. It is not in the notes index, the feed or the sitemap until you turn the draft switch off and publish.</p>'
            : ''
        }`;
    } else if (section.id === 'skills') {
      body = `
        <h4 class="pv-h2">${escapeHtml(text('title'))}</h4>
        <div class="pv-tags">${list('items')
          .map((i) => `<span>${escapeHtml(i)}</span>`)
          .join('')}</div>`;
    } else {
      const rows = Object.entries(values)
        .filter(([, value]) => (Array.isArray(value) ? value.length > 0 : String(value ?? '').trim() !== ''))
        .slice(0, 10)
        .map(
          ([key, value]) => `
          <div class="pv-row">
            <span>${escapeHtml(labelFor(key))}</span>
            <div>${
              Array.isArray(value)
                ? value.map((v) => `<em>${escapeHtml(String(v))}</em>`).join('')
                : escapeHtml(String(value))
            }</div>
          </div>`
        )
        .join('');
      body = `<h4 class="pv-h2">${escapeHtml(record.title)}</h4>${rows}`;
    }

    target.innerHTML = `
      <div class="pv-frame">
        <div class="pv-browser"><span></span><span></span><span></span><em>leomabuku.me</em></div>
        <div class="pv-page">${body}</div>
      </div>
      <p class="pv-caption">${escapeHtml(section.pages.join(' · '))}</p>`;
  }

  function bind(section: Section): void {
    const form = panel.querySelector<HTMLFormElement>('[data-editor-form]');
    const record = activeRecordId ? section.records.find((r) => r.id === activeRecordId) : section.records[0];
    if (form && record) {
      form.addEventListener('input', () => {
        const values =
          section.id === 'articles'
            ? readArticleForm(form, record)
            : readForm(form, section, record);
        /*
         * What a draft is depends on what a publish writes.
         *
         * A single-file section publishes the whole list, so its draft is the
         * list. An article publishes one record to one file, so its draft is
         * that record — storing the list here made the draft an array, and the
         * first publish of an edit would have written an array into an article.
         */
        const perRecord = section.records.some((r) => r.path);
        if (section.kind === 'object') {
          drafts.set(section.id, values);
        } else if (perRecord) {
          drafts.set(section.id, values);
        } else {
          drafts.set(section.id, section.records.map((r) => (r.id === record.id ? values : r.fields)));
        }
        persistDrafts();
        if (section.id === 'articles') updateArticleCounts(form);
        updatePreview(section, record);
      });
    }

    // --- New article: name it, create it, open it -------------------------
    bindNewArticle(section);

    for (const btn of panel.querySelectorAll<HTMLButtonElement>('[data-section]')) {
      btn.addEventListener('click', () => {
        activeSectionId = btn.dataset.section ?? activeSectionId;
        activeRecordId = null;
        draw();
      });
    }

    for (const btn of panel.querySelectorAll<HTMLButtonElement>('[data-page-section]')) {
      btn.addEventListener('click', () => {
        const id = btn.dataset.pageSection;
        if (id && sectionById(id)) {
          activeSectionId = id;
          activeRecordId = null;
          draw();
        }
      });
    }

    for (const btn of panel.querySelectorAll<HTMLButtonElement>('[data-record]')) {
      btn.addEventListener('click', () => {
        activeRecordId = btn.dataset.record ?? null;
        draw();
      });
    }

    const search = panel.querySelector<HTMLInputElement>('[data-editor-search]');
    search?.addEventListener('input', () => {
      query = search.value.trim().toLowerCase();
      const caret = search.selectionStart ?? 0;
      draw();
      const next = panel.querySelector<HTMLInputElement>('[data-editor-search]');
      if (next) {
        next.focus();
        next.setSelectionRange(caret, caret);
      }
    });

    // --- Preview overlay: the same card, big, before publishing -------------
    const sheet = panel.querySelector<HTMLElement>('[data-preview-sheet]');
    const sheetBody = panel.querySelector<HTMLElement>('[data-sheet-body]');

    function fillSheet(width: 'mobile' | 'desktop') {
      if (!sheetBody) return;
      const live = panel.querySelector<HTMLElement>('[data-editor-preview]');
      // Clone the live card so the overlay always matches what is on screen.
      sheetBody.innerHTML = live ? live.innerHTML : '';
      const frame = sheetBody.querySelector<HTMLElement>('.pv-frame');
      if (frame) {
        frame.classList.toggle('is-mobile', width === 'mobile');
        frame.classList.remove('is-hidden');
      }
      for (const other of panel.querySelectorAll<HTMLButtonElement>('[data-sheet-width]')) {
        other.setAttribute('aria-pressed', String((other.dataset.sheetWidth ?? 'desktop') === width));
      }
    }

    panel.querySelector('[data-editor-preview-open]')?.addEventListener('click', () => {
      if (!sheet) return;
      sheet.hidden = false;
      fillSheet('desktop');
      document.body.classList.add('studio-sheet-open');
      sheet.querySelector<HTMLButtonElement>('[data-sheet-close]')?.focus();
    });

    panel.querySelector('[data-sheet-close]')?.addEventListener('click', () => {
      if (sheet) sheet.hidden = true;
      document.body.classList.remove('studio-sheet-open');
    });

    for (const btn of panel.querySelectorAll<HTMLButtonElement>('[data-sheet-width]')) {
      btn.addEventListener('click', () => {
        fillSheet(btn.dataset.sheetWidth === 'mobile' ? 'mobile' : 'desktop');
      });
    }

    for (const btn of panel.querySelectorAll<HTMLButtonElement>('[data-preview-width]')) {
      btn.addEventListener('click', () => {
        const mode = btn.dataset.previewWidth === 'mobile' ? 'mobile' : 'desktop';
        for (const other of panel.querySelectorAll<HTMLButtonElement>('[data-preview-width]')) {
          other.setAttribute('aria-pressed', String(other.dataset.previewWidth === mode));
        }
        const frame = panel.querySelector<HTMLElement>('[data-editor-preview] .pv-frame');
        frame?.classList.toggle('is-mobile', mode === 'mobile');
      });
    }

    // --- Image upload and library -------------------------------------------
    function imageStatus(name: string, message: string, tone: 'ok' | 'error' | 'busy' = 'busy') {
      const el = panel.querySelector<HTMLElement>(`[data-image-status="${CSS.escape(name)}"]`);
      if (!el) return;
      el.textContent = message;
      el.className = `studio-image-status is-${tone}`;
    }

    function setImageValue(name: string, url: string) {
      const input = panel.querySelector<HTMLInputElement>(`input[name="${CSS.escape(name)}"]`);
      if (!input) return;
      input.value = url;
      input.dispatchEvent(new Event('input', { bubbles: true }));
      const preview = panel.querySelector<HTMLElement>(`[data-image-preview="${CSS.escape(name)}"]`);
      if (preview) preview.innerHTML = `<img src="${escapeHtml(url)}" alt="Selected image preview" />`;
    }

    async function uploadImage(name: string, file: File) {
      if (file.size > 4 * 1024 * 1024) {
        imageStatus(name, `That image is ${(file.size / 1024 / 1024).toFixed(1)} MB. The limit is 4 MB.`, 'error');
        return;
      }
      imageStatus(name, 'Uploading to GitHub…', 'busy');
      const data: string = await new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result ?? ''));
        reader.onerror = () => reject(new Error('read failed'));
        reader.readAsDataURL(file);
      });
      try {
        const upload = await studioFetch<{ url?: string; note?: string; storage?: string }>(
          '/api/studio/media/upload',
          { method: 'POST', body: JSON.stringify({ filename: file.name, data }) }
        );
        const result = upload.data;
        if (!upload.ok || !result?.url) {
          imageStatus(name, upload.message, 'error');
          return;
        }
        setImageValue(name, result.url);
        // With R2 the file is already live, so the field only has to be saved.
        imageStatus(
          name,
          result.storage === 'r2'
            ? `Uploaded and already live at ${result.url}. Publish this section so the page points at it.`
            : `Uploaded. Publish this section to put the path on the page.${result.note ? ` ${result.note}` : ''}`,
          'ok'
        );
      } catch {
        imageStatus(name, 'Could not reach the upload endpoint.', 'error');
      }
    }

    panel.querySelectorAll<HTMLButtonElement>('[data-image-upload]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const name = btn.dataset.imageUpload ?? '';
        panel.querySelector<HTMLInputElement>(`input[data-image-file="${CSS.escape(name)}"]`)?.click();
      });
    });

    panel.querySelectorAll<HTMLInputElement>('[data-image-file]').forEach((input) => {
      input.addEventListener('change', () => {
        const file = input.files?.[0];
        const name = input.dataset.imageFile ?? '';
        if (file && name) void uploadImage(name, file);
      });
    });

    panel.querySelectorAll<HTMLButtonElement>('[data-image-library]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const name = btn.dataset.imageLibrary ?? '';
        imageStatus(name, 'Reading the media library…', 'busy');
        try {
          const res = await fetch('/api/studio/media/list');
          const data = (await res.json().catch(() => null)) as
            | { ok: boolean; files?: Array<{ url: string; uploaded?: boolean }> }
            | null;
          const files = data?.files ?? [];
          if (files.length === 0) {
            imageStatus(name, 'No images found. Upload one instead.', 'error');
            return;
          }
          imageStatus(name, '', 'ok');
          const picker = panel.querySelector<HTMLElement>(`[data-image-preview="${CSS.escape(name)}"]`);
          if (!picker) return;
          picker.innerHTML = `<span class="studio-image-grid">${files
            .slice(0, 40)
            .map(
              (file) =>
                `<button type="button" class="studio-image-tile" data-image-pick="${escapeHtml(file.url)}" title="${escapeHtml(
                  file.url
                )}"><img src="${escapeHtml(file.url)}" alt="" loading="lazy" />${
                  file.uploaded ? '<em>new</em>' : ''
                }</button>`
            )
            .join('')}</span>`;
          picker.querySelectorAll<HTMLButtonElement>('[data-image-pick]').forEach((tile) => {
            tile.addEventListener('click', () => {
              const url = tile.dataset.imagePick ?? '';
              setImageValue(name, url);
              imageStatus(name, `Using ${url}`, 'ok');
            });
          });
        } catch {
          imageStatus(name, 'Could not read the media library.', 'error');
        }
      });
    });

    panel.querySelector('[data-editor-reset]')?.addEventListener('click', () => {
      drafts.delete(section.id);
      persistDrafts();
      draw();
    });

    const saveBtn = panel.querySelector<HTMLButtonElement>('[data-editor-save]');
    saveBtn?.addEventListener('click', async () => {
      const statusEl = panel.querySelector<HTMLElement>('[data-editor-status]');
      const original = saveBtn.textContent;
      const pending = drafts.get(section.id);

      /**
       * What actually gets published.
       *
       * For a per-record section (articles) only the selected record is sent, as
       * its own record in its own file. Sending the whole list would write every
       * article into one file. For a single-file section the whole list is
       * correct and unchanged from before.
       */
      const recordToPublish = activeRecord(section);
      const raw =
        section.id === 'articles'
          ? pending ?? recordToPublish?.fields
          : pending ?? currentContent(section);
      /*
       * An article's identity is its file: the path is built from the record id,
       * and the validator requires the record's own slug to match. The slug is
       * set here rather than shown in the form, because renaming it would move
       * the file and change a published URL — a separate, deliberate operation
       * this editor does not offer yet.
       */
      const content =
        section.id === 'articles' && raw
          ? { ...foldNested(raw as Record<string, unknown>), slug: recordToPublish?.id }
          : raw;

      if (section.id === 'articles' && !content) {
        if (statusEl) {
          statusEl.className = 'studio-editor-status is-error';
          statusEl.textContent = 'Choose an article first.';
        }
        return;
      }

      saveBtn.disabled = true;
      saveBtn.textContent = 'Publishing…';
      if (statusEl) {
        statusEl.className = 'studio-editor-status';
        statusEl.textContent = 'Sending the change to GitHub…';
      }

      const recordForPublish = activeRecord(section);

      let path: string;
      try {
        path = publishPath(section, recordForPublish);
      } catch (error) {
        saveBtn.disabled = false;
        saveBtn.textContent = original;
        if (statusEl) {
          statusEl.className = 'studio-editor-status is-error';
          statusEl.textContent = (error as Error).message;
        }
        return;
      }

      try {
        const putRes = await studioFetch<{ message?: string; commitUrl?: string | null; revisionId?: string | null; undoAvailable?: boolean }>(
          '/api/studio/site/save',
          { method: 'PUT', body: JSON.stringify({ path, content }) }
        );
        // `data` is the server's JSON; on failure the helper has already turned
        // the response into a readable sentence, so `result` may be null here.
        const result = (putRes.data ?? {}) as {
          message?: string;
          commitUrl?: string | null;
          error?: string;
          revisionId?: string | null;
          undoAvailable?: boolean;
        };

        if (putRes.ok) {
          drafts.delete(section.id);
          persistDrafts();
          if (statusEl) {
            statusEl.className = 'studio-editor-status is-ok';
            statusEl.innerHTML = `Published. Cloudflare Pages is rebuilding and the site updates in about two minutes.${
              result.commitUrl
                ? ` <a href="${escapeHtml(result.commitUrl)}" target="_blank" rel="noopener">See the commit</a>`
                : ''
            }${
              // The previous version was recorded, so a mistake is one tap away
              // from being undone instead of a trip to GitHub.
              result.undoAvailable && result.revisionId
                ? ` <button type="button" class="studio-btn secondary studio-undo" data-editor-undo="${escapeHtml(
                    result.revisionId
                  )}">Undo this publish</button>`
                : ''
            }`;
            statusEl
              .querySelector<HTMLButtonElement>('[data-editor-undo]')
              ?.addEventListener('click', (event) => {
                const button = event.currentTarget as HTMLButtonElement;
                button.disabled = true;
                button.textContent = 'Restoring…';
                void restorePublish(button.dataset.editorUndo ?? '', statusEl, section);
              });
          }
          /*
           * The status is written above and then read by `draw()`'s replacement
           * of the panel. The result is put back afterwards so the sentence Leo
           * needs — including the undo button — survives the redraw.
           */
          const reported = statusEl?.innerHTML ?? '';
          const reportedClass = statusEl?.className ?? '';
          draw();
          const after = panel.querySelector<HTMLElement>('[data-editor-status]');
          if (after && reported) {
            after.className = reportedClass;
            after.innerHTML = reported;
            after.querySelector<HTMLButtonElement>('[data-editor-undo]')?.addEventListener('click', (event) => {
              const button = event.currentTarget as HTMLButtonElement;
              button.disabled = true;
              button.textContent = 'Restoring…';
              void restorePublish(button.dataset.editorUndo ?? '', after, sectionById(section.id));
            });
          }
          return;
        }

        // Explain the failure in the reader's terms, never a bare status code.
        const reason =
          result.error === 'not_configured'
            ? 'Publishing needs GITHUB_TOKEN in Cloudflare Pages → Settings → Variables and Secrets, then a redeploy.'
            : putRes.message;
        if (statusEl) {
          statusEl.className = 'studio-editor-status is-error';
          statusEl.textContent = reason;
        }
      } catch {
        if (statusEl) {
          statusEl.className = 'studio-editor-status is-error';
          statusEl.textContent = 'Could not reach the server. Check your connection and try again.';
        }
      } finally {
        saveBtn.disabled = false;
        saveBtn.textContent = original;
      }
    });
  }

  /**
   * Creating an article.
   *
   * A new article is a file plus a line in the index, which the API writes in one
   * commit. This function is only the conversation around it: name the piece, see
   * the web address it will get, and then open the new article in the form so the
   * hero and body can be written.
   *
   * The important detail is what happens after creation. The new record is not in
   * `manifest.sections` — that was read before it existed — so it is added to the
   * page's own working copy and opened, rather than asking Leo to reload and find
   * his article somewhere in the list.
   */
  function bindNewArticle(section: Section): void {
    if (section.id !== 'articles') return;

    const sheet = panel.querySelector<HTMLElement>('[data-new-article-sheet]');
    const form = panel.querySelector<HTMLFormElement>('[data-new-article-form]');
    const status = panel.querySelector<HTMLElement>('[data-new-article-status]');
    const urlPreview = panel.querySelector<HTMLElement>('[data-new-article-url]');
    if (!sheet || !form) return;

    const titleInput = form.querySelector<HTMLInputElement>('input[name="workingTitle"]');
    const createButton = form.querySelector<HTMLButtonElement>('[data-new-article-create]');

    /**
     * The web address, shown while typing.
     *
     * This mirrors the server's slugify closely enough to be useful, and the
     * server remains the authority: a title that becomes nothing is refused there
     * with a sentence rather than here with silence.
     */
    function slugPreview(title: string): string {
      return title
        .normalize('NFKD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLowerCase()
        .replace(/['\u2019]/g, '')
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '')
        .slice(0, 60)
        .replace(/-+$/g, '');
    }

    function refreshPreview(): void {
      const slug = slugPreview(titleInput?.value ?? '');
      if (urlPreview) {
        urlPreview.innerHTML = slug
          ? `Web address: <code>/notes/${escapeHtml(slug)}/</code>`
          : 'Web address: <code>/notes/…</code>';
      }
    }

    titleInput?.addEventListener('input', refreshPreview);

    panel.querySelector('[data-new-article]')?.addEventListener('click', () => {
      sheet.hidden = false;
      if (status) status.textContent = '';
      refreshPreview();
      titleInput?.focus();
    });

    panel.querySelector('[data-new-article-close]')?.addEventListener('click', () => {
      sheet.hidden = true;
    });

    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      const title = titleInput?.value.trim() ?? '';
      const topic = form.querySelector<HTMLInputElement>('input[name="topic"]')?.value.trim() ?? '';

      if (title.length < 3) {
        if (status) {
          status.className = 'studio-editor-status is-error';
          status.textContent = 'Give the article a working title first — a word or two is enough.';
        }
        return;
      }

      if (createButton) {
        createButton.disabled = true;
        createButton.textContent = 'Creating…';
      }
      if (status) {
        status.className = 'studio-editor-status';
        status.textContent = 'Writing the article file and adding it to the index…';
      }

      try {
        const res = await studioFetch<{
          slug?: string;
          path?: string;
          title?: string;
          order?: number;
          revisionId?: string | null;
          undo?: { restores?: string; leaves?: string };
        }>('/api/studio/notes/create', {
          method: 'POST',
          body: JSON.stringify({ title, topic }),
        });

        const created = res.data ?? ({} as Record<string, unknown>);
        if (!res.ok || !created.slug) {
          if (status) {
            status.className = 'studio-editor-status is-error';
            status.textContent = res.message;
          }
          return;
        }

        const slug = created.slug;

        /*
         * Add the new article to this page's copy of the section, then open it.
         *
         * The fields have to match the shape the manifest would have sent, or the
         * form would open blank: the starting hero is the same placeholder the
         * server wrote, so the writer sees the page they are about to fill in
         * rather than empty boxes.
         */
        section.records.push({
          id: slug,
          path: created.path ?? `portfolio-site/src/content/notes/${slug}.json`,
          title: created.title ?? title,
          subtitle: 'Just created · not yet published',
          fields: {
            title: created.title ?? title,
            description:
              'A short summary of the article, in one or two sentences. It is what search results and the notes index show.',
            published: new Intl.DateTimeFormat('en-GB', {
              day: 'numeric',
              month: 'long',
              year: 'numeric',
              timeZone: 'UTC',
            }).format(new Date()),
            readingTime: '1 min read',
            topic: topic || 'Notes',
            tags: [],
            order: created.order ?? section.records.length + 1,
            archived: false,
            layout: { heroTag: 'section', articleClass: '', showAvailabilityBanner: false },
            hero: {
              eyebrowRaw: '<p class="eyebrow">Notes · {published} · {readingTime}</p>',
              headingRaw: '',
              standfirstRaw: '',
              chipsRaw: '',
            },
            waypoints: null,
            prose: '',
            heroHeading: '',
            heroStandfirst: '',
            heroChips: [],
            seoTitle: '',
            seoDescription: '',
            seoImage: '',
            // It is not on the site yet, and the form has to say so: the draft
            // switch is only drawn for a record that is a draft.
            draft: true,
          },
        });

        sheet.hidden = true;
        activeRecordId = slug;
        draw();

        const notice = panel.querySelector<HTMLElement>('[data-editor-status]');
        if (notice) {
          notice.className = 'studio-editor-status is-ok';
          notice.innerHTML = `Created <code>/notes/${escapeHtml(slug)}/</code> as a draft. Write the hero and the body, turn the draft switch off, then publish. Nothing is on the public site yet.${
            created.historyRecorded === false
              ? '<br /><strong>Version history is not recording</strong> (the database is missing or unreachable), so there is no undo for this change. It is still in Git.'
              : ''
          }${
            created.undo?.leaves
              ? ` <span class="studio-muted">Its file is at ${escapeHtml(
                  created.path ?? 'its own path in the repository'
                )}; undoing the first publish leaves the file there and takes the article off the site.</span>`
              : ''
          }`;
        }
      } catch {
        if (status) {
          status.className = 'studio-editor-status is-error';
          status.textContent =
            'Could not reach the server. Nothing was created — reload the page and try again so the article list is current.';
        }
      } finally {
        if (createButton) {
          createButton.disabled = false;
          createButton.textContent = 'Create the article';
        }
      }
    });
  }

  /**
   * Puts the section back to what it was before the publish that just happened.
   *
   * Deliberately not a silent reversal: the confirmation names the file, and the
   * result is reported in the same status line as the publish, so the last thing
   * Leo reads always describes the true current state.
   */
  async function restorePublish(
    revisionId: string,
    statusEl: HTMLElement,
    section: { file: string; label: string }
  ): Promise<void> {
    if (!window.confirm(`Undo the last publish of ${section.label}?\n\nThe values from before it will be put back.`)) {
      statusEl.className = 'studio-editor-status';
      statusEl.textContent = 'Nothing was changed.';
      return;
    }

    try {
      const res = await studioFetch<{ message?: string }>('/api/studio/history/restore', {
        method: 'POST',
        body: JSON.stringify({ revisionId }),
      });

      statusEl.className = `studio-editor-status ${res.ok ? 'is-ok' : 'is-error'}`;
      statusEl.textContent = res.ok
        ? `${res.message} Reload the editor to see the previous values.`
        : `${res.message} Open History to try again.`;
    } catch {
      statusEl.className = 'studio-editor-status is-error';
      statusEl.textContent = 'Could not reach the server. The publish is still live; try History when you are back online.';
    }
  }

  draw();
}
