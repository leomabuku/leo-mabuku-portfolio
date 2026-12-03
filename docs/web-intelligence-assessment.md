# Web and Portfolio Intelligence — architecture assessment

Date: 3 December 2026. Written before any implementation, as the brief asked.

Scope: what exists, what can be reused, what has to be extended, what has to be
built, and in what order. Every claim below was checked against the repository;
file paths are given so the claims can be re-checked.

---

## 1. What already exists and works

### Measurement

| Piece | Where | State |
|---|---|---|
| Page views | `functions/api/track.ts`, `src/scripts/track.ts` | Working. One beacon per route change, no cookie, no IP, device family + browser derived and the raw agent discarded, geography from Cloudflare, visitor hash salted **per day** |
| Storage | `db/schema.sql` → `visit_events` | Working, indexed on day, created_at, path, country |
| Report API | `functions/api/studio/analytics.ts` | Working: totals, unique visitors, daily trend, countries, cities, pages, referrers, devices, browsers, unread messages. Owner-only, aggregate only |
| Report UI | `src/scripts/studio-analytics.ts` | Working: range buttons (7/30/90/365), trend bars, tables, a privacy note. Tab is labelled **Visitors** |
| Tests | `scripts/studio-analytics.test.ts` | 12 tests, including "never returns anything that identifies a person" |
| Messages | `studio_messages` | Working, with unread count |

**What this means for the brief:** the privacy model is already the one the brief
asks for, and `visit_events` is the right table to build on. It does **not** need
replacing, and a second analytics store would be exactly the duplication the
brief warns against.

### Security and access

- Owner-only sessions: signed cookie (`_lib/session.ts`) plus a native bearer
  token path (`_lib/mobile.ts`).
- `guardMutation()` on every mutation: session, origin allow-list, JSON content
  type, audit log on refusal.
- Schema application from the Studio: `POST /api/studio/schema` runs
  `SCHEMA_STATEMENTS`, generated from `db/schema.sql` by
  `scripts/generate-schema.mjs`. Only `CREATE ... IF NOT EXISTS` today, so it is
  safe to re-run but it **cannot change an existing table**.

### Publishing

- One-record-one-file writes with validation shared by save and restore
  (`_lib/articles.ts`), a revision recorded per publish, releases, and rollback
  (`history/restore.ts`). Verified live.
- Article creation from Studio (Goal 3), with draft state.

### The assistant

- `functions/api/studio/ai/chat.ts`: multi-provider model chain (Workers AI,
  Groq, Gemini, Anthropic, OpenAI, OpenAI-compatible) with quota tracking and a
  task classifier that picks a model per job.
- Web search via DuckDuckGo HTML (`ai/_search.ts`) — no key, no billing.
- A site snapshot pasted into the prompt (`ai/_context.ts`): profile, projects,
  notes, routes, copy rules.
- `ai/apply.ts`: proposes changes, validates them hard, then commits to a branch
  and **opens a pull request**. There is no path in the codebase that writes to
  `master` from the assistant.
- Attachment reading: images (vision models) and text files.

**The assistant has no repository access at all.** It cannot read a source file,
list a directory, search for a symbol, look at a schema, or see a commit. Its
knowledge of the code is whatever was hardcoded into `_context.ts`.

---

## 2. What exists but is stale or wrong (found during this audit)

These are defects, not missing features, and they matter for the brief's "ground
every claim in actual files" requirement — right now the assistant would be
grounded in things that are no longer true.

1. **The assistant believes articles are `.astro` pages.** `ai/_context.ts` tells
   the model that a note is `portfolio-site/src/pages/notes/<slug>.astro` plus an
   entry in `src/data/notes.ts`, and gives it a scaffold for a new one. Articles
   have been JSON records since Goal 3.1. `ai/apply.ts` also *requires* a new
   note to carry a `src/data/notes.ts` entry; `src/data/notes.ts` is now a
   derived array with no per-note records, so that rule cannot be satisfied
   sensibly.
2. **`ALLOWED_DATA_FILES` in `ai/_lib.ts` still allows writing
   `src/data/notes.ts`**, a generated file, while **not** allowing
   `src/content/notes/<slug>.json`, the real article record. `checkNotesFile()`
   would reject the current `notes.ts` outright (it looks for note records with
   `title:`/`href:` keys) if it were ever re-written through that path.
3. **`preflightIssues()` in `ai/apply.ts` names dead paths** as the reason a
   change "would break the build" even though the paths no longer exist.

