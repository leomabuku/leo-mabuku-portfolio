// Run after `npm run build`. Checks the real generated routes, not a template stub.
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { JSDOM } from 'jsdom';
import axe from 'axe-core';

const records = JSON.parse(readFileSync('src/data/projects.json', 'utf8'));
for (const record of records) {
  const project = record;
  const html = readFileSync(`dist/work/${project.slug}/index.html`, 'utf8');
  const dom = new JSDOM(html, { runScripts: 'outside-only' });
  const { document } = dom.window;
  const article = document.querySelector('article.case-study');
  assert.equal(article?.dataset.projectSlug, project.slug);
  assert.equal(document.querySelectorAll('h1').length, 1);
  assert.equal(document.querySelector('h1')?.textContent, project.name);
  assert.equal(document.querySelector('meta[name="description"]')?.content, project.shortDescription);
  assert.equal(document.querySelector('link[rel="canonical"]')?.href, `https://leomabuku.me/work/${project.slug}/`);
  assert.match(html, /SoftwareSourceCode/);
  assert.equal(article.querySelectorAll('.case-nav a').length, 2);
  assert.equal(article.querySelector('.case-cover img')?.getAttribute('alt') ?? '', project.cover ? project.coverAlt : '');
  for (const link of article.querySelectorAll('[data-case-link]')) {
    assert(document.getElementById(link.getAttribute('href').slice(1)), `${project.slug}: missing chapter target`);
  }
  if (project.repository) assert(article.querySelector(`a[href="${project.repository}"]`));
  if (project.liveDemo) assert(article.querySelector(`a[href="${project.liveDemo}"]`));

  if (project.narrative) {
    assert.deepEqual([...article.querySelectorAll('[data-case-section]')].map((section) => section.id), project.narrative.sections.map((section) => section.id));
    assert.deepEqual([...article.querySelectorAll('section h2')].map((heading) => heading.textContent).slice(0, project.narrative.sections.length), project.narrative.sections.map((section) => section.title));
    assert.equal(article.querySelectorAll('[data-lightbox-item]').length, (project.media ?? []).filter((item) => item.type === 'image').length);
    for (const chapter of project.narrative.sections) {
      const section = document.getElementById(chapter.id);
      assert.equal(section.getAttribute('aria-labelledby'), `${chapter.id}-title`);
      for (const alias of chapter.aliases ?? []) assert(section.querySelector(`#${alias}`), `Missing legacy anchor #${alias}`);
      assert.deepEqual([...section.querySelectorAll('.narrative-prose p')].map((p) => p.textContent), chapter.paragraphs);
      const indices = chapter.mediaIndices ?? (chapter.mediaIndex === undefined ? [] : [chapter.mediaIndex]);
      const figures = [...section.querySelectorAll('.narrative-figure')];
      assert.equal(figures.length, indices.length);
      indices.forEach((index, position) => {
        const media = project.media[index];
        const figure = figures[position];
        if (media.type === 'image') {
          assert.equal(figure.querySelector('[data-lightbox-item]')?.getAttribute('href'), media.src);
          assert.equal(figure.querySelector('img')?.alt, media.alt);
        } else {
          assert.equal(figure.querySelector('source')?.getAttribute('src'), media.src);
          assert.equal(figure.querySelector('video')?.getAttribute('aria-label'), media.alt);
          assert(figure.querySelector('video')?.hasAttribute('controls'));
        }
        assert.equal(figure.querySelector('figcaption')?.textContent, media.caption);
        assert(existsSync(`public${media.src}`));
      });
      for (const link of chapter.links ?? []) assert(section.querySelector(`a[href="${link.href}"]`));
    }
    assert(!article.querySelector('.feature-grid'), 'Narrative must not render the legacy feature inventory');
    assert(!article.textContent.includes('—'));
  } else {
    assert(!article.querySelector('.case-narrative'));
    assert.equal(article.querySelector('#context h2')?.textContent, 'The problem');
    assert.equal(article.querySelector('.case-lede')?.textContent, project.problem);
    assert.equal(article.querySelectorAll('.feature-grid > div').length, project.features.length);
    assert.equal(article.querySelectorAll('[data-lightbox-item]').length, (project.media ?? []).filter((media) => media.type === 'image').length);
  }
  dom.window.eval(axe.source);
  const result = await dom.window.axe.run(article, {
    // jsdom cannot measure contrast; full-page landmarks are checked in the browser.
    rules: { 'color-contrast': { enabled: false } },
  });
  assert.equal(result.violations.length, 0, `${project.slug}: accessibility violations ${result.violations.map((v) => v.id).join(', ')}`);
  dom.window.close();
  console.log(`PASS ${project.slug}: chapters, content, media, metadata, navigation and axe semantics`);
}
console.log(`Verified all ${records.length} generated case studies.`);
