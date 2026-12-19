# Leo Studio — Complete Capability Reference

**Site:** https://leomabuku.me · **Studio:** https://leomabuku.me/studio/
**Version:** reconciled 19 December 2026; see `LEO_STUDIO_EVOLUTION_STATUS.md` for the verified implementation increment and remaining decisions
**Owner access:** GitHub OAuth, owner-only (`leomabuku`)

---

## 1. What Leo Studio is

Leo Studio is the private control room for this portfolio. It does four jobs:

1. **Answers the contact form's messages** — read, reply by email, archive.
2. **Edits the site's actual content** — every section, with a live preview before anything goes live.
3. **Lets you talk to the site in plain English** — an assistant that writes the files, shows you their exact contents, and publishes on your approval.
4. **Reports what visitors do** — privacy-first analytics with no cookies, no IP addresses, no cross-day tracking.

Everything runs on Cloudflare: Pages serves the site and runs the functions, D1 stores messages and analytics, KV tracks model quota, R2 holds uploaded images, and Workers AI answers without an API key.

### Access model

| Control | Behaviour |
| --- | --- |
| Login | GitHub OAuth, `read:user` scope only |
| Owner check | Only `leomabuku` (or `STUDIO_OWNER_LOGIN`) gets a session; anyone else is refused after the callback |
| Session | Signed HMAC cookie, 7-day expiry, `HttpOnly` |
| Everything else | Owner cookie or revocable mobile bearer session; mutations also require the Studio origin guard |

---

## 2. The ten sections

The Studio opens on a tab bar. Overview, Messages and Assistant are primary; Projects, Site Editor, Visitors, Notes, Audit Log, Media and Settings live behind **More** on a phone.

### 2.1 Overview

The front page of the control room.

- **Unread messages** count and **total messages** count, read live from D1.
- **D1 Database** status badge — Connected / Not configured.
- **Integrations panel** with a badge per service so a missing key is visible immediately rather than discovered as a failure later:
  - GitHub OAuth (owner-only sign-in)
  - Resend email delivery (contact form and replies)
  - Cloudflare Turnstile (contact form spam protection)
  - KV rate limiting

Use it as a first stop when something seems wrong: it tells you whether the problem is configuration or code.

### 2.2 Messages

Every contact form submission.

- Lists the newest 100: name, email, subject, message, status, timestamp.
- **Status control**: `unread` → `read` → `archived`.
- **Reply** sends an email straight from the Studio through Resend, using the stored address, and logs the action.
- If D1 is not bound the panel says so in words instead of showing an empty list.

### 2.3 Projects

A fast read-only view of all 8 case studies.

- Name, year, status, featured flag, first five technologies, and a link straight to the live page.
- Sourced from `/api/studio/content`, so it reflects the deployed site, not a cached assumption.
- To *change* a project, use the Site Editor (section: Projects) or ask the Assistant.

### 2.4 Assistant — the AI that edits the site

The centrepiece. A chat panel that reads the real content, drafts the actual files, and shows you every line before anything is published.

**What it can do**

- Change any field in the editable files (see §3 for the full list).
- Add, remove or rewrite a project, role, qualification, certification, skill group or hackathon.
- Write a **new note page** — a complete `.astro` article that matches the existing design system, plus its entry in the notes index, in one proposal.
- Change the **hero** — headline, description, portrait path, both buttons, the achievement badge.
- Read an **image you attach** and act on it: attach a photo and say "make this my hero portrait" and it uploads, then sets the path.
- Read a **text file you attach** — a brief, a prompt, Markdown, JSON, code — and treat it as part of the request.
- **Search the web** when a request needs outside facts, and cite what it used.

**How a request flows**

1. **You type (or attach).** Up to three files per message: images up to 5 MB, text files up to 200 KB. Binary files are refused by name, not silently dropped.
2. **The request is classified.** The router decides what kind of job this is — conversation, small copy edit, structured edit, new page, large rewrite, or image reading — before choosing a model.
3. **A model is chosen.** The cheapest free model that can actually finish that job, ordered by capability, not by whatever happens to be first in the list.
4. **The proposal is validated.** Every file path is checked against the allowlist, every file size against the cap (4 files, 120 KB each), JSON against its schema, note pages against the rule that they must also be indexed. Anything that would break the build is refused *before* you see a publish button.
5. **You review.** The reply explains what changed, and you see the exact contents of every file it would write before anything leaves the Studio.
6. **You publish.** The assistant sends a `studio/ai-*` branch and opens a pull request. The Site Editor's validated direct-edit path is separate; merging remains a human decision.

