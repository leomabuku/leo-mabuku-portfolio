# Proposal publishing and rendered preview QA

3 December 2026. `scripts/studio-proposal-qa.mjs` ran Chromium against the real Astro site at desktop 1440×1000, mobile 390×844 and small 320×640.

- Real homepage components/styles: SubTrack introduction, preserved team badge, direct resume/contact links.
- No worker/Pyodide request before Run. Browser executed the displayed counting loop and produced 1–5. The deliberately incomplete expression produced a real parser error.
- Mock owner/model/GitHub APIs only for Studio. Submitted a complete hero object, opened the rendered proposal dialog, asserted changed CTA text/URL in the actual site's DOM, checked sandbox and real phone/desktop iframe widths, closed it, and exercised the PR action.
- No browser page errors, horizontal overflow, or send-button overlap with mobile tabs.
- Unit/endpoint tests additionally cover hero object acceptance, malformed draft repair, atomic PR API shape, read-only/auth protections, unsafe targets, stale templates and actual/pending/failed Pages preview lookup.
- Screenshots are local layout evidence. Proposal CTA wording is deliberately labelled sample unpublished content. They are not evidence of production owner authentication, real LLM availability or a real GitHub PR created from inside Studio.

Optional QA dependencies: `playwright` and `@sparticuz/chromium` (not app dependencies). Override PLAYWRIGHT_MODULE / CHROMIUM_MODULE with local module paths if installed outside the repo. This sandbox used the Chromium package's AL2023 library archive through LD_LIBRARY_PATH.
