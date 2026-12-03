import { publishedArticles } from './notes-content';

export interface NoteItem {
  title: string;
  href: string;
  date: string;
  readingTime: string;
  dek: string;
  topic: string;
  tags: string[];
}

/**
 * The notes index.
 *
 * Derived from the article records rather than written out again. Before this,
 * the title of every article existed twice — once on its page, once here — and
 * the two could disagree after an edit. Now there is one place to change.
 *
 * The index shows a shorter title than the page, because the page title carries
 * "| Leo Mabuku" for search results. That is stripped here rather than stored
 * separately.
 */
export const notes: NoteItem[] = publishedArticles.map((article) => ({
  title: article.index?.title ?? article.title.replace(/\s\|\sLeo Mabuku$/, ''),
  href: `/notes/${article.slug}/`,
  date: article.published,
  readingTime: article.readingTime,
  dek: article.index?.dek ?? article.description,
  topic: article.topic,
  tags: article.tags,
}));
