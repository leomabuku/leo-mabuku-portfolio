#!/usr/bin/env node
/**
 * Builds public/documents/Leo-Mabuku-Resume.pdf from src/data/*.json.
 *
 *   node scripts/build-resume.mjs
 *
 * Two modes, controlled by "source" in src/data/resume.json:
 *   • "generated" — renders the two-page ATS PDF from the same data the website uses.
 *   • "uploaded"  — ships content/resume-uploaded.pdf untouched, so a résumé you
 *                   uploaded yourself is never overwritten by a build.
 *
 * The live file is always public/documents/Leo-Mabuku-Resume.pdf, so every link
 * that has ever been shared keeps working whichever mode is active.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';
import { computeDataHash } from './resume-hash.mjs';

const GENERATOR = fileURLToPath(import.meta.url);
const ROOT = path.resolve(path.dirname(GENERATOR), '..');
const DATA = path.join(ROOT, 'src', 'data');
const OUT_DIR = path.join(ROOT, 'public', 'documents');
const OUT = path.join(OUT_DIR, 'Leo-Mabuku-Resume.pdf');
const UPLOAD_DIR = path.join(ROOT, 'content');
const require = createRequire(import.meta.url);
const MM = 72 / 25.4;
const PAGE_CONTENT_HEIGHT_MM = 297 - 12 - 13;

/** The uploaded résumé can live at content/<file> or anywhere under public/ (CMS uploads). */
function resolveUpload(file) {
  if (!file) return path.join(UPLOAD_DIR, 'resume-uploaded.pdf');
  if (file.startsWith('/')) return path.join(ROOT, 'public', file.replace(/^\//, ''));
  return path.join(UPLOAD_DIR, file);
}

const read = (name) => JSON.parse(fs.readFileSync(path.join(DATA, `${name}.json`), 'utf8'));

const profile = read('profile');
const experience = read('experience');
const education = read('education');
const certifications = read('certifications');
const skillGroups = read('skillGroups');
const hackathons = read('hackathons');
const projects = read('projects');
const resume = read('resume');

/** The résumé prints its own address, which does not have to match the one the site shows. */
const contactEmail = resume.contactEmail;
const phone = String(profile.phone ?? '').trim();
const phoneUrl = phone ? `tel:${phone.replace(/[^+\d]/g, '')}` : null;
if (!contactEmail) {
  console.error(
    '\n✖ resume.json has no "contactEmail".\n' +
      '  That is the address printed on the generated résumé PDF.\n',
  );
  process.exit(1);
}

const pick = (list, keys) =>
  keys.map((key) => list.find((item) => item.slug === key || item.title === key)).filter(Boolean);

/* ------------------------------------------------------------------ uploaded */

function useUploaded() {
  const upload = resolveUpload(resume.uploaded?.file);
  if (!fs.existsSync(upload)) {
    console.error(
      `\n✖ resume.json says source="uploaded", but ${path.relative(ROOT, upload)} does not exist.\n` +
        '  Add the file, or run: npm run resume:revert\n',
    );
    process.exit(1);
  }
  fs.mkdirSync(OUT_DIR, { recursive: true });
  fs.copyFileSync(upload, OUT);
  const meta = {
    mode: 'uploaded',
    label: resume.uploaded?.label ?? 'Uploaded résumé',
    uploadedOn: resume.uploaded?.uploadedOn ?? null,
    file: resume.uploaded?.file ?? null,
    fileHash: sha256(fs.readFileSync(upload)),
    builtAt: new Date().toISOString(),
  };
  writeMeta(meta);
  console.log(`✔ Résumé: uploaded file copied → ${path.relative(ROOT, OUT)}`);
}

function sha256(buffer) {
  return crypto.createHash('sha256').update(buffer).digest('hex');
}

/** Rebuild when the layout/link generator changes, not only when JSON changes. */
const templateHash = () => sha256(fs.readFileSync(GENERATOR));

/** Hash of everything the generated PDF is built from — used by the drift test. */
const dataHash = () => computeDataHash(DATA);

function writeMeta(meta) {
  fs.writeFileSync(
    path.join(OUT_DIR, 'resume-meta.json'),
    `${JSON.stringify(meta, null, 2)}\n`,
  );
}

/* ------------------------------------------------------------------ HTML */

const escapeHtml = (value) =>
  String(value ?? '').replace(/[&<>"']/g, (character) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;',
  })[character]);

const displayUrl = (value) =>
  String(value ?? '')
    .replace(/^https?:\/\/(?:www\.)?/, '')
    .replace(/\/$/, '');

const link = (label, href, className = '') =>
  `<a class="${className}" href="${escapeHtml(href)}">${escapeHtml(label)}</a>`;

const bullets = (items, className = '') =>
  `<ul class="bullets ${className}">${items.map((item) => `<li>${escapeHtml(item)}</li>`).join('')}</ul>`;

const section = (title, body, className = '') =>
  `<section class="section ${className}"><h2 class="section-heading">${escapeHtml(title)}</h2>${body}</section>`;

const formatPhone = (value) => {
  const match = String(value).match(/^(\+\d{3})(\d{3})(\d{3})(\d{3})$/);
  return match ? match.slice(1).join(' ') : value;
};

const projectLink = (project) => {
  const cvUrl = project.resume?.url;
  if (cvUrl) {
    const href = /^https?:\/\//.test(cvUrl)
      ? cvUrl
      : `https://${cvUrl.replace(/^\/+|\/+$/g, '')}/`;
    return { label: displayUrl(cvUrl), href };
  }
  // Do not turn a staging/workers.dev demo into a CV link. A project without
  // an explicit portfolio URL remains a plain-text entry, like SERC Mini-OS.
  if (project.liveDemo && /^https:\/\/(?:www\.)?leomabuku\.me\//.test(project.liveDemo)) {
    return { label: displayUrl(project.liveDemo), href: project.liveDemo };
  }
  return null;
};

// Domains such as leomabuku.me are not first-person pronouns.
const firstPerson = /(?<![\w.])(?:i|me|my|mine|myself|we|our|ours|ourselves|us)(?![\w.])/i;

function assertAtsCopy(copy, label) {
  for (const text of copy.filter(Boolean)) {
    if (firstPerson.test(String(text))) {
      throw new Error(`Generated résumé ${label} contains a first-person pronoun: ${text}`);
    }
  }
}

function experienceHtml() {
  const roles = pick(experience, resume.experienceTitles);
  if (roles.length !== resume.experienceTitles.length) {
    throw new Error('resume.json contains an experience title that does not exist');
  }
  const copy = [];
  const entries = roles.map((role) => {
    const cv = role.resume ?? {};
    const title = cv.title ?? role.title;
    const location = cv.location ?? role.location;
    const items = cv.bullets ?? role.bullets ?? [];
    copy.push(title, ...items);
    return `<article class="entry experience-entry">
      <div class="entry-header"><div class="entry-main"><strong>${escapeHtml(title)} <span class="separator">|</span> ${escapeHtml(role.organisation)}</strong></div><div class="entry-meta">${escapeHtml(`${role.period} · ${location}`)}</div></div>
      ${bullets(items)}
    </article>`;
  });
  assertAtsCopy(copy, 'experience copy');
  return entries.join('');
}

function skillsHtml() {
  // Four CV-specific groups are intentional: the fifth public practice group
  // remains available on the website without adding a fifth PDF line.
  const cvGroups = skillGroups.filter((group) => group.resume);
  const groups = (cvGroups.length ? cvGroups : skillGroups).slice(0, 4);
  return groups.map((group) => {
    const cv = group.resume ?? group;
    return `<p class="skill-line"><strong>${escapeHtml(cv.title)}:</strong> ${escapeHtml(cv.items.join(', '))}</p>`;
  }).join('');
}

function awardsHtml() {
  const hackathon = hackathons[0];
  if (!resume.showHackathon || !hackathon) return '';
  const cv = hackathon.resume ?? {};
  const title = cv.title ?? `${hackathon.resultShort} Winning Team — ${hackathon.name} ${hackathon.edition}`;
  const summary = cv.summary ?? hackathon.awardSummary;
  assertAtsCopy([summary], 'awards copy');
  return `<article class="entry award">
    <div class="entry-header award-header"><div class="entry-main"><strong>${escapeHtml(title)}</strong></div><div class="entry-meta">${escapeHtml(`${hackathon.period} · ${hackathon.location}`)}</div></div>
    <p class="award-summary">${escapeHtml(summary)}</p>
  </article>`;
}

function educationHtml() {
  const degree = education[0];
  if (!degree) return '';
  return `<article class="entry education-entry"><div class="entry-header"><div class="entry-main"><strong>${escapeHtml(degree.qualification)} <span class="separator">|</span> ${escapeHtml(degree.institution)}</strong></div><div class="entry-meta">${escapeHtml(`${degree.period} · ${degree.location}`)}</div></div></article>`;
}

function projectsHtml() {
  const selected = pick(projects, resume.projectSlugs);
  if (selected.length !== resume.projectSlugs.length) {
    throw new Error('resume.json contains a project slug that does not exist');
  }
  const copy = [];
  const entries = selected.map((project) => {
    const cv = project.resume ?? {};
    const title = cv.title ?? project.name;
    const status = cv.status ?? [project.status, project.year].filter(Boolean).join(' · ');
    const technologies = cv.technologies ?? project.technologies;
    const items = cv.bullets ?? [project.shortDescription, ...(project.contributions ?? [])].slice(0, 2);
    const projectUrl = projectLink(project);
    copy.push(title, status, ...items);
    return `<article class="entry project-entry">
      <div class="entry-header project-header"><div class="entry-main project-title"><strong>${escapeHtml(title)}</strong>${projectUrl ? ` <span class="separator">·</span> ${link(projectUrl.label, projectUrl.href, 'project-link')}` : ''}</div><div class="entry-meta">${escapeHtml(status)}</div></div>
      <div class="project-tech">${escapeHtml(technologies.join(', '))}</div>
      ${bullets(items)}
    </article>`;
  });
  assertAtsCopy(copy, 'project copy');
  return entries.join('');
}

function certificationsHtml() {
  if (!resume.showCertifications) return '';
  const groups = new Map();
  for (const certification of certifications) {
    const cv = certification.resume;
    const group = cv?.group ?? 'technical';
    if (!groups.has(group)) groups.set(group, []);
    const labels = cv?.labels ?? [certification.name];
    let period = cv ? cv.period : certification.period;
    if (!cv && ['Training', 'Workshop', 'Workshops', 'Business courses'].includes(period)) period = null;
    const periodText = period ? ` (${period})` : '';
    groups.get(group).push(`${labels.join(' · ')}${periodText}`);
  }
  const groupLabels = {
    technical: 'Technical & Data',
    professional: 'Professional & Business',
  };
  const items = [...groups.entries()].map(([group, entries]) =>
    `<li><strong>${escapeHtml(groupLabels[group] ?? group)}:</strong> ${escapeHtml(entries.join(' · '))}</li>`,
  );
  return `<ul class="bullets certification-list">${items.join('')}</ul>`;
}

function fontFace(weight, file) {
  const fontPath = path.join(path.dirname(require.resolve('@fontsource/inter/package.json')), 'files', file);
  const data = fs.readFileSync(fontPath).toString('base64');
  return `@font-face{font-family:Inter;src:url(data:font/woff2;base64,${data}) format('woff2');font-style:normal;font-weight:${weight};font-display:block;}`;
}

function resumeHtml() {
  const website = resume.website || 'leomabuku.me';
  const websiteHref = `https://${website.replace(/^https?:\/\//, '').replace(/\/$/, '')}/`;
  const githubLabel = displayUrl(profile.github);
  const linkedinLabel = displayUrl(profile.linkedin);
  const contactLineOne = [
    phone ? link(formatPhone(phone), phoneUrl, 'contact-link') : null,
    link(contactEmail, `mailto:${contactEmail}`, 'contact-link'),
    link(website, websiteHref, 'contact-link'),
  ].filter(Boolean).join('<span class="contact-separator"> | </span>');
  const contactLineTwo = [
    link(githubLabel, profile.github, 'contact-link'),
    link(linkedinLabel, profile.linkedin, 'contact-link'),
  ].filter(Boolean).join('<span class="contact-separator"> | </span>');
  const headline = resume.headline ?? profile.shortTitle;
  const location = resume.location ?? profile.location;
  assertAtsCopy([resume.summary], 'summary copy');

  const pageOne = `<section class="page page-one">
    <header class="resume-header">
      <div class="identity-row"><h1 class="name">${escapeHtml(profile.name)}</h1><div class="location">${escapeHtml(location)}</div></div>
      <div class="role">${escapeHtml(headline)}</div>
      <div class="contact-bar"><div>${contactLineOne}</div><div>${contactLineTwo}</div></div>
      <div class="header-rule"></div>
    </header>
    ${section('SUMMARY', `<p class="summary">${escapeHtml(resume.summary)}</p>`, 'summary-section')}
    ${section('TECHNICAL SKILLS', skillsHtml(), 'skills-section')}
    ${section('EXPERIENCE', experienceHtml(), 'experience-section')}
    ${section('AWARDS & RECOGNITION', awardsHtml(), 'awards-section')}
  </section>`;

  const pageTwo = `<section class="page page-two">
    ${section('EDUCATION', educationHtml(), 'education-section')}
    ${section('SELECTED PROJECTS', projectsHtml(), 'projects-section')}
    ${section('CERTIFICATIONS & TRAINING', certificationsHtml(), 'certifications-section')}
  </section>`;

  return `<!doctype html><html lang="en-ZM"><head><meta charset="utf-8"><title>${escapeHtml(profile.name)} — Software Engineer CV</title><style>
    ${fontFace(400, 'inter-latin-400-normal.woff2')}
    ${fontFace(600, 'inter-latin-600-normal.woff2')}
    ${fontFace(700, 'inter-latin-700-normal.woff2')}
    @page { size: A4 portrait; margin: 12mm 14mm 13mm 14mm; }
    * { box-sizing: border-box; }
    html, body { margin: 0; padding: 0; background: #fff; }
    body { color: #1f2937; font-family: Inter, 'Inter Display', Arial, sans-serif; font-size: 10pt; line-height: 1.35; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
    .page { position: relative; height: ${PAGE_CONTENT_HEIGHT_MM}mm; }
    .page-one { break-after: page; page-break-after: always; }
    .page-two { break-after: auto; page-break-after: auto; }
    .resume-header { color: #0f2942; }
    .identity-row { display: flex; align-items: center; justify-content: space-between; gap: 12pt; }
    .name { margin: 0; color: #0f2942; font-size: 25pt; font-weight: 700; line-height: 1.17; letter-spacing: -0.35pt; }
    .location { flex: 0 0 auto; color: #4b5563; font-size: 10pt; line-height: 1.2; text-align: right; }
    .role { margin: 0; color: #1d4e89; font-size: 9.8pt; font-weight: 700; line-height: 1.2; letter-spacing: 0.35pt; text-transform: uppercase; }
    .contact-bar { margin-top: 5pt; color: #1d4e89; font-size: 10pt; line-height: 1.425; }
    .contact-link, .project-link { color: #1d4e89; text-decoration: none; }
    .contact-separator { color: #cbd5e1; }
    .header-rule { height: 2.5px; margin-top: 8pt; background: #0f2942; }
    .section { margin-top: 10pt; }
    .page-two > .section:first-child { margin-top: 0; }
    .section-heading { margin: 0; padding-bottom: 3pt; border-bottom: 1.25px solid #cbd5e1; color: #0f2942; font-size: 10.5pt; font-weight: 700; line-height: 1.2; letter-spacing: 0.15pt; break-after: avoid; page-break-after: avoid; }
    .section > :not(.section-heading) { margin-top: 5pt; }
    .summary { margin: 0; line-height: 1.425; }
    .skill-line { margin: 0 0 3.75pt; line-height: 1.35; break-inside: avoid; page-break-inside: avoid; }
    .skill-line:last-child { margin-bottom: 0; }
    .skill-line strong { color: #0f2942; font-weight: 700; }
    .entry { break-inside: avoid; page-break-inside: avoid; }
    .entry + .entry { margin-top: 7pt; }
    .entry-header { display: flex; align-items: baseline; justify-content: space-between; gap: 12pt; line-height: 1.425; break-inside: avoid; page-break-inside: avoid; }
    .entry-main { min-width: 0; flex: 1 1 auto; color: #0f2942; font-size: 10pt; font-weight: 700; }
    .entry-meta { flex: 0 0 auto; color: #4b5563; font-size: 10pt; font-weight: 400; text-align: right; white-space: nowrap; }
    .separator { color: #4b5563; font-weight: 400; }
    .bullets { margin: 0; padding-left: 14pt; color: #1f2937; font-size: 10pt; line-height: 1.35; list-style: disc; }
    .bullets li { margin: 0 0 1.5pt; padding-left: 0; break-inside: avoid; page-break-inside: avoid; }
    .bullets li:last-child { margin-bottom: 0; }
    .project + .project, .project-entry + .project-entry { margin-top: 7pt; }
    .project-title { font-weight: 400; }
    .project-title strong { color: #0f2942; font-weight: 700; }
    .project-tech { margin-top: 0; color: #1d4e89; font-size: 10pt; font-weight: 700; line-height: 1.425; }
    .project-entry .bullets { margin-top: 0; }
    .award { margin-top: 6pt; padding: 6pt 8pt 5pt 10pt; border-left: 3.5px solid #1d4e89; background: #f4f7fb; }
    .award-header .entry-main { color: #0f2942; }
    .award-summary { margin: 1.5pt 0 0; color: #1f2937; font-size: 10pt; line-height: 1.35; }
    .certification-list li { margin-bottom: 2.25pt; }
    .certification-list li:last-child { margin-bottom: 0; }
    .certification-list strong { color: #0f2942; font-weight: 700; }
  </style></head><body>${pageOne}${pageTwo}</body></html>`;
}

/* ------------------------------------------------------------------ browser */

async function launchBrowser() {
  const puppeteer = require('puppeteer-core');
  const chromiumModule = require('@sparticuz/chromium');
  const Chromium = chromiumModule.default;
  Chromium.setGraphicsMode = false;

  // The package carries its own browser so npm run resume also works on a
  // clean CI runner. On non-Amazon Linux, unpack its NSS libraries explicitly;
  // Chromium's executablePath only does that automatically on Amazon Linux.
  const binDir = path.resolve(path.dirname(require.resolve('@sparticuz/chromium')), '..', 'bin');
  const libraryDir = path.join(os.tmpdir(), 'al2023', 'lib');
  if (!fs.existsSync(libraryDir)) {
    await chromiumModule.inflate(path.join(binDir, 'al2023.tar.br'));
  }
  process.env.LD_LIBRARY_PATH = [libraryDir, process.env.LD_LIBRARY_PATH].filter(Boolean).join(path.delimiter);

  const launch = (executablePath, args) => puppeteer.launch({
    args,
    defaultViewport: null,
    executablePath,
    headless: true,
  });

  const explicit = process.env.RESUME_CHROMIUM_PATH || process.env.PUPPETEER_EXECUTABLE_PATH;
  const candidates = [
    explicit,
    await Chromium.executablePath(),
    '/usr/bin/google-chrome',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
  ].filter((candidate, index, list) => candidate && list.indexOf(candidate) === index);
  let lastError;
  for (const executablePath of candidates) {
    if (!fs.existsSync(executablePath)) continue;
    try {
      return await launch(executablePath, explicit ? ['--no-sandbox', '--disable-dev-shm-usage'] : Chromium.args);
    } catch (error) {
      lastError = error;
    }
  }
  throw new Error(`Unable to launch a PDF renderer: ${lastError?.message ?? 'no Chromium executable found'}`);
}

async function renderHtml(html) {
  const browser = await launchBrowser();
  try {
    const page = await browser.newPage();
    await page.setContent(html, { waitUntil: 'load' });
    await page.evaluate(() => document.fonts.ready);
    const buffer = await page.pdf({
      preferCSSPageSize: true,
      printBackground: true,
      displayHeaderFooter: false,
    });
    return Buffer.from(buffer);
  } finally {
    await browser.close();
  }
}

/* ------------------------------------------------------------------ PDF */

async function addRunningFooters(buffer) {
  const pdf = await PDFDocument.load(buffer);
  const pages = pdf.getPages();
  if (pages.length !== 2) {
    throw new Error(`Generated résumé must contain exactly two A4 pages; Chromium produced ${pages.length}`);
  }
  const footerFont = await pdf.embedFont(StandardFonts.Helvetica);
  const footerSize = 9;
  const footerColor = rgb(0x4b / 255, 0x56 / 255, 0x63 / 255);
  const margin = 14 * MM;
  for (let index = 1; index < pages.length; index += 1) {
    const page = pages[index];
    const { width } = page.getSize();
    const left = `${profile.name} — Software Engineer`;
    const right = `Page ${index + 1} of ${pages.length}`;
    page.drawText(left, { x: margin, y: 12, size: footerSize, font: footerFont, color: footerColor });
    page.drawText(right, {
      x: width - margin - footerFont.widthOfTextAtSize(right, footerSize),
      y: 12,
      size: footerSize,
      font: footerFont,
      color: footerColor,
    });
  }
  pdf.setTitle(`${profile.name} — Software Engineer CV`);
  pdf.setAuthor(profile.name);
  pdf.setSubject(resume.headline ?? profile.shortTitle);
  pdf.setKeywords(['software engineer', 'computer science', 'Zambia', 'Android', 'IoT', 'ATS']);
  pdf.setCreator('Leo Mabuku portfolio résumé generator');
  pdf.setProducer('Chromium and pdf-lib');
  return Buffer.from(await pdf.save());
}

async function generate() {
  const rendered = await renderHtml(resumeHtml());
  const pdf = await addRunningFooters(rendered);
  fs.mkdirSync(OUT_DIR, { recursive: true });
  const temporary = `${OUT}.${process.pid}.tmp`;
  fs.writeFileSync(temporary, pdf);
  fs.renameSync(temporary, OUT);
  writeMeta({
    mode: 'generated',
    label: 'Generated résumé',
    uploadedOn: null,
    dataHash: dataHash(),
    templateHash: templateHash(),
    builtAt: new Date().toISOString(),
  });
  console.log(`✔ Résumé: generated two-page ATS PDF from src/data → ${path.relative(ROOT, OUT)}`);
}

function readMeta() {
  const metaPath = path.join(OUT_DIR, 'resume-meta.json');
  if (!fs.existsSync(metaPath)) return null;
  try {
    return JSON.parse(fs.readFileSync(metaPath, 'utf8'));
  } catch {
    return null;
  }
}

if (resume.source === 'uploaded') {
  useUploaded();
} else {
  const previous = readMeta();
  const unchanged =
    previous?.mode === 'generated' &&
    previous?.dataHash === computeDataHash(DATA) &&
    previous?.templateHash === templateHash() &&
    fs.existsSync(OUT);

  if (unchanged) {
    console.log('✔ Résumé: unchanged — keeping the existing PDF');
  } else {
    await generate();
  }
}
