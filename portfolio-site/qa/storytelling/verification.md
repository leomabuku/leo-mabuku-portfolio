# Whole-site first-person storytelling verification

Verified 3 December 2026 on `arena/83671c50-leo-mabuku-portfolio`.

## Current scope (supersedes the earlier case-study-only checkpoint below)

The user's expanded request covers the whole public portfolio. All eight project records now use first-person narrative chapters. Homepage, About, Work, résumé, contact, playground introductions, education, experience, recognition, utility pages, footer and legal copy were reviewed/reframed. Seven technical articles were substantially rewritten as engineering stories while preserving examples and original publication dates. The existing first-person TongaLang origin and GreenCode stories were retained; the former's long code example is now keyboard-scrollable. Navigation, form labels and private Studio controls remain clear functional UI rather than forced narrative.

Stories preserve team credit, prototype/simulation limits, 37 paying subscribers, scheduled internship dates without invented completion, and the distinction between built, tested and planned work. Project media sits beside the relevant decisions, including grouped screenshots and the TongaLang video. The original hero upload remains configured; existing local portrait artwork is only a fallback when the runtime R2 upload cannot load. No backend, security, analytics, deployment or workflow behavior was changed.

Privacy wording was checked against tracking/contact implementations: transient IP and user-agent processing, daily salted hashes, optional Cloudflare analytics, optional D1 contact copies, GPC geography suppression rather than total tracking refusal, and a five-per-hour contact limit whose counter is retained for up to two hours. These descriptions are code-based, not promises about unverified production configuration.

## Final validation

- `npm test`: **729 passing tests in 45 files**. Includes narrative schema/rendering coverage and the generated résumé drift check. Existing jsdom navigation notice remains non-failing.
- `npm run build`: **0 errors, 0 warnings, 0 hints** in Astro diagnostics; **30 generated pages**. Existing auto-collection/JSON-folder Markdown-glob notices remain.
- `npm run audit`: **31 HTML pages, 1,426 internal references**, no problems. One owner-selected R2 upload is runtime-only; local preview fallback was browser-verified.
- `node scripts/audit-case-studies.mjs`: all **8** case studies pass content, chapter, media, metadata, links and axe semantic checks.
- `npm run notes:check`: all **9** article records/index current.
- Regenerated PDF remains **one page**; extracted text reviewed, résumé source hash/drift test passes.
- Real headless Chromium: **29 public routes at 1440, 390 and 320px**, **87 page/viewport checks**, no horizontal overflow, detected axe violations or page JavaScript exceptions. Routes cover every article/project, home, About, Work, résumé, contact, playground, shop archive, legal and utility pages. Automated axe is not a full accessibility certification.
- All eight chapter navigations clear sticky headers. Project images load; image viewers open, Escape closes and restores focus. TongaLang video source/controls checked (not full playback). Homepage word interaction, showcase keyboard tabs/media swap, work filter, mobile Tab/Enter/Escape, mobile menu and reduced/no-preference motion checked.
- The actual browser playground interpreter executed `21 * 4` and produced **84**. No interpreter stub.
- Browser checks found narrow-screen code blocks inaccessible to keyboard scrolling. Added focusable, distinctly labelled code regions and reran the full route/viewport matrix successfully.
- Desktop/mobile screenshots visually reviewed. Current evidence: `../site-storytelling/browser-results.json` and adjacent screenshots. Prior screenshots below are only the earlier Portfolio-only checkpoint.

Browser tooling: temporary `playwright-core` and `@sparticuz/chromium`, Chromium headless with the required NSS libraries. Tooling is not part of the shipped app. The preview serves the final production build on port 4321.

## Delivery limits

Local working tree only: no commit, push, PR, merge or deployment performed. No physical-device/screen-reader testing, production email delivery, authenticated Studio mutations, real AI-provider requests, optional analytics deployment configuration or full video playback verified. Static preview cannot exercise Cloudflare bindings. The owner-selected upload remains a production runtime resource. Production review/verification is still needed before publication.

---

# Historical checkpoint: Portfolio Website only

Verified 3 December 2026 on `arena/83671c50-leo-mabuku-portfolio`.
Base commit: `352f4c21f028db979e7f6af4c907b8f049ffa4fa`.

## Scope and editorial decisions

