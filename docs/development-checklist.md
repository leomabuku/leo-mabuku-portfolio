# Leo Studio — Development Checklist

Last updated: 3 December 2026 (an article can be created in Studio end to end; Goal 3 complete)

**Rule for this document:** a goal is `Completed` only when the whole goal is
implemented, tested, and verified against the real system. Partially finished
work stays `In Progress`. Nothing here is marked complete because code exists.

---

## Goal 1 — Reliability and security

**Status: In Progress**

| # | Task | Status | Evidence |
|---|------|--------|----------|
| 1.1 | Owner-only authentication (OAuth state check, owner login check) | Completed | `auth/login.ts`, `auth/callback.ts`; `studio-security.test.ts` |
| 1.2 | Session integrity: signed cookie, expiry, tamper rejection | Completed | `_lib/session.ts`; tested |
| 1.3 | Constant-time signature and OAuth state comparison | Completed | `_lib/security.ts` `timingSafeEqual`; both call sites tested |
| 1.4 | CSRF protection on every mutation endpoint | Completed | `guardMutation()` on all 11 mutations; each one tested refusing a forged request |
| 1.5 | Session revocation ("sign out everywhere") | Completed | `studio_state.revoked_before`; tested |
| 1.6 | Auth endpoint failure handling (no silent redirects, no token in URL) | Completed | `auth/callback.ts`; tested |
| 1.7 | Rate limiting on sign-in | Completed | 20 attempts per 10 minutes per address; tested |
| 1.8 | Every mutation endpoint tested | Completed | 24 of 24 Studio endpoints covered |
| 1.9 | Browser/server protocol contract tested | Completed | `studio-client-contract.test.ts` sends the client's real request into each handler |
| 1.10 | Settings page: live readiness of every dependency | Completed | `studio-settings.ts`, `auth/revoke.ts` |
| 1.11 | Minimise `GITHUB_TOKEN` scope | Completed | Leo confirmed a fine-grained token; the sandbox credential reports no OAuth scopes, which is the fine-grained signature. Verified live in Settings. |
| 1.12 | Diagnose daily `refresh-portfolio` failure | Completed | Not flaky. `npm run refresh` rewrites `src/data`, the résumé PDF is generated from that data, and the workflow never rebuilt it — so the drift test failed every time Drive changed a field. Fixed by `npm run resume` before `npm test`, and the PDF is now committed with the data. Reproduced and confirmed locally. |
| 1.14 | Verify the publishing credential against GitHub, not its presence | Completed | `_lib/github.ts`; 9 tests covering 401, 403, 404, read-only, unreachable |
| 1.13 | CI runs tests, typecheck and HTML audit on push to master | Completed | `validate-portfolio.yml` |

## Goal 2 — Publishing safety and recovery

**Status: Completed**

| # | Task | Status | Evidence |
|---|------|--------|----------|
| 2.1 | Record the state each publish replaces | Completed | `content_revisions`, `content_releases` |
| 2.2 | Field-level diff viewer | Completed | `_lib/history.ts`, `studio-history.ts` |
| 2.3 | Restore a previous revision | Completed | `history/restore.ts` |
| 2.4 | Roll back a whole release | Completed | `history/restore.ts` |
| 2.5 | Undo the publish just made | Completed | `studio-editor.ts` |
| 2.6 | Conflict guard against discarding newer work | Completed | Refuses unless `force` |
| 2.7 | Restores are themselves undoable | Completed | Recorded as `source = 'restore'` |
| 2.8 | Publishing history with commit and status | Completed | `history/releases.ts` |

## Goal 3 — Complete content management

