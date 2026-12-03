# Portfolio creative direction and continuation handoff

Last authored: 3 December 2026. This is a checkpoint, not a declaration that the full creative ambition is complete. Read current GitHub and workspace state before proceeding. The latest Portfolio Website storytelling work and its uncommitted delivery state are recorded at the end of this document.

## Product goal and accepted direction

The portfolio must be an impressive experience in its own right: a pitch demonstrated through implementation, not simply a scrolling biography. Audience: employers, clients and technical collaborators. Show Leo's ability across educational language design, Android, IoT/connected systems and practical business operations. Maintain equal credibility as developer and entrepreneur.

The user explicitly selected darker navy with complementary silver/gold and some neon. Current palette: background `#080e1c`, surfaces `#101c30` / `#16243b`, silver text `#e8edf5`, cyan `#65e5e0`, gold `#dfbf80`. Cyan denotes actions and selected states; gold denotes recognition and narrative markers. DM Sans provides technical, readable headings and body. Avoid excessive glow, decorative dashboards, generic repeated cards, fake counters and noisy motion. Preserve native cursor/scrolling and silent defaults.

The user accepts the following next-phase recommendations, with one addition: the hero must also highlight the documented hackathon achievement.

1. A distinctive hero that demonstrates a working idea. A compact Tonga words → code → execution invitation is a promising direction; integrate the real engine only on user intent. Do not prematurely download Python on homepage arrival.
2. Deeper project exploration with original screenshots, inspectable architecture steps, engineering decisions and evidence, rather than only changing explanatory text.
3. Consolidate the current project explorer and selected-project list to remove repetition and shorten the homepage.
4. Stronger visual rhythm: alternate product close-ups, diagrams, concise story and evidence. Keep hierarchy and readable density across mobile/desktop.
5. Sharper positioning around Leo's breadth and practical execution. Keep claims grounded in repository content.
6. Refined state transitions, keyboard guidance, focus handling and genuine loading feedback. Verify full motion separately from the existing reduced-motion checks.

## Current shipped baseline

- PR #18: full earlier repository rebuild, real pinned TongaLang Python implementation in a self-hosted Pyodide worker, removal of fake dashboards/demos, shared navigation/search/motion and case-study redesign. Merge `570a587`.
- PR #19: slow-connection runtime loading fix. Single generated source JSON fetched alongside Python, staged loading messages, five-minute download deadline with five-second execution deadline unchanged. Merge `f0e3986`.
- PR #20: navy/silver/gold/cyan design system, sans-serif display headings, portrait/component refinements, responsive three-perspective project explorer. Merge `6f67ed4`. Main implementation commit `a3f0bc3`.
- Live: https://leo-mabuku-portfolio.pages.dev/
- Runtime source: `leomabuku/PROJECT` pinned at `956909b5f64d9114b2796397727be4f665726703`. Original lexer/parser/AST/interpreter, PLY, examples and notices preserved under `portfolio-site/public/vendor`. Preparation script generates runtime source bundle. Read provenance before changing it.
- TongaLang heading now: “Programming, closer to home.” Its copy explicitly describes an educational programming language bringing concepts into familiar Tonga.
- The explorer currently has three choices: language/learning (TongaLang), connected systems (SmartWater), everyday operations (SubTrack). It changes approach/evidence text and case-study link, with native buttons and pressed state. It is functional but still needs the richer experience described above.

## Work added after PR #20 in this handoff session

- Added a prominent gold-accented hero achievement link, between introduction and actions, linking to the SmartWater case study.
- Wording: “One of six winning teams” at “GreenCode Hackathon · Zambia 2026”; “Built SmartWater Zambia with my team in 48 hours.” This preserves the team result; do not claim first place or sole credit.
- Added root `NEXT_AGENT_PROMPT.md` as a separate copy-ready continuation prompt and this detailed handoff.
- These additions require their own branch commit/PR/deployment verification. Check Git history and the PR described in the final response of this session for the exact resulting status; do not assume uncommitted or shipped based on this sentence.

## Important files and evidence

