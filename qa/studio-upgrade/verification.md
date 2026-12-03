# Studio upgrade verification

Local QA, 3 December 2026. Not a production verification.

- Full Vitest checkpoint: **787 tests passed**, 47 files. Includes 56 new agent-policy/integration tests and five Markdown/binary-document tests.
- Astro check: 27 files, no errors/warnings/hints. Production build: 30 routes.
- Built HTML audit: 31 HTML pages, 1,426 internal references, no problems. One runtime R2 upload cannot be checked by the static auditor.
- Article index: nine records, no drift.
- Wrangler Pages Functions bundle: compiled successfully, no deployment.
- Separate maintenance Worker: dry-run bundle successful, deletion variable false, no deployed bindings or cron.
- Standalone browser-module TypeScript check passed. This is not a claim that every existing Functions module passes a strict project-wide type check; no such project config exists.

## Browser checks

Real Chromium, real Astro-served Assistant component/styles, deterministic **mocked authenticated API responses**. The component was mounted in a private local harness, not by changing production authentication. This verifies presentation, not real provider calls or production login. Screenshots and `browser-results.json` are beside this note.

Widths: **360, 390, 768, 1440px**. All had document scroll width equal to viewport width, Auto/Auto selected, visible composer controls below the full-width writing area, 44px select targets, safe headings/lists/code/tables, a document download action and zero JavaScript page errors. Long code scrolls inside its block. Table spacing was corrected after inspecting the mobile screenshot. No browser test proves every possible model response fits or that a physical Android keyboard behaves identically.

Binary tests parse an actual generated multipage PDF and check the DOCX ZIP container. Markdown tests remove scripts, handlers, frames and unsafe links. SQLite tests cover owner separation, original 30-day expiry, approved memory, reference protection and continuous unused observations. Media dry-run protects source/encoded/draft/revision references; explicitly enabled mocked cleanup deletes only the proven unused object and refuses concurrent D1 changes.

## Still requires deployment/operator verification

Real keys/model availability and current free allowances, image billing and actual Flux response, real D1/R2 bindings, owner-session history across devices, Pages source-commit metadata, deployed cron execution, backups and the no-edit maintenance conditions for destructive cleanup. Cleanup remains disabled by default. No push, PR, merge or production deletion was performed for this upgrade.

## Web APIs and lifecycle follow-up

- Full suite now **814 passing tests across 48 files**, including 27 new shared-web/registry tests.
- Production build (30 routes), static HTML audit, Pages Functions bundle and maintenance Worker dry-run bundle passed after the follow-up wiring. The final picker expiry-filter adjustment was subsequently covered by the full suite.
- Provider tests use deterministic mocks and SQLite: no production Brave, SearchAPI.io, Firecrawl or OpenRouter credentials were used.
- Tests cover explicit API opt-in, secret-free request URLs, Brave→SearchAPI fallback, atomic call limits, Firecrawl page-status checks, private-destination rejection, zero-price discovery, malformed metadata rejection, timed expiry, stale/untested discovery refusal, successful text/JSON activation, catalogue-error preservation and zero-price upstream routing.
- Broader standalone Functions typing still reports the existing google.ts import/BufferSource and session/mobile D1 statement declaration issues; no new module diagnostics were reported. Successful bundling is not a substitute for a clean strict project-wide typecheck.
- Official auto-discovery scope is OpenRouter only; all other provider catalogue updates still need review. Cron deployment and real account entitlement remain unverified.
