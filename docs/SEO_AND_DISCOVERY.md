# SEO and discovery handoff

## Implemented in source

- Unique titles and descriptions for the 14 TongaLang product pages, with a
  post-build guard against missing or duplicate titles/descriptions across all
  indexable public routes.
- Canonicals using `https://leomabuku.me` while the site remains under `/tongalang/`.
- TongaLang Open Graph/Twitter metadata and a 1200×630 PNG social card.
- `SoftwareSourceCode`, `WebSite` and `TechArticle` JSON-LD without ratings,
  reviews, offers, download counts or adoption claims.
- Persistent desktop documentation navigation and native collapsible mobile
  navigation.
- Sitemap coverage through the existing Astro sitemap integration.
- `robots.txt` now disallows `/api/` and `/studio/`; Studio already emits
  `noindex,nofollow`.
- Cross-links from the portfolio header, TongaLang case study and playground to
  the product documentation.
- A post-build TongaLang audit checks canonicals, one h1 per page, descriptions,
  social metadata, sitemap membership, mobile navigation, copy controls,
  structured data, internal links and axe-core semantics. Contrast is excluded
  because jsdom cannot measure rendered colours; automated checks are not an
  accessibility certification.
- The discovery audit derives the public Person address locality from
  `profile.json`, preventing structured data from drifting back to Lusaka while
  the profile says Kitwe.

## Reproduce the route inventory

From `portfolio-site/` after a build:

```bash
npm run routes
npm run audit
npm run build
```

`route-inventory.mjs` counts HTML documents with a body, excludes 404, offline,
Studio and noindex documents, then compares the remaining public editorial pages
with `sitemap-0.xml`. It does not count assets, APIs, RSS, redirects or private
screens as pages.

The current build has 42 indexable public pages: the original 28 plus 14
TongaLang pages. The build emits 45 static routes plus RSS; the difference is the
404, offline and Studio documents.

## Owner actions after deployment

1. Open Google Search Console for `leomabuku.me`.
2. Keep the existing HTML-file verification in place.
3. Submit `https://leomabuku.me/sitemap-index.xml`.
4. Use URL Inspection on `/tongalang/`, `/tongalang/docs/language/` and
   `/tongalang/docs/installation/` after deployment.
5. Confirm the canonical reported by Google is the intended host.
6. If the subdomain launches, add and verify it as a separate Search Console
   property and submit its sitemap.
7. Review Page indexing and Enhancements reports after crawling. Do not treat a
   successful build or sitemap as a promise of indexing or ranking.

No Search Console submission or production deployment was performed here.