- `portfolio-site/src/pages/index.astro`: hero, selected work, Tonga invitation and story sections.
- `portfolio-site/src/components/ProjectExplorer.astro`: new interactive project exploration.
- `portfolio-site/src/components/HackathonSpotlight.astro` and `src/data/site.ts`: documented hackathon/team result and original media.
- `portfolio-site/src/styles/global.css`: shared tokens/styles and latest midnight identity. Consolidate overrides thoughtfully during further work.
- `portfolio-site/src/scripts/experience.ts`: lifecycle-managed interactions, explorer, motion, navigation and cleanup.
- `portfolio-site/src/pages/playground.astro`, `src/scripts/playground.ts`, `public/tongalang-worker.js`: actual playground.
- `portfolio-site/qa/rebuild/verification.md`: detailed checks and boundaries. Historical QA files may refer to previous designs.
- Original screenshots/certificates/product evidence remain in repository. Inspect before choosing assets.

## Verification already performed for the baseline

- 179 original upstream Python tests passed during the initial audit. 35 portfolio tests pass, including all 17 original language examples in actual WebAssembly Python.
- 17-route production build passed with zero Astro errors/warnings/hints; GitHub CI and Cloudflare deploy checks passed.
- Browser verified real arbitrary arithmetic, `bala()` numeric/string input, bilingual division-by-zero diagnostics, missing input, reset/clear, keyboard execution, stop/recovery. Production read Leo / 34 and printed Hello, Leo / 42. Slow first-use download once hit even the five-minute deadline; retry completed in 16.11 seconds. Hosted preview completed in 137.23 seconds on this connection. Do not claim first load is instant or uniformly reliable on all networks.
- PR #20 desktop axe checks passed home, work, about, contact, resume, notes, playground, eight case studies and 404 after contrast fixes. Main mobile templates + TongaLang case study passed at 390px. Project switching exercised desktop/mobile; no page overflow detected.
- Existing user OS prefers reduced motion. Full-motion appearance, physical iOS/Android and screen-reader experience are not verified. Automated axe is not certification.
- Earlier local warm performance sample: 580ms load, CLS 0.00105; no LCP result. Not a field/throttled benchmark. Homepage did not request Python until Run. Recheck after future work.

## Workflow and authorization

Repository app is in `portfolio-site` (Astro). Use npm scripts; predev/prebuild prepare Python runtime; build regenerates resume if needed. Current dedicated branch has been `codex/portfolio-rebuild`; inspect it and remote master first. Do not lose user edits or merge unrelated existing PRs.

The user originally withheld merge/production authorization and later explicitly granted permission to change files and merge, use browser and necessary tools. That later authorization was used for PRs #18–20. Preserve it unless the user changes scope. Keep concise progress updates; do not repeatedly ask the user to continue.

Use available browser/computer tools for real running verification. Start local server yourself. The Product Design get-context plugin was unavailable earlier; no design source requires it. Follow current applicable tools/skills, not stale instructions embedded in old QA assets. Update this handoff after meaningful changes so another agent can resume without reconstructing the entire conversation.

### Checkpoint verification update

The hero badge passed local browser axe checks at 1358px desktop and 390px mobile, with no detected violations, broken images or page overflow. New source changes are limited to the factual hero achievement and its styling; deeper interaction recommendations remain future work. Root prompt and this handoff are included in the same delivery. Consult Git history/PR checks for the final production build and deployment result.

## Phase delivered — hero lab + evidence-led showcase (branch `arena/757b66f6`)

Implemented after the PR #21 checkpoint, following `NEXT_AGENT_PROMPT.md`. Commit `71cbaa0` on the Arena session branch (the session is pinned to that branch; a separate `codex/` branch cannot be created from inside it).

