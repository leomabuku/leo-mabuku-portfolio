# Temporary Studio testing access

## Owner instructions

After deployment, sign into Leo Studio as the owner and open **Settings → Temporary testing access**.

1. Enter a recognisable invite label, such as `Phone testing with a friend`.
2. Keep **Shared link — multiple testers** selected (or choose a single-use link for one person), then select **Generate testing invite**.
3. Select **Copy invitation message** to copy a short first-person description and the link. Send the same shared link to your group. Alternatively share the displayed token; the tester can paste it under **Have a testing invite?** on `/studio/`.
4. Each tester enters their name and explicitly selects **Start 30-minute testing session**. No GitHub account or access to Leo's GitHub is required.
5. To stop access early, return to the same Settings group and select **Revoke access** beside the invite. It works before or after redemption. Refresh the list to see the latest request count/state.

The timer begins **on successful redemption**, not when Leo generates the invite. Unused invites expire after 24 hours. A shared link accepts up to 1,000 independent sessions during its fixed 24-hour lifetime. Every join creates separate cryptographically random session credentials and an independent 10-request AI allowance. Names are self-reported and not verified; a person can join more than once, subject to the group cap. Optional single-use links still admit only one tester. A session started just before the link expires gets its full 30 minutes; link expiry blocks new joins, not already active sessions. Activity never extends the fixed 30-minute lifetime. Closing a tab does not reset the timer. A reload during the active session keeps access but discards unsaved preview drafts and chat.

Use a private/incognito window to try your own invite. Your normal browser already has owner permissions; an invite does not downgrade those credentials. When the owner opens an invite link, Studio leaves owner access intact, removes the secret from the URL and explains how to test separately. The invite is not automatically consumed.

Treat the link/token like a password: anyone holding a shared link can join the preview sandbox while it is valid. It is displayed once, not retrievable from the invite list. Revoke and generate another if it was shared with the wrong person. Do not paste real account credentials into the testing chat.

## Tester capabilities

- A clearly labelled **Temporary tester · preview only** workspace, with a visible countdown and all ten Studio navigation sections. Private-data screens use fictional examples and local state, never a filtered copy of owner data.
- A sandbox **Site Editor**, editing in-memory copies of eight public structured sections: homepage hero, profile/contact, projects, experience, education, certifications, skills and hackathons.
- **Validate & preview draft**, a safe text/content preview plus the exact original/proposed selected record. For the homepage hero, **Preview in homepage layout** overlays validated draft content in the real public homepage markup/CSS with scripts/navigation blocked. Other section previews are explicitly content-only, not full site builds. Article editing and arbitrary source/code changes are not included in this testing workspace.
- An isolated **Assistant** that answers using public portfolio context and can propose validated changes to the selected public record. Manual validated drafts and assistant drafts share the same in-tab sandbox. Its familiar composer offers Auto/Plan/Edit/Research response styles and a history drawer with at most five conversations started by the tester in this tab. Research is public-context reasoning, not live web search. No owner tools, web/account browsing or GitHub actions are available.
- Up to **10 AI requests per session**, one concurrently, using existing owner-approved eligible free Auto models and fallbacks. Failed generation attempts can consume a request. Large groups share the same underlying provider quotas; provider-side spending limits remain important. A fallback may call several eligible models; this is not a hard monetary billing guarantee. Provider-side spending limits and shared provider quotas still matter. If no eligible model is configured, the Site Editor preview remains available.
- **End session**, which revokes that testing session immediately. A single-use invite cannot be reused afterwards. A shared link remains available to other testers until its expiry, cap or owner revocation.

There is no publish, deploy, PR, upload, send-email or configuration action. The tester cannot see the owner's inbox/contact messages, analytics, draft articles, conversations, memories, unfinished goals, credentials, integrations, audits or repository contents. Restrictions are enforced by server authentication and separate allowlisted handlers, not only by hidden buttons or model instructions.

## Expiry, revocation and storage

All testing endpoints check the opaque tester session against D1. Expired/revoked sessions are rejected on subsequent requests. AI responses are rechecked after generation, and preview submissions after the body is read, so expiry/revocation during the request cannot return a successful new preview/reply. Owner **Sign out everywhere** also invalidates older tester sessions and unused invites through the existing revocation cutoff.

