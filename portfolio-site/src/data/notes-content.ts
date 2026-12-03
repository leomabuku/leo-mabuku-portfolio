/**
 * The article records, assembled from `src/content/notes/*.json`.
 *
 * JSON rather than a database table on purpose: an article is prose with
 * markup, it belongs in version control beside the code that renders it, and
 * every publish already records a revision. Storing it in D1 would mean two
 * sources of truth for one page and a build that depends on a network call.
 *
 * The files are discovered rather than imported one by one. A hand-maintained
 * list of imports meant that creating an article needed a code change in this
 * file as well as a new JSON file, which is exactly the kind of two-step that
 * fails at the second step. With `import.meta.glob` the folder is the list: drop
 * a record in, it appears; archive a record, it goes.
 */

export interface Waypoint {
  date: string;
  label: string;
  href: string;
}

export interface ArticleRecord {
  slug: string;
  /** The page title as written, including the "| Leo Mabuku" suffix. */
  title: string;
  description: string;
  /** Human date, e.g. "12 November 2026". Shown to readers. */
  published: string;
  /** ISO date for structured data, e.g. "2026-11-12". */
  isoDate: string;
  readingTime: string;
  /** Short label shown in the index, e.g. "Programming Languages". */
  topic: string;
  tags: string[];
  /**
   * The listing copy: a shorter headline and summary than the page carries.
   * Kept as its own field because the index was already written that way, and a
   * reader who bookmarked a headline should not find it silently rewritten.
   */
  index?: { title: string; dek: string };
  /**
   * Where the article sits in the reading order. Set by hand when an article is
   * created; a new one goes on the end.
   */
  order: number;
  /**
   * An archived article keeps its file — its prose, its history and its URL in
   * search results — but leaves the index and the feed. Removing the file would
   * lose the writing; this hides it without losing it.
   */
  archived?: boolean;
  layout: {
    /**
     * Wrapper tag for the hero: "header" for the story-style article, "section"
     * for the rest. Kept because the original pages disagreed and changing it
     * would alter the markup of pages that are already indexed.
     */
    heroTag: 'header' | 'section';
    /** Extra class on the article element, e.g. "story-article". */
    articleClass: string;
    showAvailabilityBanner: boolean;
  };
  hero: {
    eyebrowRaw: string;
    headingRaw: string;
    standfirstRaw: string;
    chipsRaw: string;
  };
  waypoints: Waypoint[] | null;
  /** The article body, exactly as written. */
  prose: string;
  /** Per-article SEO overrides. Absent means the record's own values are used. */
  seo?: {
    title?: string;
    description?: string;
    image?: string;
  };
}

/**
 * "12 November 2026" → "2026-11-12".
 *
 * A date that cannot be parsed returns the published string unchanged rather
 * than an epoch, so a typo cannot silently claim an article is from 1970.
 */
export function toIsoDate(human: string): string {
  const parsed = Date.parse(human);
  if (Number.isNaN(parsed)) return human;
  return new Date(parsed).toISOString().slice(0, 10);
}

type Loader = () => Promise<unknown>;

const files = import.meta.glob('../content/notes/*.json', { eager: true }) as Record<
  string,
  { default: Omit<ArticleRecord, 'isoDate'> }
>;

/**
 * The articles, in the order their records declare.
 *
 * Editorial, not chronological: the oldest piece opens the list and the newest
 * closes it. The notes page and the RSS feed both render this array in order, so
 * the sequence is set once, in the records, rather than re-derived by date at
 * each call site.
 */
export const articles: ArticleRecord[] = Object.entries(files)
  .map(([, module]) => module.default)
  .sort((a, b) => a.order - b.order)
  .map((record) => ({ ...record, isoDate: toIsoDate(record.published) }));

/** Everything the public site shows. Archived articles are excluded. */
export const publishedArticles: ArticleRecord[] = articles.filter((article) => !article.archived);

export function articleBySlug(slug: string): ArticleRecord | undefined {
  return publishedArticles.find((article) => article.slug === slug);
}

export default articles;
