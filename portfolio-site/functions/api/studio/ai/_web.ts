export interface PageRead { url: string; checkedAt: string; ok: boolean; status?: number; provider?: string; text?: string; links?: string[]; error?: string; attempts?: Array<{ provider: string; status: string }>; quality?: string; browserMs?: number }
/** No credentials, IP literals, private names or alternate ports. Never follow
 * redirects: a public URL must not redirect this privileged Worker to an API. */
export function publicUrl(raw: string): URL | null {
  try {
    const u = new URL(raw);
    if (u.protocol !== 'https:' || u.username || u.password || (u.port && u.port !== '443') ||
      !/^[a-z0-9][a-z0-9.-]+\.[a-z]{2,}$/i.test(u.hostname) ||
      /(^|\.)(localhost|local|internal|test|invalid|example|lan|home|metadata|onion)$/.test(u.hostname)) return null;
    return u;
  } catch { return null; }
}
export function isPublicAddress(address: string): boolean {
  if (address.includes(':')) return /^(2|3)[0-9a-f]{0,3}:/i.test(address) && !/^2001:(db8|0):/i.test(address);
  const parts = address.split('.').map(Number);
  if (parts.length !== 4 || parts.some(p => !Number.isInteger(p) || p < 0 || p > 255)) return false;
  const [a,b] = parts;
  return !(a === 0 || a === 10 || a === 127 || a >= 224 || (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) || (a === 192 && (b === 168 || b === 0)) ||
    (a === 100 && b >= 64 && b <= 127) || (a === 198 && (b === 18 || b === 19)));
}
export async function boundedText(response: Response, limit = 96000): Promise<string> {
  if (!response.body) return '';
  const reader = response.body.getReader(); const decoder = new TextDecoder();
  let bytes = 0; let text = '';
  try {
    while (bytes < limit) {
      const { done, value } = await reader.read(); if (done) break;
      const part = value.subarray(0, limit - bytes); bytes += part.length; text += decoder.decode(part, { stream: true });
    }
  } finally { await reader.cancel(); }
  return text + decoder.decode();
}
export function pageText(html: string): string {
  const main = /<(main|article)\b[^>]*>([\s\S]*?)<\/\1>/i.exec(html);
  return (main?.[2] ?? html).replace(/<(script|style|noscript|svg)\b[^>]*>[\s\S]*?<\/\1>/gi, '')
    .replace(/<\/(?:p|div|section|h[1-6]|li)>/gi, '\n').replace(/<[^>]+>/g, ' ')
    .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'")
    .replace(/[ \t]+/g, ' ').replace(/\n\s*\n/g, '\n').trim().slice(0, 16000);
}
export async function assertPublicDestination(url: URL, fetchImpl: typeof fetch = fetch, deadline = Infinity): Promise<void> {
      let addressCount = 0;
      for (const type of ['A', 'AAAA']) {
        const dns = await fetchImpl(`https://cloudflare-dns.com/dns-query?name=${encodeURIComponent(url.hostname)}&type=${type}`, {
          headers: { Accept: 'application/dns-json' }, signal: AbortSignal.timeout(Math.max(1, Math.min(5000, deadline - Date.now()))), redirect: 'manual',
        });
        if (!dns.ok) throw new Error('DNS lookup failed');
        const data = await dns.json() as { Answer?: Array<{ type: number; data: string }> };
        const addresses = (data.Answer ?? []).filter(a => a.type === 1 || a.type === 28);
        if (addresses.some(a => !isPublicAddress(a.data))) throw new Error('Address is not a public destination');
        addressCount += addresses.length;
      }
      if (!addressCount) throw new Error('No public address found');
}
export async function readPublicPage(raw: string, fetchImpl: typeof fetch = fetch, trustedPortfolio = false): Promise<PageRead> {
  const checkedAt = new Date().toISOString(); const url = publicUrl(raw);
  if (!url) return { url: raw, checkedAt, ok: false, error: 'Only public HTTPS pages can be read.' };
  try {
    // Portfolio hosts are fixed in code, not chosen by a model or forwarded host.
    if (!trustedPortfolio) {
      await assertPublicDestination(url, fetchImpl);
    }
    const response = await fetchImpl(url.href, { headers: { Accept: 'text/html,text/plain', 'User-Agent': 'Leo-Studio-Reader' }, redirect: 'manual', signal: AbortSignal.timeout(8000), cache: 'no-store' });
    if (!response.ok) return { url: url.href, checkedAt, ok: false, status: response.status, error: `HTTP ${response.status}` };
    const type = response.headers.get('content-type') ?? '';
    if (!/text\/html|text\/plain|application\/xhtml/i.test(type)) throw new Error('Not a readable text page');
    const html = await boundedText(response);
    const links = [...html.matchAll(/href=["']([^"']+)["']/gi)].flatMap(m => { try { const link = publicUrl(new URL(m[1].replace(/&amp;/g, '&'), url).href); return link ? [link.href] : []; } catch { return []; } });
    return { url: url.href, checkedAt, ok: true, status: response.status, provider: 'direct', text: pageText(html), links: [...new Set(links)].slice(0, 30) };
  } catch (e) { return { url: url.href, checkedAt, ok: false, error: (e as Error).message.slice(0, 160) }; }
}
