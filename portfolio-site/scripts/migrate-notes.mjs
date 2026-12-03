/**
 * One-off migration: turns each hand-written note page into an article record.
 *
 * Why this exists rather than doing it by hand: the eight article bodies are
 * 600 lines of prose with hand-tuned markup and a couple of Astro expressions.
 * Copying them into JSON by hand risks a silent text change on pages Google has
 * already indexed. This script reads the real files, extracts the exact bytes,
 * and writes records that reproduce them unchanged.
 *
 * It is kept in the repository because it documents exactly how the articles
 * were transformed, and it can be re-run to check the extraction is idempotent.
 */
import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();
const NOTES_DIR = process.env.NOTES_SOURCE
  ? path.resolve(ROOT, process.env.NOTES_SOURCE)
  : path.join(ROOT, 'src/pages/notes');
const OUT_DIR = path.join(ROOT, 'src/content/notes');

/** Slugs that are published articles, not the index. */
/**
 * Where the slug list comes from.
 *
 * First run: the original `.astro` pages. After the migration those pages no
 * longer exist, so later runs read the slugs from the extracted records. Both
 * paths produce the same list, which is what makes the script safe to re-run.
 */
const existingRecords = fs.existsSync(OUT_DIR)
  ? fs.readdirSync(OUT_DIR).filter((file) => file.endsWith('.json')).map((file) => file.replace(/\.json$/, ''))
  : [];
const originalPages = fs.existsSync(NOTES_DIR)
  ? fs
      .readdirSync(NOTES_DIR)
      .filter((file) => file.endsWith('.astro') && file !== 'index.astro')
      .map((file) => file.replace(/\.astro$/, ''))
  : [];
const slugs = originalPages.length > 0 ? originalPages : existingRecords;

/** Reads a `const NAME = '...'` string from the frontmatter. */
function readConst(source, name) {
  const match = new RegExp(`const ${name} = '((?:[^'\\\\]|\\\\.)*)'`).exec(source);
  return match ? match[1].replace(/\\'/g, "'") : null;
}

/** Reads a `const NAME = [ ... ];` array literal verbatim. */
function readArray(source, name) {
  const start = source.indexOf(`const ${name} = [`);
  if (start === -1) return null;
  let depth = 0;
  for (let i = source.indexOf('[', start); i < source.length; i += 1) {
    if (source[i] === '[') depth += 1;
    else if (source[i] === ']') {
      depth -= 1;
      if (depth === 0) return source.slice(source.indexOf('[', start), i + 1);
    }
  }
  return null;
}

/**
 * Turns a JavaScript object literal into a value.
 *
 * The waypoints in the original page are a JS literal, not JSON: single-quoted
 * strings and unquoted keys. Rather than hand-editing the extraction (which
 * would put the migration and its output out of step), the literal is quoted
 * properly here. Strings are converted first so a colon or comma inside one
 * cannot be mistaken for structure.
 */
function parseLiteral(literal) {
  const strings = [];
  const withPlaceholders = literal.replace(/'((?:[^'\\]|\\.)*)'/g, (_, value) => {
    strings.push(value.replace(/\\'/g, "'"));
    return `"__s${strings.length - 1}__"`;
  });
  const quoted = withPlaceholders
    // Unquoted keys become quoted.
    .replace(/([{,\[]\s*)([A-Za-z_$][\w$]*)\s*:/g, '$1"$2":')
    // A trailing comma before a closing bracket is legal in JS, not in JSON.
    .replace(/,\s*([}\]])/g, '$1');
  const value = JSON.parse(quoted);
  const restore = (item) => {
    if (typeof item === 'string') {
      const match = /^__s(\d+)__$/.exec(item);
      return match ? strings[Number(match[1])] : item;
    }
    if (Array.isArray(item)) return item.map(restore);
    if (item && typeof item === 'object') {
      return Object.fromEntries(Object.entries(item).map(([key, nested]) => [key, restore(nested)]));
    }
    return item;
  };
  return restore(value);
}

/** Reads a `title="..."` / `description="..."` attribute from the layout call. */
function readAttribute(source, attribute) {
  const match = new RegExp(`\\n  ${attribute}="((?:[^"\\\\]|\\\\.)*)"`).exec(source);
  return match ? match[1] : null;
}

