## Public browser and setup increment: 3 December 2026

The owner wants intelligent automatic live tools, an AI-readable browser, broader online setup and manual intervention with verified continuation. This increment implements public text snapshots and fixed provider setup handoffs, NOT an authenticated remote-control browser. Keep Web Auto/On/Off, free-only model Auto and manual overrides. Use cheap direct/main-content reads first, then only opted-in Jina/Cloudflare/Firecrawl readers with bounded budgets; Cloudflare additionally needs its dedicated account/token and exact public hostname approval. Keys alone never authorise spend. No arbitrary scripts, cookies, form submissions, logins, CAPTCHA bypass or automatic account writes. Browser snapshots are inert and expire in one hour; owner/conversation-scoped setup handoffs expire in 24 hours. An ordinary dashboard tab cannot be inspected: Check & continue runs a fixed server integration test, while owner confirmation remains explicitly unverified. Real Cloudflare Live View/CDP and event-based human handoff are researched but unshipped. Preserve server-side auth, origin checks, safe destinations, provider quotas, read-only modes and proposal review/publish gates. Setup links, honest limits and architecture are in the Studio setup/research docs.

## Proposal publishing and previews: 3 December 2026 follow-up

Fix the assistant's hero.json object/array mismatch, not by relaxing list-file schemas. Homepage hero validation is shared by the build, Site Editor, assistant PR validator and browser overlay. Validate/repair assistant drafts before exposing a PR action. The owner explicitly wants Preview change before files, rendering proposed hero data inside the real published homepage markup/CSS rather than a fabricated card or unchanged iframe. Label it unpublished and static: scripts/navigation are sandboxed; unsupported files need the actual Cloudflare PR build. Keep Preview PR build tied to the real successful Pages check URL for the PR head, not an invented URL. No direct assistant writes to master. The owner approved highlighting SubTrack BH's existing 37-paying-subscriber service in the introduction, direct resume/contact hero CTAs and additional real-interpreter quick-run examples. Preserve SmartWater team credit; do not invent business revenue/profit figures. Keep worker loading on explicit Run only, Stop/timeouts and honest diagnostic errors.

## Studio conversation workspace: 3 December 2026 follow-up

The owner wants a familiar, uncluttered agent chat. Keep history and testing in navigation (drawer on mobile), preferences/memory/provider permissions/integrations in Settings, Overview a compact analytics entry point. Web Auto/On/Off is server-enforced; fixed portfolio/repo evidence remains automatic. Tavily/Jina join the existing explicitly opted-in, quota-bounded search chain, not free-by-key assumption. The owner now authorizes conservative automatic learning of explicitly stated working/style preferences, superseding the older manual-approval-only preference policy. Learned memories must be visible, reversible, source-labelled, bounded, non-sensitive, and never inferred from external/tool/file content. Do not call this model training. Keep free-only Auto routing, manual overrides, 30-day chat expiry, unfinished goal retention, read-only/review gates, and media dry-run safety. Use Cloudflare-supported manual redirects and reject unvalidated 3xx, never automatic privileged following.

## Studio assistant upgrade: 3 December 2026

Both composer controls default to Auto, with manual override, at the bottom-left of the writing area. Auto routes among eligible free-tier models only, never paid-only fallback; trial endpoint consent and provider-side billing controls still matter. Every provider shares one safe Markdown renderer and the same owner-scoped approved/transparent learned preferences. Preferences remain until removed; unfinished build goals/progress survive chat expiry and model switches until the owner marks all goals complete. Chat transcripts expire after 30 days. Automatic live GitHub/site checks are request-time evidence, not continuous awareness or proof of reading the entire repository. Keep read-only mode enforcement and review/publish gates on the server. Referenced uploads must be protected; unused age, not upload age, governs the 60-day media policy. Cleanup remains dry-run unless explicitly configured and operational safety conditions are reviewed. Setup, research and honest limits are in `../docs/STUDIO_ASSISTANT_SETUP.md` and `../docs/STUDIO_AI_RESEARCH.md`.