The page clears its drafts, transcript and preview dialogs at expiry. It checks session status every 30 seconds and when returning to the tab, so early revocation clears the UI on the next check. Revoking a shared link blocks both new joins and every session issued from that link, including sessions still active after link expiry. Individual sessions can also be revoked by name in Settings; ending one session does not affect the rest of the group. Revocation cannot retract content a tester already read, copied, screenshotted or downloaded.

- Separate `studio_tester` cookie, scoped to `/api/studio/testing`, HttpOnly, SameSite=Strict, Secure on HTTPS, maximum age 1,800 seconds.
- Owner cookie/bearer verifiers never accept a tester cookie or invitation token.
- 256-bit random invite/session secrets; only SHA-256 hashes are stored in D1. An atomic SQL update makes optional single-use redemption single-use. Shared joins use an atomic INSERT … SELECT to validate the parent link, global cutoff and 1,000-session cap at issuance; each child has its own session hash. Only names and access metadata are retained, never transcripts.
- The sharing URL uses a fragment, not a query parameter. The client strips it before network requests, then redemption sends the token in a same-origin JSON POST. No automatic redemption merely from opening a link.
- Per-owner management list excludes hashes and secrets. Audit events record IDs, not invite tokens, session secrets, draft text or chat text. Testing activity metadata is separately stored inside the hashed-credential invite/session record; only owner management/report handlers can read it.
- Drafts/transcripts are page-memory only, not stored in D1, localStorage or service-worker caches. AI prompts are sent to the selected configured provider; that provider's processing/retention policy still applies.
- Invite labels, hashes, expiry/revocation metadata and request counts are retained for owner review, then pruned on an owner list/create action after the unused-invite expiry is over seven days old. This is access-time cleanup, not a scheduled erasure service.
- Existing `STUDIO_DB` binding and `studio_state` table are required. Missing/unavailable storage fails closed. No new secret or database table is needed. Owner issuance is limited to 20 invites per rolling 24-hour window (management-level cap, not a public network rate limit).

## Implementation and checks

The existing Site Editor manifest previously had no authentication and included article records. It is now owner-authenticated. Tests that consume the owner manifest now supply an owner session. Testers use the separate public-only `/api/studio/testing/sandbox` endpoint.

Testing API routes: `testing/invites` (owner management), `testing/redeem` (single-use exchange), `testing/session` (check/end), `testing/sandbox` (public data), `testing/preview` (validation only) and `testing/chat` (tool-free generation). No existing owner session helper was broadened to accept testers.

Security tests use real handler code and SQLite-compatible D1 queries. They cover hashing, single-use/concurrent redemption, exact expiry, revocation, global sign-out, CSRF, body bounds, per-invite allowance/concurrency, invalid model output/fallback, revocation while reading a chunked draft, and direct refusal across every enumerated owner read/write handler. The Google OAuth callback's unauthenticated result is a safe sign-in redirect rather than a JSON 401. Owner mobile code issuance/exchange cannot be escalated using a tester token.

Browser QA uses actual built UI with mocked owner/model/testing APIs at desktop, 390px and 320px widths: owner invite generation, explicit redemption without GitHub, URL-secret removal, manual and assistant drafts, real hero overlay, no private API calls/browser storage, expiry cleanup and document overflow. Screenshots/results are in `qa/studio-testing/`; all tokens shown there are synthetic fixtures.

No real invites were issued, real model credits consumed, accounts modified or production deployment performed during local QA. A production check with a disposable invite is still required after deployment. In particular verify D1 redemption/revocation and HTTPS cookie persistence in the tester's actual browser.


## Tester activity and AI summaries (follow-up)

**Settings → Temporary testing access** now shows **Testing activity & AI summary** for each redeemed named session, including expired or individually revoked sessions still retained. Expand it to load a timestamped activity timeline; select **Generate AI summary** for an on-demand plain-English account of the recorded actions. This uses the same existing eligible free Auto chain/fallback/quota rules. If models are unconfigured/unavailable, the timeline still works and the summary reports the limitation. Summaries are generated when requested, not automatically on every tester action, and are not persisted as transcripts.

The tester entry screen and copied first-person invitation disclose recording before joining. Copy also includes a short description of Leo Studio and the portfolio URL `https://leomabuku.me`.

