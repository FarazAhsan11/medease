# Search indexing (FIX-05)

What search engines may index, and how private pages stay out of results.

## Choices

- **Private pages get a `noindex` header, not a robots.txt block.** Role areas (`/patient`, `/doctor`, `/lab`, `/admin`), `/consent`, `/two-factor`, sign-in and sign-up, password reset, lab invites, unsubscribe, document verification and the test checkout answer with `X-Robots-Tag: noindex, nofollow`, set in `next.config.ts` from `noindexPaths` in `src/config/indexing.ts`. A header works on any response, not only HTML pages. Google never fetches a page that robots.txt blocks, so it never sees that page's noindex, and it can still list the bare address if another site links to it. These pages therefore stay crawlable.
- **robots.txt** (`src/app/robots.ts`) allows everything except `/api/` and `/auth/`, which are route handlers with nothing to index. It points to the sitemap.
- **Sitemap** (`src/app/sitemap.ts`, data in `src/features/seo/data/sitemap-entries.ts`) lists the public pages in `indexablePaths`, every legal document (with its `updated` date), labs in `lab_directory` and tests that at least one lab offers. It reads through a signed-out client (`@/lib/supabase/public`), so it sees only what a guest sees, and its database reads are cached for an hour (fetch `next.revalidate`), so crawlers reach the database at most once an hour. If the database can't be read, it lists the static pages; a failed read isn't cached, so the next request tries again.
- **Both files are built per request** (`connection()`), not at build time, so a build needs neither `SITE_URL` nor the database.
- **Limits**: one sitemap holds 50,000 URLs. Labs and tests share a budget of 45,000; past that, split it with `generateSitemaps`.
- Vercel preview deployments already send `noindex` on every page, so nothing here depends on the environment.

When you add a public page that should be found in search, add it to `indexablePaths`. When you add a signed-out page that shouldn't be found (a link from an email, a one-time code), add it to `noindexPaths`.

## Sources

- Google Search Central, [Block search indexing with noindex](https://developers.google.com/search/docs/crawling-indexing/block-indexing)
- Google Search Central, [Robots meta tag and X-Robots-Tag specifications](https://developers.google.com/search/docs/crawling-indexing/robots-meta-tag)
- Next.js docs in `node_modules/next/dist/docs/01-app/03-api-reference/03-file-conventions/01-metadata/` (`robots.md`, `sitemap.md`)
