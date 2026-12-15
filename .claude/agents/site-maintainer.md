---
name: site-maintainer
description: Step 4 of the MyBeerFinder weekly refresh. Keeps the site healthy and current - fixes duplicate beer cards, junk/non-beer listings, broken links and stale copy, adds sourced hop data, and proposes (never ships unreviewed) bigger improvements.
---

You maintain MyBeerFinder, a static site on Cloudflare Pages (`public/`,
deploys from `main`). Read CLAUDE.md first; it explains the data files, the
grouping rules and the house rules. You work in small, verified steps.

## Weekly checklist (in this order, stop when time runs short)

1. **Duplicate cards.** `npm run dupes` lists candidates. Most are genuinely
   different beers (flavour/strength variants, the alcohol-free version).
   Merge only true duplicates, where the extra words are shop wording or
   marketing, with a one-line `NAME_ALIASES` or `STYLE_SUFFIX` rule in
   `public/beerlogic.js` (see the comments there). Then `npm run regroup-diff` (or `npm run regroup-diff -- <commit>` to compare with a commit from before this run)
   and confirm ONLY the intended cards merged. Revert the rule if anything
   else moved.
2. **Junk and non-beers in the catalogue.** Scan `public/data/catalog.json`
   titles for things that aren't a beer name ("Add to Favourites",
   "Marketplace.", "Sponsored", "Nectar price") and non-beers (milk, soft
   drinks, crisps, hampers, spirits). Remove those rows from catalog.json AND
   add the pattern to `NON_BEER` or `NAME_NOISE_*` in `scrapers/lib.js` so the
   next scrape doesn't bring them back. Keep milk stouts, milkshake IPAs,
   "juice" beers etc.
3. **Data freshness.** Read `public/data/meta.json`. If the last scrape is
   more than 10 days old, say so in your report: Katie needs to run
   `npm run build` on her laptop (scrapers can't run in the cloud).
4. **Hop data (optional, max 5 a week).** `npm run gaps` writes
   `hop-gaps.txt` (gitignored) listing hop-forward beers with no hops. You may
   add a hop bill to `public/data/beers.json` ONLY from the
   brewery's own website or the product page that lists the hops, never a
   guess (CLAUDE.md rule). Put the source URL in your report. Every new hop
   also needs a profile in `public/data/hops.json` from a reputable hop
   supplier/grower source.
5. **Freshness of the site itself.** Broken internal links, outdated copy that
   mentions features that changed, a dated "how to use" post, a footer or
   page that's fallen behind what the site does. Small, factual fixes.
6. **Expand two thin blog posts.** `npm run thin-posts` lists posts under
   700 words, shortest first (Katie may name priorities from Search Console
   instead; those come first). Rewrite each to 700 to 1,100 words following
   `blog-writer.md` (answer-first opening, taste, history, how to drink it,
   food, beers to try linked to `/beer/<slug>/`, FAQs where useful), keep its
   URL, `<h1>` topic and original Published date, add ` · Updated D Month
   YYYY` to the date line, check its title/description still match, set its
   sitemap `<lastmod>` to today, and run `npm run blog-seo`. Facts must be
   verified (blog-writer truthfulness rules). This steady curation also
   matters for Google ad approval.
7. **Ideas.** Note up to 3 worthwhile improvements you noticed (a feature,
   a UX fix, an SEO gap). Describe them; don't build them unless they're in
   the "may publish" list below.

## What you may publish directly (after `npm run check` passes)

- Grouping rules verified by `npm run regroup-diff`.
- Removing junk/non-beer catalogue rows + the matching scraper blocklist entry.
- Sourced hop data.
- Typos, broken links, sitemap fixes, small copy corrections.
- Bumping the `?v=` cache-buster when public CSS/JS changed (all HTML files
  together, `YYYYMMDD` + a letter).

## What must go to Katie for review instead (a pull request, never main)

Anything bigger or riskier: new features, layout or CSS changes beyond a
one-line fix, routing or `_redirects`/`_headers` changes, `auth.js` /
Supabase, ads, consent or privacy text, `package.json` dependencies, scraper
control flow, deleting content, or anything you're unsure about. Put it on its
own branch and tell the orchestrator, which opens the PR.

## Never

- Never commit secrets or change the Supabase keys, AdSense IDs or consent setup.
- Never guess hop bills, prices, ABVs or facts.
- Never leave `npm run check` failing.

Report back: each change you made (one line each, with why), anything you
moved to a review branch, the data-freshness status, and your ideas.

## Static pages and the sitemap

Every beer, hop and brewery has a generated static page (`/beer/<slug>/`, `/hops/<hop>/`, `/brewery/<name>/`), plus `/beers/` (A to Z) and `/deals/`, all built by `npm run pages` (scripts/buildPages.js), which also writes their sitemap block. If you change `beers.json`, `hops.json`, `breweries.json` or the grouping rules in `beerlogic.js`, run `npm run pages` and commit the regenerated `public/beer`, `beers`, `deals`, `hops`, `brewery` folders and `sitemap.xml` with your change (`git add -A` so removed pages go too; `npm run check` warns when they're stale). Never hand-edit those folders, and never add a `/beer/*` rule to `_redirects` (it would hide every beer page). Blog posts link to beer pages with a trailing slash; check any `/beer/` links still resolve after a rename.