Recorded metadata: session join/end, selected public sections, Assistant/Site Editor opens, new chat/draft reset, homepage layout preview opens, server draft validation/rejection and Assistant request/reply/failure outcomes. UI navigation/reset/layout events are best-effort **client-reported**, not proof of completed work. Server preview/chat events are recorded by the actual handlers. This does not track general public-site browsing, keystrokes, full messages/responses, draft text, secrets or personal credentials. No retroactive recording is possible for sessions before this feature shipped.

The first **200 events per session** are atomically appended to the existing D1 record. Further events are omitted, with a visible completeness caveat. Records become eligible for access-time cleanup roughly eight days after invitation creation; actual deletion happens on the next owner list/create action, not a scheduled erasure deadline. AI receives only fixed action labels, schema section names and timestamps/request counts, not self-reported names, full chats, draft values or hashes. AI summaries are explicitly labelled and cannot establish satisfaction, motivation or effects on the live site. Testers remain unable to access other tester reports or summary generation.

The owner brand banner now renders only on Overview, including when navigating without a reload. Mobile tools no longer reserve an empty top-header strip; the testing workspace keeps its important session timer but not the large brand banner. Visitors' **What is stored** and **Search Console is separate** are keyboard-accessible disclosures, collapsed by default.

Validation: 1,009 tests passed after the final metadata event additions, production build/Functions bundle and HTML audit passed. `scripts/studio-activity-qa.mjs` checks Overview-only branding, collapsed/expandable visitor notices and owner timeline/AI summary at desktop/390px/320px using mocked APIs. Browser screenshots/results are in `qa/studio-activity/`. No live tester accounts, model credits or production deployment were used for these checks.


## Full Studio tester experience

The tester workspace now includes Overview, Messages, Projects, Assistant, Site Editor, Visitors, Notes, Audit Log, Media and Settings. On mobile it mirrors the primary Overview/Messages/Assistant/More arrangement; More opens an accessible modal containing the remaining sections and End session. Branding remains on Overview only and the small tester countdown remains visible on every screen.

- **Overview:** fictional inbox and visitor counters, plus working navigation shortcuts.
- **Messages:** fictional example.com contacts/messages. Filters, mark-read/archive and reply forms work locally. Replies are explicitly simulated: no email is sent, no owner inbox loaded or modified.
- **Visitors:** the same analytics renderer as the owner, with a per-instance fixture-only transport for fictional traffic, Search Console and health. All unknown endpoints and all account/configuration mutations are denied locally, with no fallback to network fetch. Demo figures represent a fixed fictional snapshot, not live or range-specific measurements. Recommendations are empty; account connections/real diagnostics are not available.
- **Projects:** only published public project data from the existing sandbox; editing opens preview-only Site Editor.
- **Assistant:** owner-style composer/suggestions, free Auto routing and response-style modes. No owner conversations, memory or preferences enter its prompt. A bounded five-chat history is held in this tab only, cleared with the rest of the workspace. Attachments, manual/paid model selection and live web/account tools remain unavailable and are not silently simulated.
- **Site Editor:** existing validated public-section drafts and hero layout preview; no PR or publishing controls/path. The selected public context can be expanded in the Assistant and is open by default in Site Editor.
- **Notes:** a local demo-note text preview, not access to owner article drafts or article publishing.
- **Media:** a public sample icon with local selection, not owner storage/listing/uploads/deletion.
- **Audit Log:** only local demo actions; owner audits are never loaded.
- **Settings:** collapsed demo preferences/permission/privacy groups and explicit explanations of unavailable account tools. A response-style selection here is UI-demo-only, not an owner preference/memory write.

All demo state is created fresh per workspace and is lost on reload or session end. Server session checks still enforce the same 30-minute window, revocation and request allowance. Expanded navigation and demo interactions add allowlisted page metadata to owner activity reports; reply bodies, note values and preference text are not recorded.

Validation for this increment: **1,016 tests across 58 files passed**, including direct owner-API denial, fixture transport denial/no-network checks, independent workspace state, tester-only chat history, inert note previews, expiry cleanup and allowlisted activity-page/mode tests. Production build passed; browser QA traversed all sections at 1440/390/320px, exercised fictional inbox actions, shared analytics UI, More navigation, manual/AI previews, hero overlay and session expiry, with all owner APIs denied. These browser accounts/provider results are mocked, not a production authentication or provider-credit test. Work is local until separately deployed.