## Studio assistant — 2 December 2026

Leo asked for an AI agent inside Leo Studio that helps change the portfolio. The assistant lives in the `Assistant` tab and is deliberately narrow: it may only write `src/data/profile.json`, `src/data/projects.json`, `src/data/notes.ts` and `src/pages/notes/<slug>.astro`. It must reuse the existing article layout and design system for any new note page, keep copy em-dash free, and never invent employers, clients, metrics, dates or awards. Every prompt carries a factual snapshot of the published data so the model reframes existing truth instead of inventing new facts.

Nothing the assistant writes reaches `master` automatically. The endpoint re-validates the proposal (path allowlist, valid JSON, owner name preserved, file budget) and then commits to a `studio/ai-*` branch and opens a pull request, so the Pages preview build is the review step. Keep that two-step gate and keep the allowlist in `functions/api/studio/ai/_lib.ts` in sync if the editable surface ever changes. Model keys and `GITHUB_TOKEN` stay in Cloudflare environment variables.

## Contact delivery — 2 December 2026

Leo asked whether `leomabuku.me` could carry email and whether the contact form could reach him. He chose a real backend, free forwarding to Gmail, and Resend as the sender. The form posts to `/api/contact` (a Cloudflare Pages Function) and is delivered to his Gmail with the visitor as reply-to. The public address is `hello@leomabuku.me`, which forwards to that Gmail through Namecheap. The résumé PDF keeps `leokmabuku@gmail.com` (`resume.json` → `contactEmail`); Leo asked for the domain address not to appear on it. Keep the hidden spam field, the same-origin check and the optional Turnstile and KV protections when the form changes, and never put delivery secrets in the repository. Setup steps are in `README.md`.

## Current direction — 8 November 2026

## Business evidence update — 12 November 2026

Publication follow-up: Leo requests a clear visual growth sequence (empty premises → unpacking/assembly → stocked shop) and a prominent “Explore the Facebook page” button identifying the page as where he advertised. He has explicitly authorized publishing this work. Keep undated archive images distinct from confirmed dates and avoid inventing sales growth metrics.

Leo requests a photo-led Leo M. Suppliers experience page with a strong factual narrative and emphasis on business, employee management and customer-facing skills. Updated owner-confirmed history supersedes older copy: finished high school November 2021, returned to pandemic-era cupcake field selling; bedding business February 2022; PACRA registration June 2022; found premises 31 August 2022 (red-shirt empty-shop photo specifically dated by Leo); shop opening and furniture introduction 14 September 2022; closure April 2026. Do not invent a closure reason, commercial metrics or employee counts. Other WhatsApp photo filenames are export dates, not historical dates. Preserve family support attribution. Original images are in output/photos; public curated copies and metadata support /experience/leo-m-suppliers/. Use the existing accessible lightbox and motion system. Historical signage phone numbers are not current contact details. Facebook page contents have not been independently verified.

The user requests midnight navy, silver, restrained gold and neon cyan; professional technical typography; story-driven interactions demonstrating implementation skill. This supersedes older lime/warm-paper instructions. Preserve native scrolling/cursor, keyboard access, reduced motion and factual evidence. TongaLang is an educational programming language rooted in Tonga.

# Prototype Instructions

## Current rebuild decision — 5 November 2026

The user rejected the existing UI and requested a comprehensive rebuild, genuine TongaLang execution, removal of simulated demos, and browser verification. This supersedes the older cinematic/WebGL requirements below. Use one editorial design system: near-black and warm-paper sections, restrained lime, original product evidence, a framed portrait, readable case studies, and lightweight motion. Do not reinstate fake dashboards, canned program output or autoplay previews. The dedicated playground executes the unchanged pinned Python language in a self-hosted Pyodide worker. Keep source provenance and explicitly stated browser limits.

Run the local server yourself and open the preview in the browser available to this environment. Do not give the user server-start instructions when you can run it.

Before making substantial visual changes, use the Product Design plugin's `get-context` skill when the visual source is unclear or no longer matches the current goal. When the user gives durable prototype-specific design feedback, preferences, or decisions, record them in `AGENTS.md`.

