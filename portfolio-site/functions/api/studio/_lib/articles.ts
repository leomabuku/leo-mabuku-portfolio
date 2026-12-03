import { articles } from '../../../../src/data/notes-content';
import type { ArticleRecord } from '../../../../src/data/notes-content';
import { renderHeading } from '../../../../src/lib/article-hero';

/**
 * Validation for an article record, shared by saving and by restoring.
 *
 * Why this file exists: the Site Editor's rules for JSON sections live in
 * `site/save.ts`, but an article is a much bigger record — a title, a
 * description, a hero written in HTML, a body written in HTML, a reading order
 * and an SEO override. If the rules lived only in the save endpoint, rewriting
 * history would be the way around them, so both paths import from here.
 *
 * The checks are about what would break the site, not about style. A blank
 * article, a body that is not closed HTML, a date that is not a date, or two
 * articles claiming the same slug all produce a broken or unreachable page.
 */

/** Where article records live, as a repository path. */
export const NOTES_DIR = 'portfolio-site/src/content/notes';

/** `…/content/notes/<slug>.json` → `<slug>`, or null when the path is not one. */
export function articleSlugFromPath(path: string): string | null {
  const match = path.match(/^portfolio-site\/src\/content\/notes\/([a-z0-9]+(?:-[a-z0-9]+)*)\.json$/);
  return match ? match[1] : null;
}

export function articlePathForSlug(slug: string): string {
  return `${NOTES_DIR}/${slug}.json`;
}

/**
 * Rebuilds a record in the order the files are written in.
 *
 * The files are read by a person in a diff, so the key order is fixed here
 * rather than following whatever order the browser happened to send. It also
 * means a save that changes one field produces a one-line diff.
 */
const KEY_ORDER = [
  'slug',
  'title',
  'description',
  'published',
  'readingTime',
  'order',
  'topic',
  'tags',
  'index',
  'archived',
  // Sits beside `archived` because both answer "is this on the site?".
  'draft',
  'layout',
  'hero',
  'waypoints',
  'prose',
  'seo',
] as const;

function ordered(record: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const key of KEY_ORDER) {
    if (key in record) out[key] = record[key];
  }
  // Anything the schema grows later is kept rather than silently dropped.
  for (const [key, value] of Object.entries(record)) {
    if (!(key in out)) out[key] = value;
  }
  return out;
}

/** Counts opening and closing tags so a truncated copy is caught. */
function tagsBalanced(html: string, tag: string): boolean {
  const open = (html.match(new RegExp(`<${tag}(\\s[^>]*)?>`, 'gi')) ?? []).length;
  const close = (html.match(new RegExp(`</${tag}>`, 'gi')) ?? []).length;
  return open === close;
}

export type ArticleValidation =
  | { ok: true; text: string; slug: string; record: ArticleRecord }
  | { ok: false; issue: string };

