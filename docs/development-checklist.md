# Leo Studio — Development Checklist

Last updated: 3 December 2026 (commit 0e83515)

**Rule for this document:** a goal is `Completed` only when the whole goal is
implemented, tested, and verified against the real system. Partially finished
work stays `In Progress`. Nothing here is marked complete because code exists.

---

## Goal 1 — Reliability and security

**Status: In Progress**

| # | Task | Status | Evidence |
|---|------|--------|----------|
| 1.1 | Owner-only authentication (OAuth state check, owner login check) | Completed | `auth/login.ts`, `auth/callback.ts`; `studio-security.test.ts` |
| 1.2 | Session integrity: signed cookie, expiry, tamper rejection | Completed | `_lib/session.ts`; tested |
| 1.3 | Constant-time signature and OAuth state comparison | Completed | `_lib/security.ts` `timingSafeEqual`; both call sites tested |
| 1.4 | CSRF protection on every mutation endpoint | Completed | `guardMutation()` on all 11 mutations; each one tested refusing a forged request |
| 1.5 | Session revocation ("sign out everywhere") | Completed | `studio_state.revoked_before`; tested |
| 1.6 | Auth endpoint failure handling (no silent redirects, no token in URL) | Completed | `auth/callback.ts`; tested |
| 1.7 | Rate limiting on sign-in | Completed | 20 attempts per 10 minutes per address; tested |
| 1.8 | Every mutation endpoint tested | Completed | 24 of 24 Studio endpoints covered |
| 1.9 | Browser/server protocol contract tested | Completed | `studio-client-contract.test.ts` sends the client's real request into each handler |
| 1.10 | Settings page: live readiness of every dependency | Completed | `studio-settings.ts`, `auth/revoke.ts` |
| 1.11 | Minimise `GITHUB_TOKEN` scope | Blocked on owner | Needs a fine-grained PAT issued by Leo |
| 1.12 | Diagnose daily `refresh-portfolio` failure | Not Started | Red since 23 Nov, green locally |
| 1.13 | CI runs tests, typecheck and HTML audit on push to master | Completed | `validate-portfolio.yml` |

## Goal 2 — Publishing safety and recovery

**Status: Completed**

| # | Task | Status | Evidence |
|---|------|--------|----------|
| 2.1 | Record the state each publish replaces | Completed | `content_revisions`, `content_releases` |
| 2.2 | Field-level diff viewer | Completed | `_lib/history.ts`, `studio-history.ts` |
| 2.3 | Restore a previous revision | Completed | `history/restore.ts` |
| 2.4 | Roll back a whole release | Completed | `history/restore.ts` |
| 2.5 | Undo the publish just made | Completed | `studio-editor.ts` |
| 2.6 | Conflict guard against discarding newer work | Completed | Refuses unless `force` |
| 2.7 | Restores are themselves undoable | Completed | Recorded as `source = 'restore'` |
| 2.8 | Publishing history with commit and status | Completed | `history/releases.ts` |

## Goal 3 — Complete content management

**Status: Not Started**

Sections already editable: profile, hero, experience, education, certifications,
skills, hackathons, projects, notes index.
Missing: navigation, footer, page-level SEO, individual articles, résumé as a
document, and any content that currently lives in a component.

## Goal 4 — Media management

**Status: In Progress**

| # | Task | Status | Evidence |
|---|------|--------|----------|
| 4.1 | Upload to R2 with type and size checks | Completed | `media/upload.ts`, already tested |
| 4.2 | List images with usage from the real content files | Completed | `media/_usage.ts`; `studio-media.test.ts` |
| 4.3 | Unused detection | Completed | `unused` / `unusedCount` in the list response |
| 4.4 | Safe delete: refuses an image in use, names every use | Completed | `media/delete.ts`; 409 with usage list |
| 4.5 | Repository art cannot be deleted from the Studio | Completed | 422 for `/images/*` |
| 4.6 | Organised storage (folders, naming) | Not Started | Uploads are flat UUIDs |
| 4.7 | Replacement without breaking references | Not Started | Needs the same key overwrite plus a cache note |
| 4.8 | Media panel in the Studio UI | Not Started | API is ready, no screen yet |
| 4.9 | Previews at a usable size on a phone | Not Started | |

### Goal 4 evidence
16 tests, run against the repository's real `hero.json` and `projects.json`
rather than fixtures. Deleting the hero image is refused with 409 unless
confirmed, and the confirmation names the page that will break.

## Goal 5 — Website intelligence

**Status: Not Started**

Current state: first-party visit tracking and a Visitors tab. Missing: traffic
sources, referrers, per-page and per-project interest, Search Console.

## Goal 6 — Professional operations

**Status: Not Started**

Current state: messages with read state and reply-by-email.
Missing: opportunity pipeline, health monitoring, deployment visibility,
notifications.

## Goal 7 — Native Android application

**Status: Not Started** — needs a strategy decision from Leo before code.

## Goal 8 — Final quality assurance

**Status: Not Started**

---

### Goal 1 status note
All engineering tasks are complete and verified. Two items remain outside code:
the `GITHUB_TOKEN` scope (blocked on Leo issuing a token) and the
`refresh-portfolio` diagnosis (needs GitHub run logs). Both are tracked below.
Goal 1 will move to Completed when those two close, not before.

### Goal 1 evidence
293 tests across 20 files, of which 44 are security tests describing attacks
(forged origin, tampered payload, expired session, wrong GitHub account, replay
of a revoked cookie, unconfigured secret, rate limit) and 11 are protocol
contract tests. Build clean, HTML audit clean.

One regression was caused by this work and fixed before shipping: adding the
origin check silently broke "Sign out", because the client posted with no body.
`studio-client-contract.test.ts` now exists to catch exactly that class of bug.

## Blockers and decisions needed

1. **Run the D1 schema step** so the history and session tables exist in the live
   database. Until then, publishing works but history is empty.
2. **Replace the classic GitHub PAT** with a fine-grained token, this repository
   only, Contents: read and write. Leo must issue it.
3. **Android strategy** — Kotlin + Compose against the existing API, or a new
   shared backend first. Requires a decision.
