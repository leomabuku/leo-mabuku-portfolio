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
              <p class="studio-eyebrow" style="margin:0 0 0.6rem;">Live preview</p>
              <div data-editor-preview></div>
            </div>
          </div>
        </section>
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

  function updatePreview(section: Section, record?: Record): void {
    const target = panel.querySelector<HTMLElement>('[data-editor-preview]');
    const form = panel.querySelector<HTMLFormElement>('[data-editor-form]');
    if (!target || !form || !record) return;

    const values = readForm(form, section, record);
    const rows = Object.entries(values)
      .filter(([, value]) => (Array.isArray(value) ? value.length > 0 : String(value ?? '').trim() !== ''))
      .map(
        ([key, value]) => `
        <div class="studio-preview-row">
          <span class="studio-preview-key">${escapeHtml(labelFor(key))}</span>
          <div class="studio-preview-value">${
            Array.isArray(value)
              ? value.map((v) => `<span class="studio-chip">${escapeHtml(String(v))}</span>`).join('')
              : escapeHtml(String(value))
          }</div>
        </div>`
      )
      .join('');

    const titleKey = ['name', 'title', 'qualification'].find((k) => k in values);
    const heading = titleKey ? String(values[titleKey] ?? '') : section.label;

    target.innerHTML = `
      <div class="studio-preview-card">
        <p class="studio-preview-heading">${escapeHtml(heading)}</p>
        ${rows}
      </div>
      <p class="studio-editor-meta" style="margin-top:0.75rem;">${escapeHtml(
        section.pages.join(' · ')
      )} will show this after publishing.</p>
    `;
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

    panel.querySelector('[data-editor-reset]')?.addEventListener('click', () => {
      drafts.delete(section.id);
      draw();
    });

    panel.querySelector('[data-editor-save]')?.addEventListener('click', async () => {
      const statusEl = panel.querySelector<HTMLElement>('[data-editor-status]');
      const content = drafts.get(section.id) ?? currentContent(section);
      if (statusEl) statusEl.textContent = 'Publishing to GitHub…';
      const putRes = await fetch('/api/studio/site/save', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ path: section.file, content }),
      });
      const result = (await putRes.json().catch(() => null)) as
        | { ok: boolean; message?: string; commitUrl?: string | null }
        | null;

      if (putRes.ok && result?.ok) {
        drafts.delete(section.id);
        if (statusEl) {
          statusEl.textContent = 'Published. Cloudflare Pages is rebuilding, live in about two minutes.';
        }
      } else if (statusEl) {
        statusEl.textContent = result?.message ?? 'Publish failed. Check GITHUB_TOKEN in Cloudflare Pages.';
      }
    });
  }

  draw();
}
