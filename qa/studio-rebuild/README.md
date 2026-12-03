# Studio conversation workspace QA

3 December 2026. Screenshots use real Studio components/styles in Chromium, with **mocked owner API responses**. Counts, sessions, memories and model labels are sample data, not production evidence. No production authentication was bypassed.

- Viewports: 320×740, 390×844, 1440×1000.
- Checked chat empty state, submitted Markdown reply, history drawer, Settings, horizontal overflow and composer clearance above mobile navigation.
- No browser page errors; no overflow/composer-overlap assertions failed.
- axe-core on the chat panel: no violations with colour-contrast disabled. This is not a full accessibility audit.
- Reproduce with `scripts/studio-rebuild-qa.mjs`, a running Astro dev server, and optional local `playwright` / `@sparticuz/chromium` packages. Linux hosts need Chromium runtime libraries; this sandbox used the package's bundled AL2023 libraries through LD_LIBRARY_PATH.
- No provider-account, authenticated production, cron execution or deletion validation is implied.