**Status: Completed** (3 December 2026; navigation and footer editing deferred by Leo's decision and tracked separately as 3.7)

Decision: navigation and footer stay hardcoded for now. Editable nav and footer
are a separate, later, carefully tested change. Priority is the article editor
and SEO.

| # | Task | Status | Evidence |
|---|------|--------|----------|
| 3.1 | Articles become data instead of eight hand-written pages | Completed | `src/content/notes/<slug>.json` × 8, extracted byte for byte by `scripts/migrate-notes.mjs`; one route, `src/pages/notes/[slug].astro`. Every rendered article compared against the pre-migration build: 8/8 identical in parsed tags, attributes and text |
| 3.2 | Article editor: open, edit, archive, publish a note | Completed | `articles` section in `site/manifest.ts`; `_lib/articles.ts` validation shared by save and restore; `studio-editor.ts` publishes one record to one file; 9 browser-level tests in `studio-article-editor.test.ts`, 21 handler tests in `studio-articles.test.ts` |
| 3.3 | Publishing an article is recorded and reversible | Completed | Save path records a revision; undoing the publish that *created* an article deletes the file instead of writing an empty one (`history/restore.ts`) |
| 3.4 | Page-level SEO: title, description, social image per article | Completed | `seo` group on the record feeds `BaseLayout`; validated (site-relative social image, no traversal). Per-article `og:type=article` |
| 3.5 | Structured data review for articles and case studies | Completed | `BlogPosting` for articles and `SoftwareSourceCode` for case studies are now their own JSON-LD nodes. Both used to be spread into the site-wide `Person` node, which told search engines the *person* was called "From an Idea to TongaLang" |
| 3.6 | Articles appear in the Studio's Notes tab as a real list | Completed | `content.ts` reads the article records; 8 notes, 8 projects on a live server |
| 3.8 | Create a brand-new article in Studio, end to end | Completed | New-article dialog → `POST /api/studio/notes/create` → the editor opens the new record as a draft → write, preview, publish → it appears on `/notes/`, in the feed, in the sitemap and with `BlogPosting` structured data. Verified on a running Worker with a real local D1: created → indexed → published → **28 pages built with the article present** → undone → back to 27 |
| 3.7 | Editable navigation and footer | Deferred by decision | |

### Goal 3 verification, in detail

The eight article pages were the reason this could not be rushed: they are
indexed, and a silent markup change is a real cost. So the pages were rendered
before the migration, saved, and compared afterwards by parsing both and
comparing every tag, every attribute and the full text of `<main>`.

That comparison is what found four defects the build could not:

1. **The same 7/1 split in the hero wrapper.** Seven articles used `<section>`
   and one used `<header>`; the extraction dropped the tag and the new route
   emitted `<header>` for all eight.
2. **`<br>` became `<br/>`** through reserialisation.
3. **One code sample lost two lines.** Astro had been reading `{ … }` inside a
   `<pre>` as an expression and silently dropping it. The rendered page had been
   wrong since the article was written; the record now holds what the author
   wrote.
4. **A JS template literal was showing as text** — the old pages wrapped one code
   sample in `` {`…`} `` to escape the braces, and that wrapper was rendered.

Running the real Cloudflare runtime, rather than only the unit tests, found two
more that would have taken the whole Studio down in production:

5. **`import.meta.glob` does not exist in the Functions bundle.** It is an
   Astro/Vite transform; a plain bundler leaves it `undefined`, so every API
   route threw on start. Replaced with a generated static import list
   (`scripts/generate-notes-index.mjs`, run before every build).
6. **The manifest sent `order` as text**, so publishing an unchanged article was
   refused with "the reading order must be a number".

The browser-level tests found two the handler tests could not:

7. **A draft for an article was stored as the whole list**, so the first publish
   of an edit would have written an array into an article file.
8. **The success message was erased by the redraw** that follows a publish, so
   Leo would have seen a publish with no confirmation and no undo button.

Three rules are now enforced where the damage would happen: a publish writes one
record to one file; the hero and layout travel with the record so an edit cannot
erase them; and the reading order is editorially fixed by `order`, not re-sorted
by date at each call site.

### Goal 3 verification: creating an article

Creating an article is the one task where "the API returned 200" means almost
nothing. Two files have to change together — `notes/<slug>.json` and the
generated index that imports it — and the article then has to be absent from the
site while it is unwritten and present the moment it is published. So it was run,
not read:

1. **Signature.** `scripts/studio-notes-create.test.ts` (22 tests) against the real
   handler: both files in **one** Git tree so they land in one commit; the index
   byte-identical to what `npm run notes:index` produces, which is what
   `notes:check` compares in CI; `force: false` on the ref move, so a branch that
   moved underneath is reported rather than overwritten; a title already in use
   gets `-2`; a failed index read creates **no** blob at all; a title with no
   letters or numbers is refused *before* the token check, so a bad title never
   reads as a misconfiguration.
2. **Round trip.** `scripts/article-hero.test.ts` parses and re-renders the hero of
   all eight published articles: byte-identical for 8/8. Without that, opening an
   article and pressing Publish would rewrite live markup for no reason.
3. **The whole flow in a browser DOM** (`studio-article-editor.test.ts`, 19 tests):
   New article → type a title → the address updates as it is typed → create →
   the dialog closes and that article is the one open → write → publish → the
   payload goes to that article's own file, with the typed hero rendered as
   markup → undo is offered.
4. **The real runtime.** The built Functions bundle was run under Wrangler with a
   real local D1, and GitHub was stood in for at the HTTP level so the handler
   made its real calls. Created a draft → built the site → **the article was
   absent from `/notes/`, from `rss.xml`, from the sitemap and had no page** →
   published it → **28 pages built, the article present in all four places with
   its hero and `BlogPosting`** → undid the release → back to 27 pages and out of
   the index.

That live run found four defects the 459 unit tests could not:

1. **Undo refused every new article.** The release named the index, and the index
   was not in the set of paths a restore accepts — so the button History offered
   always answered "not a file the Studio restores". The index is now restorable,
   deliberately: it holds no writing of its own and restoring an older copy is
   exactly how an article leaves the site.
2. **A creation could never be rolled back as a release.** The release named the
   new record, whose state *before* the release does not exist; a rollback of a
   multi-file release stops at the first file it cannot resolve. The release now
   names only files that have a "before".
3. **An unreadable file was treated as an absent one.** Restore read "no content"
   as "this file did not exist", so a failed read could have written an empty file
   over a live one. That is now a 502.
4. **A new article would have gone live with placeholder copy.** Creation has to
   commit something, and `publishedArticles` filtered only on `archived`, so a
   shell with a placeholder summary would have appeared on `/notes/` and in the
   feed as soon as Cloudflare deployed. A created article is now `draft: true`:
   no page, no index entry, no feed item, no sitemap entry. Publishing means
   clearing that flag, and clearing it re-runs every body rule — an empty article
   cannot be published.

Two smaller ones, both caught by the new tests rather than by the live run: the
*Body* fieldset rendered with no control in it (the body is its own group, so the
lookup never found it), and clearing the eyebrow on publish — the stored eyebrow
was spread *before* the rebuilt hero, so the generic template overwrote it and the
topic silently left the eyebrow of every article that named one.

## Goal 4 — Media management

**Status: In Progress**

| # | Task | Status | Evidence |
|---|------|--------|----------|
| 4.1 | Upload to R2 with type and size checks | Completed | `media/upload.ts`, already tested |
| 4.2 | List images with usage from the real content files | Completed | `media/_usage.ts`; `studio-media.test.ts` |
| 4.3 | Unused detection | Completed | `unused` / `unusedCount` in the list response |
| 4.4 | Safe delete: refuses an image in use, names every use | Completed | `media/delete.ts`; 409 with usage list |
| 4.5 | Repository art cannot be deleted from the Studio | Completed | 422 for `/images/*` |
| 4.6 | Media panel in the Studio UI | Completed | `studio-media.ts`; 14 browser-level tests in a real DOM |
| 4.7 | Previews, filters, search, copy path | Completed | Panel; 4:3 thumbnails, used/unused filter |
| 4.8 | Upload from the panel with type and size checks | Completed | Verified live against a local R2 bucket |
| 4.9 | Organised storage (folders, naming) | In Progress | Names are dated and sanitised; no folders yet |
| 4.10 | Replacement without breaking references | Not Started | |

### Goal 7 evidence
Server side is **verified**, not assumed. Against a real local D1 on a running
server: browser minted a code → app exchanged it for a token → the token read the
overview and reached content validation on a publish with no cookie and no
Origin → the same code was refused on reuse → "sign out everywhere" made the
token fail with a readable reason.

The Kotlin is **not compiled**: this environment has no JDK, Gradle or Android
SDK, and downloads are blocked. Static checks only (delimiters, imports,
packages). The first Gradle sync is the real test, and the checklist says so.

### Goal 4 evidence
Verified against a running server with a real local R2 bucket: upload → listed
as unused → dry-run delete → confirmed delete. Deleting the real hero image was
refused with 409 and named `/` as the page that would break.

Two defects were found by testing rather than by reading:
- the delete request reached `/api/studio/media` and got 405 — the file maps to
  `/api/studio/media/delete`. A mocked test could not see this; the live server did.
- an unconfirmed delete returned HTTP 200 with `ok: false`, which a client would
  read as success.

### Goal 7 evidence
Server side is **verified**, not assumed. Against a real local D1 on a running
server: browser minted a code → app exchanged it for a token → the token read the
overview and reached content validation on a publish with no cookie and no
Origin → the same code was refused on reuse → "sign out everywhere" made the
token fail with a readable reason.

The Kotlin is **not compiled**: this environment has no JDK, Gradle or Android
SDK, and downloads are blocked. Static checks only (delimiters, imports,
packages). The first Gradle sync is the real test, and the checklist says so.

### Goal 4 evidence
16 tests, run against the repository's real `hero.json` and `projects.json`
rather than fixtures. Deleting the hero image is refused with 409 unless
confirmed, and the confirmation names the page that will break.

## Goal 5 — Website and portfolio intelligence

**Status: In Progress** — expanded 2 December 2026 into a Web Intelligence centre
plus Portfolio Intelligence (a repository-aware assistant), on Leo's instruction.
Steps 1–7 and 9 are done. Step 5 (Search Console) is **built and tested**; the
only thing left is Leo's Google authorisation, so it is marked built-but-unauthorised
rather than complete. Step 8 is partial and step 10 (technical health) is held with
Goal 6.

### Search Console: what is left

Leo created the Google Cloud project `Portfolio` and a Web-application OAuth
client on 3 December 2026. Two settings are not visible in the screenshots and
both fail in ways that look like a bug rather than a missing switch:

1. **The Search Console API must be enabled** on the project (APIs & Services →
   Library → Search Console API → Enable). Creating an OAuth client does not do
   it. If it is off, Google sends Leo back with `api_disabled` and the Studio
   links straight to the library page.
0. **Branding needs three public links before an External app can be published:**
   home page, privacy policy, terms of service. Google refuses to publish an app
   whose consent-screen links 404. `/privacy` and `/terms` now exist and are
   linked from every footer; `/` is the home page. The app logo is optional and —
   per the Branding page itself — uploading one *obliges* the app to verification,
   so it is left empty on purpose.

2. **The consent screen must not be left in Testing.** In Testing a refresh token
   expires after 7 days, so the connection would appear to work and then die a
   week later. There are two ways out, and the choice belongs to Leo:

   - **Personal mode** (`console.cloud.google.com/auth/overview/personal`) is
     built for exactly this: one user, the creator's account. No verification, no
     unverified-app warning, and *no 7-day token expiry*. It is a one-time choice
     on a new project — an External project cannot be converted. Because Leo owns
     the property with `leokmabuku@gmail.com`, and the account that authorises must
     be the one that created the Personal-mode client, that account has to be the
     owner. This is the better option if the two-account detail is acceptable.
   - **Publish the External app** (Audience → Publish app). Tokens then stop
     expiring even while the app stays unverified; the cost is one "Google hasn't
     verified this app" screen, clicked past once.

   Whichever is used, the Studio records `refresh_token_expires_in` when Google
   sends it, shows the days remaining, and says when a connection has expired
   instead of failing on the next request. The old behaviour — connecting cleanly
   and dying silently seven days later — is the failure this session removed.

The redirect URI must be registered exactly, including the query string:
`https://leomabuku.me/api/studio/google/callback?service=search-console`.

Then: Studio → Analytics → Search Console → Connect. The report reads the
property automatically from the list Google returns, so a URL-prefix property
works as well as a domain one.

Failures are now diagnosed rather than reported as one message: API disabled, no
access to the property, an expired Testing-mode token, and an unreachable API each
say what they are and link to the page that fixes them. Two of those cases were
found by the tests for this section, not by reasoning about the code.

### AI providers

NVIDIA NIM, SambaNova and Cohere were added on Leo's instruction, each through its
own key and base URL. All three are **pick-only, never Auto**, and the reason
differs by provider, which is why the panel says which:

| Provider | Key | Why it is not in Auto |
|---|---|---|
| NVIDIA NIM | `NVIDIA_API_KEY` | Free for prototyping at a published rate limit, but the terms exclude commercial use |
| SambaNova | `SAMBANOVA_API_KEY` | Free tier is rate-limited and can change without notice; the tier-1 gap would also weaken the fallback chain |
| Cohere | `COHERE_API_KEY` | Trial key is capped at **1,000 calls a month**, so the picker counts against a month, not a day |

Cohere's cap needed a second quota window: the previous code counted every model
per calendar day, which would have overstated a monthly allowance by thirty times.

| # | Task | Status | Evidence |
|---|------|--------|----------|
| 5.1 | Keep collecting first-party visits, and keep them readable | Completed | `visit_events` with a 6-column migration; `db/schema.sql` regenerated; 8 event types and 7 acquisition sources in `src/lib/events.ts` |
| 5.2 | Traffic sources and referrers, grouped by what they mean | Completed | `classifySource` + `platformFor`, normalised host; **no referrer is `unknown`, never `direct`**; `api/studio/analytics` returns `acquisition` and `referrers` |
| 5.3 | Per-page, per-article and per-project interest | Completed | `projects` and `articles` in the report, built from page paths plus the project index; verified live against a seeded D1 |
| 5.4 | Google Search Console: impressions, clicks, CTR, position, queries, pages, countries, devices, sitemaps | **Built; OAuth client created, connection not yet made** | 26 tests: `api/studio/search-console`, `api/studio/google/{connect,callback}`, AES-GCM encrypted refresh token, its own Analytics tab. Leo created the Cloud project and OAuth client on 3 December; the remaining step is the message flow in §"Search Console: what is left" |
| 5.5 | One screen that answers "what is being read, and from where" | Completed | Two screens: Web intelligence (Overview, Where from, Content, What they did) and Analytics → Recommendations; comparisons never render a percentage from a zero base; under 10 events is labelled too few to call a trend |
| 5.6 | Technical health: uptime, response times, Core Web Vitals, broken links, sitemap health | **Built; uptime deliberately absent** | `functions/api/studio/_lib/health.ts`, `api/studio/health`, `functions/_middleware.ts`, Health tab. 36 tests. Every reading carries a basis (`measured` / `sampled` / `scheduled` / `unavailable`); uptime reports "not measured" with the reason rather than deriving 100% from its own successful requests |
| 5.7 | AI-powered analytics over the real report | Completed (analysis) | Analysis mode: Observation, Evidence with metric + date range + source, Interpretation, Recommendation, Expected impact, Confidence and priority; facts separated from hypotheses; findings saved as recommendations |
| 5.8 | Repository map: searchable index refreshed on code change, files fetched on demand, staleness shown | Completed | `src/lib/repo-map.ts`, `api/studio/repo-map`; 209 files indexed at `ed5dcb1` in a live check; staleness is `null` when GitHub cannot be asked, not `false` |
| 5.9 | Four modes: Research, Analysis, Planning, Implementation | Completed | `ai/_modes.ts`, enforced in the chat route **and** the publish route (403 `read_only_mode`). Read-only modes cannot produce a proposal that can be published |
| 5.10 | Recommendation management: save, prioritise, dismiss with a reason, plan, implement, measure, no repeats | Completed | `api/studio/recommendations`; 23 tests. A dismissal needs a reason, a duplicate is refused by name, and measurement says "too early" until the settle window has passed |

### Overview, and what changed on 3 December

Leo's notes on the Studio, recorded with the change each one caused:

1. **"Integrations has no use on Overview, it should be in Settings."** Agreed. A
   column of green ticks is a settings page wearing a dashboard's clothes: a tick is
   not a task. The rows moved to Settings, where a missing binding is something to
   fix. Overview now leads with **what needs you** — a message unanswered for two
   days, a shipped change due for measurement, a suggestion left undecided, a week
   with no visits — each with the link that acts on it.
2. **"More actionable data in Overview."** The same change: every card links to the
   screen that can do something about it, and each action row carries an action
   button rather than a number to interpret.
3. **"The assistant should just answer questions, offer menu options, and show me
   previews rather than new code."** Research mode now returns `suggestions` (up to
   three, each a complete action, rendered as buttons that ask for it properly in
   Implementation mode) and a `preview` — a route on this site plus the field values
   that would change. The Studio frames the real page beside the change, with a
   phone/desktop toggle, so a decision is made on the site rather than on a diff. A
   preview route is validated against `^/[\w\-/]*$`, so it can only point at this
   site.
