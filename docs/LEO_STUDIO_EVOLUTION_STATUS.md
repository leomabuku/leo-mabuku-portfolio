# Leo Studio Evolution — implementation status

**Date:** 19 December 2026

**Baseline:** `master` commit `07d8b02`

**Working branch:** `arena/7ee144ea-leo-mabuku-portfolio`

**Tracking:** [Leo M. Buku Portfolio — Phase & Task Tracker](https://linear.app/final-year-projects-leo/project/bae7134d-012b-4232-a8b7-9784a715e5ba). The Linear project keeps the separate portfolio-audit brief and Leo Studio phases together as a phase register. Implementation, verification and deployment claims below come from this repository and its checks, not from tracker status. The current increments are prepared on the active Arena branch; no deployment or direct push to `master` is implied by this document.

## Verified baseline

The checkout was inspected on Node `22.22.3` after `npm ci`. The final
working-tree verification runs passed:

- `npm test`: 1,071 tests in 64 files.
- `npm run build`: Astro checks and 45 static pages.
- `npm run notes:check`: 9 article files, index current.
- `wrangler pages functions build`: Cloudflare Worker bundle compiled.
- Local SQLite smoke test: `DELETE … RETURNING` consumed and returned a one-time
  state row (not a live-D1 verification).

The earlier Windows/Node 26 audit note about missing dependencies and a failing
notes-index check did not reproduce in this checkout.

## Phase 1b — security and wiring increment

Implemented on the active branch:

- Routed legacy partial profile PUT requests through the Site Editor publisher.
  Updates merge with the current remote record, reuse validation and SHA conflict
  detection, and record revisions and releases; the response still contains the
  updated profile. Added merge, preservation, validation, conflict, and
  malformed-remote-record regressions; the legacy audit event is preserved.
- Added the mutation guard to the legacy profile PUT, repository-map rebuild,
  and history-detail POST routes. GET routes now use the read-session guard.
- Updated the repository-map client to send the JSON mutation headers required
  by that guard.
- Replaced Overview's nonexistent `studio_recommendations` and
  `content_revisions.published_at` queries. Recommendation counts now reuse the
  existing `studio-recommendations:v1` store. Editor drafts are reported as
  unavailable (`null`) because they are local browser state, not a D1 metric.
- Made mobile one-time code and mobile OAuth state consumption atomic with
  `DELETE … RETURNING`; missing, malformed, expired, or replayed state is refused.
- Added bounded OAuth attempt throttling and daily salted client hashes in auth
  audit rows instead of raw IP addresses. Expired mobile state is pruned.
- Hardened `/uploads/`: traversal and unsupported SVG paths are rejected,
  response media types are derived from an allowlist, and `nosniff` plus a
  sandbox CSP are returned.
- Added `health_samples` to the schema endpoint's table inventory.
- Cleared both Google OAuth cookies with the correct `Secure` attribute.
- Restricted analytics origins to the exact site/project hosts, with an optional
  explicit `PUBLIC_SITE_ORIGIN` for a preview deployment.
- Corrected the README's contact-storage and article-editing descriptions.

No production secrets, Cloudflare bindings, deployment settings, or public
palette were changed. Nothing was deployed or pushed to `master`.

## Phase 4 — AI reliability increment

Implemented on the active branch:

- Added a shared provider-call telemetry wrapper for chat, sandbox assistant,
  activity summaries and optional official catalogue probes. Failed provider
  calls no longer consume the local quota tally; successful provider responses
  do, including separate tool/correction rounds. Connectivity checks and probes
  record diagnostics without consuming quota.
- Added per-attempt outcome/latency summaries and bounded best-effort KV
  telemetry for failed attempts, successful attempts and latency. The model
  picker exposes these local diagnostics when KV is readable.
- Preserved safe status/recovery hints while removing raw provider response
  bodies and binding exception text from returned errors. Stored diagnostics are
  normalized on read as well as write. Added regressions for quota separation,
  thrown-call failover, latency bounds and secret-shaped error content.
- Left model ordering, vision/context gates, free-only Auto and paid/opt-in
  consent rules unchanged; no broad provider-routing rewrite was needed.

## Deliberately deferred

- **Phase 4 remaining work:** additional assistant modes, broader MCP/task
  integrations and any future routing redesign remain separate. Reliability
  accounting and bounded diagnostics described above are implemented locally.
- **Phases 5–7:** tasks, knowledge, MCP agent authentication, approvals, and
  agent-management UI are not implemented yet.
- **Phase 2 portfolio design:** the shipped theme was preserved. The older
  charcoal/warm-ivory/lime brief and the newer midnight/navy/cyan direction need
  an explicit palette decision before visual work starts.

## Owner decisions needed before the next increment

1. Which palette is authoritative for Phase 2: the currently shipped theme or
   the older charcoal/warm-ivory/lime direction?
2. For the future MCP gateway, confirm the proposed 24-hour default agent-token
   TTL (maximum 30 days) and that every publish remains subject to explicit
   owner approval before a PR can be opened or merged.

## Next safe increment

Phase 4 reliability is implemented and locally verified. The next major
increment depends on the owner decisions above: choose the Phase 2 palette, or
confirm the MCP token TTL and publish-approval policy before starting Phases
5–7. Additional assistant modes and any routing redesign remain unscoped.
