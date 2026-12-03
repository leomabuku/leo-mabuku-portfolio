import { marked } from 'marked';
import DOMPurify from 'dompurify';
/** All provider responses use this same renderer. No raw model HTML executes. */
export function renderAssistantMarkdown(text: string): string {
  const html = marked.parse(text.slice(0, 80000), { async: false, breaks: true, gfm: true }) as string;
  const clean = DOMPurify.sanitize(html, {
    ALLOWED_TAGS: ['p','br','strong','em','del','h1','h2','h3','h4','h5','h6','ul','ol','li','blockquote','pre','code','a','table','thead','tbody','tr','th','td','hr'],
    ALLOWED_ATTR: ['href','title','class','start'],
    ALLOW_DATA_ATTR: false,
  });
  const container = document.createElement('div'); container.innerHTML = clean;
  container.querySelectorAll('a').forEach(a => {
    const href = a.getAttribute('href') ?? '';
    if (!/^(https?:\/\/|mailto:|\/(?!\/)|#)/i.test(href)) { a.removeAttribute('href'); return; }
    a.rel = 'noopener noreferrer';
    if (/^https?:\/\//.test(href)) a.target = '_blank';
  });
  container.querySelectorAll('pre,table').forEach((el, i) => {
    el.setAttribute('tabindex', '0'); el.setAttribute('role', 'region');
    el.setAttribute('aria-label', `${el.tagName === 'PRE' ? 'Code example' : 'Data table'} ${i + 1}`);
  });
  return container.innerHTML;
}
export interface TextArtifact { name: string; format: string; content: string }
export async function downloadArtifact(artifact: TextArtifact): Promise<void> {
  const extension = ['md','txt','csv','json','html','pdf','docx'].includes(artifact.format) ? artifact.format : 'txt';
  const safeName = artifact.name.replace(/[^a-zA-Z0-9._-]/g, '-').replace(/^\.+/, '').slice(0, 80) || 'document';
  // Force the declared extension, so a model cannot masquerade as an executable.
  const name = safeName.replace(/\.[^.]+$/, '') + '.' + extension;
  let blob: Blob;
  if (extension === 'pdf' || extension === 'docx') {
    const documents = await import('./studio-document');
    let bytes: Uint8Array;
    if (extension === 'pdf') { const response = await fetch(documents.pdfFontUrl()); if (!response.ok) throw new Error('PDF font could not be loaded. Download Markdown instead.'); bytes = await documents.buildPdf(artifact.content, new Uint8Array(await response.arrayBuffer())); }
    else bytes = await documents.buildDocx(artifact.content);
    blob = new Blob([new Uint8Array(bytes).buffer], { type: extension === 'pdf' ? 'application/pdf' : 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' });
  } else blob = new Blob([artifact.content], { type: 'text/plain;charset=utf-8' });
  const url = URL.createObjectURL(blob); const link = document.createElement('a');
  link.href = url; link.download = name; document.body.append(link); link.click(); link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