**What it will never do**

- Touch a file outside the allowlist.
- Publish a proposal that fails preflight (a note page without its index entry, a duplicate slug, a broken JSON shape).
- Silently swap models. If your pick is down you are told, and the fallback is named in the reply.
- Spend money on a paid model unattended — paid models are only used when you pick them.

**Attachments, in detail**

| Type | Limit | What happens |
| --- | --- | --- |
| JPEG, PNG, WebP, AVIF | 5 MB | Uploaded to your storage first, then handed to a vision model, which is told the new path |
| Text, Markdown, JSON, `.astro`, `.ts`, `.css`, `.js`, `.yml` | 200 KB | Strictly decoded UTF-8, wrapped in a filename banner inside the prompt |
| Anything binary (PDF, zip, docx) | — | Refused with the filename and the reason |

An uploaded image is **live immediately** — before you publish anything — because it goes to R2, not to the repository.

**Model picker and quota**

- **Auto** is the default: free models first, then automatic failover if one is down or out of quota.
- Every reachable model is listed with its free/paid status and how much of today's allowance is used (`12 of 20 today`, or `free tier` where the provider publishes no per-model cap).
- A bar shows the percentage of the daily allowance consumed for the selected model.
- Provider diagnostics separate failed attempts from successful local quota use and show bounded average/max latency when KV telemetry is available. These are best-effort local observations, not provider-side billing measurements.
- A model that recently failed is marked **failed recently** with the reason, and Auto skips it.
- Some models are marked **pick only, never auto** — paid or experimental ones that should never be chosen unattended.

**Models wired in (26 static catalogue entries, plus opt-in discovery)**

| Provider | Models | Free tier |
| --- | --- | --- |
| Workers AI (binding, no key) | Llama 3.3 70B, GPT-OSS 20B, GPT-OSS 120B, Llama 4 Scout, Llama 3.2 Vision, GLM 4.7 Flash, Qwen 2.5 Coder 32B, Mistral Small 3.1 | 10,000 Neurons/day, shared |
| Groq | GPT-OSS 120B, GPT-OSS 20B | ~1,000 and ~14,400 requests/day |
| Gemini | 3.8 Flash, 3.5 Flash-Lite | 20 RPD and 500 RPD |
| NVIDIA | Nemotron 3 Ultra, GLM 5.3 Flash, Nemotron 3.5 Lightning | opt-in trial endpoints |
| SambaNova | Llama 3.3 70B, DeepSeek V3.1 | opt-in trial endpoints |
| Cohere | Command A+, Command A | opt-in trial endpoints |
| OpenRouter | free router, Gemma 4 31B | 50/day (1,000/day at $10 lifetime) |
| Mistral | Small | free experimental tier, pick only |
| Anthropic | Sonnet 5.5, Haiku 5.5 | paid key |
| OpenAI | GPT-5.6 Terra | paid key |
| DeepSeek | V4.1 Flash | paid key, pick only |

**Vision** is available on Llama 3.2 Vision, Llama 4 Scout, Mistral Small, both Gemini models, Gemma 4, Claude Sonnet and Haiku, and GPT-5.6 Terra. When an image is attached, models that cannot see are dropped from the chain entirely — an image is never silently ignored.

**Web search**: a key-free DuckDuckGo lookup runs only when the request genuinely needs outside facts. The reply states whether it ran and how many results it used, or exactly why it did not. It never fails the chat.

### 2.5 Site Editor

The direct, no-AI path to changing content. This is the one that works well today and is the recommended way to make a quick edit.

- Lists every real section of the site, generated from the data files themselves — the editor cannot show a section that does not exist or miss one that does.
- Per section: a description, every field with a human label, and which pages it appears on.
- **Live preview card** that renders the values as they will appear on the portfolio, with a **Phone / Desktop** toggle. Hero has a faithful preview including the portrait, both buttons and the badge.
- **Preview** button opens the full preview; **Publish to site** commits only that file.
- **Discard** reverts unsaved changes; an **Unsaved draft** badge warns you before you navigate away.
- **Image fields** get two controls: **Upload new image** (from your phone camera roll or files) and **Choose existing** (a thumbnail grid of everything already on the site).
- Validation before writing: required fields cannot be blank, project slugs must be unique and URL-safe, the hero portrait must be a real site path, lists must stay lists, `profile.json` must keep the owner name, and no file may exceed the size cap.