4. **"KV binding isn't configured."** Correct, and it costs something specific: the
   contact form has no per-address limit of its own. The old note said the form
   "still works", which was true but hid the risk. It now says there is no limit,
   that Turnstile still filters bots, and that a Cloudflare rate-limiting rule at the
   edge is the alternative. No counter is invented locally: a per-isolate counter
   would reset with every cold start and read as a limit while behaving like none.

### Technical health: what is measured, and what is not

| Reading | Basis | How |
|---|---|---|
| p50 / p95 / mean response time | scheduled | `functions/_middleware.ts` records one bucket count per page view into `health_samples`. No path, no address, no per-request row; the write is deferred with `waitUntil` so measuring never slows what it measures |
| Core Web Vitals (LCP, INP, CLS) | sampled | Chrome UX Report API, p75 over 28 days. Needs `CRUX_API_KEY`; without it the reading says so instead of showing a placeholder score |
| Sitemap and broken links | scheduled | Runs only when **Check now** is pressed, so opening the tab never crawls 28 pages. Reports the time it ran. URLs are re-based onto the origin under test |
| Uptime | **unavailable** | Nothing observes the site while nobody is visiting. A Worker only runs when a request arrives, so any figure it produced would read 100% through an outage. This belongs to Goal 6's scheduler |

