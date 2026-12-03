/**
 * Media panel: the images the site uses, whether anything uses them, and how to
 * remove or add one without breaking a page.
 *
 * The ordering is deliberate. Used images come first and unused ones are called
 * out explicitly, because "which of these can I safely delete?" is the question
 * this screen exists to answer. Deleting is always confirmed, and an image that a
 * page still references says exactly which page before anything is removed.
 */
import { studioFetch } from './studio-api.ts';

interface UsageReference {
  where: string;
  file: string;
  pages: string[];
}

interface MediaFile {
  url: string;
  folder: 'r2' | 'uploads' | 'images';
  bytes: number | null;
  uploaded: boolean;
  usedIn: UsageReference[];
  unused: boolean;
  deletable: boolean;
}

interface MediaListResponse {
  ok: boolean;
  storage: 'r2' | 'github' | 'none';
  count: number;
  unusedCount?: number;
  files: MediaFile[];
  note?: string;
}

interface UploadResponse {
  ok: boolean;
  url?: string;
  bytes?: number;
  storage?: string;
  note?: string;
}

const MAX_BYTES = 4 * 1024 * 1024;

type Filter = 'all' | 'used' | 'unused';

export async function renderMedia(panel: HTMLElement): Promise<void> {
  let filter: Filter = 'all';
  let search = '';

  async function draw(): Promise<void> {
    panel.innerHTML = '<h2>Media</h2><p class="studio-muted">Loading images…</p>';

    const response = await studioFetch<MediaListResponse>('/api/studio/media/list');
    if (!response.ok || !response.data) {
      panel.innerHTML = `
        <h2>Media</h2>
        <div class="studio-alert">
          <p class="studio-error" style="margin:0;">${escapeHtml(response.message)}</p>
          <button type="button" class="studio-btn secondary" style="margin-top:0.7rem;" data-media-retry>Try again</button>
        </div>`;
      panel.querySelector('[data-media-retry]')?.addEventListener('click', () => void draw());
      return;
    }

    const data = response.data;
    const files = data.files ?? [];
    const unused = files.filter((file) => file.unused && file.deletable).length;
    const visible = files.filter((file) => {
      if (filter === 'used' && file.unused) return false;
      if (filter === 'unused' && !file.unused) return false;
      if (search && !file.url.toLowerCase().includes(search)) return false;
      return true;
    });

    panel.innerHTML = `
      <div class="studio-media-head">
        <div>
          <h2 style="margin:0;">Media</h2>
          <p class="studio-muted" style="margin:0.3rem 0 0;font-size:0.85rem;">
            ${files.length} image${files.length === 1 ? '' : 's'} ·
            ${unused} unused ·
            stored on ${data.storage === 'r2' ? 'Cloudflare R2' : data.storage === 'github' ? 'GitHub' : 'nothing yet'}
          </p>
        </div>
        <button type="button" class="studio-btn" data-media-add>
          <i class="ph ph-upload-simple" aria-hidden="true"></i><span>Add image</span>
        </button>
        <input type="file" accept="image/jpeg,image/png,image/webp,image/avif" data-media-file hidden />
      </div>

      <p class="studio-muted" data-media-status style="margin:0.6rem 0 0;font-size:0.85rem;"></p>

      ${
        data.note
          ? `<p class="studio-muted" style="margin:0.5rem 0 0;font-size:0.82rem;">${escapeHtml(data.note)}</p>`
          : ''
      }

      <div class="studio-media-controls">
        <div class="sh-tabs" role="tablist" aria-label="Filter images">
          ${(
            [
              ['all', `All ${files.length}`],
              ['used', `In use ${files.length - unused}`],
              ['unused', `Unused ${unused}`],
            ] as Array<[Filter, string]>
          )
            .map(
              ([value, label]) =>
                `<button type="button" role="tab" aria-selected="${filter === value}" data-media-filter="${value}">${label}</button>`
            )
            .join('')}
        </div>
        <input type="search" class="studio-input" placeholder="Search by name" value="${escapeHtml(search)}" data-media-search />
      </div>

      ${
        visible.length === 0
          ? `<p class="studio-muted" style="margin-top:1.5rem;">
               ${
                 files.length === 0
                   ? 'No images yet. Add one and it is live immediately.'
                   : 'Nothing matches that filter.'
               }
             </p>`
          : `<div class="studio-media-grid">${visible.map(card).join('')}</div>`
      }
    `;

    bind();
  }

  function card(file: MediaFile): string {
    const sizes = file.bytes ? ` · ${formatBytes(file.bytes)}` : '';
    const source =
      file.folder === 'r2' ? 'R2 upload' : file.folder === 'uploads' ? 'Repository upload' : 'Site artwork';
    return `
      <figure class="studio-media-card ${file.unused ? 'is-unused' : ''}" data-media-url="${escapeHtml(file.url)}">
        <div class="studio-media-thumb">
          <img src="${escapeHtml(file.url)}" alt="" loading="lazy" decoding="async" />
        </div>
        <figcaption>
          <p class="studio-media-name">${escapeHtml(file.url.split('/').pop() ?? file.url)}</p>
          <p class="studio-muted studio-media-meta">${source}${sizes}</p>
          ${
            file.unused
              ? `<p class="studio-media-used is-unused"><i class="ph ph-circle-dashed" aria-hidden="true"></i> Not used anywhere</p>`
              : `<p class="studio-media-used"><i class="ph ph-map-pin" aria-hidden="true"></i> ${file.usedIn.length} use${
                  file.usedIn.length === 1 ? '' : 's'
                }</p>`
          }
          ${
            file.usedIn.length > 0
              ? `<ul class="studio-media-where">${file.usedIn
                  .slice(0, 4)
                  .map(
                    (reference) =>
                      `<li>${escapeHtml(reference.where)} <span class="studio-muted">· ${escapeHtml(reference.pages.join(', '))}</span></li>`
                  )
                  .join('')}${file.usedIn.length > 4 ? `<li class="studio-muted">and ${file.usedIn.length - 4} more</li>` : ''}</ul>`
              : ''
          }
          <div class="studio-media-actions">
            <button type="button" class="studio-btn secondary" data-media-copy="${escapeHtml(file.url)}">
              <i class="ph ph-copy" aria-hidden="true"></i><span>Copy path</span>
            </button>
            ${
              file.deletable
                ? `<button type="button" class="studio-btn secondary studio-danger" data-media-delete="${escapeHtml(
                    file.url
                  )}"><i class="ph ph-trash" aria-hidden="true"></i><span>Delete</span></button>`
                : `<span class="studio-muted studio-media-locked" title="Stored in the repository"><i class="ph ph-lock" aria-hidden="true"></i> Site artwork</span>`
            }
          </div>
        </figcaption>
      </figure>`;
  }

  function bind(): void {
    panel.querySelectorAll<HTMLButtonElement>('[data-media-filter]').forEach((button) => {
      button.addEventListener('click', () => {
        filter = (button.dataset.mediaFilter as Filter) ?? 'all';
        void draw();
      });
    });

    const searchInput = panel.querySelector<HTMLInputElement>('[data-media-search]');
    searchInput?.addEventListener('input', () => {
      search = searchInput.value.trim().toLowerCase();
      const visibleFiles = panel.querySelectorAll<HTMLElement>('.studio-media-card');
      visibleFiles.forEach((cardEl) => {
        const url = cardEl.dataset.mediaUrl ?? '';
        cardEl.hidden = search !== '' && !url.toLowerCase().includes(search);
      });
    });

    panel.querySelectorAll<HTMLButtonElement>('[data-media-copy]').forEach((button) => {
      button.addEventListener('click', async () => {
        const url = button.dataset.mediaCopy ?? '';
        const status = panel.querySelector<HTMLElement>('[data-media-status]');
        try {
          await navigator.clipboard.writeText(url);
          if (status) status.textContent = `Copied ${url}`;
        } catch {
          // Clipboard access needs https and permission; the path is still shown.
          if (status) status.textContent = `Copy failed. The path is ${url}`;
        }
      });
    });

    panel.querySelectorAll<HTMLButtonElement>('[data-media-delete]').forEach((button) => {
      button.addEventListener('click', () => void remove(button.dataset.mediaDelete ?? '', button));
    });

    const addButton = panel.querySelector<HTMLButtonElement>('[data-media-add]');
    const fileInput = panel.querySelector<HTMLInputElement>('[data-media-file]');
    addButton?.addEventListener('click', () => fileInput?.click());
    fileInput?.addEventListener('change', () => {
      const file = fileInput.files?.[0];
      if (file) void upload(file);
    });
  }

  async function upload(file: File): Promise<void> {
    const status = panel.querySelector<HTMLElement>('[data-media-status]');
    if (status) status.textContent = '';

    if (!/^image\/(jpeg|png|webp|avif)$/.test(file.type)) {
      if (status) status.textContent = 'Only JPEG, PNG, WebP or AVIF images can be stored.';
      return;
    }
    if (file.size > MAX_BYTES) {
      if (status) {
        status.textContent = `That image is ${(file.size / 1024 / 1024).toFixed(
          1
        )} MB and the limit is 4 MB, so pages would load slowly on a phone.`;
      }
      return;
    }

    if (status) status.textContent = `Uploading ${file.name}…`;

    const data = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result ?? ''));
      reader.onerror = () => reject(new Error('read failed'));
      reader.readAsDataURL(file);
    }).catch(() => '');

    if (!data) {
      if (status) status.textContent = 'That file could not be read. Try choosing it again.';
      return;
    }

    const result = await studioFetch<UploadResponse>('/api/studio/media/upload', {
      method: 'POST',
      body: JSON.stringify({ filename: file.name, data }),
    });

    if (!result.ok || !result.data?.url) {
      if (status) status.textContent = result.message;
      return;
    }

    if (status) {
      status.textContent = `${result.data.note ?? 'Uploaded.'} Path: ${result.data.url}`;
    }
    void draw();
  }

  /**
   * Asks before anything is removed.
   *
   * The order is the whole point: the dry run says where the image is used, the
   * question repeats it, and only then is the confirmed delete sent. The first
   * version of this panel sent the delete on the first tap and asked afterwards,
   * which the browser-level test caught.
   */
  async function remove(url: string, button: HTMLButtonElement): Promise<void> {
    const status = panel.querySelector<HTMLElement>('[data-media-status]');
    const name = url.split('/').pop() ?? url;
    button.disabled = true;

    const preview = await callDelete(url, false);
    if (preview === null) {
      button.disabled = false;
      return;
    }

    // Already deleted somewhere else, or refused for a reason no confirmation can
    // fix: say so and stop.
    if (preview.ok) {
      finish(preview);
      return;
    }
    if (preview.error !== 'in_use' && preview.error !== 'confirmation_required') {
      finish(preview);
      return;
    }

    const question =
      preview.error === 'in_use'
        ? `Delete ${name}?\n\nThese places will show a broken image until you replace it:\n\n${preview.usage
            .map((usage) => `• ${usage.where} (${usage.pages.join(', ')})`)
            .join('\n')}`
        : `Delete ${name}?\n\nNothing on the site uses it.`;

    if (!window.confirm(question)) {
      button.disabled = false;
      if (status) {
        status.className = 'studio-muted';
        status.textContent = 'Nothing was deleted.';
      }
      return;
    }

    finish(await callDelete(url, true));

    function finish(result: DeleteResult | null): void {
      button.disabled = false;
      if (!result) return;
      if (status) {
        status.className = result.ok ? 'studio-ok' : 'studio-error';
        status.textContent = result.message;
      }
      if (result.ok) void draw();
    }
  }

  async function callDelete(url: string, confirm: boolean): Promise<DeleteResult | null> {
    const status = panel.querySelector<HTMLElement>('[data-media-status]');
    if (status) status.textContent = confirm ? 'Deleting…' : 'Checking where it is used…';

    // The file is functions/api/studio/media/delete.ts, which Cloudflare maps to
    // /api/studio/media/delete. Calling /api/studio/media answered 405, which the
    // panel tests could not catch because they mock the URL.
    const result = await studioFetch<{ usage?: UsageReference[] }>('/api/studio/media/delete', {
      method: 'DELETE',
      body: JSON.stringify({ url, confirm }),
    });

    if (result.status === 0) {
      if (status) status.textContent = result.message;
      return null;
    }

    const body = result.data as { usage?: UsageReference[]; error?: string } | null;
    return {
      ok: result.ok,
      error: body?.error,
      message: result.message,
      usage: body?.usage ?? [],
    };
  }

  await draw();
}

interface DeleteResult {
  ok: boolean;
  error?: string;
  message: string;
  usage: UsageReference[];
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}
