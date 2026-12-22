# Leo Mabuku Portfolio

An Astro portfolio for Leo Mabuku, Computer Science graduate, software developer and entrepreneur based in Lusaka, Zambia.

## Run and verify

```sh
npm ci
npm run dev
npm test
npm run build
npm run preview
```

Node 22.17+ is used in CI. `predev` and `prebuild` prepare the pinned, self-hosted Python runtime. The build also maintains the two-page ATS PDF résumé with the bundled print renderer. No external runtime CDN is required.

## Design and interaction

Charcoal, warm ivory and lime form one responsive editorial system. The homepage follows the problems behind selected projects, with a chapter index, original product evidence, a runnable language and the documented hackathon story. Case studies preserve the existing media and limitations.

Native scrolling, keyboard navigation, project filters, a searchable navigation dialog and lightweight IntersectionObserver reveals are implemented in `src/scripts/experience.ts`. OS reduced-motion preferences are respected; the footer control can reduce motion for the current session. Content remains readable without JavaScript. Videos do not autoplay.

## Genuine TongaLang execution

`/playground/` runs the original Python lexer, parser and interpreter from `leomabuku/PROJECT`, pinned at `956909b5f64d9114b2796397727be4f665726703`, through Pyodide 0.27.7 in a dedicated Web Worker. The language source is unchanged. See `public/vendor/PROVENANCE.md` for upstream attribution and adapter details.

Code and input stay in the browser. The first run loads about 14 MB; regular portfolio pages do not load Python. The adapter supplies one line per `bala()` call, captures real output and bilingual diagnostics, and reports exhausted input. Stop terminates the worker. Source, input, output, recursion, iteration and execution-time limits keep the playground bounded. It does not reproduce the desktop IDE or permit package installation.

`npm test` includes actual WebAssembly execution: arithmetic, text and numeric input, blank/exhausted input, diagnostics, limits, recovery and all 17 upstream example programs.

## Content and résumé

- `src/data/*.json`: curated profile, projects, experience, education, certifications, skills, hackathons and résumé settings.
- `src/data/site.ts`: shared schema validation and exports.
- `public/images/`: original project evidence and event photographs.
- `src/pages/work/[slug].astro`: case-study template.
- `.pages.yml` at repository root: Pages CMS editing configuration.

The scheduled public repository refresh writes `src/data/repository-cache.json`. It must never overwrite curated `projects.json` or publish private data. Source links and recorded evidence remain even when a demonstration is removed.

`npm run resume` creates the two-page A4 ATS PDF at `public/documents/Leo-Mabuku-Resume.pdf`. The address printed on it is `contactEmail` in `src/data/resume.json` (`hello@leomabuku.me` for the redesigned CV), and its portfolio link uses `leomabuku.me`. Optional `resume` fields in the structured records hold third-person CV copy without truncating the public case studies. An uploaded résumé takes precedence when `resume.json` selects `uploaded` mode:

```sh
npm run resume:upload -- path/to/resume.pdf
npm run resume:revert
```

The contact form posts to `/api/contact`, which emails the message to Leo. When `STUDIO_DB` is bound, the function also stores an unread copy in `studio_messages` for the Studio inbox; a failed inbox write does not undo a successful email delivery.

## Contact form delivery

`functions/api/contact.ts` is the only part of the site that sends mail. It validates the message, refuses posts sent from another site, answers a filled hidden field exactly like a delivered message, and hands the message to Resend with the visitor's address as reply-to, so replying in Gmail reaches the visitor. With JavaScript off, the browser posts the form itself and the endpoint answers with a small confirmation page.

Set these in Cloudflare Pages → Settings → Variables and Secrets, for both Production and Preview:

| Variable | Required | Purpose |
| --- | --- | --- |
| `RESEND_API_KEY` | yes | Resend API key with sending access. Without it the endpoint answers `503 not_configured` and the form says so. |
| `CONTACT_FROM` | no | Sender, on a domain verified in Resend. Default `Leo Mabuku <hello@leomabuku.me>`. |
| `CONTACT_TO` | no | Inbox that receives the message. Default `leokmabuku@gmail.com`. |
| `TURNSTILE_SITE_KEY`, `TURNSTILE_SECRET_KEY` | no | Cloudflare Turnstile. Set both or neither. The contact page shows the widget only when both are set. |

