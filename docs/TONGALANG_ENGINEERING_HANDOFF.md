# TongaLang engineering handoff

Date: 4 December 2026
Branch: `arena/f9c72dd1-leo-mabuku-portfolio`
Base commit: `605b873bcfc65f325ab1b1aef3a2ab5537424ccc`

This handoff describes source changes that are saved in the working tree. They
have not been committed, pushed, deployed or released by this task.

## Status at a glance

| State | Items |
| --- | --- |
| Implemented and locally verified | TongaLang documentation site, package/CLI, clean wheel/sdist installs, runtime tests, VS Code extension source and VSIX, Linguist proposal, SEO/discovery audits, factual consistency fixes, CI workflow source |
| Prepared, awaiting owner approval | PyPI upload, new GitHub tag/release, Marketplace publication, `tongalang.leomabuku.me` DNS/routing, production deployment, Search Console submission |
| Published before this task | Canonical TongaLang v0.2.0 GitHub release |
| Not published by this task | PyPI package, Marketplace extension, Linguist recognition, new tag/release, production site changes |
| Deferred or manual | Desktop VS Code click-through, real-browser narrow-screen QA, Python 3.10/3.13 execution until CI runs, Android companion compilation, portfolio framework dependency upgrade |

## What changed

### TongaLang website

- Added 14 public routes under `/tongalang/`: home, Learn, documentation index,
  six reference pages, Examples, Ecosystem, About, Contribute and Roadmap.
- Added an isolated `TongaLangLayout`, responsive styles, shared TextMate
  highlighting, copy controls, mobile navigation, documentation search and a
  17-example browser page.
- Added canonical URLs, unique metadata, Open Graph/Twitter cards, a 1200×630
  social image and truthful `WebSite`, `SoftwareSourceCode` and `TechArticle`
  JSON-LD. No ratings, offers, download counts or adoption claims were added.
- Linked the portfolio header, TongaLang case study and playground to the new
  documentation. The case study introduces the project; the product site owns
  the detailed manual.
- Added post-build checks for canonicals, sitemap coverage, one `h1`, metadata,
  mobile navigation, copy controls, internal links, structured data and
  axe-core semantics. Contrast is excluded because jsdom cannot measure it.

### Python distribution

- Added a deliberate pinned distribution mirror at `tongalang/`, with
  provenance and an upstream synchronisation script. It is not a second language
  development repository.
- Added `pyproject.toml`, console entry point, `python -m tongalang`, CLI tests,
  examples, release/contribution/support/security documentation and `MANIFEST.in`.
- Added CI for Python 3.10 and 3.13, wheel/sdist builds, Twine validation, clean
  installs outside the repository and artifact upload.
- Kept the package at version `0.2.0`, matching the pinned interpreter release.
  No package was uploaded.

### Editor and ecosystem

- Added a VS Code extension with `.tg` association, TextMate grammar, language
  configuration, snippets, executable-path settings and a run-current-file
  command.
- Fixed the extension/runtime module format to CommonJS and added activation and
  real CLI integration tests.
- Added a packaged `.vsix`; it is ignored by Git and remains local.
- Added a GitHub Linguist proposal. `.tg` recognition is not active until an
  upstream Linguist pull request is merged.

### Portfolio, Studio and factual consistency

- Added the TongaLang navigation entry and product cross-links without changing
  Studio authentication, tester isolation, proposal allowlists or publish gates.
- Added route inventory and discovery audits. The public Person address locality
  now derives from `profile.json` instead of a hardcoded Lusaka value.
- Updated CodeAlpha copy to the documented October–November 2026 internship,
  removed “current/Present” wording from LinkedIn drafts and corrected stale
  TongaLang repository/test-count/domain references.
- Regenerated the résumé PDF after the project-data change.
- Existing Studio security, mobile-auth, publishing and proposal tests remain in
  the passing suite. No new endpoint, permission, secret or data flow was added.

## Verification evidence

Commands were run from the repository root unless a `cd` is shown.

### Portfolio

```bash
cd portfolio-site
npm ci
npm test
npm run build
npm run audit
node scripts/route-inventory.mjs
```

Results:

