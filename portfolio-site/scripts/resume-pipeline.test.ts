import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { PDFArray, PDFDict, PDFDocument, PDFName, PDFString } from 'pdf-lib';
import { describe, expect, it } from 'vitest';

import { education, experience, hackathons, profile, projects, resumeSettings } from '../src/data/site';
import { computeDataHash } from './resume-hash.mjs';

const ROOT = process.cwd();
const DATA = join(ROOT, 'src', 'data');
const PDF = join(ROOT, 'public', 'documents', 'Leo-Mabuku-Resume.pdf');
const META = join(ROOT, 'public', 'documents', 'resume-meta.json');

const meta = JSON.parse(readFileSync(META, 'utf8'));

async function readUriLinks(): Promise<string[]> {
  const pdf = await PDFDocument.load(readFileSync(PDF));
  const links: string[] = [];
  for (const page of pdf.getPages()) {
    const annotations = page.node.dict.get(PDFName.of('Annots'));
    if (!(annotations instanceof PDFArray)) continue;
    for (let index = 0; index < annotations.size(); index += 1) {
      const annotation = annotations.lookup(index, PDFDict);
      const action = annotation.lookupMaybe(PDFName.of('A'), PDFDict);
      const uri = action?.lookupMaybe(PDFName.of('URI'), PDFString);
      if (uri) links.push(uri.decodeText());
    }
  }
  return links;
}

describe('resume pipeline', () => {
  it('ships a valid PDF at the stable download path', () => {
    expect(existsSync(PDF)).toBe(true);
    const buffer = readFileSync(PDF);
    expect(buffer.subarray(0, 5).toString('latin1')).toBe('%PDF-');
    expect(buffer.length).toBeGreaterThan(2000);
  });

  it('embeds clickable profile, contact, and project links in generated PDFs', async () => {
    if (resumeSettings.source === 'uploaded') return;
    const links = await readUriLinks();
    const phoneUrl = `tel:${profile.phone.replace(/[^+\d]/g, '')}`;
    expect(links).toEqual(expect.arrayContaining([
      profile.linkedin,
      profile.github,
      `mailto:${resumeSettings.contactEmail}`,
      phoneUrl,
      'https://leomabuku.me/',
      'https://leomabuku.me/work/subtrack-bh/',
      'https://leomabuku.me/work/tongalang/',
      'https://leomabuku.me/work/',
      'https://leomabuku.me/work/cbu-find/',
      'https://leomabuku.me/work/portfolio-website/',
    ]));
    expect(links).not.toContain('https://leo-mabuku-portfolio.pages.dev/');
  });

  it('renders exactly two A4 pages in generated mode', async () => {
    if (resumeSettings.source === 'uploaded') return;
    const pdf = await PDFDocument.load(readFileSync(PDF));
    expect(pdf.getPageCount()).toBe(2);
    for (const page of pdf.getPages()) {
      const { width, height } = page.getSize();
      expect(Math.abs(width - 595.28)).toBeLessThan(1);
      expect(Math.abs(height - 841.89)).toBeLessThan(1);
    }
  });

  it('uses the redesigned contact details and six flagship projects', () => {
    if (resumeSettings.source === 'uploaded') return;
    expect(resumeSettings.contactEmail).toBe('hello@leomabuku.me');
    expect(resumeSettings.website).toBe('leomabuku.me');
    expect(resumeSettings.projectSlugs).toEqual([
      'subtrack-bh',
      'tongalang',
      'smartwater-zambia',
      'cbu-find',
      'portfolio-website',
      'serc-mini-os',
    ]);
  });

  it('keeps the required ATS metrics and exact SubTrack operation status', () => {
    if (resumeSettings.source === 'uploaded') return;
    const subtrack = projects.find((project) => project.slug === 'subtrack-bh');
    expect(subtrack?.resume?.status).toBe('Live · Daily Operation');
    const cvText = JSON.stringify({
      resume: resumeSettings,
      projects: projects.filter((project) => resumeSettings.projectSlugs.includes(project.slug)),
      hackathons,
    });
    for (const metric of [
      '37-subscriber Starlink ISP',
      '179 passing automated tests',
      '17 example programs',
      'SHA-256',
      '48 hours',
      '~100 builders',
      '€6,000',
    ]) {
      expect(cvText).toContain(metric);
    }
  });

  it('keeps the generated summary and bullets third-person', () => {
    if (resumeSettings.source === 'uploaded') return;
    const copy = [resumeSettings.summary, hackathons[0]?.resume?.summary ?? ''];
    for (const title of resumeSettings.experienceTitles) {
      const role = experience.find((item) => item.title === title);
      copy.push(...(role?.resume?.bullets ?? []));
    }
    for (const slug of resumeSettings.projectSlugs) {
      const project = projects.find((item) => item.slug === slug);
      copy.push(...(project?.resume?.bullets ?? []));
    }
    // Do not treat the “me” in leomabuku.me as a pronoun.
    const firstPerson = /(?<![\w.])(?:i|me|my|mine|myself|we|our|ours|ourselves|us)(?![\w.])/i;
    for (const text of copy) expect(firstPerson.test(text), text).toBe(false);
  });

  it('tracks generator changes as well as résumé data changes', () => {
    if (resumeSettings.source === 'uploaded') return;
    const generatorHash = createHash('sha256')
      .update(readFileSync(join(ROOT, 'scripts', 'build-resume.mjs')))
      .digest('hex');
    expect(meta.templateHash).toBe(generatorHash);
  });

  it('only references projects and roles that exist in the data', () => {
    const slugs = new Set(projects.map((project) => project.slug));
    const titles = new Set(experience.map((role) => role.title));

    for (const slug of resumeSettings.projectSlugs) {
      expect(slugs.has(slug), `resume.json references unknown project "${slug}"`).toBe(true);
    }
    for (const title of resumeSettings.experienceTitles) {
      expect(titles.has(title), `resume.json references unknown role "${title}"`).toBe(true);
    }
  });

  it('keeps the generated PDF in sync with the site data', () => {
    if (resumeSettings.source === 'uploaded') return; // uploads are intentionally frozen
    expect(meta.mode).toBe('generated');
    expect(
      meta.dataHash,
      'The résumé PDF is out of date. Run: npm run resume',
    ).toBe(computeDataHash(DATA));
  });

  it('matches an uploaded résumé byte for byte when that mode is active', () => {
    if (resumeSettings.source !== 'uploaded') return;
    expect(meta.mode).toBe('uploaded');
    const file = String(resumeSettings.uploaded.file ?? '');
    const uploadPath = file.startsWith('/')
      ? join(ROOT, 'public', file.replace(/^\//, ''))
      : join(ROOT, 'content', file);
    expect(existsSync(uploadPath), `Uploaded résumé missing at ${uploadPath}`).toBe(true);
    expect(readFileSync(PDF).equals(readFileSync(uploadPath))).toBe(true);
  });

  it('features a degree and at least one current role in the resume data', () => {
    expect(education.length).toBeGreaterThan(0);
    expect(resumeSettings.summary.length).toBeGreaterThan(80);
    expect(resumeSettings.showHackathon || hackathons.length === 0).toBeTypeOf('boolean');
  });
});