Net effect: the assistant's *implementation* mode can propose changes against a
file layout that the site left behind two goals ago. Any repository intelligence
work has to fix this first, or the new tools would inherit the same wrong map.

---

## 3. What does not exist at all

| Area in the brief | State |
|---|---|
| Interaction events (GitHub click, demo click, CV download, contact submit, external link, project/article view) | **No.** Only `page_view` exists, and `visit_events` has no `event` column |
| Traffic source classification (search / social / referral / direct), UTM | **No.** Only a raw `referrer_host` and only when non-null |
| Period-over-period comparison, anomalies | **No** |
| Per-project and per-article performance | **No** (only raw `path` counts) |
| Visitor journeys | **No** |
| Search Console | **No.** No Google OAuth, no token storage, no API client |
| AI analytics (evidence-based reports) | **No** |
| Repository map / search | **No** |
| Assistant modes (Research / Analysis / Planning / Implementation) | **Partial.** There is one conversational mode and a separate "propose then PR" action; no explicit mode, no read-only guarantee |
| Recommendation tracking | **No** |
| Technical health checks | **No** (and Goal 6 has not started, so nothing to coordinate *with* yet — this audit defines the seam) |
| Periodic reports | **No** |

---

## 4. Design decisions this assessment proposes

### 4.1 Events: extend `visit_events`, do not add a second table

One row per measured thing, with a small `event` column:

- `page_view` (everything recorded so far),
- `project_view`, `article_view` (derived server-side from the path, so the
  client cannot mislabel them),
- `github_click`, `demo_click`, `cv_download`, `external_link_click`,
  `contact_submit` (sent explicitly, allow-listed).

Why not a new table: every report in the brief is "how many of X per Y over a
date range", and X is a row in this table either way. A second table would
duplicate the privacy handling, the geography, the device derivation and the
indexes.

Migration: `ALTER TABLE visit_events ADD COLUMN event TEXT NOT NULL DEFAULT
'page_view'` (plus `target`, `source`, `utm_*`). The schema runner must learn to
run idempotent `ALTER`s, because it only does `CREATE ... IF NOT EXISTS` today.
That is a small, contained change to `schema/_statements.ts`.

### 4.2 Two measurement systems, never merged

Search Console reports Google's impressions and clicks. `visit_events` reports
Leo Studio's own measured visits. They count different things (impressions are
not visits; a click is not a recorded page view until the beacon lands) and they
will not agree. Every surface that shows both must label them as separate
sources. This will be enforced in the API response shape, not just the copy: the
two live under different keys with their own `source` and `measuredBy` fields.

### 4.3 Search Console needs a Google credential Leo must create

Search Console's API needs an OAuth client and a refresh token. That is:

1. a Google Cloud project with the Search Console API enabled,
2. an OAuth client (client id + secret) added as `GOOGLE_OAUTH_CLIENT_ID` /
   `GOOGLE_OAUTH_CLIENT_SECRET` secrets,
3. one authorisation by Leo in the browser,
4. the resulting refresh token stored in D1 (`studio_state`, encrypted or at
   minimum restricted to the server — never sent to the browser).

Steps 1–2 are external and cannot be done from this sandbox. That work is
**blocked on Leo**, and will be reported as blocked rather than done. The code
can be written and tested against a stubbed Google, so the only thing left when
the credential arrives is the authorisation click.

### 4.4 Repository intelligence: a map built from GitHub's tree API

The repository is not in the Worker's filesystem; it is in GitHub. The correct
primitive is already available with the existing `GITHUB_TOKEN`:

- `GET /repos/{repo}/git/trees/{sha}?recursive=1` — every path with a blob sha.
  One request for the whole repository.
- `GET /repos/{repo}/contents/{path}` — one file's text, on demand.

So: build a **repo map** (paths, kinds, sizes, plus extracted facts — routes,
API endpoints, tables, exports, imports) and store it in D1, keyed by the commit
sha it was built from. Files are fetched **on demand** by the assistant's tools,
not pasted in bulk. "Stale" becomes a comparison: map sha versus current head
sha, reported in the UI.

The cheapest useful extraction is static: page files under `src/pages`, endpoint
files under `functions/api`, AST-free regex facts (imports, exports, `SELECT`
table names). No parser dependency, no build step in the Worker.

### 4.5 Assistant modes

Mode is an explicit request field, not something inferred from the prose:

- **Research** and **Analysis** may only call read tools. Enforced server-side by
  giving those modes a tool set with no write tool in it.