- **1,027 tests passed across 59 files.**
- Astro check: **0 errors, 0 warnings, 0 hints**.
- Production build: **45 pages**.
- Route inventory: **45 HTML documents**, **42 indexable public pages**, **42
  sitemap URLs**, **14 TongaLang pages**. Excluded: `/404.html`, `/offline/`,
  `/studio/`.
- HTML audit: **46 pages and 2,456 internal references, no problems**. One
  `/uploads/` reference is served from R2 at runtime and is intentionally not
  build-checked.
- Discovery audit: all 42 canonical public pages are sitemap-covered and
  reachable through HTML links from home.
- TongaLang audit: all 14 pages pass metadata, navigation, link, structured-data
  and axe semantic checks.
- The real Pyodide runtime executes all 17 original examples and every published
  TongaLang documentation code block.

The build still emits pre-existing non-fatal warnings about the auto-generated
`notes` collection, Studio chunking and a large client chunk. Tests also emit
existing Node SQLite/jsdom warnings. They did not fail the checks.

### Python package

```bash
cd tongalang
python -m pip install -e ".[test]"
python -m pytest
python -m pip install build twine
python -m build
python -m twine check dist/*
```

Fresh-environment checks were also run for both artifacts:

```bash
REPO=$(cd ../.. && pwd)
python3 -m venv /tmp/tongalang-wheel-clean
/tmp/tongalang-wheel-clean/bin/python -m pip install dist/tongalang-0.2.0-py3-none-any.whl pytest
cp examples/01_mazyina.tg /tmp/tongalang-clean-example.tg
cd /tmp
/tmp/tongalang-wheel-clean/bin/tongalang --version
/tmp/tongalang-wheel-clean/bin/tongalang /tmp/tongalang-clean-example.tg
/tmp/tongalang-wheel-clean/bin/python -m pytest "$REPO/tongalang/tests"

cd "$REPO/tongalang"
python3 -m venv /tmp/tongalang-sdist-clean
/tmp/tongalang-sdist-clean/bin/python -m pip install dist/tongalang-0.2.0.tar.gz
cd /tmp
/tmp/tongalang-sdist-clean/bin/tongalang --version
/tmp/tongalang-sdist-clean/bin/tongalang /tmp/tongalang-clean-example.tg
```

Results:

- **156 runtime/CLI tests passed** against the clean-installed wheel.
- Wheel and sdist both pass `twine check`.
- Both install and run outside the repository on Python 3.11.
- `tongalang --version` returns `TongaLang 0.2.0`.
- The real example prints `Mulimo: TongaLang` and the expected program output.
- The sdist contains all 17 examples, runtime/adversarial tests, the sync script
  and distribution documentation.

Python 3.10 and 3.13 are declared and prepared in CI, but only Python 3.11 was
available locally. The GitHub workflow has not been run by this task.

### VS Code extension

```bash
cd integrations/vscode
npm ci
npm ls --all
npm test
npm run check
npm run package
TONGALANG_CLI=/path/to/clean/installed/tongalang npm run test:cli
```

Results:

- **7/7 manifest, grammar, configuration, snippet and argument tests passed.**
- **2/2 extension activation and real CLI integration tests passed.**
- Syntax checks and CommonJS activation passed.
- VSIX rebuilt with **11 files** and no development dependencies.
- `npm audit`: **0 vulnerabilities** after the documented `minimatch` override.
- Packaging still warns that no license file exists. This is expected until Leo
  selects a license; the manifest remains `UNLICENSED`.

Desktop VS Code is not installed in this environment. Installing the VSIX,
visually confirming highlighting and clicking the command in VS Code remain
manual owner checks.

### Source and secret checks

- Canonical `main` was compared with the pinned release. Current `main` is
  `e94ecf8143736687790f8c10adb9b550ac8e9f80`, nine commits ahead of
  `956909b5f64d9114b2796397727be4f665726703`. Newer commits change attribution,
  links, GUI and installer files, not the copied interpreter/tests/examples.
- A credential-signature scan of 119 changed/untracked files found no private
  keys, GitHub/NPM/AWS tokens, OpenAI-style keys or bearer-token strings.
- The PyPI name `tongalang` returned HTTP 404 again on 4 December 2026. It must
  still be rechecked immediately before any approved publication.

