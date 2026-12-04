# TongaLang domain and release runbook

## Current local architecture

The documentation site is implemented inside the existing Astro application at
`/tongalang/`. It has its own layout, stylesheet, content module, metadata and
navigation. The portfolio remains at `/`, Leo Studio remains at `/studio/`, and
the existing real interpreter playground remains at `/playground/`.

This is the safe first step because it needs no DNS change, no new Cloudflare
project and no production routing change. The section is isolated so it can be
extracted later:

- pages: `portfolio-site/src/pages/tongalang/`
- layout: `portfolio-site/src/layouts/TongaLangLayout.astro`
- styles: `portfolio-site/src/styles/tongalang.css`
- content: `portfolio-site/src/data/tongalang.ts`
- components: `portfolio-site/src/components/tongalang/`
- shared grammar: `integrations/vscode/syntaxes/tongalang.tmLanguage.json`

The portfolio project page is a case study. It links to `/tongalang/` for the
canonical product documentation instead of duplicating the manual.

## Domain recommendation

Use **`https://tongalang.leomabuku.me`** when Leo approves production routing.
A dedicated subdomain gives the language its own identity, lets it be versioned
and deployed independently, and avoids competing with the personal portfolio
in search. The maintenance cost is one additional Cloudflare Pages custom
domain and, later, one small deployment pipeline.

The alternative, `https://leomabuku.me/tongalang/`, has the lowest operational
cost and is what this change implements. Keep it as the canonical URL until a
real subdomain deployment exists. Do not publish identical manual content on
both hosts. If the site moves, redirect the old paths to the new host and update
canonicals, sitemap, structured data and internal links together.

## Exact owner actions for the subdomain

1. Create a Cloudflare Pages project for the extracted TongaLang site, or approve
   a dedicated route/build for the existing project. Do not point the subdomain
   at the whole portfolio by accident.
2. Deploy and verify the site on its `*.pages.dev` URL first.
3. In Cloudflare DNS, add:

   | Type | Name | Target | Proxy |
   | --- | --- | --- | --- |
   | CNAME | `tongalang` | The exact `<project>.pages.dev` hostname shown by Cloudflare | Proxied, unless Leo chooses otherwise |

4. Add `tongalang.leomabuku.me` as a custom domain in that Pages project.
5. Wait for the certificate and DNS status to become active.
6. Verify HTTPS, `www` behaviour (not used), canonical host, sitemap, structured
   data, social metadata, source links and the playground handoff.
7. Add redirects from `leomabuku.me/tongalang/*` to the corresponding subdomain
   paths only after the new host is working.
8. Submit the new sitemap in Google Search Console. Keep the old sitemap until
   search engines have processed the move.

No DNS record, Pages project, redirect or production deployment was changed by
this work.

## Distribution release gates

| Item | Current state | Owner action |
| --- | --- | --- |
| Upstream interpreter v0.2.0 | Public on GitHub | None for existing release. |
| Local wheel/sdist and CLI | Implemented and locally verified | Review the distribution mirror. |
| PyPI package name | `tongalang` returned HTTP 404 on 4 Dec 2026 | Confirm the name and PyPI account. |
| License | No license declared upstream | Choose and add a license before publication. |
| GitHub runtime release/tag | Not created | Approve version, tag and release notes. |
| PyPI upload | Not published | Approve upload after license and clean-install checks. |
| VS Code `.vsix` | Built locally; command integration tested against a clean-installed CLI | Install manually in desktop VS Code and verify highlighting/run command. |
| Marketplace publisher | Proposed `leomabuku`, unconfirmed | Confirm/create publisher and approve publication. |
| Linguist | Proposal files prepared | Open upstream pull request; merge is external. |
| Production site | Source implemented, not deployed by this task | Approve normal portfolio deployment. |
| Search Console | Existing verification file present | Submit sitemap and inspect coverage after deployment. |

## Verified distribution state

The local wheel and sdist were rebuilt after `MANIFEST.in` was added. Both pass
`twine check`, install in fresh Python 3.11 virtual environments outside the
repository, report `TongaLang 0.2.0`, and execute a real example. The installed
wheel also passes all 156 runtime/CLI tests. The sdist contains the 17 examples,
all copied runtime/adversarial tests, the synchronisation script and release
documentation.

Setuptools attaches `LICENSE-STATUS.md` as `License-File` metadata. This is
intentional: the file states that no license has been selected. The package has
no `License` expression and no license classifier. When Leo chooses a license,
replace the status file with the approved license text and add the matching
SPDX expression/classifier before publication.

The VS Code extension was rebuilt as an 11-file VSIX with no development
dependencies. Its CommonJS entry point, activation and run command are tested;
the command was exercised against the clean-installed wheel and produced real
interpreter output. Desktop VS Code installation and visual highlighting remain
manual owner checks. The development dependency audit currently reports zero
vulnerabilities after overriding `minimatch` to the patched major release;
`@vscode/vsce` 4.1.1 still declares the older range.

## Source pin review

Canonical `main` was compared with the distribution pin on 4 December 2026.
`main` was at `e94ecf8143736687790f8c10adb9b550ac8e9f80`, nine commits ahead of
`956909b5f64d9114b2796397727be4f665726703`. The newer commits change attribution,
GitHub links, the desktop GUI and installer; they do not change the interpreter,
examples or tests copied into the distribution mirror. The mirror therefore
stays on the reproducible v0.2.0 release commit.

## Rollback

- Site source: revert the TongaLang route, layout, data, style and component
  changes together. Remove the navigation link and project cross-link.
- Package: stop publishing and remove only a release that Leo explicitly asks to
  remove. Local build artifacts can be deleted safely; no package was uploaded.
- Extension: unpublish only with owner approval. The local `.vsix` can be removed
  without affecting users because no Marketplace release exists.
- Domain: remove the new CNAME/custom domain only after confirming the intended
  rollback target. Restore redirects and canonical host in the same change.