When implementing from a selected generated mock, treat that image as the source of truth for layout, component anatomy, density, spacing, color, typography, visible content, and hierarchy.

## Durable design decisions

- The selected direction is a merge of the lime, portrait-led editorial concept and the structured cinematic project-system concept.
- Do not use the blue Swiss-grid concept; the user explicitly rejected it.
- Preserve near-black surfaces, warm-white serif display type, electric-lime accents, strong project evidence, and equal entrepreneur/developer positioning.
- The experience should persuade employers and clients first while still feeling like a distinctive digital art piece.
- Use a hybrid structure: an immersive, cinematic homepage leading into focused Work, case-study, About, Resume and Contact routes.
- The signature interaction is an adaptive portrait data-shift. Use full WebGL and scroll choreography only on capable desktops, with lighter mobile and reduced-motion treatments.
- Motion intensity should feel spectacular at showcase moments and remain present across the site without compromising readable proof sections.
- Keep the experience silent by default, preserve the native cursor and native scrolling, and reframe existing copy without inventing new facts.
- Hackathons and awards are first-class content: a recognition band on the homepage, records on About and Resume, and a badge linking a case study back to the event it was built at. Keep the award wording factual and certificate-backed.
- November 2026: the site was rebuilt on a "Signal" design system — fixed scroll-aware header, kinetic hero with a capability marquee, editorial project cards, sticky case-study chapters, and a single token-driven stylesheet in `src/styles/global.css`. Preserve the near-black surfaces, warm-white serif display type and electric-lime accent.
- Motion stays declarative (`data-motion`, `data-motion-stagger`, `data-count`, `data-scene`) so the full/lite/reduced contract keeps working. New sections must use those hooks rather than bespoke scripts.
- Case studies may carry optional audience, market, production-path and limitations blocks; only publish them when the claims can be backed by evidence or clearly labelled as simulation.

- Latest user direction: make the experience professional, distinctive and story-driven. Reframe copy and components when useful, preserve factual evidence, and use purposeful animation with reduced-motion support. The homepage chapter index and problem-led project introductions implement this direction.

- November 2026: long-form first-person articles use one story system defined at the end of `src/styles/global.css`: a milestone waypoint rail under the hero, gold-ruled pull quotes, framed evidence figures that open in the shared photo viewer, a fenced code block with a file bar, and a linked "Explore" panel. Keep narrative notes in `.prose`, keep em dashes out of all copy, and link each story back from the project case study it belongs to.

- December 2026: the Portfolio Website case study should read as a natural first-person engineering story, not an audit or feature inventory. Its optional `narrative` chapters live in `projects.json` and render through `CaseStudyNarrative.astro`; all eight projects now use narrative chapters, with the standard layout retained as a fallback. Keep screenshots beside the decisions they explain, and preserve old chapter fragments through chapter aliases. Describe manual editor commits and AI pull requests as different publishing paths. Do not turn privacy choices or read-only modes into broader guarantees than the code supports.

- December 2026 expanded direction: the entire public portfolio should tell Leo's story in first person. Keep natural cause/effect transitions and honest limits; do not merely prepend “I” to inventories. Functional navigation, form labels and private Studio UI stay concise. Technical notes retain examples and dates; code blocks that scroll must be keyboard reachable and uniquely labelled. Group narrative media with `mediaIndices` and use native video controls. See `qa/storytelling/verification.md` for current whole-site results; earlier Portfolio-only counts are historical.

- December 2026 follow-up: all models must share server-side web access and runtime/source/memory awareness. Brave Search is primary, SearchAPI.io is backup, Firecrawl extracts difficult pages; keys and explicit provider enablement stay server-side with D1 usage reservations. Model lifecycle updates may safely refresh a data registry, never grant new permissions or auto-merge code. Official known expiries exclude models at request time. Initial automatic free discovery is OpenRouter-only, with strict zero pricing and bounded public-prompt smoke tests; do not imply universal retirement knowledge or free search spending.
