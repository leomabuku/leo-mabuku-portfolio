/**
 * Site Editor: pick an existing section of the portfolio, change what is really
 * there, preview it, publish.
 *
 * The section list and its records come from /api/studio/site/manifest, which is
 * generated from the data files themselves. So the editor shows exactly what the
 * site contains, not a hand-written approximation.
 */

interface Field {
  key: string;
  type: 'string' | 'text' | 'list';
  required: boolean;
}

interface Record {
  id: string;
  title: string;
  subtitle?: string;
  fields: Record<string, unknown>;
}

interface Section {
  id: string;
  label: string;
  file: string;
  kind: 'object' | 'list';
  pages: string[];
  description: string;
  fields: Field[];
  records: Record[];
}

interface Manifest {
  ok: boolean;
  sections: Section[];
  pages: Array<{ path: string; label: string; sections: string[] }>;
}

function escapeHtml(str: string): string {
  return str.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function labelFor(key: string): string {
  return key
    .replace(/([A-Z])/g, ' $1')
    .replace(/^./, (c) => c.toUpperCase())
    .replace(/\bUrl\b/g, 'URL')
    .trim();
}

/** Human-readable field control for one value. */
function fieldControl(field: Field, value: unknown, idPrefix: string): string {
  const name = `${idPrefix}::${field.key}`;
  const label = escapeHtml(labelFor(field.key));

  if (field.type === 'list') {
    const items = Array.isArray(value) ? (value as unknown[]).map((v) => String(v)) : [];
    return `
      <label class="studio-field">
        <span class="studio-field-label">${label}</span>
        <textarea name="${escapeHtml(name)}" rows="${Math.min(8, Math.max(2, items.length))}" spellcheck="false">${escapeHtml(
          items.join('\n')
        )}</textarea>
        <span class="studio-field-help">One entry per line.</span>
      </label>`;
  }

  if (field.type === 'text') {
    return `
      <label class="studio-field">
        <span class="studio-field-label">${label}</span>
        <textarea name="${escapeHtml(name)}" rows="${Math.min(10, Math.max(3, Math.ceil(String(value ?? '').length / 70)))}">${escapeHtml(
          String(value ?? '')
        )}</textarea>
      </label>`;
  }

  const isLong = String(value ?? '').length > 70;
  return `
    <label class="studio-field">
      <span class="studio-field-label">${label}</span>
      ${
        isLong
          ? `<textarea name="${escapeHtml(name)}" rows="3">${escapeHtml(String(value ?? ''))}</textarea>`
          : `<input name="${escapeHtml(name)}" value="${escapeHtml(String(value ?? ''))}" />`
      }
    </label>`;
}

export async function renderSiteEditor(panel: HTMLElement): Promise<void> {
  panel.innerHTML = '<h2>Site Editor</h2><p class="studio-muted">Reading the site…</p>';

  const res = await fetch('/api/studio/site/manifest');
  const manifest = (await res.json().catch(() => null)) as Manifest | null;

  if (!manifest?.ok) {
    panel.innerHTML =
      '<h2>Site Editor</h2><p class="studio-muted">Could not read the site data. Sign in again, then retry.</p>';
    return;
  }

  let activeSectionId = manifest.sections[0]?.id ?? '';
  let activeRecordId: string | null = null;
  let query = '';
  /** Pending edits, keyed by section id, kept in memory until published. */
  const drafts = new Map<string, unknown>();

  const sectionById = (id: string) => manifest.sections.find((s) => s.id === id) ?? manifest.sections[0];

  function currentContent(section: Section): unknown {
    if (drafts.has(section.id)) return drafts.get(section.id);
    return section.kind === 'object' ? section.records[0]?.fields : section.records.map((r) => r.fields);
  }

  function draw(): void {
    const section = sectionById(activeSectionId);
    const content = currentContent(section);
    const dirty = drafts.has(section.id);
    const record = activeRecordId
      ? section.records.find((r) => r.id === activeRecordId)
      : section.records[0];

    const sectionList = manifest.sections
      .filter((s) => !query || `${s.label} ${s.pages.join(' ')}`.toLowerCase().includes(query))
      .map(
        (s) => `
        <button type="button" class="studio-section-btn" data-section="${escapeHtml(s.id)}"
          aria-current="${s.id === section.id ? 'true' : 'false'}">
          <span>${escapeHtml(s.label)}</span>
          <span class="studio-section-count">${s.records.length}</span>
        </button>`
      )
      .join('');

    const recordTabs =
      section.kind === 'list'
        ? `<div class="studio-record-tabs" role="tablist" aria-label="${escapeHtml(section.label)} records">
             ${section.records
               .map(
                 (r) => `<button type="button" role="tab" data-record="${escapeHtml(r.id)}"
                   aria-selected="${r.id === record?.id}">${escapeHtml(r.title)}</button>`
               )
               .join('')}
           </div>`
        : '';

    const editable = record?.fields ?? {};
    const fields = section.fields
      .filter((f) => f.key in editable)
      .map((f) => fieldControl(f, editable[f.key], record?.id ?? 'record'))
      .join('');

    panel.innerHTML = `
      <h2>Site Editor</h2>
      <p class="studio-muted" style="margin-bottom:1.25rem;">
        Choose a real section of the site, edit what is there, check the preview, then publish.
        Publishing commits the file to GitHub and Cloudflare Pages redeploys.
      </p>

      <div class="studio-editor-shell">
        <aside class="studio-editor-sections">
          <input type="search" data-editor-search placeholder="Find a section…" aria-label="Find a section"
            value="${escapeHtml(query)}" />
          <div class="studio-section-list">${sectionList}</div>
          <div class="studio-editor-pages">
            <p class="studio-eyebrow" style="margin:0 0 0.4rem;">Pages on the site</p>
            ${manifest.pages
              .map(
                (p) =>
                  `<button type="button" class="studio-page-chip" data-page-section="${
                    p.sections[0] ?? ''
                  }">${escapeHtml(p.label)}</button>`
              )
              .join('')}
          </div>
        </aside>

        <section class="studio-editor-main">
          <div class="studio-editor-head">
            <div>
              <h3>${escapeHtml(section.label)}</h3>
              <p class="studio-muted">${escapeHtml(section.description)}</p>
              <p class="studio-editor-meta">${section.pages.map(escapeHtml).join(' · ')}</p>
            </div>
            <div class="studio-editor-actions">
              ${dirty ? '<span class="studio-badge">Unsaved draft</span>' : ''}
              <button type="button" class="studio-btn secondary" data-editor-reset ${dirty ? '' : 'disabled'}>Discard</button>
              <button type="button" class="studio-btn secondary" data-editor-preview-open>
                <i class="ph ph-eye" aria-hidden="true"></i><span>Preview</span>
              </button>
              <button type="button" class="studio-btn" data-editor-save>Publish to site</button>
            </div>
          </div>

          <div class="studio-editor-body">
            <div class="studio-editor-form">
              ${recordTabs}
              <form data-editor-form>${fields}</form>
              <p class="studio-editor-status" data-editor-status></p>
            </div>
            <div class="studio-editor-preview">
              <div class="studio-preview-head">
                <p class="studio-eyebrow" style="margin:0;">Preview</p>
                <div class="studio-preview-devices" role="group" aria-label="Preview width">
                  <button type="button" data-preview-width="mobile" aria-pressed="false">Phone</button>
                  <button type="button" data-preview-width="desktop" aria-pressed="true">Desktop</button>
                </div>
              </div>
              <div data-editor-preview></div>
            </div>
          </div>
        </section>
        <div class="studio-preview-sheet" data-preview-sheet hidden>
          <div class="studio-preview-sheet-bar">
            <p class="studio-eyebrow" style="margin:0;">Preview before publishing</p>
            <div class="studio-preview-devices" role="group" aria-label="Preview width">
              <button type="button" data-sheet-width="mobile" aria-pressed="false">Phone</button>
              <button type="button" data-sheet-width="desktop" aria-pressed="true">Desktop</button>
            </div>
            <button type="button" class="studio-btn secondary" data-sheet-close>
              <i class="ph ph-x" aria-hidden="true"></i><span>Close</span>
            </button>
          </div>
          <div class="studio-preview-sheet-body" data-sheet-body></div>
          <p class="studio-muted" style="margin:0.6rem 0 0;font-size:0.8rem;">
            This is the wording as it will appear on leomabuku.me. Publishing sends it to GitHub as a commit; Cloudflare Pages deploys it a minute or two later.
          </p>
        </div>
      </div>
    `;

    bind(section);
    updatePreview(section, record);
  }

  function readForm(form: HTMLFormElement, section: Section, record: Record): Record<string, unknown> {
    const next: Record<string, unknown> = { ...record.fields };
    const data = new FormData(form);
    for (const [name, raw] of data.entries()) {
      const key = name.split('::')[1];
      if (!key) continue;
      const field = section.fields.find((f) => f.key === key);
      const value = String(raw);
      if (field?.type === 'list') {
        next[key] = value
          .split('\n')
          .map((v) => v.trim())
          .filter(Boolean);
      } else {
        next[key] = value;
      }
    }
    return next;
  }

  /**
   * Renders the section the way the public site would show it, using the same
   * type scale, serif headings and spacing. It is a faithful mock rather than an
   * iframe, so it costs nothing and works offline, and every value comes from the
   * live form rather than a saved copy.
   */
  function updatePreview(section: Section, record?: Record): void {
    const target = panel.querySelector<HTMLElement>('[data-editor-preview]');
    const form = panel.querySelector<HTMLFormElement>('[data-editor-form]');
    if (!target || !form || !record) return;

    const values = readForm(form, section, record);
    const text = (key: string, fallback = '') =>
      typeof values[key] === 'string' && String(values[key]).trim() ? String(values[key]) : fallback;
    const list = (key: string) => (Array.isArray(values[key]) ? (values[key] as string[]) : []);

    let body = '';

    if (section.id === 'profile') {
      body = `
        <p class="pv-eyebrow">Available</p>
        <h4 class="pv-h1">${escapeHtml(text('name'))}</h4>
        <p class="pv-lede">${escapeHtml(text('intro'))}</p>
        <p class="pv-line"><span class="pv-pin">◎</span> ${escapeHtml(text('location'))}</p>
        <ul class="pv-contact">
          <li><span>Email</span><strong>${escapeHtml(text('email'))}</strong></li>
          <li><span>GitHub</span><strong>${escapeHtml(text('github'))}</strong></li>
          <li><span>LinkedIn</span><strong>${escapeHtml(text('linkedin'))}</strong></li>
        </ul>
        <p class="pv-note">${escapeHtml(text('availability'))}</p>`;
    } else if (section.id === 'projects') {
      body = `
        <article class="pv-card">
          <p class="pv-eyebrow">${escapeHtml(list('category').join(' · '))}</p>
          <h4 class="pv-h2">${escapeHtml(text('name'))}</h4>
          <p class="pv-lede">${escapeHtml(text('shortDescription'))}</p>
          <p class="pv-meta">${escapeHtml(text('year'))} · ${escapeHtml(text('status'))}</p>
          <div class="pv-tags">${list('technologies')
            .map((t) => `<span>${escapeHtml(t)}</span>`)
            .join('')}</div>
          <p class="pv-note">${escapeHtml(text('problem')).slice(0, 220)}</p>
        </article>`;
    } else if (section.id === 'experience') {
      body = `
        <h4 class="pv-h2">${escapeHtml(text('title'))}</h4>
        <p class="pv-meta">${escapeHtml(text('organisation'))} · ${escapeHtml(text('period'))}</p>
        <p class="pv-lede">${escapeHtml(text('summary'))}</p>
        <ul class="pv-list">${list('bullets')
          .slice(0, 4)
          .map((b) => `<li>${escapeHtml(b)}</li>`)
          .join('')}</ul>`;
    } else if (section.id === 'education') {
      body = `
        <h4 class="pv-h2">${escapeHtml(text('qualification'))}</h4>
        <p class="pv-meta">${escapeHtml(text('institution'))} · ${escapeHtml(text('period'))}</p>
        <p class="pv-lede">${escapeHtml(text('detail'))}</p>`;
    } else if (section.id === 'skills') {
      body = `
        <h4 class="pv-h2">${escapeHtml(text('title'))}</h4>
        <div class="pv-tags">${list('items')
          .map((i) => `<span>${escapeHtml(i)}</span>`)
          .join('')}</div>`;
    } else {
      const rows = Object.entries(values)
        .filter(([, value]) => (Array.isArray(value) ? value.length > 0 : String(value ?? '').trim() !== ''))
        .slice(0, 10)
        .map(
          ([key, value]) => `
          <div class="pv-row">
            <span>${escapeHtml(labelFor(key))}</span>
            <div>${
              Array.isArray(value)
                ? value.map((v) => `<em>${escapeHtml(String(v))}</em>`).join('')
                : escapeHtml(String(value))
            }</div>
          </div>`
        )
        .join('');
      body = `<h4 class="pv-h2">${escapeHtml(record.title)}</h4>${rows}`;
    }

    target.innerHTML = `
      <div class="pv-frame">
        <div class="pv-browser"><span></span><span></span><span></span><em>leomabuku.me</em></div>
        <div class="pv-page">${body}</div>
      </div>
      <p class="pv-caption">${escapeHtml(section.pages.join(' · '))}</p>`;
  }

  function bind(section: Section): void {
    const form = panel.querySelector<HTMLFormElement>('[data-editor-form]');
    const record = activeRecordId ? section.records.find((r) => r.id === activeRecordId) : section.records[0];
    if (form && record) {
      form.addEventListener('input', () => {
        const values = readForm(form, section, record);
        if (section.kind === 'object') {
          drafts.set(section.id, values);
        } else {
          const list = section.records.map((r) => (r.id === record.id ? values : r.fields));
          drafts.set(section.id, list);
        }
        updatePreview(section, record);
      });
    }

    for (const btn of panel.querySelectorAll<HTMLButtonElement>('[data-section]')) {
      btn.addEventListener('click', () => {
        activeSectionId = btn.dataset.section ?? activeSectionId;
        activeRecordId = null;
        draw();
      });
    }

    for (const btn of panel.querySelectorAll<HTMLButtonElement>('[data-page-section]')) {
      btn.addEventListener('click', () => {
        const id = btn.dataset.pageSection;
        if (id && sectionById(id)) {
          activeSectionId = id;
          activeRecordId = null;
          draw();
        }
      });
    }

    for (const btn of panel.querySelectorAll<HTMLButtonElement>('[data-record]')) {
      btn.addEventListener('click', () => {
        activeRecordId = btn.dataset.record ?? null;
        draw();
      });
    }

    const search = panel.querySelector<HTMLInputElement>('[data-editor-search]');
    search?.addEventListener('input', () => {
      query = search.value.trim().toLowerCase();
      const caret = search.selectionStart ?? 0;
      draw();
      const next = panel.querySelector<HTMLInputElement>('[data-editor-search]');
      if (next) {
        next.focus();
        next.setSelectionRange(caret, caret);
      }
    });

    // --- Preview overlay: the same card, big, before publishing -------------
    const sheet = panel.querySelector<HTMLElement>('[data-preview-sheet]');
    const sheetBody = panel.querySelector<HTMLElement>('[data-sheet-body]');

    function fillSheet(width: 'mobile' | 'desktop') {
      if (!sheetBody) return;
      const live = panel.querySelector<HTMLElement>('[data-editor-preview]');
      // Clone the live card so the overlay always matches what is on screen.
      sheetBody.innerHTML = live ? live.innerHTML : '';
      const frame = sheetBody.querySelector<HTMLElement>('.pv-frame');
      if (frame) {
        frame.classList.toggle('is-mobile', width === 'mobile');
        frame.classList.remove('is-hidden');
      }
      for (const other of panel.querySelectorAll<HTMLButtonElement>('[data-sheet-width]')) {
        other.setAttribute('aria-pressed', String((other.dataset.sheetWidth ?? 'desktop') === width));
      }
    }

    panel.querySelector('[data-editor-preview-open]')?.addEventListener('click', () => {
      if (!sheet) return;
      sheet.hidden = false;
      fillSheet('desktop');
      document.body.classList.add('studio-sheet-open');
      sheet.querySelector<HTMLButtonElement>('[data-sheet-close]')?.focus();
    });

    panel.querySelector('[data-sheet-close]')?.addEventListener('click', () => {
      if (sheet) sheet.hidden = true;
      document.body.classList.remove('studio-sheet-open');
    });

    for (const btn of panel.querySelectorAll<HTMLButtonElement>('[data-sheet-width]')) {
      btn.addEventListener('click', () => {
        fillSheet(btn.dataset.sheetWidth === 'mobile' ? 'mobile' : 'desktop');
      });
    }

    for (const btn of panel.querySelectorAll<HTMLButtonElement>('[data-preview-width]')) {
      btn.addEventListener('click', () => {
        const mode = btn.dataset.previewWidth === 'mobile' ? 'mobile' : 'desktop';
        for (const other of panel.querySelectorAll<HTMLButtonElement>('[data-preview-width]')) {
          other.setAttribute('aria-pressed', String(other.dataset.previewWidth === mode));
        }
        const frame = panel.querySelector<HTMLElement>('[data-editor-preview] .pv-frame');
        frame?.classList.toggle('is-mobile', mode === 'mobile');
      });
    }

    panel.querySelector('[data-editor-reset]')?.addEventListener('click', () => {
      drafts.delete(section.id);
      draw();
    });

    const saveBtn = panel.querySelector<HTMLButtonElement>('[data-editor-save]');
    saveBtn?.addEventListener('click', async () => {
      const statusEl = panel.querySelector<HTMLElement>('[data-editor-status]');
      const content = drafts.get(section.id) ?? currentContent(section);
      const original = saveBtn.textContent;

      saveBtn.disabled = true;
      saveBtn.textContent = 'Publishing…';
      if (statusEl) {
        statusEl.className = 'studio-editor-status';
        statusEl.textContent = 'Sending the change to GitHub…';
      }

      try {
        const putRes = await fetch('/api/studio/site/save', {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ path: section.file, content }),
        });
        const result = (await putRes.json().catch(() => null)) as
          | { ok: boolean; message?: string; commitUrl?: string | null; error?: string }
          | null;

        if (putRes.ok && result?.ok) {
          drafts.delete(section.id);
          if (statusEl) {
            statusEl.className = 'studio-editor-status is-ok';
            statusEl.innerHTML = `Published. Cloudflare Pages is rebuilding and the site updates in about two minutes.${
              result.commitUrl
                ? ` <a href="${escapeHtml(result.commitUrl)}" target="_blank" rel="noopener">See the commit</a>`
                : ''
            }`;
          }
          draw();
          return;
        }

        // Explain the failure in the reader's terms, never a bare status code.
        const reason =
          result?.error === 'not_configured'
            ? 'Publishing needs GITHUB_TOKEN in Cloudflare Pages → Settings → Variables and Secrets, then a redeploy.'
            : (result?.message ?? `GitHub rejected the change (${putRes.status}).`);
        if (statusEl) {
          statusEl.className = 'studio-editor-status is-error';
          statusEl.textContent = reason;
        }
      } catch {
        if (statusEl) {
          statusEl.className = 'studio-editor-status is-error';
          statusEl.textContent = 'Could not reach the server. Check your connection and try again.';
        }
      } finally {
        saveBtn.disabled = false;
        saveBtn.textContent = original;
      }
    });
  }

  draw();
}
