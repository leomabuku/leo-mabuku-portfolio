import { validateHomeHero } from '../lib/home-hero';
export interface PreviewChange { path: string; content: string }
const HERO = 'portfolio-site/src/data/hero.json';
/** Content-only overlay of the real published homepage. No model HTML or script
 * is evaluated. Unsupported files require the actual Cloudflare PR build. */
export function previewPlan(changes: PreviewChange[]) {
  const file = changes.find(c => c.path === HERO);
  if (!file) return { hero: null, unsupported: changes.map(c => c.path) };
  const hero = JSON.parse(file.content) as Record<string, string>;
  const checked = validateHomeHero(hero);
  if (checked.ok === false) throw new Error(checked.issue);
  return { hero, unsupported: changes.filter(c => c.path !== HERO).map(c => c.path) };
}
export function applyHeroToDocument(doc: Document, hero: Record<string, string>): void {
  const checked = validateHomeHero(hero);
  if (checked.ok === false) throw new Error(checked.issue);
  const get = <T extends Element>(selector: string) => {
    const node = doc.querySelector<T>(selector);
    if (!node) throw new Error('The published homepage layout has changed. Use the Cloudflare PR build to review this proposal.');
    return node;
  };
  // Resolve every node before mutating, so a stale template cannot look complete.
  const nodes = {
    eyebrow: get('.identity-copy > .eyebrow'), heading: get('.identity-copy h1'), description: get('.identity-description'),
    toplineLeft: get('.intro-topline > span:first-child'), toplineRight: get('.intro-topline > span:last-child'),
    portrait: get<HTMLImageElement>('[data-hero-portrait]'), captionName: get('.identity-portrait figcaption strong'), captionRole: get('.identity-portrait figcaption > span'),
    primary: get<HTMLAnchorElement>('.identity-copy .actions > a:first-child'), secondary: get<HTMLAnchorElement>('.identity-copy .actions > a:nth-child(2)'),
    highlight: get<HTMLAnchorElement>('.hero-achievement'), highlightTitle: get('.hero-achievement strong'), highlightBody: get('.hero-achievement small'),
  };
  for (const key of ['eyebrow','description','toplineLeft','toplineRight','captionName','captionRole','highlightTitle'] as const) nodes[key].textContent = hero[key];
  const [first, second] = hero.headline.split('\n');
  const emphasis = doc.createElement('em'); emphasis.textContent = second;
  nodes.heading.replaceChildren(doc.createTextNode(first), doc.createElement('br'), emphasis);
  nodes.portrait.setAttribute('src', hero.portrait); nodes.portrait.setAttribute('alt', hero.portraitAlt);
  nodes.highlight.setAttribute('href', hero.highlightHref); nodes.highlight.setAttribute('aria-label', `Explore ${hero.highlightTitle}`);
  nodes.highlightBody.replaceChildren(...hero.highlightBody.split('\n').flatMap((line, i) => i ? [doc.createElement('br'), doc.createTextNode(line)] : [doc.createTextNode(line)]));
  for (const [node, prefix, arrow] of [[nodes.primary,'primary','↘'], [nodes.secondary,'secondary','↗']] as const) {
    const icon = doc.createElement('span'); icon.setAttribute('aria-hidden','true'); icon.textContent = arrow;
    node.replaceChildren(doc.createTextNode(hero[`${prefix}CtaLabel`] + ' '), icon);
    node.setAttribute('href', hero[`${prefix}CtaHref`]);
    if (hero[`${prefix}CtaHref`] === '/documents/Leo-Mabuku-Resume.pdf') node.setAttribute('download', ''); else node.removeAttribute('download');
  }
}
export function openProposalPreview(changes: PreviewChange[]): void {
  const dialog = document.createElement('dialog'); dialog.className = 'studio-rendered-preview';
  dialog.setAttribute('aria-label', 'Unpublished proposal preview');
  dialog.innerHTML = `<header><div><strong>Preview change</strong><p>Unpublished content in the real homepage layout. Scripts and navigation are disabled.</p></div><button type="button" class="studio-btn secondary" data-close>Close</button></header><div class="studio-preview-actions"><button type="button" class="studio-btn secondary" data-device="390" aria-pressed="true">Phone</button><button type="button" class="studio-btn secondary" data-device="1120" aria-pressed="false">Desktop</button></div><p data-preview-result role="status">Loading the published layout…</p><div class="studio-preview-viewport" hidden><iframe title="Unpublished homepage hero changes" sandbox="allow-same-origin" referrerpolicy="no-referrer"></iframe></div>`;
  document.body.append(dialog);
  const result = dialog.querySelector<HTMLElement>('[data-preview-result]')!;
  const viewport = dialog.querySelector<HTMLElement>('.studio-preview-viewport')!;
  const frame = dialog.querySelector<HTMLIFrameElement>('iframe')!;
  let width = 390;
  const resize = () => { const scale = Math.min(1, viewport.clientWidth / width); frame.style.width = `${width}px`; frame.style.height = '850px'; frame.style.transform = `scale(${scale})`; viewport.style.height = `${850 * scale}px`; };
  const observer = new ResizeObserver(resize); observer.observe(viewport);
  dialog.querySelector<HTMLButtonElement>('[data-close]')!.onclick = () => dialog.close();
  dialog.addEventListener('close', () => { observer.disconnect(); frame.src = 'about:blank'; dialog.remove(); }, { once: true });
  dialog.addEventListener('click', event => { if (event.target === dialog) dialog.close(); });
  dialog.querySelectorAll<HTMLButtonElement>('[data-device]').forEach(button => button.onclick = () => {
    width = Number(button.dataset.device); dialog.querySelectorAll('[data-device]').forEach(b => b.setAttribute('aria-pressed', String(b === button))); resize();
  });
  dialog.showModal();
  try {
    const plan = previewPlan(changes);
    if (!plan.hero) { result.textContent = 'These files need a full site build. Send the proposal as a PR, then review its Cloudflare Pages preview before merging. No unchanged page is being presented as the result.'; return; }
    let ready = false;
    const timer = window.setTimeout(() => { if (!ready && dialog.isConnected) result.textContent = 'The published layout did not load. Close this preview and retry, or review the Cloudflare PR build.'; }, 15000);
    dialog.addEventListener('close', () => window.clearTimeout(timer), { once: true });
    frame.onload = () => {
      if (!dialog.isConnected) return;
      window.clearTimeout(timer);
      try {
        const doc = frame.contentDocument;
        if (!doc) throw new Error('The preview document is unavailable.');
        applyHeroToDocument(doc, plan.hero!);
        // The live document's own CSS/layout is retained; only reveal animations
        // that require JavaScript, which is deliberately blocked by the sandbox.
        const style = doc.createElement('style'); style.textContent = '[data-motion], [data-motion-stagger] > * { opacity:1!important; transform:none!important; visibility:visible!important }'; doc.head.append(style);
        doc.addEventListener('click', event => event.preventDefault(), true);
        doc.addEventListener('submit', event => event.preventDefault(), true);
        result.textContent = plan.unsupported.length ? `Hero rendered. Not rendered here: ${plan.unsupported.join(', ')}. Review those files in the Cloudflare PR build.` : 'Proposed hero rendered. Nothing has been saved or published. This is a content preview, not a full build or interactive runtime test.';
        ready = true; viewport.hidden = false; resize();
      } catch(error) { viewport.hidden = true; result.textContent = (error as Error).message; }
    };
    // A fixed same-origin public route, never a model-provided URL or srcdoc.
    frame.src = '/';
  } catch(error) { result.textContent = (error as Error).message; }
}
