// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import hero from '../src/data/hero.json';
import { applyHeroToDocument, previewPlan } from '../src/scripts/studio-proposal-preview';
import { validateHomeHero } from '../src/lib/home-hero';
import { validateProposal } from '../functions/api/studio/ai/_lib';
const path = 'portfolio-site/src/data/hero.json';
function documentFixture() {
  return new DOMParser().parseFromString(`<html><body><main><section class="home-intro"><div class="intro-topline"><span>left</span><span>right</span></div><div class="identity-copy"><p class="eyebrow"></p><h1></h1><p class="identity-description"></p><a class="hero-achievement"><strong></strong><small></small></a><div class="actions"><a></a><a></a><a href="/contact/">Contact me</a></div></div><figure class="identity-portrait"><img data-hero-portrait><figcaption><strong></strong><span></span></figcaption></figure></section></main></body></html>`, 'text/html');
}
describe('shared hero contract', () => {
  it('accepts the real hero object as a complete proposal', () => {
    expect(validateHomeHero(hero).ok).toBe(true);
    expect(validateProposal({ changes: [{ path, content: JSON.stringify(hero) }] }).proposal?.changes).toHaveLength(1);
  });
  it.each([[], {}, { ...hero, headline: 'lost newline' }, { ...hero, primaryCtaHref: 'javascript:alert(1)' }, { ...hero, secondaryCtaHref: '//evil.example' }, { ...hero, portrait: '/uploads/../x.png' }])('rejects broken or unsafe hero content: %j', value => {
    expect(validateHomeHero(value).ok).toBe(false);
    expect(validateProposal({ changes: [{ path, content: JSON.stringify(value) }] }).proposal).toBeNull();
  });
  it('does not relax array schemas for list data while fixing the hero', () => {
    expect(validateProposal({ changes: [{ path: 'portfolio-site/src/data/projects.json', content: '{}' }] }).issue).toContain('JSON array');
  });
});
describe('real homepage data overlay', () => {
  it('changes the actual content nodes, portrait, heading and CTA, preserving the rest', () => {
    const doc = documentFixture(); const edited = { ...hero, secondaryCtaLabel: 'My proposed resume CTA', headline: 'A proposed first line\nA proposed second line', highlightBody: 'first\nsecond\nthird' };
    applyHeroToDocument(doc, edited);
    expect(doc.querySelector('.identity-copy h1 em')?.textContent).toBe('A proposed second line');
    expect(doc.querySelector('.identity-description')?.textContent).toBe(hero.description);
    const cta = doc.querySelector('.identity-copy .actions > a:nth-child(2)')!;
    expect(cta.textContent).toContain('My proposed resume CTA'); expect(cta.getAttribute('href')).toBe('/documents/Leo-Mabuku-Resume.pdf'); expect(cta.hasAttribute('download')).toBe(true);
    expect(doc.querySelector('.hero-achievement small')?.textContent).toContain('third');
    expect(doc.querySelector('.identity-copy .actions > a:nth-child(3)')?.textContent).toBe('Contact me');
  });
  it('treats proposed text as text, never generated executable HTML', () => {
    const doc = documentFixture(); applyHeroToDocument(doc, { ...hero, description: '<img src=x onerror=alert(1)>' });
    expect(doc.querySelector('.identity-description img')).toBeNull(); expect(doc.querySelector('.identity-description')?.textContent).toContain('<img');
  });
  it('fails clearly on a stale published template instead of showing an unchanged after preview', () => {
    expect(() => applyHeroToDocument(new DOMParser().parseFromString('<h1>Unrelated page</h1>', 'text/html'), hero)).toThrow('layout has changed');
  });
  it('reports unsupported files rather than silently pretending to render them', () => {
    const plan = previewPlan([{ path, content: JSON.stringify(hero) }, { path: 'portfolio-site/src/data/projects.json', content: '[]' }]);
    expect(plan.hero).not.toBeNull(); expect(plan.unsupported).toEqual(['portfolio-site/src/data/projects.json']);
    expect(previewPlan([{ path: 'portfolio-site/src/data/profile.json', content: '{}' }]).hero).toBeNull();
  });
});