Two false positives were found by the live check rather than by reasoning, and both
are now tests:

1. The sitemap-following logic treated a *page* URL as a child sitemap because Astro
   names the child `sitemap-0.xml`; the first page in the list matched on its `.xml`
   suffix. The document's own shape decides now, not a suffix.
2. Astro writes **absolute** production URLs into the child sitemap, so checking a
   local build crawled `leomabuku.me` instead of the server under test and reported
   28 broken links. Paths are re-based onto the origin being checked.

Unreachable is also kept distinct from broken: a Worker that cannot open a
connection says "this Worker could not reach the internet", never "404".

### Goal 5 defects found and fixed

Three pre-existing faults surfaced while doing 5.2 and 5.3, all of which produced
wrong numbers rather than missing ones:

1. The schema runner could only create, so an existing `visit_events` table never
   gained the new columns. It now applies `ALTER TABLE ... ADD COLUMN` and still
   reports `alreadyApplied` for statements that were already true.
2. The analytics query excluded only `page_view`, so `project_view` and
   `article_view` appeared under "what they did" as though opening a page were a
   deliberate action. `ACTION_FILTER` excludes all three page-load types.
3. `changePercent` returned 100 for any first measurement, because the previous
   period was computed as the current one. The previous window is now a
   non-overlapping earlier window, and a zero base returns `null`.

