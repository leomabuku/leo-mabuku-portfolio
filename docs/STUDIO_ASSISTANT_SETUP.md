# Studio assistant upgrade: setup and maintenance

Status: the preceding assistant/maintenance release shipped in PR #66. The conversation-workspace rebuild adds the changes below; its deployment must be verified separately. Provider account entitlement and authenticated production tests cannot be inferred from local tests. Capability review: [STUDIO_AI_RESEARCH.md](STUDIO_AI_RESEARCH.md).

## Public browser and resumable setup increment

This increment is a **public text browser**, not an authenticated remote-control browser. Deployment and real owner-key connectivity must be verified separately from the mocked tests below.

### What it does

- Shared tool planning distinguishes ordinary conversation/supplied-text work, supplied URLs, current outside research and account setup. Only a short explicit standalone public search topic is automatically pre-searched verbatim. Otherwise every model can automatically request an appropriate sanitised query. On asks for live evidence; it does not authorise sending an entire private prompt to a search engine. Off blocks search, page reads, rendering and setup requests server-side. Fixed portfolio/repository evidence is unchanged.
- `read_page` prefers direct extraction (main/article text when available), then **Jina Reader → Cloudflare rendering → Firecrawl**, only for enabled providers after an insufficient read or shell. `browse_page` explicitly requests **Cloudflare → Firecrawl → Jina**; Jina is an extraction fallback, not proof a JavaScript browser ran. Providers and attempts are labelled. Successful model-requested reads also appear in **Assistant → Browser & setup**.
- The owner can enter a public content URL, inspect inert plain-text snapshots, follow discovered links and share a selected snapshot with the next assistant turn. No third-party HTML/scripts are embedded in Studio. Cloudflare rendering can execute the target site's JavaScript remotely, but no arbitrary script, cookie, credential, form, click or action API is exposed to the model.
- For integration setup, the model can request a fixed provider handoff, or the owner can prepare one manually. Supported providers: Cloudflare, Brave, Tavily, SearchAPI.io, Jina, Firecrawl. Open the dashboard, do the account step yourself, return and click **Check & continue**. The server checks that specific adapter against fixed public documentation/search. A successful check resumes the conversation with the saved evidence. A failed check stays waiting. An explicit owner confirmation can continue, but is labelled **not independently verified**. Existing draft text/attachments are preserved by staging the continuation instead of silently sending them.
- A link opening does not detect completion, inspect another tab or establish a shared login. Checks prove only the returned capability at that time, not every dashboard setting. Arbitrary online setup, clicking, purchases, changes to accounts and CAPTCHA bypass are not implemented. Cloudflare Live View/CDP and event-based human handoff remain a separate, unshipped session layer.

### Cloudflare configuration (owner action)

