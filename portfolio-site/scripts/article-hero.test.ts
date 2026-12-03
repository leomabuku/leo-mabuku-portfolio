/**
 * The hero, both ways.
 *
 * The article hero is stored as markup and edited as text. Every existing article
 * has one, and every one of those pages is indexed, so the round trip has to be
 * exact: markup → fields → markup must give back the same bytes. If it does not,
 * opening an article and pressing Publish rewrites a live page for no reason.
 */
import { describe, expect, it } from 'vitest';

import {
  decodeEntities,
  escapeHtml,
  headingLines,
  heroFromFields,
  heroToFields,
  parseChips,
  parseHeading,
  parseStandfirst,
  renderChips,
  renderHeading,
  renderStandfirst,
} from '../src/lib/article-hero';
import { articles } from '../src/data/notes-content';

describe('the hero round trip', () => {
  it('gives back exactly what each published article already has', () => {
    articles.forEach((article) => {
      const fields = heroToFields(article.hero);
      const rebuilt = heroFromFields(fields);
      expect(rebuilt.headingRaw, article.slug).toBe(article.hero.headingRaw);
      expect(rebuilt.standfirstRaw, article.slug).toBe(article.hero.standfirstRaw);
      expect(rebuilt.chipsRaw, article.slug).toBe(article.hero.chipsRaw);
    });
  });

  it('leaves the stored eyebrow alone', () => {
    // The eyebrow holds the date and reading-time placeholders and is not edited,
    // so the rebuilt version is only ever used for a brand-new article.
    expect(heroFromFields({ heading: 'x', standfirst: 'y', chips: [] }).eyebrowRaw).toBe(
      '<p class="eyebrow">Notes · {published} · {readingTime}</p>'
    );
  });
});

describe('the headline', () => {
  it('sets the second line in italics', () => {
    expect(renderHeading('Field notes\nfrom Kitwe')).toBe('<h1>Field notes<br><em>from Kitwe</em></h1>');
  });

  it('allows a single line', () => {
    expect(renderHeading('A short note')).toBe('<h1>A short note</h1>');
  });

  it('folds a third line into the second rather than dropping it', () => {
    // The house style is two lines. A third would render outside the italic turn,
    // so it is joined to the second — kept, not lost.
    expect(headingLines('one\ntwo')).toEqual(['one', 'two']);
    expect(renderHeading('one\ntwo\nthree')).toBe('<h1>one<br><em>two three</em></h1>');
    expect(parseHeading(renderHeading('one\ntwo\nthree'))).toBe('one\ntwo three');
  });

  it('escapes markup in a headline', () => {
    expect(renderHeading('a < b')).toBe('<h1>a &lt; b</h1>');
    expect(parseHeading(renderHeading('a < b'))).toBe('a < b');
  });

  it('refuses to be fooled by markup inside the headline', () => {
    // Typed into the form, this is text; it must not become a tag on the page.
    expect(renderHeading('<script>alert(1)</script>')).toBe('<h1>&lt;script&gt;alert(1)&lt;/script&gt;</h1>');
  });
});

describe('the standfirst', () => {
  it('round-trips an apostrophe and a dash', () => {
    const text = 'What I’d do differently — and what I would not.';
    expect(parseStandfirst(renderStandfirst(text))).toBe(text);
  });

  it('is omitted when blank', () => {
    expect(renderStandfirst('   ')).toBe('');
  });
});

describe('the status chips', () => {
  it('keeps three and no more', () => {
    const html = renderChips(['one', 'two', 'three', 'four']);
    expect(html).toBe('<div class="page-hero-status" aria-hidden="true"><span>one</span><span>two</span><span>three</span></div>');
  });

  it('reads them back', () => {
    expect(parseChips(renderChips(['Python · PLY', 'Zambia']))).toEqual(['Python · PLY', 'Zambia']);
  });

  it('renders nothing when there are none', () => {
    expect(renderChips([])).toBe('');
    expect(renderChips(['  ', ''])).toBe('');
  });
});

describe('entities', () => {
  it('decodes the ones the site writes', () => {
    expect(decodeEntities('a &amp; b &lt;tag&gt; &quot;q&quot; &apos;')).toBe('a & b <tag> "q" \'');
    expect(decodeEntities('&#8217;')).toBe('\u2019');
    expect(decodeEntities('&#x2014;')).toBe('\u2014');
  });

  it('leaves an unknown entity as it was rather than mangling it', () => {
    expect(decodeEntities('&notarealentity;')).toBe('&notarealentity;');
    expect(decodeEntities('5 &lt; 6')).toBe('5 < 6');
  });

  it('escapes only what would change the structure', () => {
    expect(escapeHtml(`A & B < C > D "quoted" it's`)).toBe('A &amp; B &lt; C &gt; D "quoted" it\'s');
  });
});