### 2.6 Visitors

Privacy-first analytics. There is no cookie banner because there is nothing to consent to.

- **Totals**: views, unique visitors, countries, unread messages.
- **Ranges**: 7 days, 30 days, 90 days, 12 months.
- **Daily trend** bar chart.
- **Breakdowns**: countries, cities, pages, referrers, devices, browsers.
- **What is never stored**: IP address, user agent string, exact position, or a cross-day identifier. The unique-visitor id is a salted hash that rotates daily, so one day can be counted without ever linking a person across days.
- Visitors sending Global Privacy Control or Do Not Track are counted with no location at all.

### 2.7 Notes

The writing index.

- All 9 article JSON records with title, date, topic, tags, and a link to read each one live.
- Create or edit an article through the Notes article editor or the Assistant. The article page and notes index are generated from the record; they are not separate hand-written TypeScript sources.

### 2.8 Audit Log

A record of what the Studio did, from D1.

- Every publish, upload, reply, status change and sign-in, with actor, action, target, detail and timestamp.
- This is your undo-adjacent safety net: if a change looks wrong, the log tells you exactly what happened and when.

### 2.9 Media

The media section lists repository artwork and R2 uploads, supports upload and delete operations, and shows whether an uploaded file is already live. Cleanup remains a dry-run safety feature unless explicitly configured and reviewed.

### 2.10 Settings

Settings contains provider and integration diagnostics, assistant preferences and memory, temporary testing access, schema status, and account/session controls. Bindings and keys are reported as configuration facts, not as proof of an end-to-end provider check.

---

## 3. Exactly what content is editable

Eight JSON data files plus individual article JSON records, all writable from the Studio through the validated publishing paths.

| Section | File | Kind | Appears on |
| --- | --- | --- | --- |
| **Hero (home page)** | `src/data/hero.json` | object, 16 fields | `/` |
| **Profile & contact** | `src/data/profile.json` | object, 12 fields | `/`, `/about/`, `/contact/`, `/resume/` |
| **Experience** | `src/data/experience.json` | list, 5 records | `/`, `/about/`, `/resume/` |
| **Education** | `src/data/education.json` | list | `/about/`, `/resume/` |
| **Certifications** | `src/data/certifications.json` | list | `/about/`, `/resume/` |
| **Skill groups** | `src/data/skillGroups.json` | list, 5 groups | `/`, `/about/`, `/resume/` |
| **Hackathons & awards** | `src/data/hackathons.json` | list | `/`, `/about/` |
| **Projects** | `src/data/projects.json` | list, 8 case studies | `/`, `/work/`, `/work/<slug>/` |
| **Article records** | `src/content/notes/<slug>.json` | object per article | `/notes/`, `/notes/<slug>/` |

**Hero fields** — the full list, because this is the one you edit most:

`eyebrow`, `headline` (a newline is a line break; the second line renders italic), `description`, `portrait`, `portraitAlt`, `captionName`, `captionRole`, `toplineLeft`, `toplineRight`, `primaryCtaLabel`, `primaryCtaHref`, `secondaryCtaLabel`, `secondaryCtaHref`, `highlightTitle`, `highlightBody` (a newline is a line break), `highlightHref`.

Note pages live in `src/pages/notes/` and the index is derived from the article records. The generated page and index are not independent editing surfaces; publish the record through the validated Site Editor or Assistant path.

---

## 4. Image uploads

Two ways in — the Site Editor's image fields, and attaching a photo in the Assistant. Both use the same endpoint and the same rules.

- **Where it goes**: Cloudflare **R2** (`STUDIO_MEDIA` bucket). Falls back to the repository only if R2 is unavailable.
- **How it is served**: `/uploads/<name>` is answered by `functions/uploads/[[path]].ts`, which reads the bucket and sets a one-year immutable cache. The image is deliberately **not** in the repository.
- **When it is live**: immediately. No rebuild, no waiting. Publishing a section only points the page at it.
- **One consequence worth knowing**: because the file is not built, `npm run audit` cannot verify an R2 image at build time. It counts those references separately and says so, rather than reporting a false "missing asset".
- **Limits**: 4 MB, JPEG/PNG/WebP/AVIF only. The type is read from the **bytes**, not the filename, so a mislabelled file cannot sneak through.
- **Names**: generated, dated and ASCII-safe (`portrait-2026-12-03.jpg`) — never a name that could collide.
- **Never overwrites artwork.** A phone photo does not replace `portrait.webp`; it becomes a new file. Old blobs in git history are permanent bloat, and the original is kept.
- **Free tier**: 10 GB storage, 1M Class A and 10M Class B operations a month. Hundreds of photos, comfortably.