Only the Portfolio Website record opts into the new narrative layout. All seven other project records are unchanged (compared structurally with `git show HEAD:portfolio-site/src/data/projects.json`). The standard layout remains the fallback. The story starts with Leo's reason for building it, introduces the public site and private Studio, then follows content maintenance, AI assistance, review, measurement and ongoing care. Screenshots appear inside the relevant chapters rather than a gallery.

`projects.json` remains the source of truth for the story, short project description, media, captions and status. The optional `narrative` schema validates chapter fields, unique IDs/aliases and existing image references. Old fragments `#context`, `#contribution`, `#capabilities`, `#evidence`, `#engineering` and `#reflection` remain reachable. No application routes, security rules, collection logic, deployment configuration or workflows were changed.

## Investigation and claim checks

The four requested handoff/guidance files were read before editing. GitHub's default branch and remote master both pointed to the base above. Recent PRs #61 through #64 were inspected through commit/PR data. Unrelated open PRs #29 and draft #17 were left alone. The base's validation and Cloudflare checks were successful. The public Pages case study was fetched and matched the source's old copy, three screenshots and 719/44 test claim. No production update has been made in this task.

The relevant implementation paths are:

| Story detail | Source checked |
| --- | --- |
| Pre-rendered public pages, shared project data, note records/index | `astro.config.mjs`, `src/data/site.ts`, `src/content/notes/`, `scripts/generate-notes-index.mjs` |
| GitHub owner restriction, sessions and mutation checks | `functions/api/studio/auth/callback.ts`, `_lib/session.ts`, `_lib/security.ts` |
| Manual saves, version history and restore | `functions/api/studio/site/save.ts`, `history/index.ts`, `history/restore.ts`, `_lib/history.ts`, `src/scripts/studio-editor.ts` |
| Media destinations and live settings checks | `functions/api/studio/media/upload.ts`, `src/scripts/studio-settings.ts`, `site/manifest.ts` |
| Repository map and bounded file context | `src/lib/repo-map.ts`, `functions/api/studio/repo-map/index.ts`, `ai/_investigate.ts` (five files, 12,000 characters each) |
| Assistant modes and proposal checks | `ai/_modes.ts`, `ai/chat.ts`, `ai/_lib.ts`, `ai/apply.ts` and associated tests |
| Current-page frame, wording comparison and PR review | `src/scripts/studio-assistant.ts`, `ai/apply.ts` |
| Visitor hash and retained data | `functions/api/track.ts`, `src/scripts/track.ts`, `db/schema.sql` |
| Measurement bases, uptime limitation, sitemap/origin defects | `functions/api/studio/_lib/health.ts`, `health/index.ts`, `scripts/health.test.ts`, existing repository narrative/QA |
| Separate Google source | `functions/api/studio/search-console/index.ts`, `_lib/google.ts`, Google Search Console tests |
| Generated CV and drift test | `scripts/build-resume.mjs`, `resume-hash.mjs`, `resume-pipeline.test.ts`, `src/data/resume.json` |
| Scheduled metadata refresh and CI | `.github/workflows/refresh-portfolio.yml`, `validate-portfolio.yml`, `scripts/refresh-content.mjs` |

The refresh workflow is active. GitHub showed successful runs on 3 December at 04:30 and 09:20 UTC; the previous day's scheduled run had failed. The copy describes the workflow, not a guarantee that every future run succeeds. The refresh script updates repository metadata caches, not curated project stories. Drive import remains a placeholder and is not claimed as shipped.

### Corrections to the old page

- Manual content saves and restores commit to `master`. AI apply creates a `studio/ai-*` branch and requests a PR. The old screenshot caption's claim that nothing in Studio writes to master was too broad.
- The Studio frame shows the published page with proposed wording alongside it. It does not inject the proposal into the frame. The changed page can be checked in the branch build, not before that build exists.
- IP and user-agent values are processed to generate the daily hash. Raw values are not stored in visitor analytics; broad device/browser information and Cloudflare geography are retained. The new page does not say no data is collected or that hashes are a perfect anonymous identity.
- Read-only changes are stripped in chat, and apply refuses a request marked with a read-only mode. The apply mode is request-supplied and defaults to Implementation when absent/invalid. Copy does not claim immutable turn provenance or a security guarantee against an authenticated owner crafting a different request.
- No independent uptime monitor is implemented. The four bases are explained as observation categories, not as proof that a scheduled job has already run.
- A native Android source tree already exists. It is described as in development, not as a finished release or an entirely unstarted idea.
- The baseline really did pass 719 tests across 44 files. The new public story avoids a changing count; the final suite passes 727 across 45.

