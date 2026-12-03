import { describe, expect, it } from 'vitest';
import { articles, articleBySlug, toIsoDate } from '../src/data/notes-content';
import { notes } from '../src/data/notes';
import { projects } from '../src/data/site';

describe('article records', () => {
  it('gives every article a unique, URL-safe slug', () => {
    const slugs = articles.map((article) => article.slug);
    expect(new Set(slugs).size).toBe(slugs.length);
    slugs.forEach((slug) => expect(slug).toMatch(/^[a-z0-9]+(?:-[a-z0-9]+)*$/));
  });

  it('finds an article by slug, and nothing for an unknown slug', () => {
    expect(articleBySlug('leo-studio-capabilities')?.slug).toBe('leo-studio-capabilities');
    expect(articleBySlug('no-such-article')).toBeUndefined();
  });

  it('keeps a title, description and body on every article', () => {
    articles.forEach((article) => {
      expect(article.title.length).toBeGreaterThan(10);
      expect(article.description.length).toBeGreaterThan(40);
      expect(article.prose.length).toBeGreaterThan(500);
    });
  });

  it('keeps the hero pieces the route renders', () => {
    articles.forEach((article) => {
      expect(article.hero.eyebrowRaw).toContain('class="eyebrow"');
      expect(article.hero.headingRaw).toContain('<h1>');
      expect(article.hero.standfirstRaw).toContain('<p>');
      expect(article.hero.chipsRaw).toContain('page-hero-status');
      expect(['header', 'section']).toContain(article.layout.heroTag);
    });
  });

  it('leaves no extraction placeholders behind in prose', () => {
    articles.forEach((article) => {
      expect(article.prose).not.toContain('{published}');
      expect(article.prose).not.toContain('{readingTime}');
    });
  });

  it('keeps the single quote-escaping artefact of the old template out of prose', () => {
    // The hand-written pages wrapped one code sample in a JS template literal.
    // That wrapper is a source-file detail, not something a reader should see.
    articles.forEach((article) => expect(article.prose).not.toMatch(/\{`[^`]*`\}/));
  });

  it('orders waypoints and only gives them to a piece that carries a timeline', () => {
    // A waypoint is a promise that a heading exists at that href, so it is not a
    // table of contents to hand out freely: exactly one article tells a story with
    // dates, and only it gets them.
    const story = articleBySlug('from-an-idea-to-tongalang');
    expect(story?.waypoints?.length).toBe(7);
    story?.waypoints?.forEach((point) => {
      expect(point.href).toMatch(/^#[a-z0-9-]+$/);
      expect(point.date.length).toBeGreaterThan(0);
      expect(point.label.length).toBeGreaterThan(0);
    });
    const others = articles.filter((article) => article.slug !== 'from-an-idea-to-tongalang');
    others.forEach((article) => expect(article.waypoints).toBeNull());
  });

  it('gives every waypoint a heading to land on', () => {
    const story = articleBySlug('from-an-idea-to-tongalang');
    // A link to a heading that is not there is a dead end the reader finds, which
    // is worse than no timeline at all.
    story?.waypoints?.forEach((point) => {
      expect(story.prose).toContain(`id="${point.href.slice(1)}"`);
    });
  });
});

describe('article dates', () => {
  it('turns a human date into an ISO date', () => {
    expect(toIsoDate('12 November 2026')).toBe('2026-11-12');
    expect(toIsoDate('2 December 2026')).toBe('2026-12-02');
  });

  it('returns an unparseable date unchanged rather than claiming 1970', () => {
    expect(toIsoDate('sometime next year')).toBe('sometime next year');
    expect(toIsoDate('')).toBe('');
  });

  it('gives every article a real ISO date', () => {
    articles.forEach((article) => expect(article.isoDate).toMatch(/^\d{4}-\d{2}-\d{2}$/));
  });
});

describe('notes index', () => {
  it('lists every article once, in the order the records declare', () => {
    // The order is editorial, not chronological, so it is asserted against the
    // records rather than sorted by date: the index and the feed must agree.
    expect(notes.length).toBe(articles.length);
    expect(notes.map((note) => note.href)).toEqual(articles.map((article) => `/notes/${article.slug}/`));
  });

  it('links to the article page it describes', () => {
    notes.forEach((note) => {
      const slug = note.href.replace(/^\/notes\//, '').replace(/\/$/, '');
      expect(articleBySlug(slug)?.title).toBeDefined();
    });
  });

  it('derives its titles from the records instead of repeating them', () => {
    // The index shows the headline without the "| Leo Mabuku" search suffix.
    notes.forEach((note) => {
      expect(note.title).not.toContain('| Leo Mabuku');
      expect(note.dek.length).toBeGreaterThan(40);
      expect(note.topic.length).toBeGreaterThan(0);
      expect(note.tags.length).toBeGreaterThan(0);
    });
  });
});

/**
 * The article makes claims about this site, and a stale count is a small lie of
 * exactly the kind the article is about. These keep the figures true.
 */
describe('the article about this site', () => {
  const article = articleBySlug('the-half-you-cannot-see');

  const WORDS = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen'];

  it('counts the case studies and notes that actually exist', () => {
    // In words, because that is how the prose reads; a digit here would be a
    // sentence written by a template rather than a writer.
    // The prose starts a sentence with the count, so the first letter is capital.
    const capitalise = (word: string) => word.charAt(0).toUpperCase() + word.slice(1);
    expect(article?.prose).toContain(`${capitalise(WORDS[projects.length])} project case studies`);
    expect(article?.prose).toContain(`${capitalise(WORDS[articles.length])} technical notes`);
  });

  it('does not claim a measurement it does not have', () => {
    // The number in the article has to match the suite that runs, so it cannot
    // drift into a boast.
    expect(article?.prose).not.toMatch(/\b\d{3}\+? tests\b/);
  });
});