An optional KV binding named `CONTACT_KV` (Settings → Functions → KV namespace bindings) turns on a limit of five messages an hour per address. The counter key is a salted hash, so no address is stored. Without the binding there is no limit.

To try it locally, build the site and run the Pages runtime with a `.dev.vars` file (git-ignored):

```sh
npm run build
printf 'RESEND_API_KEY=re_your_key\n' > .dev.vars
npx wrangler pages dev dist --compatibility-date=2026-08-11
```

The pinned Wrangler binary accepts compatibility dates up to 2026-08-11, so pass that date until Wrangler is upgraded.

## Leo Studio assistant

`/studio/` includes an Assistant tab that turns a plain-language request into a reviewable set of file edits and, on approval, a pull request. It never writes to `master` directly.

**How it works**

1. `POST /api/studio/ai/chat` sends Leo's message plus a factual snapshot of the editable JSON data and article records to the configured model, and asks for one JSON object containing a short reply and the complete new file contents.
2. The response is validated in `functions/api/studio/ai/_lib.ts`: valid JSON, an allowlisted path, a file-size budget, and `name: "Leo Mabuku"` preserved in `profile.json`.
3. The Studio UI shows every proposed file with line and byte counts. Nothing is sent until **Send to GitHub as PR** is pressed.
4. `POST /api/studio/ai/apply` re-validates the proposal and uses the GitHub Git Data API to commit every file in a single commit on a `studio/ai-*` branch, then opens a pull request against `master`. The Pages build for that PR is the preview; merging is still a human decision.

**Allowed edit surface**

| Path | Purpose |
| --- | --- |
| `src/data/profile.json` | Identity, status line, availability, intro, contact links |
| `src/data/projects.json` | Project copy, stack, links |
| `src/data/experience.json` | Roles and dates |
| `src/data/education.json` | Study history |
| `src/data/certifications.json` | Awards and certificates |
| `src/data/skillGroups.json` | Skill groups |
| `src/data/hackathons.json` | Hackathon record |
| `src/data/hero.json` | Homepage hero |
| `src/content/notes/<slug>.json` | An article record; its page and index are generated |

The assistant is told to act, not to refuse: "add a skill", "add my new job", "I passed AWS certified X", "write a note about Q" all become a full file rewrite in the section that owns it. Anything else, including configuration, functions, workflows and images, is rejected before a network call is made, and the reply names the section that can do it instead.

Every proposal is shown in two forms before publishing: a **preview card rendered like the public site** (name, status line, project cards, skill rows) and the exact file contents underneath. Nothing reaches GitHub until the publish button is pressed, and publishing opens a pull request rather than pushing to `master`.

**Configuration** (Cloudflare Pages → Settings → Variables and Secrets, Production)