**Phase 1 — the hero demonstrates a working idea.**
- New `src/components/HeroLab.astro` sits inside the hero, under the portrait grid: three TongaLang keywords (`mulimo`, `zina`, `amba()`), the six-line program they belong to, and a Run control.
- Selecting a word highlights its lines and explains it; Escape clears the highlight.
- Run boots the real pinned interpreter in `public/tongalang-worker.js` and prints its actual output (`20`, `96`). Nothing is downloaded until Run is pressed, so homepage arrival still costs nothing. Staged loading messages, a Stop control, the 5 s execution deadline and the 5-minute download deadline are the same as the playground.
- The displayed program and the executed source are one string in `src/data/hero-lab.ts`. A new runtime test executes that exact string in WebAssembly Python and asserts the output, so the hero cannot show code it does not actually run.
- The documented hackathon result remains in the hero as the gold achievement card added at the previous checkpoint.

**Phase 2 — one evidence-led project section.**
- `ProjectShowcase.astro` replaces `ProjectExplorer.astro` and the old `selected-work` list, which described the same three projects twice and made the homepage longer than it needed to be.
- Each panel carries a real screenshot with swap-able thumbnails and the original captions, the problem → approach → evidence chain, one documented engineering decision (drawn from the project's own `challenges` data), status, stack, role and the case-study link.
- Tabs are real tabs: `role=tablist/tab/tabpanel`, `aria-selected`, roving `tabindex`, Arrow/Home/End, a visible keyboard hint, and an enter transition that respects both the OS preference and the site's own reduced-motion switch.
- SubTrack BH publishes no interface screenshots, so its panel names the project identity and says the case study documents the build rather than implying an image exists.

**Phase 3 — rhythm and state.**
- Gold-ruled engineering-decision callouts, caption min-heights so switching screenshots cannot jump the layout, breakpoints at 1024/720, and a pulsing status dot that only animates when motion is allowed.

**Phase 4 — verification tooling.**
- `scripts/audit-html.mjs` (`npm run audit`) checks the built site: single `h1`, alt text, duplicate ids, unnamed links/buttons, tab wiring, and 668 internal references.

### Verification for this phase (honest scope)

- `astro check`: 0 errors, 0 warnings, 0 hints. `vitest`: 36 tests pass (35 prior + the hero program executed in WebAssembly Python). Production build: 17 routes. `npm run audit`: 18 pages, 668 internal references, no problems.
- axe-core run through jsdom over 11 routes (home, work, about, contact, resume, notes, playground, three case studies, 404) with every hidden tab panel forced visible: no violations. `color-contrast` and `region` were disabled because jsdom has no layout engine, so contrast was checked arithmetically instead — muted-on-surface 8.1:1, accent-on-surface 11.2:1, gold-on-surface 9.7:1, output text 14.5:1.
- **Not verified here:** this environment has no browser, so there is no screenshot, no real keyboard/focus walkthrough, no mobile viewport check and no full-motion appearance check for this phase. Those remain for a session with a browser, and the deployed build should be inspected before this phase is treated as visually signed off.

### Remaining work

- Browser verification of the hero lab and showcase at 1366px, 390px and 320px, including full-motion and reduced-motion appearance.
- Confirm the hero lab's first-run download behaviour on a slow connection is clearly communicated (the copy states ~14 MB, but this has not been re-measured since the hero gained its own entry point).
- Consider a second interactive surface on the SmartWater panel (for example a step-through of the telemetry contract) if the user wants deeper evidence than stills and copy.
- The playground invitation section still repeats some of the hero lab's invitation; it may be worth merging them once the hero lab has been seen in a browser.

## Copy pass and graduate status (branch `arena/7b15fb85`)

The user's feedback was that the writing read like an agent wrote it: em dashes used as a rhythm crutch, provenance language such as "repository metadata", and interface labels written like a system describing itself. They also confirmed the Computer Science results are out, so the site and résumé must describe him as a graduate.

What changed:

- **No em dashes anywhere on the site.** All 30 were rewritten into full stops, colons or commas; the built output now contains zero.
- **Plain language in place of audit logs.** The per-project evidence paragraphs no longer read "Public repository verified on 11 September 2026 at merged commit 956909b: … SHA-256 … 1280×720, 30 fps". They now say what shipped and what it means, keeping the numbers that matter (17 examples, 179 tests, checksum, top six at GreenCode).
- **Human interface labels.** "Evidence you can inspect" became "Things that work, and the record behind them"; "Filter / Inspect / Enter case study" became "Pick a problem / See what I built / Read the code"; "Inspect the source" became "Read the source"; "Product evidence" became "Screens"; "The evidence" step became "Where it stands".
- **Project descriptions rewritten** in first person and plainer terms across all eight projects, along with the lead screenshot captions for TongaLang and SmartWater.
- **The closing status paragraph on each case study** was one long sentence stranded in an empty band. It is now a labelled block ("Where it stands") with a readable measure, a gold rule and a border, so it reads like a remark rather than a log line.
- **Graduate status.** `profile.json`, `education.json`, `resume.json` and `scripts/build-resume.mjs` all describe him as a Computer Science graduate, with the degree conferred at the next ceremony and no "awaiting results" framing. The résumé PDF was regenerated (1 page) and the drift test passes.

Verification: `astro check` 0/0/0, 36 tests, 17-route build, `npm run audit` clean across 18 pages and 668 references, and zero em dashes in the built HTML. The résumé PDF was read back with PyMuPDF: 1 page, "Computer Science graduate from The Copperbelt University", "Bachelor of Science in Computer Science | The Copperbelt University · Graduated 2025".

## Photo viewer and uncropped evidence photos (branch `arena/510a9b74`)

- The GreenCode team photo is 1800×1350. It was being forced into a `max-height: 550px` box with `object-fit: cover`, which cropped about 185px off the top and bottom — the heads in the screenshot were the casualty. Evidence photos now keep their own aspect ratio (`object-fit: fill`, no height clamp), the wide team shot is capped at 880px wide, and portrait photos are height-capped and centred rather than cropped.
- Every evidence photo is now a real link (`a.photo-open[data-lightbox-item]`) wrapping the image, so it opens the file with JavaScript disabled.
- `src/scripts/lightbox.ts` intercepts the click and opens a native `<dialog>` viewer: original frame uncropped, caption, "Open original", counter, prev/next within the same section, arrow keys, Escape, backdrop click to close, and focus returned to the photo that opened it. The full-size file is fetched only when the viewer opens.
- Viewer markup is created by the script, so it is torn down with the rest of the experience on Astro view-transition swaps.
- `scripts/lightbox.test.ts` (jsdom) covers opening, section-scoped stepping, the single-photo case, focus restoration, modified clicks and teardown.

Verification: `astro check` 0/0/0, 42 tests, 17-route build, `npm run audit` 18 pages / 702 references clean, axe-core via jsdom over 11 routes with no violations. Not verified in a browser in this environment: the modal's visual appearance and real touch behaviour.

## Wiring fix: the viewer and the hero lab were never started (branch `arena/510a9b74`)

After the photo viewer merged, checking the deployed bundle showed that `src/scripts/experience.ts` imported `initializeLightbox` and `initializeHeroLab` but never called either. Vite tree-shook both modules, so the production JavaScript contained no photo viewer at all. The same was true of the hero interpreter: `initializeHeroLab` had been imported and uncalled since it was written, so the homepage Run button had no handler and never had.

- `initExperience()` now calls `initializeHeroLab()` and `initializeLightbox()` before it sets up the shared listener controller. Both own their own listeners and are torn down through `destroyExperience()`.
- `scripts/experience-wiring.test.ts` exercises the real entry point rather than the modules: it starts the experience, taps a photo and expects the dialog with the original frame, starts a stub hero lab and expects it to mark itself ready, and checks teardown removes the dialog.
- Verified against the built markup as well: `dist/about/index.html` yields four viewer items and opens "4 of 4"; `dist/index.html` opens "1 of 3"; selecting the second showcase thumbnail rewrites the lead link to `installer-setup.png` before it opens.

Verification: `astro check` 0/0/0, 45 tests across 7 files, 17-route build, `npm run audit` 18 pages / 702 references clean, and the built bundle now contains the lightbox and hero-lab code (`lightbox-open`, `data-lab-run`). The interpreter run itself still needs a browser, since it downloads Pyodide.

## Story article: "From an idea to TongaLang" (branch `arena/4119f5fb`)

The user supplied a first-person account of building TongaLang, from the first question in January 2026 through the proposal defence on 18 February, the working interpreter in April, version 0.1 in June, the Tkinter IDE in August, the final defence and an A grade in Project Seminars, to the September release notes and going public.

What shipped:

- **New note at `/notes/from-an-idea-to-tongalang/`** (`src/pages/notes/from-an-idea-to-tongalang.astro`), dated 12 November 2026, 12 minute read. It keeps the user's narrative headings and voice, and keeps the technical detail: PLY, lexer/parser, AST, runtime environments, interpreter, Tkinter IDE, automatic test suites, Test Lab, the Windows installer and 179 passing tests.
- **A milestone waypoint rail** under the hero (Jan, 18 Feb, Apr, Jun, Aug, final defence, Sep) with real anchor links to the matching sections. It scrolls horizontally rather than wrapping.
- **Three real screenshots** (Test Lab, AST explorer, Windows installer) in the shared photo viewer with their own captions, plus a code figure showing an excerpt of the real `06_milimo.tg` example.
- **A pull quote** for the panel lecturer's words, attributed only as "One of the lecturers on the proposal panel" at that point in the story. Dr George Mufungulwa is named later, as in the user's text.
- **An "Explore TongaLang" panel** linking the repository, releases, the case study and the playground, plus the closing line and byline.
- **Cross-links:** the story is first in `src/pages/notes/index.astro`, and the TongaLang case study now links to it from the Reflection section (`src/pages/work/[slug].astro`, `.case-story-link`).
- **Shared styles** appended to `src/styles/global.css`: the story block, plus missing `.prose pre`, `.prose code`, `.prose h3` and list styles that also fix the code samples in the five earlier notes.
- **Six em dashes removed** from three earlier notes that broke the site-wide "no em dashes" rule.

Verification: `astro check` 0/0/0; 45 tests pass; 23-route production build; `npm run audit` clean across 24 pages and 902 internal references; axe-core through jsdom on the new note, the notes index and the TongaLang case study reports no violations (contrast and region disabled, as in earlier runs); zero em dashes in `src` and in the built HTML.

Not verified: this environment has no browser, so there is no screenshot, no real keyboard walkthrough, no 390px visual check and no full-motion appearance check for the waypoint rail and the new figures. Contrast for the new colours was reasoned from existing tokens, not measured in a browser. Inspect the deployed build before treating the article as visually signed off.

## Contact form delivery (branch `arena/287e71a6-leo-mabuku-portfolio`)

Leo asked whether `leomabuku.me` could carry email and whether the contact form could reach him. He chose a real backend, free forwarding to Gmail, and Resend as the sender.

What shipped:

- **Domain email.** The domain's MX records already pointed at Namecheap's email forwarding, so mail to `@leomabuku.me` was already being forwarded. The public address is now `hello@leomabuku.me` (`src/data/profile.json`), which the footer, contact page and structured data all read. The `hello@` forwarder must exist in Namecheap before this is published.
- **Résumé keeps its own address.** Leo asked that the domain address not appear on the résumé PDF. The generated PDF now prints `contactEmail` from `src/data/resume.json` (`leokmabuku@gmail.com`) instead of the site's public address, `scripts/build-resume.mjs` fails the build if that field is missing, and the field is editable in Pages CMS.
- **Backend.** New `portfolio-site/functions/api/contact.ts`, a Cloudflare Pages Function. It validates the message, refuses posts from other origins, answers a filled hidden field exactly like a delivered message, optionally verifies Cloudflare Turnstile, optionally rate-limits through a `CONTACT_KV` binding, and sends through Resend with the visitor as reply-to. It answers JSON for the page and a small HTML page for a no-JavaScript form post.
- **Form.** `src/scripts/contact-form.ts` sends the form in the background and reports the result in place. `src/scripts/experience.ts` starts and tears it down with the rest of the page. `src/pages/contact.astro` posts to `/api/contact`, carries the hidden field and the Turnstile slot, and no longer opens a mail client.
- **Tests.** `scripts/contact-endpoint.test.ts` (25) and `scripts/contact-form.test.ts` (8).

Verification: `astro check` 0/0/0; 78 tests pass across 9 files; 24-route production build; `npm run audit` clean across 25 pages and 1014 internal references. The résumé PDF was read back: one page, `leokmabuku@gmail.com` in the header and footer, no domain address. The endpoint was exercised in the real Pages runtime (`wrangler pages dev dist --compatibility-date=2026-08-11`): configuration read, validation, cross-origin refusal, hidden-field answer, method guard, the no-JavaScript page, and the delivery branch failing cleanly to 502 when Resend is unreachable. **Not verified:** an actually delivered email, because no Resend key exists yet, and the browser appearance of the form states and the Turnstile widget, because this environment has no browser.

Before merging: create the `hello@leomabuku.me` forwarder in Namecheap, verify the domain in Resend, and set `RESEND_API_KEY` in Cloudflare Pages. The steps are in `portfolio-site/README.md`.

## Portfolio Website: a story instead of an audit (3 December 2026)

User supplied `portfolio-website-storytelling-rewrite-prompt.md` and asked for a natural story. The implementation is complete locally, limited to this case study's editorial treatment. The optional narrative renderer does not replace the seven other case studies.

### What changed

- `portfolio-site/src/data/projects.json`: the Portfolio Website record now opens with “I wanted my portfolio to show more than the finished work.” Eight first-person chapters follow the motivation, public/private relationship, maintainability, assistant, review, measurement, maintenance and reflection. The three original Studio screenshots sit within the chapters they explain, with human captions and unchanged paths/alt text. Short summary fields agree with the new account. No volatile test count is published in the rewritten page.
- `portfolio-site/src/components/CaseStudyNarrative.astro`: optional editorial layout, existing motion hooks and image viewer links, scoped navy/silver/gold/cyan styling, compact mobile author treatment, readable prose, sticky-navigation scroll clearance and narrow project navigation. No new interaction script.
- `portfolio-site/src/data/site.ts`: optional validated narrative data, image references and unique chapter/alias IDs.
- `portfolio-site/src/pages/work/[slug].astro`: one optional narrative branch, chapters derived from that record and the existing legacy layout as fallback. Identity, SEO/schema, source/live links, media alt text and previous/next navigation remain. Old chapter fragments are retained through aliases.
- `portfolio-site/scripts/case-study-narrative.test.ts`: eight regression/validation tests. `scripts/audit-case-studies.mjs` audits all eight built routes, metadata, content, chapters, media and axe semantics after a build.
- `portfolio-site/public/documents/Leo-Mabuku-Resume.pdf` and `resume-meta.json`: regenerated to match the changed project-data hash; CV project selection and contact details are unchanged.
- `portfolio-site/AGENTS.md`: durable storytelling guidance. `portfolio-site/qa/storytelling/`: detailed source checks, browser results and screenshots.

### Important accuracy findings

The old public page matched the base source but overstated several things. Manual Studio saves/restores **do commit directly to master**; only the AI apply path uses a separate branch and pull request. Studio's proposal frame shows the **current published page beside suggested wording**, not a rebuilt proposed page. Analytics processes IP/user-agent values to derive its daily hash but does not store their raw values. It retains broad browser/device categories and approximate geography. Read-only apply refusal is based on the request's declared mode, not immutable proposal provenance. The revised copy makes these distinctions without changing application behavior.

Independent scheduled uptime monitoring is still planned. The Android source tree exists but is not described as a finished release. The scheduled repository-metadata refresh workflow is active, with successful GitHub runs on 3 December. Older handoffs and Studio notes have stale path/permission claims; they were not rewritten outside the requested case-study scope. Use current source and `qa/storytelling/verification.md`, not those older accounts, to establish behavior.

### Verification actually run

- Baseline: **719 tests / 44 files passed**. Final: **727 tests / 45 files passed**.
- `npm run build`: runtime/CV/index preparation, Astro check **0 errors / 0 warnings / 0 hints**, **30 pages** built.
- `npm run audit`: **31 HTML pages / 1,425 internal references**, no problems. One R2 upload path remains runtime-only verification.
- `node scripts/audit-case-studies.mjs`: all **eight** built case studies passed. The seven other project records were also compared against HEAD and are unchanged.
- `npm run notes:check`: all nine article records/index up to date. `git diff --check` passed.
- **Real headless Chromium**, final production output: Portfolio Website at **1440, 390 and 320px**, no page overflow or detected axe violations (including contrast). All three image viewers, Enter/Escape, mobile Tab traversal, visible/restored focus, chapter active state, six legacy fragments, reduced motion and no-preference rendering checked. Desktop/mobile screenshots and the lightbox were visually reviewed. Seven other case studies checked at **1440 and 390px**, without overflow or JS exceptions.
- Existing build notices remain: Astro auto-collection deprecation / Markdown glob notice for JSON note records. Existing jsdom unsupported-navigation notice remains in viewer tests. None are new failures.

Full investigation, source map, commands, browser tooling and limitations: `portfolio-site/qa/storytelling/verification.md`.

### Exact delivery state and remaining work

Current branch: `arena/83671c50-leo-mabuku-portfolio`. HEAD/base: `352f4c21f028db979e7f6af4c907b8f049ffa4fa` (PR #64 merge). Remote default branch was master at that same commit when inspected. Unrelated open PR #29 and draft #17 were left untouched.

This task has **not created a commit, pushed, opened a PR, merged or deployed**. All changes are saved in the working tree. The production build is running as a local live preview on port 4321; review `/work/portfolio-website/`. Production was fetched for comparison before editing, not claimed to contain this rewrite. Hosted-preview review and production verification remain prerequisites for publication.

Not verified: physical devices, screen-reader operation, field performance, authenticated live Studio actions, real AI-provider calls or newly connected Google/OAuth integrations. Do not infer that browser-tested public presentation establishes backend production health.


## 3 December 2026: expanded whole-site storytelling handoff

This section supersedes the case-study-only scope/results immediately above. The user explicitly requested first-person storytelling across the whole portfolio. All eight project stories now opt into the narrative layout; the schema/component supports grouped screenshots, native video and contextual reading links. Public homepage/About/Work/résumé/contact/playground/utility/footer copy and structured experience/education/recognition data were reframed. Seven technical articles now connect motivations, decisions and limits rather than presenting feature inventories. Existing owner-written origin/GreenCode stories were retained. Privacy and Terms now speak directly in first person and reflect current source behavior, including optional message storage and analytics.

The hero retains the owner's original runtime upload selection; existing local artwork is a fallback only. No backend rules, authentication, analytics behavior, deployment configuration or workflows were changed. Keyboard access to scrolling article code blocks was corrected after browser axe caught it at 320px. Generated CV and metadata were refreshed; PDF is still one page and passes drift tests.

Final validation: **729 tests / 45 files**, build **0 errors / 0 warnings / 0 hints**, **30 pages** generated, internal audit **31 HTML pages / 1,426 references**, all **8** case-study audits and **9** note-index checks pass. Real Chromium tested **29 routes × 3 widths (1440, 390, 320px)** without overflow, detected axe violations or page exceptions. Chapter links, viewers/focus, mobile menu, showcase keyboard/media, work filters, motion modes and the actual interpreter (`21 * 4` → `84`) passed. Current evidence: `portfolio-site/qa/site-storytelling/`; detailed report: `portfolio-site/qa/storytelling/verification.md`.

Still local-only on `arena/83671c50-leo-mabuku-portfolio`: no commit, push, PR, merge or deployment. Preview on port 4321 serves the built site. No live Cloudflare-binding/contact/AI-provider verification, physical-device or screen-reader testing, or full video playback claimed. Review preview and verify production before publication. Earlier scope-only statements and 727-test count are historical, not current.
