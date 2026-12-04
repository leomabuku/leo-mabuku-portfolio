import type { StudioEnv } from '../_lib/session';
import { jsonResponse, verifyAnySession } from '../_lib/session';
import projects from '../../../../src/data/projects.json';
import profile from '../../../../src/data/profile.json';
import hero from '../../../../src/data/hero.json';
import experience from '../../../../src/data/experience.json';
import education from '../../../../src/data/education.json';
import certifications from '../../../../src/data/certifications.json';
import skillGroups from '../../../../src/data/skillGroups.json';
import hackathons from '../../../../src/data/hackathons.json';
import { notes } from '../../../../src/data/notes';
import { articles } from '../../../../src/data/notes-content';
import { heroToFields } from '../../../../src/lib/article-hero';

/**
 * GET /api/studio/site/manifest
 * The editor's map of the site: every editable section, the file behind it, and
 * the real records inside that file. Generated from the data itself so the editor
 * can never show a section that does not exist, or miss one that does.
 */

export type SectionKind = 'object' | 'list';

export interface SectionField {
  key: string;
  type: 'string' | 'text' | 'list';
  required: boolean;
}

export interface Section {
  id: string;
  label: string;
  file: string;
  kind: SectionKind;
  /** Pages on the public site that render this section. */
  pages: string[];
  description: string;
  fields: SectionField[];
  records: Array<{ id: string; title: string; subtitle?: string; fields: Record<string, unknown> }>;
}

type Json = Record<string, unknown>;

function inferFields(items: Json[]): SectionField[] {
  const seen = new Map<string, SectionField>();
  for (const item of items) {
    for (const [key, value] of Object.entries(item)) {
      if (seen.has(key)) continue;
      const type: SectionField['type'] = Array.isArray(value)
        ? 'list'
        : typeof value === 'string' && value.length > 90
          ? 'text'
          : 'string';
      seen.set(key, {
        key,
        type,
        required: typeof value === 'string' ? value.trim().length > 0 : value != null,
      });
    }
  }
  return [...seen.values()];
}

function recordTitle(item: Json, ...candidates: string[]): string {
  for (const key of candidates) {
    const value = item[key];
    if (typeof value === 'string' && value.trim()) return value;
  }
  return String(item.slug ?? item.id ?? 'Untitled');
}

function listSection(
  id: string,
  label: string,
  file: string,
  pages: string[],
  description: string,
  items: Json[],
  titleKeys: string[],
  subtitleKeys: string[] = []
): Section {
  return {
    id,
    label,
    file,
    kind: 'list',
    pages,
    description,
    fields: inferFields(items as Json[]),
    records: items.map((item, index) => ({
      id: String(item.slug ?? item.title ?? item.name ?? item.qualification ?? index),
      title: recordTitle(item, ...titleKeys),
      subtitle: subtitleKeys.map((key) => item[key]).filter((v): v is string => typeof v === 'string' && !!v).join(' · '),
      fields: item,
    })),
  };
}

