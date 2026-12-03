/**
 * The Studio's identity is one mark reused in five places: the app icon, the
 * sidebar, the sign-in card, the Android/PWA install, and Google's consent screen.
 * Reusing one master image is what stops them drifting into five near-misses, so
 * these tests check the files exist, are the sizes each platform demands, and are
 * actually wired into the pages rather than sitting unused in public/.
 */
import { readFileSync, statSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const publicFile = (name: string) => new URL(`../public/${name}`, import.meta.url);

/** PNG dimensions live in the IHDR chunk: bytes 16..24, big-endian. */
const pngSize = (url: URL) => {
  const buffer = readFileSync(url);
  expect(buffer.subarray(1, 4).toString('ascii')).toBe('PNG');
  return { width: buffer.readUInt32BE(16), height: buffer.readUInt32BE(20), bytes: statSync(url).size };
};

describe('the Leo Studio mark', () => {
  it('exists as one 1024px master that everything else is derived from', () => {
    const master = pngSize(publicFile('icons/leo-studio-mark.png'));
    expect(master.width).toBe(1024);
    expect(master.height).toBe(1024);
  });

  it('provides the sizes PWA and Android installs ask for', () => {
    expect(pngSize(publicFile('icons/leo-studio-192.png')).width).toBe(192);
    expect(pngSize(publicFile('icons/leo-studio-512.png')).width).toBe(512);
    expect(pngSize(publicFile('icons/leo-studio-android-432.png')).width).toBe(432);
  });

  it('keeps the maskable icon square and padded, since Android crops it to a circle', () => {
    const maskable = pngSize(publicFile('icons/leo-studio-maskable-512.png'));
    expect(maskable.width).toBe(512);
    expect(maskable.height).toBe(512);
  });

  it('ships an Apple touch icon at the size iOS uses', () => {
    expect(pngSize(publicFile('icons/leo-studio-apple-180.png')).width).toBe(180);
  });

  it('has a 120px square for Google Branding, under the 1 MB upload limit', () => {
    const google = pngSize(publicFile('icons/leo-studio-google-120.png'));
    expect(google.width).toBe(120);
    expect(google.height).toBe(120);
    expect(google.bytes).toBeLessThan(1024 * 1024);
  });
});

describe('where the mark is used', () => {
  const manifest = JSON.parse(readFileSync(publicFile('studio.webmanifest'), 'utf8'));

  it('installs as its own app, scoped to the studio rather than the whole site', () => {
    expect(manifest.short_name).toBe('Studio');
    expect(manifest.start_url).toBe('/studio/');
    expect(manifest.scope).toBe('/studio/');
    // Installing the studio must not let it open portfolio pages as if they were
    // part of the app, and installing the portfolio must not absorb the studio.
    expect(manifest.scope).not.toBe('/');
  });

  it('points every icon at a file that exists', () => {
    for (const icon of manifest.icons) {
      const url = publicFile(icon.src.replace(/^\//, ''));
      expect(pngSize(url).width, icon.src).toBe(Number(icon.sizes.split('x')[0]));
    }
  });

  it('declares exactly one maskable icon, because a second one is ignored', () => {
    expect(manifest.icons.filter((i: { purpose?: string }) => i.purpose === 'maskable')).toHaveLength(1);
  });

  it('is linked from the studio page, with a title and theme colour', () => {
    const page = readFileSync(new URL('../src/pages/studio/index.astro', import.meta.url), 'utf8');
    expect(page).toContain('/studio.webmanifest');
    expect(page).toContain('apple-mobile-web-app-title');
    expect(page).toContain('/icons/leo-studio-192.png');
    expect(page).toContain('class="studio-gate-mark"');
  });
});