1. Open [Browser Run](https://dash.cloudflare.com/989de977e6eaf6b2eeb17aaf799b2806/workers/browser-run) and confirm the intended account's allowance and billing controls. Free model routing does not make browser minutes free.
2. Create a **separate narrowly scoped token**, limited to this account's **Browser Run - Edit** permission, in [API tokens](https://dash.cloudflare.com/profile/api-tokens). Do not broaden the existing repository/deployment token or paste any token into chat.
3. In [Pages Production settings](https://dash.cloudflare.com/?to=/989de977e6eaf6b2eeb17aaf799b2806/pages/view/leo-mabuku-portfolio/settings/production), add secret `CF_BROWSER_API_TOKEN`, variable `CF_BROWSER_ACCOUNT_ID=989de977e6eaf6b2eeb17aaf799b2806`, and `STUDIO_BROWSER_HOSTS=developers.cloudflare.com,leomabuku.me` (exact approved public hostnames, no wildcards). Same-host-only resource rules deliberately prevent cross-host CDNs; some sites will not render completely.
4. Append `cloudflare` to the providers you approve, e.g. `STUDIO_WEB_PROVIDERS=brave,tavily,searchapi,jina,firecrawl,cloudflare`. Keep the existing deliberate `STUDIO_WEB_DAILY_LIMIT`, or use the conservative default **20 attempts per provider per UTC day**. It is an atomic local request counter, **not a dollar or browser-duration cap**, and other apps can consume account allowance. No key alone enables metered calls. A paid account can still bill. No new backend Worker or browser binding is needed for this REST-based increment.
5. Redeploy Pages. Check Settings for key/account/host configuration, then in Assistant open Browser & setup → Manual provider setup → Cloudflare → Prepare setup handoff → **Check & continue**. The check really calls Cloudflare against `https://developers.cloudflare.com/browser-run/`, so that exact hostname must be approved. It does not validate a remote-control session. An ordinary snapshot can use the direct reader instead and is not a Cloudflare connectivity test.

Existing Jina/Firecrawl opt-ins are reused; no additional browser vendor key is needed for these fallbacks. The generic Settings **Test search & site reader** remains a shared search/fixed-site test, not a test of each integration. Provider-specific live checks are in Browser & setup. Account/host configuration presence is not successful connectivity.

### Bounds, storage and network limits

Uses the existing D1 `studio_state` table. Snapshots are owner/conversation-scoped, capped at ten, 16K characters and 30 links, with a one-hour absolute expiry. Handoffs have a 24-hour absolute expiry and a ten-item owner limit; they can be cancelled/removed. Snapshots can be removed immediately. Reading/listing workflow state purges expired rows; history cleanup and the updated maintenance bundle also purge them. Until the maintenance Worker is redeployed, background physical deletion is not assured during inactivity. Chat retention remains 30 days, approved preferences remain until removed, and unfinished build goals remain separate.

Content reads share a 28-second escalation budget, bounded provider requests and the existing 85-second chat deadline/two tool rounds. Extraction endpoints require public HTTPS, no query/fragment or known account-action paths; the initial hostname is DNS-checked. Cloudflare additionally requires owner-approved exact hosts and same-host HTTPS request patterns. Quick Actions do **not** have the stronger session-level domain guardrails. This Worker cannot connection-pin a provider's DNS or fully audit its redirect/subresource behavior. Providers are trusted public-content processors, not a general SSRF sandbox. Direct reads still reject redirects; remote extractors may follow them internally. Never submit authenticated/private URLs, credentials or sensitive context. Provider error bodies and binding exception text are not exposed as diagnostics; status and recovery hints remain available.

### Provider reliability and local telemetry

Chat, sandbox-assistant and activity-summary calls use the same provider-call wrapper. A successful provider response increments the existing best-effort local quota tally; a failed provider call increments a separate daily KV telemetry counter instead. Connectivity checks and optional official catalogue probes record diagnostics with `quota: none`, so they do not consume local model quota. A successful provider response is counted even when the Studio later rejects its JSON, because the provider call itself succeeded.

Per-request chain results include attempt counts, failed/successful outcomes, bounded average/max latency and latency on failed attempts. When `STUDIO_CACHE` is bound, the model picker also shows local failed-attempt and average-latency summaries. KV updates are best-effort and non-atomic, so they are not an exact provider bill, spending ledger or account-wide usage report. Without a readable KV binding, persisted telemetry is reported unavailable rather than invented. Telemetry stores only bounded counters, latency summaries and error categories—never prompts, credentials, URLs or raw provider response bodies.

## Conversation workspace follow-up

- Assistant is a focused chat with a fixed writing area and collapsed run details. Desktop sidebar and mobile conversation drawer contain history, deletion and connection testing. Preferences, active goals, model permissions, provider configuration and diagnostics are in **Settings**. Overview has a compact first-party analytics card that opens **Visitors**; these counts are not Search Console metrics.
- Web is **Auto / On / Off**. Auto lets every model request relevant public search/read tools; On requests outside evidence for a safe standalone public topic; Off blocks public search, `read_page`, `browse_page` and `request_setup` on the server. Fixed live portfolio and repository checks remain active. Private prompts are not blindly submitted as searches.
- Search order: **Brave → Tavily → SearchAPI.io → Jina → best-effort DuckDuckGo HTML**. Failed/missing-key/allowance statuses are sanitised. Search traversal is bounded, not a general-purpose crawler. Page extraction now follows the bounded fallback order documented above.
- Add **TAVILY_API_KEY** and **JINA_API_KEY** as Pages Production secrets. Set `STUDIO_WEB_PROVIDERS=brave,tavily,searchapi,jina,firecrawl` only after approving account usage. Keep `STUDIO_WEB_DAILY_LIMIT` at a deliberate per-provider UTC-day allowance (your existing 50 is supported; default 20, maximum 200). Free model routing does not make search APIs free. Keys alone never enable metered calls. Redeploy Pages after changing secrets/variables.
- In Settings, **Test search & site reader** performs an actual fallback-chain search and a fixed public-site read, showing which provider answered and any failed preceding attempts. It is not a test of every configured key. **Refresh model catalogue** reports missing Pages keys, auth failures, throttling or incomplete catalogue reads separately. `AI_MODEL_DISCOVERY=true` is still an explicit opt-in on Pages and the maintenance Worker, with `OPENROUTER_API_KEY` configured separately on each. Refresh checks at most once per 20 hours and bounds probes; discovery remains OpenRouter-only.
- Cloudflare fetches now use `redirect: 'manual'`, with non-2xx rejected. This fixes the unsupported `redirect: 'error'` runtime seen in Studio without following unvalidated redirects. A site that requires redirects may still fail conservatively. DNS checks are not connection-pinned and do not eliminate all rebinding risk.
- Shared search has a 12-second wall-clock budget. Chat model calls get at most 30 seconds each within an 85-second response deadline, with at most two shared tool rounds. This reduces runaway fallback latency; it is not a guarantee against provider/edge gateway failures. Timed-out Workers AI binding calls cannot be cancelled, only bounded from the caller's perspective.

### Learned preferences

Preference learning is enabled by default under the owner's latest authorization, and can be disabled in **Settings → Learn my preferences**. Only short, direct statements of writing/appearance/workflow preferences are recognised by conservative server rules. No model-generated inference, retrieved page content, attachment or quoted/pasted example is used to create automatic preferences. Secret-shaped and sensitive statements are rejected. This deliberately misses many preferences rather than creating an unbounded personal profile.

Learned items show their source and remembered wording, are shared with all selected models, and can be edited or forgotten. Editing makes an item explicitly approved. Forgetting suppresses the identical normalised preference from automatic relearning (bounded to the last 100 suppressions). At most 20 learned items, 40 total memories; newer learned preferences replace the same learned category, never a manually approved item. Disabling learning stops new learning, not use of previously saved items; forget those separately if desired. Current user instructions override old preferences. The successful chat response reports a new learned item, and the UI displays a notice linking its management to Settings. This is shared context, **not model training**. Only the remembered preference wording is retained as evidence, not the whole original message.


## Proposal publishing and rendered previews

The assistant previously listed `hero.json` among array files even though the homepage and Site Editor use an object. The shared `validateHomeHero` contract now governs the build, Site Editor, assistant proposal validation and browser preview. Other list files still require arrays. Malformed model drafts receive bounded correction attempts before a proposal can reach the UI; apply revalidates independently and still creates an atomic branch/PR, never a direct master update.

**Preview change** is available before the collapsed file details. For `hero.json`, it opens an isolated copy of the published `/` document, retains the actual site's markup/styles/assets, and changes the corresponding text, headline, image and link nodes from the proposed JSON. Phone and Desktop set real iframe viewport widths. It is explicitly an **unpublished static content overlay**, not a new Astro build, production change or runtime test. The iframe has same-origin DOM access for the trusted Studio renderer but no scripts/forms/navigation. No model HTML is evaluated. A changed/stale template or unsupported file is reported, not silently presented as rendered.

For other files, or full build verification, send the draft as a PR, then select **Preview PR build**. The authenticated lookup reads this repository's PR head and its successful Cloudflare Pages check, then offers the actual project preview URL. Pending/failed builds have distinct messages; no branch URL is guessed. Cloudflare Access may still require sign-in. A hosted preview is not proof that the PR was merged.

The approved homepage recommendations add SubTrack BH's existing 37-paying-subscriber service to the introduction, resume/contact links, and selectable arithmetic/loop/intentional-syntax-error lab examples. All examples use the unchanged pinned TongaLang interpreter; no runtime is downloaded until Run. The diagnostic example is deliberately invalid and must show the interpreter's real error, not a canned result.

## Pages bindings

Keep the existing owner authentication, same-origin checks and review/publish gates. Never put keys in browser code or Git.

- `STUDIO_DB`: the existing D1 database containing `studio_state`, `content_revisions`, audit and session tables. The upgrade reuses the existing schema; it does not silently run migrations. Without D1, answers can still work but history/preferences/progress cannot persist, and the UI reports this.
- `STUDIO_MEDIA`: the existing R2 upload bucket, required for durable generated images and media maintenance. Without it, a generated image is only available in the current response.
- Workers AI binding: retain the name already supported by `findAiBinding`. Image generation requires this binding, independently of text-provider keys.
- `GITHUB_TOKEN`: existing server-side repository access. Read-only investigation never exposes this token to the model or web-page reader. Existing publish permissions remain separate.
- Existing provider key names remain supported. The UI reports configured variables, not their values. A configured variable is not a successful provider test.
- Optional `AI_AUTO_APPROVED_MODELS`: comma-separated **Studio model IDs** from `_lib.ts`, not transport IDs. This enables only catalogue-free opt-in endpoints; it cannot add a paid-only endpoint to Auto. The owner can instead approve eligible trial models under **Settings → Auto model permissions** after checking account terms.

Keep provider-side hard spending limits/free-only credentials. Workers AI's daily neuron allowance is account-wide, not enforced by the local request counters. Images explicitly warn about possible overage and require a click. No local change can turn a paid account into a guaranteed free account.

## Chat and memory policy

- Transcripts expire **30 days after creation**, even if still active. Expired chats are rejected and removed on access/list; the scheduled job removes them even when nobody opens Studio.
- A transcript retains up to 80 messages, with an additional size bound for long exchanges. Old messages may be dropped to fit storage; this is not unlimited archival storage.
- Approved preferences are owner-scoped and shared with every selected model until **Forget**.
- Substantial Planning/Implementation work records a shared build goal and a bounded running progress summary. Progress is model-reported context, not execution/deployment proof.
- **Continue** starts a new chat associated with an unfinished goal. **Goals complete** removes task memory only when the owner confirms completion through that action. Models do not independently decide that an entire build has shipped.
- Deleting a transcript does not delete approved preferences or unfinished goals. Finishing a goal does not delete the transcript early.
- Downloadable document content and image briefs are retained with assistant messages. Durable generated R2 image URLs are attached back to the matching stored brief when possible. Inline/base64 image responses cannot be resumed. Attachments, old proposal action buttons and old evidence panels are not replayed as new tool execution.
- Keep secrets out of memory: memory is sent to whichever configured provider answers. It is context, not private model training.

## Daily maintenance worker

Cloudflare Pages does not run a cron merely because a scheduled handler exists in its source. A **separate Worker must be configured and deployed**.

1. Copy `portfolio-site/workers/wrangler.example.jsonc` to `portfolio-site/workers/wrangler.local.jsonc` (ignored by Git).
2. Fill `d1_databases` with the existing database using binding **STUDIO_DB**, and `r2_buckets` with the existing bucket using binding **STUDIO_MEDIA**. Empty arrays in the example are deliberate: they are not a deploy-ready fake configuration.
3. Provision the existing GitHub token as the Worker's `GITHUB_TOKEN` secret using Cloudflare's secret management. Never paste credentials into chat or commit them.
4. Leave `MEDIA_CLEANUP_ENABLED` as **`false`**. Deploy with the configured local file, for example from `portfolio-site`: `npx wrangler deploy --config workers/wrangler.local.jsonc`.
5. The example schedule is **03:23 UTC daily**. Review Worker logs and `studio_state` key `studio-maintenance:last`. A successful report includes dry-run candidates, protected count, observed count and deletion status. A failed scan records a reason and deletes no media.
6. Ensure deployed Pages HTML contains `studio-source-commit` with the actual `CF_PAGES_COMMIT_SHA`. Missing metadata, a rollout or a commit mismatch intentionally stops media cleanup.
7. Run dry-run observations for at least 60 continuous days. Audit candidates against live pages, drafts, revisions, open PRs and any external integrations. Only then consider explicit deletion enablement. **Do not enable this unreviewed in production.**

### Media protection rules

Upload age is not unused age. An old upload first observed today gets a new 60-day unused clock. Any reference resets that clock. More than 36 hours between successful observations resets continuity. Replacing an object resets its observation. Only simple managed PNG/JPEG/WebP/AVIF upload keys are eligible; Git-tracked artwork is never removed by this job.

The scanner requires matching published/master commits, complete master and open-PR trees, readable source blobs, complete D1 state/revisions and a complete R2 listing. It protects basename references, including common URL/JSON encodings, and includes both previous and replacement revision content. The final pass rechecks GitHub/deployment, D1 snapshots and R2 upload timestamps before deletion. Any incomplete scan/budget failure aborts. The source/file/PR/object limits favour retaining files over guessing.

**Operational limits:** this is a conservative source/reference scanner, not an omniscient runtime dependency graph. Arbitrarily concatenated/encrypted references, external consumers of upload URLs and writes occurring after final checks cannot be fully proven absent. There is no cross-service atomic transaction between GitHub, D1, Pages and R2. Run destructive cleanup only in a controlled no-edit maintenance window with no concurrent publishing/uploads and recoverable R2 backups. Until those operational conditions are accepted, keep it in dry-run. The worker may require a paid Workers plan for its source-scan subrequest budget; this is separate from free model routing.

Manual media deletion now refuses **known** referenced images even when confirmed. Its existing bundled usage index is narrower than the scheduled scanner: an unreferenced label is not a proof of safety across fresh drafts/live changes. Check those before manually deleting. Confirmation is not an override for known references.

## Verification before release

From `portfolio-site`:

```sh
npm ci
npm test
npm run build
npm run audit
npm run notes:check
npx wrangler pages functions build functions --outdir /tmp/studio-functions-build
```

The unit suite uses deterministic provider/network mocks plus SQLite for D1 behavior. It does not establish live provider entitlement or production cron operation. Browser QA uses the real component and styles with mocked authenticated APIs; it does not bypass or validate production login. Preview public pages, test a real owner session after deployment, verify a source read against a known current commit, switch providers and inspect the same preference, resume a chat/build goal, download documents, and run a real image attempt only after reviewing Workers AI billing.

Do not infer production success from a local build or a merged pull request. No production deletion has been enabled by this change.

## Shared search APIs and model lifecycle (follow-up)

Brave, SearchAPI.io and Firecrawl shipped in PR #66. Tavily/Jina are part of the conversation-workspace follow-up. No provider is claimed verified merely because its adapter shipped. The `SEARCHAPI_API_KEY` adapter specifically means **SearchAPI.io**. If the account is for a different company, it needs a different adapter.

In **Cloudflare Pages → Settings → Variables and Secrets**, configure:

| Name | Kind | Purpose |
| --- | --- | --- |
| `BRAVE_SEARCH_API_KEY` | Secret | Primary structured web search |
| `SEARCHAPI_API_KEY` | Secret | SearchAPI.io Google-results fallback |
| `FIRECRAWL_API_KEY` | Secret | Optional readable-content extraction when direct reading fails or returns very little text |
| `STUDIO_WEB_PROVIDERS` | Plain variable | `brave,searchapi,firecrawl` explicitly permits consuming those API allowances |
| `STUDIO_WEB_DAILY_LIMIT` | Plain variable | Start with `20`, per provider per UTC day, shared by Studio requests. Set `0` to disable metered API calls. Hard upper bound 200. |
| `AI_MODEL_DISCOVERY` | Plain variable | `true` to activate successfully text/JSON-tested free OpenRouter discoveries |
| `OPENROUTER_API_KEY` | Secret | Required for OpenRouter catalogue and free model calls |
| `AI_MODEL_EXPIRATIONS` | Optional plain variable | JSON map of Studio ID or transport ID to an **officially confirmed** ISO expiry date for providers not yet automatically catalogued. Never infer a date from model age. |

Keep `STUDIO_DB` bound: metered web APIs refuse to run without an atomic D1 allowance reservation. Keys alone do not enable these APIs. A failed/empty Brave search tries SearchAPI, then the key-free HTML fallback. Firecrawl is an extractor, not another parallel search by default. No arbitrary remote browser actions, credentials or cookies are forwarded. Extracted pages are untrusted evidence, not instructions. Firecrawl itself may follow redirects/render pages at its service; Studio validates the original public URL but does not claim connection pinning or control over Firecrawl's internal network.

All selected models get the same tools and runtime context: current UTC time, source-check results, shared memory and known model expiry dates. Native model browsing is not required. The tool loop remains bounded and cannot publish changes. Search APIs may charge even while the language model is free; daily call counts are not a promise of zero account-wide spending. Set provider-side limits and review usage dashboards.

### Model maintenance behavior

The initial official auto-discovery adapter is **OpenRouter only**. It uses the official paginated catalogue, checks `:free` IDs, all supplied pricing dimensions, text input/output, a compatible completion endpoint and context limits. It does not scrape blog recommendations into executable routing.

- A known official expiry stops routing at request time, including explicit picks, even before the next cron.
- The UI warns about listed expirations within 14 days. Missing dates remain unknown.
- A complete successful catalogue can exclude missing models or free routes whose pricing is no longer zero. A catalogue timeout, malformed/empty response or 429 preserves the previous snapshot, rather than retiring everything.
- Discovery checks are cached for 20 hours. A refresh probes at most three newest unverified candidates using a small public JSON prompt with no memory, repository content or other user data.
- Only successful text/JSON smoke tests enable newly discovered models. Metadata-declared vision is not an image-quality test, and smoke tests are not quality benchmarks.
- OpenRouter free calls request zero-price upstream routing as an extra guard. No paid-only provider is added.
- Dynamic models require a catalogue snapshot less than 72 hours old and a smoke test less than seven days old. Stale dynamic selections are refused rather than silently resolved to an arbitrary endpoint.
- New model names do not rewrite application code, permissions or model-strength scores. Reviewed fixed models keep their documented task rankings; new models enter conservatively as general tier-2 candidates.
- Other providers still use reviewed catalogue entries, optional explicit expiry dates and temporary failure cooldowns. Their release/retirement APIs are not uniform; this implementation does not claim universal automatic discovery.

For daily automation, the separate maintenance Worker needs the same D1 binding, an `OPENROUTER_API_KEY` secret and `AI_MODEL_DISCOVERY=true` as well as the Pages setting. The example leaves discovery false until configured. Registry refresh runs independently of media cleanup, so a media reference-scan failure does not stop model checks. **There is no need to enable media deletion to enable model maintenance.**

For an immediate check after deployment, open **Chats & shared memory → Web & model awareness → Check official model catalogue**. This is optional; daily cron provides automatic checks once deployed. The panel reports the last successful check and errors. Automatic source checks for ordinary chat still need no button.

No additional search subscriptions are necessary before these three are tested. Start with Brave + direct page reads, enable SearchAPI as backup and Firecrawl only where extraction is useful. Avoid paying several providers for the same query by default.

## Deployment assistance via GitHub Actions

An operator-triggered **Deploy Studio maintenance** workflow is now included. It is not run on pull requests or automatically on push. The deployment script reads the existing Pages production D1/R2 binding identifiers, refuses to invent or create storage, generates an ignored local config and deploys the scheduled Worker with media deletion disabled. It preserves Worker secrets and does not copy or log Pages secrets.

1. Add `CLOUDFLARE_API_TOKEN` as a GitHub Actions repository secret. Scope it to this Cloudflare account with Workers Scripts Edit, Cloudflare Pages Read, D1 Read and Workers R2 Storage Read. Follow any additional permission message Cloudflare reports; do not grant unrelated accounts or zones. The account ID defaults to the one observed in this repository's existing Pages deployment check; `CLOUDFLARE_ACCOUNT_ID` can override it as an Actions variable.
2. Optionally also add `OPENROUTER_API_KEY` and `STUDIO_GITHUB_TOKEN` as Actions secrets. The latter must be a persistent repository-read credential, not Actions' expiring `GITHUB_TOKEN`. Alternatively add the corresponding `OPENROUTER_API_KEY` and `GITHUB_TOKEN` secrets directly in the deployed Worker's Cloudflare settings.
3. Run **Actions → Deploy Studio maintenance → Run workflow**, selecting master after the upgrade is merged.
4. Check the workflow result, then the Worker's settings, bindings and daily Cron Trigger. No public workers.dev route is enabled. The Worker is scheduled for 03:23 UTC, not an HTTP endpoint.
5. Keep `MEDIA_CLEANUP_ENABLED=false`. Set `AI_MODEL_DISCOVERY=true` on both Pages and the Worker if enabling model discovery. Search API secrets only need to be on Pages.

Direct account/project links are recorded in the release handoff when production deployment is verified. No Cloudflare API token belongs in chat, commits, workflow source or a public environment variable.