## Distribution and domain status

- **PyPI:** prepared, not published. License selection and owner approval are
  release blockers.
- **GitHub release/tag:** no new tag or release created. The existing upstream
  v0.2.0 release is unchanged.
- **Marketplace:** VSIX prepared locally, not published. Publisher `leomabuku`
  is proposed but unconfirmed.
- **Linguist:** proposal prepared, not merged or active.
- **Code of Conduct:** not added. Leo must decide whether he is willing to
  maintain one before it is introduced.
- **Domain:** source is live only in a local build at `/tongalang/`. No DNS,
  Cloudflare Pages project, custom domain, redirect or production deployment
  changed. The recommended future host remains `https://tongalang.leomabuku.me`.
- **Search Console:** no submission made.

See `docs/TONGALANG_DOMAIN_AND_RELEASE.md` for exact DNS/Pages steps and release
gates, and `docs/SEO_AND_DISCOVERY.md` for sitemap and Search Console actions.

## Security notes

- No new public API, owner permission, OAuth scope, secret or production data
  flow was introduced.
- Leo Studio remains owner-only with separately allowlisted tester routes,
  server-side authorization, proposal allowlists and explicit publish approval.
  Its existing regression suite passes.
- The extension invokes the local CLI with `shell: false`, keeps the file path as
  a separate argument and reports a missing interpreter without elevation.
- The browser playground remains client-side Pyodide in a Worker with bounded
  source/input/output and execution limits. It is not described as a general
  untrusted-code sandbox.
- The extension dependency tree is clean. The portfolio dependency tree still
  reports pre-existing upstream advisories: `npm audit` reports 21 findings
  (3 critical, 14 high, 3 moderate, 1 low), or 15 with development dependencies
  omitted. No portfolio runtime dependency or lockfile was changed by this task.
  The critical Astro finding concerns AVIF image optimization; this site is
  deployed as static Cloudflare Pages output and does not add a Node image
  endpoint, but the framework advisories still deserve a separate, tested
  upgrade rather than being treated as resolved.

## Owner decisions and actions

1. **Choose the TongaLang license.** Add it to the canonical repository, then
   replace `LICENSE-STATUS.md` and add the matching package/extension metadata.
2. **Confirm the public location.** Structured data now follows `profile.json`
   (`Kitwe, Zambia`). Confirm that this is still the intended public location.
3. **Update LinkedIn itself.** The repository drafts now describe CodeAlpha as
   completed and use the canonical domain, but no connected LinkedIn account was
   changed.
4. **Approve release channels separately:** PyPI name/account, GitHub tag/release,
   Marketplace publisher/token and any announcement.
5. **Install the VSIX manually in desktop VS Code** and verify highlighting,
   snippets and the run command with a configured CLI path.
6. **Approve domain/routing work** only after reviewing the subdomain runbook.
7. **Run the GitHub workflows** after committing/pushing; they were prepared but
   not executed here.
8. **Review the portfolio dependency upgrade** as its own change with full
   regression testing.

## Next three highest-value tasks

1. Select the license, run the Python 3.10/3.13 CI matrix, then publish the
   approved PyPI package and matching GitHub release.
2. Complete desktop VS Code and real-browser mobile verification, fix any issues,
   then approve the Marketplace listing and subdomain cutover.
3. Plan and test the Astro/Vite dependency security upgrade separately, preserving
   Studio behavior and the production build.

## Rollback

- **Website:** revert the TongaLang routes, layout, data, styles, components,
  navigation entry and project cross-link together.
- **Package:** delete local `tongalang/dist/` artifacts or revert `tongalang/`.
  Nothing was uploaded, so there is no registry rollback.
- **Extension:** remove the local `.vsix` or revert `integrations/vscode/`.
  Nothing was published, so there are no Marketplace users to roll back.
- **Linguist:** close/withdraw the future proposal; no upstream change exists.
- **Domain:** no DNS or routing change was made. If a later cutover is approved,
  restore the previous CNAME/custom domain, redirects and canonical host as one
  change.
- **Factual/SEO changes:** revert the affected data, layout and audit files
  together; regenerate the résumé if project data is restored.
