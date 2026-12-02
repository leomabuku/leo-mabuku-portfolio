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

Node 22 is used in CI. `predev` and `prebuild` prepare the pinned, self-hosted Python runtime. The build also maintains the PDF résumé. No external runtime CDN is required.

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

`npm run resume` creates `public/documents/Leo-Mabuku-Resume.pdf`. The address printed on it is `contactEmail` in `src/data/resume.json`, which can differ from the address the site shows. An uploaded résumé takes precedence when `resume.json` selects `uploaded` mode:

```sh
npm run resume:upload -- path/to/resume.pdf
npm run resume:revert
```

The contact form posts to `/api/contact`, which emails the message to Leo. The website does not store it.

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

## Browser QA

In development only, add `?qa=1` to a route and select **Audit this page** to run axe-core, inspect viewport overflow and detect broken images. The audit panel and axe-core are excluded from production. Browser extension UI is excluded from the site audit. Automated checks supplement visual, keyboard and interaction checks; they are not an accessibility certification.

## Hosting

Cloudflare Pages: build root `portfolio-site`, command `npm run build`, output `dist`, Node 22. Pushes to `master` deploy automatically. Use a dedicated branch and verify before merging.

The legacy visits endpoint remains in `functions/api/visits.ts`; the rebuilt interface does not request it. Existing historical design/QA records are retained and should not be mistaken for verification of the current rebuild.
