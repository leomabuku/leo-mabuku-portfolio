/**
 * Turning typed hero fields into the hero markup the article pages use.
 *
 * The article hero is not free-form HTML: it is four blocks with a fixed shape
 * (eyebrow, heading, standfirst, chips), and the heading follows a house style —
 * two lines, the second one italic. That shape lives here rather than in the
 * editor, so the form, the validator and the build all agree on what a hero is.
 *
 * The round trip matters. An existing article's hero is stored as finished
 * markup, and the editor has to show it as text; if that text is turned back
 * into markup it must come out byte-identical, or opening an article and pressing
 * Publish would rewrite a page that is already indexed. `hero-fields.test.ts`
 * asserts that for all eight articles.
 */

/** The four pieces of text a hero is made of. */
export interface HeroFields {
  /** Headline, at most two lines; the second line is rendered italic. */
  heading: string;
  standfirst: string;
  chips: string[];
}

const ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: '\u00a0',
  '#39': "'",
  '#x27': "'",
  '#8217': '\u2019',
  '#8216': '\u2018',
  '#8212': '\u2014',
  '#8211': '\u2013',
  '#8230': '\u2026',
};

/** Decodes the entities the site actually uses, and leaves the rest alone. */
export function decodeEntities(text: string): string {
  return text.replace(/&(#x?[0-9a-fA-F]+|[a-zA-Z]+);/g, (match, name: string) => {
    const key = name.toLowerCase();
    if (key in ENTITIES) return ENTITIES[key];
    const numeric = key.startsWith('#') ? Number(key.startsWith('#x') ? parseInt(key.slice(2), 16) : key.slice(1)) : NaN;
    if (Number.isFinite(numeric) && numeric > 0 && numeric <= 0x10ffff) return String.fromCodePoint(numeric);
    return match;
  });
}

/**
 * Escapes text for inclusion in markup.
 *
 * Only the characters that would change the structure are escaped. Apostrophes
 * and quotes are left as they are, because the article pages contain them
 * unescaped and escaping them would show up as a diff on every page.
 */
export function escapeHtml(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

/** Splits a heading into its lines, dropping blank ones. */
export function headingLines(heading: string): string[] {
  return heading
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
}

/**
 * The heading, in the house style: lead on the first line, the italic turn on
 * the second. A single line is allowed — not every headline wants two.
 */
export function renderHeading(heading: string): string {
  const lines = headingLines(heading);
  if (lines.length === 0) return '';
  const [lead, ...rest] = lines;
  const focus = rest.join(' ');
  return `<h1>${escapeHtml(lead)}${focus ? `<br><em>${escapeHtml(focus)}</em>` : ''}</h1>`;
}

/** Reads a heading back out of its markup. */
export function parseHeading(raw: string): string {
  const inner = raw.replace(/^<h1[^>]*>/i, '').replace(/<\/h1>\s*$/i, '');
  return decodeEntities(
    inner
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<\/?em>/gi, '')
      .replace(/<[^>]+>/g, '')
  )
    .split('\n')
    .map((line) => line.trim())
    .join('\n');
}

export function renderStandfirst(text: string): string {
  const clean = text.trim();
  return clean ? `<p>${escapeHtml(clean)}</p>` : '';
}

export function parseStandfirst(raw: string): string {
  const inner = raw.replace(/^<p[^>]*>/i, '').replace(/<\/p>\s*$/i, '');
  return decodeEntities(inner.replace(/<br\s*\/?>/gi, '\n')).trim();
}

/**
 * The three status chips under the standfirst.
 *
 * They are decorative (`aria-hidden`), so three is not a hard rule — but the
 * layout only has room for three, and a fourth is silently clipped.
 */
export function renderChips(chips: string[]): string {
  const clean = chips.map((chip) => chip.trim()).filter(Boolean).slice(0, 3);
  if (clean.length === 0) return '';
  return `<div class="page-hero-status" aria-hidden="true">${clean
    .map((chip) => `<span>${escapeHtml(chip)}</span>`)
    .join('')}</div>`;
}

export function parseChips(raw: string): string[] {
  const spans = raw.match(/<span[^>]*>([\s\S]*?)<\/span>/gi) ?? [];
  return spans.map((span) => decodeEntities(span.replace(/<[^>]+>/g, '')).trim()).filter(Boolean);
}

/**
 * The eyebrow line above the headline.
 *
 * `{published}` and `{readingTime}` are left as placeholders: the page fills them
 * in at build time from the record, so the same eyebrow cannot drift out of step
 * with the date the article says it was published.
 */
export const EYEBROW_TEMPLATE = '<p class="eyebrow">Notes · {published} · {readingTime}</p>';

/** Builds the four stored blocks from the typed fields. */
export function heroFromFields(fields: HeroFields): {
  eyebrowRaw: string;
  headingRaw: string;
  standfirstRaw: string;
  chipsRaw: string;
} {
  return {
    eyebrowRaw: EYEBROW_TEMPLATE,
    headingRaw: renderHeading(fields.heading),
    standfirstRaw: renderStandfirst(fields.standfirst),
    chipsRaw: renderChips(fields.chips),
  };
}

/** Reads the typed fields back out of a stored hero. */
export function heroToFields(hero: {
  headingRaw?: string;
  standfirstRaw?: string;
  chipsRaw?: string;
}): HeroFields {
  return {
    heading: parseHeading(hero.headingRaw ?? ''),
    standfirst: parseStandfirst(hero.standfirstRaw ?? ''),
    chips: parseChips(hero.chipsRaw ?? ''),
  };
}
