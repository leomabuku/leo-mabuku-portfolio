/** Shared contract for the build, Site Editor, assistant PRs and rendered previews. */
export function validateHomeHero(content: unknown): { ok: true } | { ok: false; issue: string } {
  if (!content || typeof content !== 'object' || Array.isArray(content)) return { ok: false, issue: 'The hero must be a single JSON object.' };
  // A blank headline or portrait leaves the home page broken, so both are
  // required, and the photo must be a local path rather than a random URL.
  const record = content as Record<string, unknown>;
  for (const key of ['eyebrow', 'headline', 'description', 'portrait', 'portraitAlt', 'highlightTitle', 'highlightBody', 'highlightHref', 'captionName', 'captionRole', 'toplineLeft', 'toplineRight']) {
    if (typeof record[key] !== 'string' || !String(record[key]).trim()) {
      return { ok: false, issue: `The hero needs a ${key}.` };
    }
  }

  // The home page renders the headline as `<h1>{first}<br/><em>{second}</em></h1>`,
  // split on a newline. Exactly two non-empty lines is the contract; anything
  // else silently renders as one run-on line, which is how a joined headline
  // reached production on 3 December.
  const headline = String(record.headline).trim();
  const lines = headline.split('\n');
  if (lines.length !== 2 || lines.some((line) => !line.trim())) {
    return {
      ok: false,
      issue:
        lines.length === 1
          ? 'The headline needs a line break between its two lines, or the page shows it as one run-on sentence. Press Enter between them.'
          : 'The headline takes exactly two lines. Remove the extra line breaks.',
    };
  }
  if (String(record.highlightBody).split('\n').length > 3) {
    return { ok: false, issue: 'The achievement badge takes at most three lines.' };
  }
  const portrait = String(record.portrait).trim();
  // `..` is excluded explicitly. The character class would otherwise allow
  // `/uploads/../secret.png`, which resolves outside the uploads folder.
  const hasTraversal = portrait.split('/').some((segment) => segment === '..' || segment === '.');
  if (hasTraversal || !/^\/(?:images|uploads)\/[\w./-]+\.(?:png|jpe?g|webp|avif|svg)$/i.test(portrait)) {
    return {
      ok: false,
      issue: 'The portrait must be a site path such as /images/portrait.webp or /uploads/<name>.jpg.',
    };
  }
  for (const key of ['primaryCtaLabel', 'primaryCtaHref', 'secondaryCtaLabel', 'secondaryCtaHref']) {
    if (typeof record[key] !== 'string' || !String(record[key]).trim()) {
      return { ok: false, issue: `The hero needs ${key}.` };
    }
  }

  for (const key of ['primaryCtaHref', 'secondaryCtaHref', 'highlightHref']) {
    const href = String(record[key]);
    if (!/^(?:\/(?!\/)[a-zA-Z0-9_./#?=&%-]*|#[a-zA-Z0-9_-]+|https:\/\/[^\s<>"']+)$/.test(href) || /[\\\x00-\x20]/.test(href)) return { ok: false, issue: `${key} must be a safe site path, anchor or HTTPS link.` };
  }
  return { ok: true };
}