Older Studio notes and handoffs contain stale paths and broader claims. They were not rewritten because the supplied assignment expressly limits the editorial rewrite to this case study. This report records the discrepancies rather than treating those notes as proof of current behavior.

## Validation

Commands from `portfolio-site/`:

- `npm ci --no-audit --no-fund`: installed locked dependencies.
- Baseline `npm test`: 719 tests, 44 files passed.
- Final `npm test`: **727 tests, 45 files passed**, including eight new narrative validation/regression tests.
- `npm run build`: includes runtime preparation, CV regeneration, notes-index generation, Astro check and production build. **0 errors, 0 warnings, 0 hints** in Astro diagnostics. **30 pages** built.
- `npm run audit`: **31 HTML pages, 1,425 internal references**, no problems. One runtime R2 `/uploads/` reference is explicitly outside build-time file verification.
- `node scripts/audit-case-studies.mjs`: all **eight** generated case studies passed content, chapter, metadata, source/live links, image/caption, navigation and axe semantic checks. jsdom contrast checking is disabled here; real Chromium contrast was enabled below.
- `npm run notes:check`: all nine article files/index up to date.
- `git diff --check`: passed.

Build output still emits the repository's pre-existing Astro content auto-collection deprecation and a glob-loader notice about Markdown under the JSON notes directory. These are not new Astro type-check diagnostics. The jsdom lightbox suite also emits its existing unsupported navigation notice, without a failing test.

The generated CV PDF and `resume-meta.json` were refreshed because the hash covers `projects.json`, even though this project is not one of the selected CV projects. No CV identity/contact information was changed.

## Real browser verification

Production output was served using `npm run preview -- --host 0.0.0.0 --port 4321`. Headless Chromium 158 from `@sparticuz/chromium@158.0.0` was driven with `playwright-core@1.65.2`, installed only in temporary tooling, not added to the app's dependencies or lockfile. Bundled NSS/NSPR libraries were extracted for this sandbox after the first launch reported missing shared libraries.

Passed against the final build:

- Portfolio Website at **1440px, 390px and 320px**, with fonts loaded and chapter content visited. No horizontal page overflow, broken article images or JavaScript exceptions.
- Full-page axe-core 4.10.3, **including contrast**, at each of those widths: no detected violations.
- All three narrative images open in the existing native-dialog viewer and show the expected original file. Enter opens, Escape closes, focus is visibly indicated and returned to the opening link.
- Actual mobile Tab traversal reaches the first screenshot; Enter/Escape and focus restoration pass there too.
- Chapter navigation updates the hash and active marker. All six legacy fragment links land near the intended chapter.
- Reduced-motion and no-preference modes both render the chapters. Normal-motion desktop hero and assistant screenshots were captured and visually reviewed, as were the mobile hero/Studio figure and lightbox.
- All seven other case studies visited at **1440px and 390px**, with standard sections still present, no new narrative layout, no horizontal overflow and no JavaScript exceptions. Their generated content/media/metadata also pass the audit above.

Browser checks found a 320px overflow in the closing project navigation. It was fixed with a single-column rule scoped to the new narrative layout. The page also reserves scroll margin for both sticky navigation bars. No shared interaction script was changed.

Screenshots and machine-readable width/axe results are alongside this file. `story-1440.jpg` is the complete desktop page; narrow images are viewport captures, avoiding extremely tall mobile screenshot artifacts.

Not verified: physical phones, assistive-technology/screen-reader operation, field performance, authenticated live Studio operations, real AI-provider calls, fresh OAuth/Google connections, or an actual production deployment of these changes. Automated accessibility checks do not establish universal accessibility.

## Delivery state

Changes are uncommitted on `arena/83671c50-leo-mabuku-portfolio`, based on `352f4c21f028db979e7f6af4c907b8f049ffa4fa`. No commit, push, new PR, merge or deployment was performed. The local production preview is the reviewable result, not evidence that production has changed.