- **Planning** is read-only too, and its output contract is a plan.
- **Implementation** may propose; applying still goes through the existing
  PR-branch path and still needs an explicit approval call.

That is the "read-only work must never become code modification" guarantee, made
structural rather than a promise in a prompt.

### 4.6 Technical health: on-demand first, and labelled

Goal 6's monitoring has not started. This assessment proposes that Web
Intelligence owns the *read-only measurements* (response time, broken internal
links, sitemap/robots presence, build status of the latest commit) and that Goal
6 owns *scheduling and alerting*. Every check will report whether it ran on
demand, on a schedule, or not at all — the brief explicitly forbids implying
continuous monitoring.

Core Web Vitals: the site already carries a Cloudflare Analytics token
(`PUBLIC_CF_ANALYTICS_TOKEN`). Whether real-user CWV is available depends on
that token's plan. Until verified, CWV will be marked **unavailable**, not
estimated.

---

## 5. Proposed order of work

| Step | Work | Depends on |
|---|---|---|
| 1 | Fix the stale assistant context and allowed paths (§2) | nothing |
| 2 | Event model: schema migration + `track.ts` + client intents + validation tests | nothing |
| 3 | 5.2 / 5.3: acquisition classification, page/project/article performance, period comparison, anomalies | step 2 |
| 4 | Analytics UI: Intelligence screen built on the existing Visitors tab | step 3 |
| 5 | Search Console: OAuth, token storage, API client, reports | **Leo's Google credential** |
| 6 | AI Analytics: evidence-structured reports over steps 3–5 | steps 3, 5 |
| 7 | Repo map + read tools + modes | step 1 |
| 8 | Live-site inspection and cross-checks (public content vs repository) | step 7 |
| 9 | Recommendation tracking, linked to changes and measured later | 6, 8 |
| 10 | Technical health, seam with Goal 6 | 9 |

Steps 1–4 are unblocked and are the first milestone. Step 5 is blocked on an
external credential; steps 6–10 do not need it to be *written*, but AI Analytics
is only honest with real data, so step 6 waits for step 5 to be authorised.

### Where the work actually stands (2 December 2026)

| Step | State | Notes |
|---|---|---|
| 1 | Done | Assistant context, allowed paths and preflight matched to the record-based article layout |
| 2 | Done | Event model, migration, tracker, validation tests |
| 3 | Done | Report rewritten: acquisition, per-project and per-article performance, non-overlapping comparison, action filter |
| 4 | Done | Web intelligence screen (four tabs) plus the Recommendations tab |
| 5 | **Blocked** | Needs Leo's Google authorisation. Nothing is simulated in its place |
| 6 | Done (own data only) | Analysis mode over the real report and files; Search Console numbers will slot in as a separate source when 5 unblocks |
| 7 | Done | Repository map, on-demand file reads, four modes enforced in two places |
| 8 | Partial | The assistant can read the published content and the repository; a scheduled cross-check of public HTML against the repo is not built |
| 9 | Done | Recommendation tracking with a required dismissal reason, a baseline at implementation, and a settle window before measuring |
| 10 | Not started | Deliberately held with Goal 6 |

Two decisions were changed by what the work found:

- **Modes are enforced by tool set, not by prompt.** The publish route refuses a
  proposal carrying a read-only mode (403 `read_only_mode`), and the chat route
  drops any changes the model returns in those modes. A model that ignores its
  instructions cannot therefore produce something publishable.
- **The recommendation list is read before analysis, not after.** Decided items
  are given to the model with their reasons, so a completed idea cannot come back
  as a fresh suggestion; the save route also refuses an exact duplicate by name.

---

## 6. Risks and limits worth stating now

- **Small numbers.** The site is a personal portfolio. Over 7 days, most
  per-page comparisons will be single digits, and "down 50%" can mean 2 visits to
  1. Every report will show the underlying count beside the percentage, and the
  AI will be instructed to refuse to call something a trend below a stated
  threshold rather than dress up noise.
- **The visitor hash is per day on purpose.** "New versus returning visitors"
  cannot be measured reliably across days and will therefore be reported as
  unavailable, not estimated. This is a deliberate privacy choice, not a gap to
  paper over.
- **Referrer data is partial.** Browsers strip referrers; "direct" is not a
  source, it is the absence of one. The UI will say so instead of guessing.
- **Search Console needs the property verified.** If `leomabuku.me` is not
  verified for Leo's Google account, the API returns nothing for it regardless of
  the credential.