| Variable | Required | Purpose |
| --- | --- | --- |
| `AI_PROVIDER` + `AI_API_KEY` | one provider | `AI_PROVIDER` is `openai`, `anthropic`, `gemini` or `compatible` (any OpenAI-style `/chat/completions` endpoint). `AI_API_KEY` is used with it. |
| `OPENAI_API_KEY`, `ANTHROPIC_API_KEY`, `GEMINI_API_KEY` | alternative | Set one of these instead of `AI_API_KEY`; all configured models join the fallback chain. |
| `GROQ_API_KEY` | free, recommended | Production models only: `openai/gpt-oss-120b` and `openai/gpt-oss-20b`, about 1,000 and 14,400 requests a day on the free tier. Groq retired `llama-3.3-70b-versatile` and `llama-3.1-8b-instant` on 16 August 2026, so they are no longer used. |
| `CEREBRAS_API_KEY` | free | Free tier on `llama-3.3-70b`, very fast. |
| `MISTRAL_API_KEY` | free | Free experimental tier on `mistral-small-latest`. |
| `CEREBRAS_API_KEY` | free | `llama-3.3-70b` on the free tier. |
| `OPENROUTER_API_KEY` | free | Uses `openrouter/free` (OpenRouter's own free router) and `google/gemma-4-31b-it:free`. Free tier is 20 requests/min and 50/day, rising to 1,000/day after $10 of lifetime credit. |
| `DEEPSEEK_API_KEY` | optional | Paid, cheap. |
| `STUDIO_CACHE` (KV binding) | optional, recommended | Remembers how many requests each model answered today so the Studio can show "12 of 20 used" and skip a model that is out of quota. Without it the counts show as zero but failover still works. |
| Workers AI binding | free option | Add a **Workers AI** binding (Settings → Functions → Bindings). No key and no card. 10,000 Neurons a day free across the account, then requests fail until 00:00 UTC. The binding name may be `AI`, `CLOUDFLARE_AI`, `Cloudflare-ai` or similar; the Studio finds it and reports the name it used. |
| `AI_MODEL` | no | Overrides the default model (`gpt-5.6-terra`, `claude-sonnet-5-5`, `gemini-3.8-flash`). Required for `compatible`. Retired IDs such as `claude-sonnet-4-5` or `gpt-4.1-mini` are remapped automatically. |
| `AI_MAX_TOKENS` | no | Output ceiling, 1024 to 32000. Default 16000, which fits a full rewrite of `projects.json` (about 46 KB). |
| `AI_BASE_URL` | only for `compatible` | Base URL of an OpenAI-compatible API, for example `https://api.groq.com/openai/v1`. `AI_PROVIDER` may be omitted when this is set. |
| `GITHUB_TOKEN` | yes, to publish | Fine-grained token with **Contents: Read and write** on `leomabuku/leo-mabuku-portfolio`. Also used by the Site Editor. |
| `STUDIO_MEDIA` (R2 binding) | recommended | Bind an R2 bucket as `STUDIO_MEDIA` (Settings → Functions → Bindings → R2 bucket). Uploaded images are written there and served from `/uploads/<name>` immediately, with a year-long immutable cache, so a new portrait is live before any rebuild and the repository does not grow. Without it, uploads fall back to `public/uploads` through GitHub. |

Ready-made values for `compatible`:

| Provider | `AI_BASE_URL` | `AI_MODEL` |
| --- | --- | --- |
| DeepSeek | `https://api.deepseek.com` | `deepseek-chat` |
| Groq | `https://api.groq.com/openai/v1` | `llama-3.3-70b-versatile` |
| OpenRouter | `https://openrouter.ai/api/v1` | `anthropic/claude-sonnet-4.5` or any listed model |
| Together | `https://api.together.xyz/v1` | e.g. `meta-llama/Llama-3.3-70B-Instruct-Turbo` |
| Ollama (self-hosted) | `http://your-host:11434/v1` | e.g. `qwen2.5-coder:14b` |

If a provider rejects `response_format: json_object`, the endpoint retries once without it and relies on the prompt plus the JSON extractor, so most OpenAI-style services work unchanged.

### Free-first fallback chain

Every model the deployment can reach is ordered: your own `AI_PROVIDER` + `AI_API_KEY` endpoint first (so an existing setup keeps working), then free tiers, then paid keys. A request walks that list until one model answers.

- A model is skipped when its daily count is already at its allowance.
- A 429, quota error, 5xx, timeout or network failure moves on to the **next** model and the reply says which model finally answered.
- A bad key or a malformed request stops the walk, because trying nine other models would only hide the real problem.
- `AI_MODEL_ORDER=groq-gpt-oss-120b,gemini-flash-lite` pins a custom order.
- **Auto never touches a billable model.** Mistral (free tier is opt-in) and DeepSeek (pay-as-you-go) are marked `pick only`: they appear in the picker but are excluded from the chain, so an unattended failover cannot spend money. Pick one explicitly to use it.
- The Assistant header lists every model with `free`/`paid`, `N of M today` and, where relevant, `pick only, never auto`, plus an **Auto** entry that uses the chain. `GET /api/studio/ai/chat` returns `models[]` with `used`, `dailyQuota` and `exhausted` so the panel can draw the allowance.
- `POST /api/studio/ai/chat` reports `label`, `fellBack` and `attempts[]`, so a fallback is visible, never silent. When everything fails the message lists each model and why it was skipped.
- Picking a model in the panel sends its **catalogue id** (`groq-gpt-oss-120b`), which the endpoint maps to the real provider model. A pick that is down, retired or out of quota **does not fail the request**: the chain carries on and the reply says which model actually answered.
- `GET /api/studio/ai/chat` also returns `keys: { present, missing, unexpected }`. A variable such as `GROQ_KEY` that the Studio never reads appears in `unexpected`, and the panel prints it, so a typo cannot masquerade as a working setup.

### Model IDs, verified 2 December 2026

Provider catalogues move faster than this file does, so the list below is what the code calls today. Anything the provider has retired is removed rather than called.

| Provider | Models in the chain |
| --- | --- |
| Workers AI (binding, free) | `@cf/meta/llama-3.3-70b-instruct-fp8-fast`, `@cf/openai/gpt-oss-20b`, `@cf/openai/gpt-oss-120b`, `@cf/meta/llama-4-scout-17b-16e-instruct`, `@cf/zai-org/glm-4.7-flash`, `@cf/qwen/qwen2.5-coder-32b-instruct`, `@cf/mistralai/mistral-small-3.1-24b-instruct` |
| Groq (free) | `openai/gpt-oss-120b`, `openai/gpt-oss-20b` |
| Gemini (free) | `gemini-3.8-flash`, `gemini-3.5-flash-lite` |
| Mistral (free) | `mistral-small-latest` |
| OpenRouter (free) | `openrouter/free`, `google/gemma-4-31b-it:free` |
| DeepSeek (paid) | `deepseek-v4.1-flash` |
| Claude / OpenAI (paid) | `claude-sonnet-5-5`, `claude-haiku-5-5`, `gpt-5.6-terra` |

Retired model IDs are remapped on resolve: `claude-sonnet-4-5` (retired 30 November 2026), `gpt-4.1-mini` (14 January 2027), `gpt-5-mini` (11 December 2026) and `gemini-2.5-flash` (deprecated 1 December 2026).

The Assistant tab has a **Test connection** button (`GET /api/studio/ai/check`) that walks the **whole chain**, not just the first model, and reports the per-model trail. One throttled provider therefore no longer looks like "nothing works": the check reports which model answered and how many were skipped, with the exact provider text for each failure.

### Free tier realities worth knowing

| Provider | Free allowance | What it means in practice |
| --- | --- | --- |
| Workers AI | 10,000 Neurons/day, resets 00:00 UTC | Around 380 to 560 small requests. A hard cap, so it fails rather than bills. |
| Groq | About 1,000/day on `gpt-oss-120b`, 14,400 on `gpt-oss-20b` | Per-minute limits are the usual cause of a 429, not the daily cap. |
| Gemini | Per project, per model, per day | `gemini-3.8-flash` is the tightest; Flash-Lite is the roomier backstop. |
| OpenRouter | 20/min, 50/day, 1,000/day after $10 lifetime credit | Upstream providers also throttle `:free` models, which is why the router exists. |
| Mistral | Opt-in free experiment | **Pick only.** Auto never uses it. |
| DeepSeek | Pay as you go | **Pick only.** Auto never uses it. |

Without an AI key the tab explains what to add. Without `GITHUB_TOKEN` the proposal can still be reviewed and copied, but publishing is disabled.

## Installable app (PWA)

`/manifest.webmanifest` and `/sw.js` make the site installable on Android, iPhone, Windows and macOS. The service worker is network-first for pages so a stale cache can never hide a new deploy, cache-first only for content-hashed `/_astro/` assets, and it never caches `/api/` or `/studio/`. `/offline/` is the fallback page.

Icons: `public/icon-192.png`, `public/icon-512.png` (also used as maskable) and `public/apple-touch-icon.png`.

## Visitor reports

`POST /api/track` records one row per page view in `visit_events`; `/studio/` → **Visitors** renders totals, a daily trend, countries, cities, pages, referrers, devices and browsers for 7, 30, 90 or 365 days.

What is stored is deliberately coarse: country, region and city as Cloudflare resolves them, the page path, an optional referring host, a device family and a browser name. No IP address, no cookie, no user agent string, no cross-day identifier. The visitor hash is salted with `VISIT_SALT` and the date, so it counts unique visits for one day only. Requests sending Global Privacy Control or Do Not Track are counted with no location at all, and `/studio/` views are never recorded.

The tables are created from the Studio itself: open **Visitors** and press **Create the visit table**. That calls `POST /api/studio/schema`, which runs every statement in `db/schema.sql` (all `IF NOT EXISTS`, so it is safe to repeat and never touches existing rows). `GET /api/studio/schema` reports which tables are present.

From a terminal instead, run this at the **repository root** (the file lives in `portfolio-site/db/`):

```sh
npx wrangler d1 execute STUDIO_DB --remote --file=portfolio-site/db/schema.sql
```

After editing `db/schema.sql`, run `npm run schema` in `portfolio-site` to regenerate the TypeScript copy the endpoint uses.

## Image uploads

`POST /api/studio/media/upload` takes `{ filename, data }` with base64 image data, sniffs the real type from the bytes (JPEG, PNG, WebP, AVIF), caps at 4 MB and generates a dated, ASCII filename. It prefers the `STUDIO_MEDIA` R2 bucket and falls back to `portfolio-site/public/uploads` on GitHub; the response states which one was used and whether the file is already live. `GET /api/studio/media/list` feeds the editor's image picker from R2 plus the repository artwork.

Uploads are deliberately never written over `public/images/portrait.webp`: a multi-megabyte phone photo committed there would stay in git history forever. `/uploads/<name>` is served by `functions/uploads/[[path]].ts`, which wins over the bundled asset, so an R2 image is available the moment it is stored.

## Site Editor

`/studio/` → **Site Editor** lists every section that actually exists in `src/data`, with the records inside it, the pages that render it, and a live preview of the values as you type. **Publish to site** commits only that file to `master` through the GitHub Contents API, so Cloudflare Pages rebuilds in about two minutes.

`GET /api/studio/site/manifest` is generated from the data files, so the editor cannot show a section that does not exist or miss one that does. `PUT /api/studio/site/save` validates before writing: the path must be one of the eight editable JSON data files or an individual article record, lists must stay lists, project slugs must be unique and URL-safe, required copy cannot be blank, and `profile.json` must keep the owner name. The notes index and article pages are generated from the article records rather than edited as TypeScript.

## Browser QA

In development only, add `?qa=1` to a route and select **Audit this page** to run axe-core, inspect viewport overflow and detect broken images. The audit panel and axe-core are excluded from production. Browser extension UI is excluded from the site audit. Automated checks supplement visual, keyboard and interaction checks; they are not an accessibility certification.

## Hosting

Cloudflare Pages: build root `portfolio-site`, command `npm run build`, output `dist`, Node 22. Pushes to `master` deploy automatically. Use a dedicated branch and verify before merging.

Everything except the content store is already Cloudflare: Pages serves the site and runs the functions, D1 (`STUDIO_DB`) holds submissions, audit logs and analytics, KV (`STUDIO_CACHE`) holds model quota counts, Workers AI answers without a key, and R2 (`STUDIO_MEDIA`) holds uploads. Content publishing still commits to GitHub through `GITHUB_TOKEN`, because the Astro build reads the data files at build time; moving that to a Cloudflare-only path means moving the build itself (Workers Builds plus a git-less content store), and is tracked as the remaining migration step.

The legacy visits endpoint remains in `functions/api/visits.ts`; the rebuilt interface does not request it. Existing historical design/QA records are retained and should not be mistaken for verification of the current rebuild.
