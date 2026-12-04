# Studio public browser and handoff QA

3 December 2026. `scripts/studio-browser-qa.mjs` ran Chromium against the actual Astro Studio components/CSS at 1440×1000, 390×844 and 320×640. Auth, provider, history and model APIs were mocked. This is not proof of a live owner account, Cloudflare token, provider allowance or production connectivity.

Verified: URL read → inert snapshot (including literal script markup) → selected snapshot ID submitted with next chat; prepare provider setup → explicit Check & continue → verified handoff ID submitted with continuation; all three viewport widths without horizontal overflow or send-button overlap with mobile tabs; no browser page errors. Four screenshots record the snapshot and handoff layouts.

Optional QA dependencies: `playwright` and `@sparticuz/chromium`, not application dependencies. Set `PLAYWRIGHT_MODULE` / `CHROMIUM_MODULE` for modules installed outside the repository; this sandbox extracts the Chromium package's AL2023 libraries and supplies `LD_LIBRARY_PATH=/tmp/al2023/lib`. Run Astro via the normal dev command separately. `STUDIO_QA_URL` can override the local preview URL.

Focused endpoint/SQLite/UI tests cover unnecessary searches, Web Off, owner/conversation isolation, exact Cloudflare hosts, fixed destinations, private DNS, secret-safe provider diagnostics, fallback order, spending opt-ins and atomic quotas, snapshot storage/removal/expiry, handoff cancellation, unverified owner confirmation, live-check scope, and stale browser responses after a conversation switch. Real interactive authenticated remote browsing is not implemented in this increment.