---

## 5. What publishing actually does

| Action | Path | Time to live |
| --- | --- | --- |
| Upload an image | Studio → R2 | immediate |
| Publish a section (Site Editor) | Studio → validated GitHub commit to `master` → Pages rebuild | ~1–2 minutes |
| Publish an assistant proposal | Studio → `studio/ai-*` branch and pull request; a human merges it | PR preview, then merge |
| Someone sends the contact form | Cloudflare Function → email, and D1 inbox copy when `STUDIO_DB` is bound | immediate |
| A visitor loads a page | Cloudflare Pages + analytics event | immediate |

The legacy `PUT /api/studio/profile` route now delegates to the same validated Site Editor publishing pipeline, including SHA conflict protection and revision history. New edits should use `PUT /api/studio/site/save` directly.

Two GitHub Actions workflows also run: `validate-portfolio.yml` (tests and a production build on every push) and `refresh-portfolio.yml` (pulls the Google Docs résumé nightly and commits refreshed content).

---

## 6. Reliability: how failures are handled

This matters more than any feature, because a control room that fails mysteriously is worse than no control room.

- **Every model gets tried, or you get an explanation.** No bare `(502)`. A failure names the provider, the model, the reason, and what to do next — missing key, no binding, quota exhausted, provider down.
- **Automatic failover.** If the chosen model is down or out of quota, the next capable one takes over, and the reply says it did.
- **Quota is remembered.** KV counts requests per model per day, so the picker shows real remaining allowance and Auto skips models that are spent.
- **Failures are remembered too.** A model that erred is marked in the picker with the reason.
- **Validation before publishing.** The assistant's proposals are checked against path allowlists, size caps, JSON schemas and cross-file rules (the article record and its generated index must agree) before you are offered a publish button.
- **Honest fallbacks.** Search that did not run is reported. Storage that fell back to GitHub is reported. A missing D1 binding is a sentence, not an empty list.

---

## 7. Version history and rollback

Every publish from the Site Editor or the Assistant records the state it replaced. Legacy profile updates also use that publisher and preserve fields omitted by the partial-update request.

- **Changes tab**: each publish, which fields changed, and a field-level diff ("headline: `From a question.To a working system.` → `From a question.\nTo a working system.`").
- **Restore this version**: puts the previous values back exactly, as a new publish. The restore is itself recorded, so an undo can be undone.
- **Roll back this release**: reverts every file in one publish together.
- **Conflict guard**: if a newer publish has changed the same file, the restore refuses unless forced, so newer work cannot be silently discarded.
- **Undo this publish**: offered in the Site Editor immediately after a publish, so a mistake is one tap from being reversed.
- **Publishing tab**: every publish with its commit and status.

History lives in two D1 tables, `content_revisions` and `content_releases`, created by the schema step in the Studio. Without D1 the publish still succeeds; only the history is missing, and the response says so.

## 8. Recommended next

Ordered by value for effort, with the reasoning.

### Do first — small, high value

1. **Test the R2 upload end to end.** It is the newest path and the one you will use most. Confirm the editor says *"Uploaded and already live"* and that the R2 dashboard's Class A operations tick up. If it says "Committed to the repository" instead, the binding name or the deployment is wrong.
2. **Add a "revert this section" button.** The audit log already knows the previous content. A one-tap revert turns the biggest remaining risk — publishing a bad edit from a phone — into a non-event.
3. **Verify hero validation with a bad edit.** Try clearing the headline or setting the portrait to `https://…` and confirm it refuses with a readable sentence. Validation that has never been tested flickers between "working" and "theoretically working".
4. **Make the Sites tab live.** It is the one piece of the navigation that is still read-only in spirit — a link out rather than a tool.

### Do next — the assistant's remaining rough edges

5. **Give the assistant a diff view.** Right now you see proposed file contents. A side-by-side *what changed* (added/removed lines only) would make reviewing a 300-line JSON rewrite from a phone practical, and reduce the chance of publishing something you did not read.
6. **Let the assistant see images it produced or changed.** It can read an uploaded image but cannot look at the site afterwards to check the result. A "show me the hero as it is now" step would close that loop.
7. **Note pages: render, don't hand-write.** The assistant currently writes a 60-line `.astro` file from a template. A small MDX or data-driven note pipeline would make a new article one short JSON record instead of code, which would remove most of the remaining failures on that task.
8. **Per-task model pinning.** Auto is good now, but you may want "always use Gemini Flash for writing, always the cheap model for copy edits" as a saved preference rather than a classification.

