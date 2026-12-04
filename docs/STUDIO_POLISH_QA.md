# Studio polish, public discovery and installation

## Changes

- Assistant conversation contains messages and interaction controls, not setup panels. Conversations drawer opens a modal public-page reader. Provider tests/setup, memory, automatic-model permissions and administrative controls live in collapsed Settings groups.
- Saved setup steps are visible across the signed-in owner's conversations in Settings. Reads remain owner-scoped. A mutation must still supply that step's original conversation ID; another owner's ID or wrong conversation is rejected. Settings checks do not inject messages into an unrelated conversation.
- Existing free-only automatic model routing and opted-in, quota-bounded web fallback are preserved. Setup is not evidence that keys work. Test in Settings after configuring/deploying providers. No new paid provider consent is inferred.
- Responsive constraints wrap long text, contain horizontally scrollable report tables and keep the mobile composer above navigation. Report table regions are keyboard focusable.
- Production postbuild links project names/aliases and full article-title references in public prose. Existing anchors, code, controls, main headings and a project's own case study are excluded. The links are static HTML, not JS-dependent. Public `/explore/` lists every project, article and principal page and is linked from the footer.
- Cloudflare's documented `email_off` region surrounds the complete public email anchors, including href. Public email remains **hello@leomabuku.me**. The résumé PDF intentionally keeps Gmail. This does not change email forwarding, Resend, Turnstile or the working contact form.
- Sitemap excludes Studio, offline and error routes. Studio retains noindex in HTML and gains an HTTP X-Robots-Tag. Discovery audit checks canonical URLs, sitemap membership and HTML reachability from Home. Google verification HTML is not a public content page and is excluded from that audit.

## Install Studio

Visit `/studio/`, then open **Settings → Install Leo Studio**. In Chromium, the button becomes available when the browser supplies a real installation prompt. Otherwise use the platform instructions:

- Android: Chrome/Edge browser menu → Install app / Add to Home screen.
- iPhone/iPad: Safari → Share → Add to Home Screen. Enable Open as Web App if offered.
- Windows/Linux: Chrome/Edge install icon or app menu.
- macOS: supported Safari → File → Add to Dock, or Chrome/Edge install.
- Other browsers: use a bookmark if no install action is available.

Installation availability/menu labels depend on browser, OS, HTTPS and eligibility. The app has its own `/studio/` identity/scope and assistant/messages/visitors shortcuts. Shortcuts now select their requested sections. Signing in remains required. The Studio-scoped service worker is **network-only**; offline navigation displays an honest reconnect page. It does not cache owner HTML, messages, credentials or API responses. Existing explicit local drafts/preferences remain governed by the existing app, not by an offline cache.

No real-device installation acceptance was tested. Browser-native install dialogs cannot be guaranteed on every platform. Automatic prompts are tested with a synthetic browser event, never a fabricated install success.

## Crawl and Google indexing follow-up

After production deployment:

1. Verify `https://leomabuku.me/sitemap-index.xml` in Search Console and submit if needed.
2. Use URL Inspection on important public project/article pages. Run a live test, review Google's selected canonical and request indexing when appropriate.
3. Review Page indexing reasons such as discovered/crawled but not indexed, duplicate canonical or fetch failure. An installable Studio is intentionally not indexable.
4. Give Google time to recrawl changed HTML. Static links/sitemap inclusion make pages discoverable; they do not compel Google to index or rank them.
5. Check public contact rendering through the deployed Cloudflare edge, including navigation without a refresh. If stale pages survive, redeploy/purge affected edge URLs; if obfuscation persists despite per-anchor exemptions, review the zone email-obfuscation rule. Do not replace the public address with Gmail.

No Search Console indexing request, email delivery test, Cloudflare dashboard change, live authenticated provider check or real account mutation was performed in this increment.

## Reproducible checks

From `portfolio-site`:

```sh
npm ci
npm test
npm run build
npm run audit
npm run notes:check
```

`npm run build` includes Astro checks, generated notes/runtime/resume steps, static linking and the discovery audit. `astro build` alone bypasses npm postbuild and must not be used for deployment.

Optional browser QA (Playwright and @sparticuz/chromium installed outside the repository):

```sh
PLAYWRIGHT_MODULE=/absolute/path/to/playwright/index.mjs \
CHROMIUM_MODULE=/absolute/path/to/@sparticuz/chromium/build/index.js \
STUDIO_QA_URL=http://localhost:4321 node scripts/studio-polish-qa.mjs
```

The script uses actual built UI/CSS with **mocked owner APIs**, at 1440×1000, 390×740 and 320×640. It checks all 28 canonical public routes and ten Studio sections for document overflow, mobile composer clearance and JavaScript errors; it exercises page snapshot selection and transmission to chat. Site Editor coverage in this fixture is its safe unavailable state, not real editing/publishing. Screenshots are in `qa/studio-polish/`. This is not proof of live provider keys, authenticated cloud access, real install support, successful mail delivery or Google indexing.