export const onRequestGet: PagesFunction<StudioEnv> = async ({ request, env }) => {
  if (!await verifyAnySession(request, env)) return jsonResponse({ ok: false, error: 'unauthorized' }, 401);
  const projectItems = projects as unknown as Json[];

  const sections: Section[] = [
    {
      id: 'profile',
      label: 'Profile & contact',
      file: 'portfolio-site/src/data/profile.json',
      kind: 'object',
      pages: ['/', '/about/', '/contact/', '/resume/'],
      description: 'Name, title, intro, status line, availability and contact links. Shown in the header, footer and hero.',
      fields: inferFields([profile as unknown as Json]),
      records: [
        {
          id: 'profile',
          title: 'Site identity',
          subtitle: `${(profile as unknown as Json).name} · ${(profile as unknown as Json).title}`,
          fields: profile as unknown as Json,
        },
      ],
    },
    {
      id: 'hero',
      label: 'Hero (home page)',
      file: 'portfolio-site/src/data/hero.json',
      kind: 'object',
      pages: ['/'],
      description:
        'The first thing a visitor sees: eyebrow, two-line headline, description, portrait image, both buttons and the achievement badge. Put a new image in public/images and use its path here.',
      fields: inferFields([hero as unknown as Json]),
      records: [
        {
          id: 'hero',
          title: 'Home hero',
          subtitle: `${(hero as unknown as Json).highlightTitle} · ${(hero as unknown as Json).portrait}`,
          fields: hero as unknown as Json,
        },
      ],
    },
    listSection(
      'experience',
      'Experience',
      'portfolio-site/src/data/experience.json',
      ['/', '/about/', '/resume/'],
      'Roles and organisations, newest first.',
      experience as unknown as Json[],
      ['title'],
      ['organisation', 'period']
    ),
    listSection(
      'education',
      'Education',
      'portfolio-site/src/data/education.json',
      ['/about/', '/resume/'],
      'Qualifications and institutions.',
      education as unknown as Json[],
      ['qualification'],
      ['institution', 'period']
    ),
    listSection(
      'certifications',
      'Certifications',
      'portfolio-site/src/data/certifications.json',
      ['/about/', '/resume/'],
      'Training and certificates.',
      certifications as unknown as Json[],
      ['name'],
      ['issuer', 'period']
    ),
    listSection(
      'skills',
      'Skill groups',
      'portfolio-site/src/data/skillGroups.json',
      ['/', '/about/', '/resume/'],
      'Grouped skills shown on the home page and résumé.',
      skillGroups as unknown as Json[],
      ['title']
    ),
    listSection(
      'hackathons',
      'Hackathons & awards',
      'portfolio-site/src/data/hackathons.json',
      ['/', '/about/'],
      'Recognition records. Keep wording factual and certificate-backed.',
      hackathons as unknown as Json[],
      ['name'],
      ['period', 'result']
    ),
    listSection(
      'projects',
      'Projects',
      'portfolio-site/src/data/projects.json',
      ['/', '/work/', '/work/<slug>/'],
      'Case studies. Each record renders at /work/<slug>/.',
      projectItems,
      ['name'],
      ['year', 'status']
    ),
    listSection(
      'notes',
      'Notes index',
      'portfolio-site/src/data/notes.ts',
      ['/notes/'],
      'The writing index. It is generated from the articles below, so edit the article rather than this list.',
      notes as unknown as Json[],
      ['title'],
      ['date', 'topic']
    ),
    /*
     * Articles are files, not a single JSON section, so they cannot go through
     * `listSection` — each one is published into its own file at its own path.
     * They are listed here anyway, because the Studio's job is to show Leo
     * everything the site contains, and "the articles are somewhere else" is how
     * a writer ends up with no way to open their own work.
     */
    {
      id: 'articles',
      label: 'Articles',
      file: 'portfolio-site/src/content/notes/<slug>.json',
      kind: 'list',
      pages: ['/notes/<slug>/'],
      description:
        'The writing itself: one file per article. Editing one changes only that article, and every publish can be undone from History.',
      /*
       * The article form is drawn by `studio-article-fields.ts`, which lays it out
       * in groups. This list still describes the record — it is what the section
       * advertises — but the editor does not use it to choose controls for
       * articles: a form where the headline sits in the same column as the
       * reading time is the wrong form.
       */
      fields: [
        { key: 'title', type: 'string', required: true },
        { key: 'description', type: 'text', required: true },
        { key: 'published', type: 'string', required: true },
        { key: 'readingTime', type: 'string', required: true },
        { key: 'topic', type: 'string', required: true },
        { key: 'tags', type: 'list', required: false },
        { key: 'order', type: 'number', required: false },
        { key: 'archived', type: 'string', required: false },
        // Only drawn for an article that is still an unpublished draft.
        { key: 'draft', type: 'string', required: false },
        { key: 'heroHeading', type: 'text', required: true },
        { key: 'heroStandfirst', type: 'text', required: false },
        { key: 'heroChips', type: 'list', required: false },
        { key: 'layout', type: 'hidden', required: true },
        { key: 'hero', type: 'hidden', required: true },
        { key: 'waypoints', type: 'hidden', required: false },
        { key: 'prose', type: 'text', required: true },
        /*
         * SEO overrides. Blank means "use the article's own title and
         * description", which is what every article does today.
         */
        { key: 'seoTitle', type: 'string', required: false },
        { key: 'seoDescription', type: 'text', required: false },
        { key: 'seoImage', type: 'string', required: false },
      ],
      records: articles.map((article) => ({
        id: article.slug,
        // The file this article is published into. The editor writes here, so a
        // save changes one article and nothing else.
        path: `portfolio-site/src/content/notes/${article.slug}.json`,
        title: article.title.replace(/\s\|\sLeo Mabuku$/, ''),
        subtitle: `${article.published} · ${article.readingTime} · ${article.topic}${
          article.draft ? ' · draft, not on the site' : article.archived ? ' · archived' : ''
        }`,
        fields: {
          title: article.title,
          description: article.description,
          published: article.published,
          readingTime: article.readingTime,
          topic: article.topic,
          tags: article.tags,
          // A number, not text: the record stores a number, and a string here
          // meant publishing an unchanged article failed validation with
          // "the reading order must be a number".
          order: article.order,
          archived: Boolean(article.archived),
          draft: Boolean(article.draft),
          /*
           * The hero and the layout are part of the record, and publishing sends
           * the record back. They are not drawn as form controls — the hero is a
           * carefully written block and the layout is a per-article decision —
           * but they must travel with the record or a publish would erase them.
           */
          layout: article.layout,
          hero: article.hero,
          waypoints: article.waypoints,
          prose: article.prose,
          /*
           * The hero, as the writer typed it.
           *
           * The stored hero is markup; the form is text. These three fields are
           * the markup read back into what a person would write, and the editor
           * turns them into markup again on publish. Doing it here means there is
           * one reading of a hero, in `src/lib/article-hero.ts`, used by the form
           * as well as by the article pages.
           */
          ...(() => {
            const heroFields = heroToFields(article.hero);
            // The form's names, not the helper's: the prefixed keys are what the
            // editor reads, and a near-miss here shows a blank headline for an
            // article that has one.
            return {
              heroHeading: heroFields.heading,
              heroStandfirst: heroFields.standfirst,
              heroChips: heroFields.chips,
            };
          })(),
          // The listing headline and summary are derived in `src/data/notes.ts`
          // from the article's own copy, so they are not offered as separate
          // boxes: two places to retitle one piece is a way to have them disagree.
          seoTitle: article.seo?.title ?? '',
          seoDescription: article.seo?.description ?? '',
          seoImage: article.seo?.image ?? '',
        },
      })),
    },
  ];

  return new Response(
    JSON.stringify({
      ok: true,
      generatedAt: new Date().toISOString(),
      sections,
      pages: [
        { path: '/', label: 'Home', sections: ['hero', 'profile', 'skills', 'projects', 'hackathons', 'experience'] },
        { path: '/work/', label: 'Work index', sections: ['projects'] },
        { path: '/work/<slug>/', label: 'Project case study', sections: ['projects'] },
        { path: '/notes/', label: 'Notes index', sections: ['notes'] },
        { path: '/notes/<slug>/', label: 'Article', sections: ['articles'] },
        { path: '/about/', label: 'About', sections: ['profile', 'experience', 'education', 'certifications', 'skills', 'hackathons'] },
        { path: '/resume/', label: 'Résumé', sections: ['profile', 'experience', 'education', 'certifications', 'skills'] },
        { path: '/contact/', label: 'Contact', sections: ['profile'] },
        { path: '/experience/leo-m-suppliers/', label: 'Leo M. Suppliers story', sections: [] },
      ],
    }),
    { headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' } }
  );
};
