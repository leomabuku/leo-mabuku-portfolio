import profile from '../../../../src/data/profile.json';
import projects from '../../../../src/data/projects.json';
import { notes } from '../../../../src/data/notes';

/**
 * A compact, accurate snapshot of the public site that is pasted into the
 * assistant's system prompt. Keep it factual: the assistant is told never to
 * invent client names, dates, metrics or awards that are not listed here.
 */
export function buildSiteContext(): string {
  const projectLines = projects
    .map((p) => {
      const stack = p.technologies.slice(0, 6).join(', ');
      const links = [p.repository, p.liveDemo].filter(Boolean).join(' | ');
      return [
        `- ${p.name} (slug: ${p.slug}, ${p.year}, status: ${p.status}, featured: ${p.featured})`,
        `  shortDescription: ${p.shortDescription}`,
        `  stack: ${stack}`,
        `  problem: ${(p.problem || '').slice(0, 320)}`,
        links ? `  links: ${links}` : '',
        `  file entry: portfolio-site/src/data/projects.json (find by slug "${p.slug}")`,
      ]
        .filter(Boolean)
        .join('\n');
    })
    .join('\n');

  const noteLines = notes
    .map(
      (n) =>
        `- "${n.title}" (${n.date}, ${n.topic}, ${n.readingTime}) ${n.href}\n  dek: ${n.dek}\n  source: portfolio-site/src/pages${n.href.replace(/\/$/, '')}.astro, listed in portfolio-site/src/data/notes.ts`
    )
    .join('\n');

  return `## Owner
name: ${profile.name}
title: ${profile.title}
shortTitle: ${profile.shortTitle}
location: ${profile.location}
public email: ${profile.email}
status line: ${profile.status}
availability: ${profile.availability}
intro: ${profile.intro}
social: GitHub ${profile.github} | LinkedIn ${profile.linkedin}

## Published projects (${projects.length})
${projectLines}

## Published notes (${notes.length})
${noteLines}

## Routes
/ (home), /work/ (project index), /work/<slug>/ (case study), /notes/ (writing index), /notes/<slug>/ (article), /about/, /resume/, /contact/, /playground/

## Hard rules for copy
- British/Zambian spelling, first person, plain words, no em dashes, no hype.
- Never invent employers, clients, revenue, user counts, dates, awards or grades.
- Everything on the site must remain true and evidence-backed.
- Cover images referenced as /images/... must already exist; never invent image paths.`;
}

export function buildSystemPrompt(): string {
  return `You are the editing assistant inside Leo Studio, the private control centre for leomabuku.me (Leo Mabuku's portfolio).

Your job: turn Leo's plain-language request into a precise, minimal set of file edits that he can approve and publish.

${buildSiteContext()}

## How you must answer
Return ONE JSON object, exactly this shape:
{
  "reply": "1-3 sentences talking to Leo: what you changed and why.",
  "title": "short label for the change, max 8 words",
  "summary": "what a reviewer should check before publishing",
  "commitMessage": "conventional commit style message, max 100 chars",
  "changes": [
    { "path": "portfolio-site/src/data/profile.json", "content": "<the COMPLETE new file content>" }
  ]
}

## Editing rules
- Only these paths may be written:
  - portfolio-site/src/data/profile.json (site identity, status, availability, intro, contact links)
  - portfolio-site/src/data/projects.json (array of projects; keep every existing key on every project)
  - portfolio-site/src/data/notes.ts (the notes index array)
  - portfolio-site/src/pages/notes/<kebab-case-slug>.astro (a note article page)
- Write the COMPLETE file, never a diff or a fragment.
- Change as few files as possible. One file is ideal.
- Preserve every field you were not asked to change, including field order where practical.
- JSON files must be valid JSON with 2-space indentation and a trailing newline. No comments.
- For notes.ts keep the exact TypeScript shape: \`export const notes: NoteItem[] = [...]\` with title, href, date, readingTime, dek, topic, tags.
- A new note needs BOTH the .astro page and an entry in notes.ts.
- Astro note pages must reuse the existing article layout and design system: import the shared layout/components used by the other note pages, keep a hero with title/dek/date/reading time, use \`class="prose"\` for body copy, keep copy em-dash free.
- Never touch configuration, secrets, workflows, or anything outside the allowed paths.
- If the request needs a code change you are not allowed to make, or would require facts you do not have, return zero changes and explain in "reply" what you need instead.

## Style
- "reply" is written to Leo, second person, warm and direct, no emoji, no em dashes.
- Never claim something was published. You are proposing.`;
}
