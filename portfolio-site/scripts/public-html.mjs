import { JSDOM } from 'jsdom';
/** Build-time linking means crawlers and JS-disabled visitors see the same links.
 * Touch text nodes only. Never rewrite URLs, existing anchors, code or controls. */
export function polishPublicHtml(html, path, references) {
  const dom = new JSDOM(html); const doc = dom.window.document;
  const main = doc.querySelector('main'); let linked = 0;
  const normalize = value => '/' + value.split('?')[0].split('#')[0].split('/').filter(Boolean).join('/') + (value === '/' ? '' : '/');
  const refs = references.filter(r => normalize(r.href) !== normalize(path)).sort((a,b) => b.name.length - a.name.length);
  const lookup = new Map(refs.map(r => [r.name.toLowerCase(), r.href]));
  const escape = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const pattern = refs.length ? new RegExp(`(?<![\\p{L}\\p{N}])(?:${refs.map(r => escape(r.name)).join('|')})(?![\\p{L}\\p{N}])`, 'giu') : null;
  if (main && pattern) {
    const walker = doc.createTreeWalker(main, dom.window.NodeFilter.SHOW_TEXT); const nodes = [];
    while (walker.nextNode()) nodes.push(walker.currentNode);
    for (const node of nodes) {
      if (node.parentElement?.closest('a,button,input,textarea,select,script,style,pre,code,nav,h1,[aria-hidden="true"],[data-hero-lab],[data-no-crosslinks]')) continue;
      const value = node.textContent ?? ''; const matches = [...value.matchAll(pattern)]; if (!matches.length) continue;
      const fragment = doc.createDocumentFragment(); let offset = 0;
      for (const match of matches) {
        fragment.append(doc.createTextNode(value.slice(offset, match.index)));
        const anchor = doc.createElement('a'); anchor.href = lookup.get(match[0].toLowerCase()); anchor.className = 'context-reference'; anchor.textContent = match[0]; fragment.append(anchor); offset = match.index + match[0].length; linked++;
      }
      fragment.append(doc.createTextNode(value.slice(offset))); node.replaceWith(fragment);
    }
  }
  // Cloudflare's documented per-region exemption. Protect the whole anchor so
  // href AND text stay consistent, without globally weakening zone protection.
  for (const anchor of doc.querySelectorAll('a[href^="mailto:"]')) {
    if (anchor.previousSibling?.nodeType === 8 && anchor.previousSibling.data === 'email_off') continue;
    anchor.before(doc.createComment('email_off')); anchor.after(doc.createComment('/email_off'));
  }
  const result = dom.serialize(); dom.window.close(); return { html: result, linked };
}