### Do later — the bigger moves

9. **Version history in the Studio.** D1 already stores audit rows. Storing the previous content alongside each publish gives you a visual history and a rollback, without touching GitHub.
10. **Content off GitHub (the full Cloudflare migration).** The remaining GitHub dependency is the content store, because Astro pre-renders from files at build time. Moving it means moving the build to Workers Builds and putting content in D1. Real work, real gain in speed, real cost: git history stops being your backup. Worth doing once the revert button exists.
11. **Scheduled social/résumé sync.** `refresh-portfolio.yml` already pulls the Google Doc nightly. The same pattern could draft a note from your recent work and leave it for review.

### Deliberately not recommended

- **A visual page builder.** The site is designed, not assembled. Dragging sections around would break the layout faster than it fixed it.
- **Open registration or multi-user access.** The audit log and the allowlist both assume one owner. Multi-user would need real roles, and there is no need.
- **Clearing the old `.png` portrait mismatch by pointing everything at one file.** There are two portrait paths in the data (`profile.avatar` and `hero.portrait`). Unifying them is a five-minute job, but it should be done with a deliberate decision about which file survives, not as a side effect.

---

## 9. Reference: API routes

All authenticated unless stated.

| Route | Method | Purpose |
| --- | --- | --- |
| `/api/studio/auth/login` | GET | Start GitHub OAuth |
| `/api/studio/auth/callback` | GET | Owner check, issue session |
| `/api/studio/auth/logout` | POST | Clear session |
| `/api/studio/auth/me` | GET | Session status |
| `/api/studio/overview` | GET | Counts and integration badges |
| `/api/studio/messages` | GET / PATCH | List messages, change status |
| `/api/studio/reply` | POST | Send a reply email |
| `/api/studio/content` | GET | Projects and notes summary |
| `/api/studio/analytics` | GET | Aggregated visits (`?days=7\|30\|90\|365`) |
| `/api/studio/audit` | GET | Audit log |
| `/api/studio/profile` | GET / PUT | Read and write the profile file |
| `/api/studio/site/manifest` | GET | Every editable section, generated |
| `/api/studio/site/save` | PUT | Validate and commit one section |
| `/api/studio/media/upload` | POST | Store an image, return its path |
| `/api/studio/media/list` | GET | Every image on the site |
| `/api/studio/history` | GET / POST | Revisions for a file, or one revision's full diff |
| `/api/studio/history/releases` | GET | Publishing history with commit and status |
| `/api/studio/history/restore` | POST | Restore a revision or a release, with dry run and conflict guard |
| `/api/studio/ai/chat` | POST | Ask the assistant |
| `/api/studio/ai/apply` | POST | Publish an approved proposal |
| `/api/studio/ai/check` | GET | Provider and model status, quota, failures |

---

## 10. Reference: configuration

| Variable / binding | Needed for | Notes |
| --- | --- | --- |
| `STUDIO_SESSION_SECRET` | sign-in | HMAC key for session cookies |
| `GITHUB_CLIENT_ID` / `GITHUB_CLIENT_SECRET` | sign-in | GitHub OAuth app |
| `STUDIO_OWNER_LOGIN` | access | Defaults to `leomabuku` |
| `STUDIO_DB` (D1) | messages, analytics, audit | Bind the database |
| `STUDIO_MEDIA` (R2) | image uploads | Bind the bucket named exactly this |
| `STUDIO_CACHE` (KV) | quota counters | Optional; fails over without it |
| Workers AI binding | free AI | No key, no card |
| `GITHUB_TOKEN` | publishing | Contents: read and write |
| `GROQ_API_KEY` | free AI | Recommended second provider |
| `GEMINI_API_KEY` | free AI, vision | 20 RPD on Flash — scarce |
| `RESEND_API_KEY` | email | Contact form and replies |
| `TURNSTILE_SITE_KEY` / `TURNSTILE_SECRET_KEY` | spam protection | Contact form |
| `AI_MAX_TOKENS` | AI output ceiling | 1024–32000, default 16000 |

---

*Written 3 December 2026 against `master` at `b0d0f85`. Anything not in this document is not built yet — this describes what exists, not what is planned.*