## Goal 6 — Professional operations

**Status: Not Started**

Current state: messages with read state and reply-by-email.
Missing: opportunity pipeline, health monitoring, deployment visibility,
notifications.

## Goal 7 — Native Android application

**Status: Not Started** — approach approved by Leo, 3 December 2026.

Decision: Kotlin + Jetpack Compose against the **existing** API and database. No
second backend. GitHub OAuth for identity, with a secure mobile token flow
(storage, expiry, revocation).

Leo's bar for completion, recorded verbatim in intent: **logging in and showing
a dashboard is not completion.** The app is complete when it supports the
operations actually used on the web — editing, media uploads, publishing and
notifications.

| # | Task | Status |
|---|------|--------|
| 7.1 | Mobile auth: bearer token issuance for a native client, with expiry and revocation | Completed | One-time code → opaque token, stored hashed in `studio_mobile_tokens`; 31 tests; verified end to end against a live server with a real D1 |
| 7.2 | Compose app: sign-in screen and Keystore token storage | Written, not compiled | `SecureTokenStore` (AES-256-GCM, Keystore), `SignInScreen`, redirect handling |
| 7.3 | Site editor parity: read, edit, validate, publish, undo | Written, not compiled | `EditorScreen`, `ContentTab`; publish returns revisionId and undo |
| 7.4 | Media: list, upload, delete with the same safety rules | Partly written, not compiled | List and safe-delete client written; upload client written; no picker UI yet |
| 7.5 | History and rollback | Partly written, not compiled | Publishing history reads; restore client written; no history detail UI |
| 7.6 | Notifications (messages, publish status) | Not Started |