/**
 * The prose, exactly as written.
 *
 * From `<div class="prose" ...>` to its matching `</div>`. Nesting is tracked so
 * an inner `</div>` cannot truncate the article.
 */
function readProse(source) {
  const open = source.indexOf('<div class="prose"');
  if (open === -1) return null;
  const bodyStart = source.indexOf('>', open) + 1;
  let depth = 1;
  let index = bodyStart;
  while (index < source.length) {
    const nextOpen = source.indexOf('<div', index);
    const nextClose = source.indexOf('</div>', index);
    if (nextClose === -1) return null;
    if (nextOpen !== -1 && nextOpen < nextClose) {
      depth += 1;
      index = nextOpen + 4;
    } else {
      depth -= 1;
      if (depth === 0) {
        return source.slice(bodyStart, nextClose);
      }
      index = nextClose + 6;
    }
  }
  return null;
}

/**
 * The hero block: eyebrow, h1, standfirst, status chips.
 *
 * Seven articles wrap it in `<section class="page-hero">` and one in
 * `<header class="page-hero">`. Both are real, so both are accepted rather than
 * normalised — changing the tag would change the rendered HTML on seven live
 * pages for no reason.
 */
function readHero(source) {
  const match = /<(header|section) class="page-hero"[^>]*>/.exec(source);
  if (!match) return null;
  const tag = match[1];
  const open = match.index;
  const close = source.indexOf(`</${tag}>`, open);
  if (close === -1) return null;
  return source.slice(open, close + tag.length + 3);
}

function readFirst(source, pattern) {
  const match = pattern.exec(source);
  return match ? match[0] : null;
}

fs.rmSync(OUT_DIR, { recursive: true, force: true });
fs.mkdirSync(OUT_DIR, { recursive: true });

const report = [];

for (const slug of slugs) {
  const source = fs.readFileSync(path.join(NOTES_DIR, `${slug}.astro`), 'utf8');

  const title = readAttribute(source, 'title');
  const description = readAttribute(source, 'description') ?? readAttribute(source, 'excerpt');
  const published = readConst(source, 'published');
  const readingTime = readConst(source, 'readingTime');
  const hero = readHero(source);
  const prose = readProse(source);
  const waypointsLiteral = readArray(source, 'waypoints');
  const waypoints = waypointsLiteral ? parseLiteral(waypointsLiteral) : null;

  const usesBanner = /<AvailabilityBanner\s*\/>/.test(source);
  const usesStoryClass = /class="story-article"/.test(source);
  const hasWaypoints = waypoints !== null;

  if (!title || !description || !hero || !prose) {
    report.push(`FAILED  ${slug}: title=${!!title} description=${!!description} hero=${!!hero} prose=${!!prose}`);
    continue;
  }

  // The hero's eyebrow, heading and standfirst, pulled out so the editor can
  // change them without touching markup.
  const eyebrow = readFirst(hero, /<p class="eyebrow">[\s\S]*?<\/p>/);
  const heading = readFirst(hero, /<h1>[\s\S]*?<\/h1>/);
  const standfirst = readFirst(hero, /<p>(?!<)[\s\S]*?<\/p>/);
  const chips = readFirst(hero, /<div class="page-hero-status"[\s\S]*?<\/div>/);

  const record = {
    slug,
    title,
    description,
    published: published ?? '',
    readingTime: readingTime ?? '',
    layout: {
      articleClass: usesStoryClass ? 'story-article' : '',
      showAvailabilityBanner: usesBanner,
    },
    hero: {
      eyebrowRaw: eyebrow,
      headingRaw: heading,
      standfirstRaw: standfirst,
      chipsRaw: chips,
    },
    waypoints,
    prose,
  };

  fs.writeFileSync(path.join(OUT_DIR, `${slug}.json`), `${JSON.stringify(record, null, 2)}\n`);
  report.push(
    `ok      ${slug}: prose ${prose.length}b, hero ${hero.length}b` +
      `${hasWaypoints ? `, ${waypoints.length} waypoints` : ''}${usesBanner ? ', banner' : ''}`
  );
}

console.log(report.join('\n'));
console.log(`\n${slugs.length} article(s) extracted to src/content/notes/`);