export function validateArticle(
  content: unknown,
  pathSlug: string | null,
  existing = articles
): ArticleValidation {
  if (!content || typeof content !== 'object' || Array.isArray(content)) {
    return { ok: false, issue: 'An article must be a single record.' };
  }
  const record = content as Record<string, unknown>;

  const slug = String(record.slug ?? '');
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug)) {
    return { ok: false, issue: 'The slug must be lowercase letters, numbers and hyphens, like "my-new-article".' };
  }
  if (pathSlug && pathSlug !== slug) {
    return { ok: false, issue: `The file is named ${pathSlug}.json but the article's slug is "${slug}". They must match.` };
  }
  if (slug === 'index') {
    return { ok: false, issue: '"index" is reserved for the notes page itself.' };
  }

  for (const key of ['title', 'description', 'published', 'readingTime', 'topic']) {
    if (typeof record[key] !== 'string' || !String(record[key]).trim()) {
      return { ok: false, issue: `The article needs a ${key}.` };
    }
  }
  if (String(record.title).trim().length < 10) {
    return { ok: false, issue: 'The title is too short to be useful in a search result.' };
  }
  if (String(record.description).trim().length < 40) {
    return { ok: false, issue: 'The description is too short. Search engines show about 160 characters, so write a full sentence or two.' };
  }
  if (Number.isNaN(Date.parse(String(record.published)))) {
    return { ok: false, issue: 'The published date must read like "12 November 2026".' };
  }
  if (record.order !== undefined && (typeof record.order !== 'number' || !Number.isFinite(record.order))) {
    return { ok: false, issue: 'The reading order must be a number.' };
  }
  if (record.tags !== undefined) {
    if (!Array.isArray(record.tags) || record.tags.some((tag) => typeof tag !== 'string')) {
      return { ok: false, issue: 'Tags must be a list of single words or short phrases, one per line.' };
    }
  }
  if (record.index !== undefined) {
    const index = record.index as Record<string, unknown> | null;
    if (!index || typeof index.title !== 'string' || typeof index.dek !== 'string') {
      return { ok: false, issue: 'The index entry needs a listing headline and a listing summary.' };
    }
  }
  if (record.archived !== undefined && typeof record.archived !== 'boolean') {
    return { ok: false, issue: 'Archived is either on or off.' };
  }
  if (record.draft !== undefined && typeof record.draft !== 'boolean') {
    return { ok: false, issue: 'Draft is either on or off.' };
  }

  const layout = record.layout as Record<string, unknown> | undefined;
  if (!layout || (layout.heroTag !== 'header' && layout.heroTag !== 'section')) {
    return { ok: false, issue: 'The hero wrapper must be either header or section.' };
  }
  if (typeof layout.articleClass !== 'string') {
    return { ok: false, issue: 'The article class must be text (it can be empty).' };
  }
  if (typeof layout.showAvailabilityBanner !== 'boolean') {
    return { ok: false, issue: 'The availability banner is either on or off.' };
  }

  const hero = record.hero as Record<string, unknown> | undefined;
  if (!hero) return { ok: false, issue: 'The article needs a hero.' };
  for (const key of ['eyebrowRaw', 'headingRaw', 'standfirstRaw', 'chipsRaw']) {
    if (typeof hero[key] !== 'string') {
      return { ok: false, issue: `The hero is missing ${key}. An empty string is allowed; a missing one is not.` };
    }
  }
  if (!String(hero.headingRaw).includes('<h1>')) {
    return { ok: false, issue: 'The hero needs an <h1> headline; every page must have one.' };
  }
  for (const key of ['headingRaw', 'standfirstRaw', 'chipsRaw', 'eyebrowRaw']) {
    const html = String(hero[key]);
    for (const tag of ['h1', 'p', 'div']) {
      if ((html.match(new RegExp(`<${tag}(\\s|>)`, 'gi')) ?? []).length !== (html.match(new RegExp(`</${tag}>`, 'gi')) ?? []).length) {
        return { ok: false, issue: `The hero's ${key} has an unclosed <${tag}> tag.` };
      }
    }
  }

  const waypoints = record.waypoints;
  if (waypoints !== null && waypoints !== undefined) {
    if (!Array.isArray(waypoints)) return { ok: false, issue: 'Waypoints must be a list, or empty.' };
    for (const point of waypoints as Array<Record<string, unknown>>) {
      if (!point || typeof point.date !== 'string' || typeof point.label !== 'string' || typeof point.href !== 'string') {
        return { ok: false, issue: 'Every waypoint needs a date, a label and a link.' };
      }
      if (!point.href.startsWith('#')) {
        return { ok: false, issue: `The waypoint "${point.label}" must link to a heading on the same page, starting with #.` };
      }
    }
  }

  /*
   * A draft may have no body: it is a record created so the writing has somewhere
   * to go, and it is kept out of the public lists by `publishedArticles`. The
   * moment it is not a draft, the body rules apply — a draft cannot be published
   * empty, because publishing means clearing the flag.
   */
  const isDraft = record.draft === true;
  const prose = String(record.prose ?? '');
  if (!isDraft && prose.trim().length < 200) {
    return { ok: false, issue: 'The article body is empty or almost empty. Write the piece before publishing it.' };
  }
  if (!isDraft || prose.trim()) {
    for (const tag of ['p', 'div', 'section', 'ul', 'ol', 'pre', 'code', 'h2', 'h3', 'a', 'strong', 'em', 'br', 'img']) {
      if (tag === 'br' || tag === 'img') continue;
      if (!tagsBalanced(prose, tag)) {
        return { ok: false, issue: `The article body has an unclosed <${tag}> tag. Fix the markup before publishing.` };
      }
    }
  }
  // A stray `{` used to be an Astro expression. It is plain text now, so the
  // only thing worth catching is the template-literal wrapper the old pages used
  // to escape one — that would show up on the page as backticks.
  if (/`/.test(prose)) {
    return {
      ok: false,
      issue: 'The body contains a backtick. These articles are stored as finished HTML, not Astro templates, so the code sample should be written without the wrapping backticks.',
    };
  }

  if (record.seo !== undefined && record.seo !== null) {
    const seo = record.seo as Record<string, unknown>;
    if (typeof seo !== 'object' || Array.isArray(seo)) return { ok: false, issue: 'SEO overrides must be a group of fields.' };
    for (const key of ['title', 'description', 'image']) {
      if (seo[key] !== undefined && typeof seo[key] !== 'string') {
        return { ok: false, issue: `The SEO ${key} must be text.` };
      }
    }
    if (typeof seo.image === 'string' && seo.image) {
      if (seo.image.split('/').some((part) => part === '..') || !/^\/(?:images|uploads)\/[\w./-]+\.(?:png|jpe?g|webp|avif)$/i.test(seo.image)) {
        return { ok: false, issue: 'The social image must be a site path such as /images/notes/cover.webp.' };
      }
    }
  }

  /*
   * Two articles with the same slug means one of them is unreachable.
   *
   * Only a *different* file clashes. Editing an existing article sends that
   * article's own slug, so an exact match on the same slug is the normal case
   * rather than a collision — refusing it would make every article uneditable.
   */
  const clash = existing.find((article) => article.slug === slug && (!pathSlug || pathSlug !== slug));
  if (clash) {
    return { ok: false, issue: `An article with the slug "${slug}" already exists.` };
  }

  const normalised = ordered(record);
  return {
    ok: true,
    slug,
    record: normalised as unknown as ArticleRecord,
    text: `${JSON.stringify(normalised, null, 2)}\n`,
  };
}

// ---------------------------------------------------------------------------
// Creating a brand-new article
// ---------------------------------------------------------------------------

/** `"What 48 Hours Taught Me"` → `"what-48-hours-taught-me"`. */
export function slugify(title: string): string {
  return title
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    // An apostrophe joins a word rather than splitting it: "Leo's" → "leos".
    .replace(/['\u2019]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60)
    .replace(/-+$/g, '');
}

/**
 * A slug nobody has taken.
 *
 * The caller checks the live folder, but two tabs (or the Studio and a phone)
 * can both be creating at the same moment, so the final check happens against
 * GitHub immediately before the write — see `create.ts`. This function only
 * produces a candidate and a suffix so the two never look identical.
 */
export function uniqueSlug(base: string, taken: Iterable<string>): string {
  const set = new Set(taken);
  const clean = base || 'untitled-article';
  if (!set.has(clean)) return clean;
  for (let n = 2; n < 1000; n += 1) {
    const candidate = `${clean}-${n}`;
    if (!set.has(candidate)) return candidate;
  }
  return `${clean}-${Date.now().toString(36)}`;
}

/**
 * The article a first draft starts as.
 *
 * Deliberately not empty: a blank record fails validation in a dozen places at
 * once, and telling someone "the body is too short, the description is too
 * short, the headline has no h1" before they have typed anything is not help.
 * These values are placeholders that pass, so the only thing standing between a
 * new article and a publish is the writing itself.
 */
export function newArticleDraft(input: {
  slug: string;
  title: string;
  published: string;
  order: number;
  topic?: string;
  tags?: string[];
}): Record<string, unknown> {
  const title = input.title.trim();
  /*
   * The working title is also the headline to start from, in the house style:
   * the first line, then the italic turn. It is a starting point, not a decision —
   * the editor shows it as two editable lines.
   */
  const [lead, ...rest] = title.split(/\s*[:—-]\s*/).filter(Boolean);
  const focus = rest.join(' ').trim();
  return {
    slug: input.slug,
    title,
    description:
      'A short summary of the article, in one or two sentences. It is what search results and the notes index show.',
    published: input.published,
    readingTime: '1 min read',
    // Not on the site until it is written and published.
    draft: true,
    order: input.order,
    topic: input.topic?.trim() || 'Notes',
    tags: input.tags ?? [],
    layout: { heroTag: 'section', articleClass: '', showAvailabilityBanner: false },
    hero: {
      eyebrowRaw: '<p class="eyebrow">Notes · {published} · {readingTime}</p>',
      headingRaw: renderHeading(focus ? `${lead}\n${focus}` : (lead ?? title)),
      standfirstRaw: '',
      chipsRaw: '',
    },
    waypoints: null,
    prose: '',
  };
}