## Goal 8 — Final quality assurance

**Status: Not Started**

---

### Goal 1 evidence
410 tests across 29 files, of which 44 are security tests describing attacks
(forged origin, tampered payload, expired session, wrong GitHub account, replay
of a revoked cookie, unconfigured secret, rate limit) and 11 are protocol
contract tests. Build clean, HTML audit clean.

One regression was caused by this work and fixed before shipping: adding the
origin check silently broke "Sign out", because the client posted with no body.
`studio-client-contract.test.ts` now exists to catch exactly that class of bug.

## Decisions on record (Leo, 3 December 2026)

1. **Content management**: navigation and footer stay hardcoded. Prioritise the
   article editor and SEO. Revisit editable nav/footer later as a separate,
   carefully tested change.
2. **Android**: approved. Native Kotlin + Compose, existing backend and database,
   GitHub OAuth with a secure mobile token flow. No second backend. Login alone
   is not completion.
3. **GitHub token**: already fine-grained and connected. Verify rather than replace.
   Done — verified live.
4. **Next feature**: Media panel first, then the article editor and publishing.
   Both are done; articles are now files the Studio edits directly.
5. **Articles live in the repository, not in D1.** One JSON file per article,
   containing the prose as finished HTML. A draft state is not stored on the
   server: an edit is a per-browser draft until it is published, and publishing
   is a commit that can be undone. This keeps one source of truth for each page
   and keeps the public site building with no network calls.

## Blockers and decisions needed

1. **Run the D1 schema step** (Settings → Create the missing tables) so history,
   publishing history and session revocation exist in the live database.
2. **Android auth shape**: the web Studio uses a cookie session, which a native app
   cannot use well. 7.1 needs a short decision — a bearer token issued from the
   existing OAuth callback, stored in the Android Keystore, with server-side
   revocation reusing the same `studio_state` mechanism.

### Leo Studio identity

One mark, five uses: `public/icons/leo-studio-mark.png` (1024, the master) is the
source for the PWA/Android install, the sidebar, the sign-in card, the Apple touch
icon, and the 120px file Google's Branding screen accepts. Derived sizes are
regenerated from the master rather than drawn separately, so they cannot drift.
`public/studio.webmanifest` installs the Studio as its own app scoped to
`/studio/` — separate from the portfolio's manifest, so installing one does not
absorb the other.

Uploading the logo to Google Branding is a separate decision with a cost attached
(see the Branding note above): it obliges the app to go through verification.
Nothing about the icon requires that; the consent screen simply shows the domain
until the app is verified.
