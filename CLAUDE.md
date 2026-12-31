# Beer Finder — notes for Claude

Static site (mybeerfinder.co.uk) hosted on **Cloudflare** (deployed by
"Workers Builds", project `beer-finder-github`; build settings live in the
Cloudflare dashboard, not the repo) — publish dir `public/`, no build step.
All logic is client-side. Cloudflare auto-deploys from `main`; each commit gets
a "Workers Builds" pass/fail check on GitHub
(`gh api repos/ethanjohn2818/Beer-Finder-Github/commits/<sha>/check-runs`).
Test `_redirects`/`_headers` with `npx wrangler dev --assets public` before
pushing: it reports rules Cloudflare will reject.

## The scrapers (run on Katie's laptop only)

The scrapers need a **visible, real Chrome** window to get past the shops' bot
detection, so they only run locally (VS Code terminal), never in the cloud.

- `npm run build` — Tesco, Morrisons, Sainsbury's, then Asda; merges into
  `public/data/catalog.json`, writes `public/data/meta.json`, rebuilds the
  static beer/hop/brewery/deals pages (`npm run pages`), refreshes
  `hop-gaps.txt`, and pushes to `main`.
- Individual shops: `npm run catalog` (Tesco), `npm run morrisons`,
  `npm run sainsburys`, `npm run asda`.
- Morrisons puts every beer on one virtualised page (slow ~3-min harvest).
  Sainsbury's and Asda both paginate (`?pageNumber=` / `?page=`), so their
  scrapers walk the pages, slow-scrolling each.
- **Asda is behind Cloudflare** (harder than the others). `scrapers/asda.js`
  uses a **persistent real-Chrome profile** (`launchPersistentContext`, saved
  at `~/.beerfinder/asda-chrome-profile`, override with `ASDA_PROFILE_DIR`) so
  it keeps Cloudflare's clearance cookie between runs, warms up on the homepage
  first, and — if it detects a CF challenge/block — **pauses for you to solve it
  by hand** in the visible window (up to 3 min). Solve it once and later runs
  should skip it. Must run visibly (headless can't pass CF). If CF keeps
  blocking, Asda may not be scrapable this way.
- If `git pull` is blocked by local `catalog.json` changes: `git stash` then pull.

## The hop database — how beers get their flavour info

`public/data/beers.json` is the curated **beer → hops** database. When the
scraper finds a supermarket beer with no hop list, the site cross-references
this file (see `buildCatalogBeers` / `matchesBeer` in `public/beerlogic.js`)
and fills the hops in. `public/data/hops.json` holds the flavour profile for
each individual hop; every hop named in `beers.json` must have an entry here or
its detail page won't render a profile.

### Growing the hop database (Katie's workflow — remember this)

After each scrape, the build writes **`hop-gaps.txt`** (gitignored, local
only). It lists the *hop-forward* beers still missing hops (IPAs, pale ales,
lagers) with their shop links, and deliberately **skips** beers that
legitimately have no hop story — fruit beers, sours, stouts, porters, mixed
packs. Regenerate anytime with `npm run gaps`.

The loop: run the scrapers → open `hop-gaps.txt` → read the hop bill off each
can → hand the list to Claude to drop into `beers.json`. **Only add hops from a
real source (brewery page / can), never guess** — a wrong hop list poisons the
fill-in feature.

## Data files (`public/data/`)

- `catalog.json` — scraped supermarket listings (committed; the live data).
- `beers.json` — curated hop database (**hand-maintained**).
- `hops.json` — per-hop flavour profiles (**hand-maintained**; every hop named
  in `beers.json` needs an entry here).
- `breweries.json` — brewery → "Town, Country".
- `meta.json` — last-updated timestamp + per-shop counts (shown on Contact).
- `campaign.json` — the seasonal campaign (see below); edited by the weekly
  refresh agents.
- `gifts.json` — hand-picked gifts for `/gifts/`. **Switched off** (`"enabled": false`,
  Dec 2026: not enough traffic yet for Amazon's product API). See Static pages.
- `favourites.json` — the hand-picked beers shown first (in order) in the home
  page's "A few of our favourites" slideshow; `{brewery, name}` per pick
  (brewery exactly as shown, name = distinctive words). Unstocked picks are
  skipped; the rest of the slideshow auto-fills. `npm run check` validates it.

The only two files Katie edits by hand are `beers.json` and `hops.json`. The
scrapers/build write the catalogue files; the weekly agents write
`campaign.json` and the blog.

## Deduplication / grouping (why the same beer stacks across shops)

`buildCatalogBeers` in `public/beerlogic.js` runs in the browser every load and
groups raw listings by an **identity** = brewery + distinctive words, ignoring
pack sizes, style words (`STYLE_SUFFIX`), and marketing fluff. Same identity →
one card with a per-shop toggle. This is automatic, but **rule-based**: a new
shop wording can split the same beer into two cards until a rule covers it.

The knobs, all in `beerlogic.js`:
- `NAME_ALIASES` — regex fixes for shop wording quirks ("Brew Dog"→"BrewDog",
  drop Elvis Juice's optional "Grapefruit", "Mix"→"Mixed", etc.).
- `STYLE_SUFFIX` — words stripped from a beer's identity (styles, packaging,
  place/brand words like "southwold"/"abbey"). KEEP flavour/strength words
  (double, triple, tropical, guava…) — those mark a *different* beer.
- `cleanName` strips pack sizes and stray counts ("x4"); `nameTokens`
  normalises "alcohol free"/"non alcoholic"/"low alcohol" → `af`.
- `BRAND_BREWERY` — brand prefix → real brewery, for listings whose first word
  isn't the brewer ("Full Circle …" → Full Circle Brew Co, "Liquid Visions" →
  BrewDog, "Tula" → Hawkshead). Sourced only (can / shop "brewed by" line).
  Otherwise an unknown brewery falls back to the name's first word; add the
  brewery to `breweries.json` (with "Town, Country") to fix that.
- A `beers.json` entry may carry `"exclude": ["word", …]` so a short name like
  "Hobgoblin Gold" or "Old Golden Hen" doesn't claim a different beer that
  shares its words ("Hobgoblin Session IPA", "Old Crafty Hen").
- `SOFT_DRINK` (with `isSoftDrink`) drops soft drinks that sneak onto the
  shops' beer searches (J2O, Fever-Tree, Supermalt…) before grouping, and no
  "not in the shops" page is kept for them. The scrapers' `NON_BEER` in
  `scrapers/lib.js` carries the same words. Ciders and Crabbie's alcoholic
  ginger beer are deliberately still allowed ("cider" is a style word).
- Each beer carries `names` (every wording it was listed under, before and
  after `NAME_ALIASES`), and `beerKeys` in auth.js checks them all, so merging
  two cards never loses anyone's "I've had this" ticks. Curated hop matching
  tries the shop's text first, then the cleaned name (so an alias like
  "Tangle Foot" -> "Tanglefoot" also finds its `beers.json` entry).
- Big-brand lagers: brand prefixes map to the real brewer in `BRAND_BREWERY`
  (Desperados -> Heineken, Asda's Asquith range -> Asda Exclusive). Days
  Brewing, like Lucky Saint, is always treated as alcohol-free.
When Katie reports duplicate cards, add a targeted rule here (usually one line)
rather than editing data. Verify with `npm run regroup-diff` (groups the real
catalogue with the committed vs your working `beerlogic.js` and lists exactly
which cards merged); `npm run dupes` lists likely duplicate pairs to judge.

## Seasonal campaign (data-driven)

The home-page banner, the campaign menu link and the page at
`/seasonal/<slug>` (e.g. `/seasonal/christmas`) are all rendered by
`script.js` from **`public/data/campaign.json`**: copy, dates (`starts`/`ends`,
the banner hides itself outside them or when `active` is false), theme colours,
linked blog posts, and the `match` rules that pick its beers. Switching
campaign (Christmas → Dry January…) is a JSON edit, never an HTML/JS/CSS one.
- Matching lives in `beerlogic.js` (`campaignMatcher`, `campaignIsLive`) so the
  site and the Node scripts agree. `npm run campaign` prints exactly the beers
  the page will show (`npm run campaign -- draft.json` tests a draft).
- Text fields are inserted as plain text (no HTML). Each campaign needs its
  own `_redirects` line (`/seasonal/<slug>  /  200`; rewrite to `/`, never `/index.html`, which Workers bounces to the home page); **never a
  `/seasonal/*` wildcard**, which Cloudflare rejects as an infinite loop and
  which failed every deploy from 1 to 7 Dec 2026. An ended campaign's URL shows
  a polite "finished" page. The live campaign's URL belongs in `sitemap.xml`.

## Checks before publishing

`npm run check` (also `npm test`) must pass before anything is pushed to `main`:
data JSON parses, campaign.json is valid (fields, dates, regexes, readable
colour contrast, real blog links, live campaign matches ≥1 beer), every blog
post has a card + sitemap entry + SEO tags and no template leftovers, internal
`/blog/` links resolve, no em dashes anywhere in the HTML, JS parses, one
`?v=` version site-wide, every hop in `beers.json` has a `hops.json` profile.

## Weekly refresh agents

A weekly cloud routine runs `.claude/skills/weekly-refresh/SKILL.md`, which
drives four subagents in `.claude/agents/`:
1. `campaign-planner` — keep or switch the campaign (UK beer calendar +
   what's in stock), writes the campaign copy.
2. `beer-curator` — writes `campaign.json` `match` rules; precision over recall.
3. `blog-writer` — ~2 posts a week for the campaign, then evergreen posts.
4. `site-maintainer` — dupes, junk listings, broken links, sourced hops; bigger
   changes go to Katie as a PR, never straight to main.
Content and safe fixes publish to `main` automatically once `npm run check`
passes; Katie gets a plain-English summary. The scrapers are NOT part of this
(they need her laptop). To run it by hand in any session: "run the weekly
refresh" (or "weekly refresh, dry run" to publish nothing).

## The site (all client-side in `public/`)

- `index.html` — single page; sections are "views" toggled by `script.js`
  (Search, beer detail, Find-by-flavour, Hops, Brewery, seasonal Campaign,
  About, Contact, Account, Leaderboard). Header: brand left, a "hotbar"
  of quick links (Find beers, Flavour, Hops, Deals, Blog; a
  scrollable chip row on phones), a Sign in pill (label set by `auth.js`)
  and the burger menu on the right. The same hotbar + Sign in is in the
  blog/privacy/terms headers and `blog/_TEMPLATE` (so generated pages get
  it too; `buildPages.js` sets the active link). Home view: hero with the
  intro paragraph, a search box, live stats
  (`renderHomeStats`), two big panels (Find beers, Find by flavour), four
  smaller ones (Deals, Hop guide, Beer guides, Sign in), a 3-step "how it
  works", then the campaign banner, favourites slideshow and the
  editorial copy.
- `script.js` — search/filter/sort, beer cards (shop + pack-size toggles,
  cheapest highlight), the **compare** feature (up to 4 beers), History-API
  routing (`VIEW_PATHS`/`PATH_VIEWS`; `_redirects` rewrites the real URLs
  `/find`, `/hops`, etc. to `index.html`), the 18+ age gate.
- `beerlogic.js` — grouping + hop matching (above), plus deals (`parseOffer`
  reads Clubcard/Nectar/multibuy/"was £X" wording from the scraped tile text;
  `isPriceCut` = a real reduction), value (`packLitres`, `pricePerLitre`), beer
  web addresses (`beerSlug`, every beer gets `slug`), and search
  (`beerMatchesQuery`, typo-tolerant `beerMatchesFuzzy`).
- **Static pages (`npm run pages`, scripts/buildPages.js):** real,
  crawlable HTML generated from the data, so Google sees content without
  running JavaScript: `/beer/<slug>/` for every beer (prices at each shop,
  £/litre, deals, hops, flavours, similar beers, Product + BreadcrumbList
  JSON-LD), `/hops/<hop>/` for every hop used, `/brewery/<name>/` for every
  brewery, `/beers/` (A to Z), `/deals/` (this week's price cuts and
  multibuys) and, when switched on, `/gifts/` (a short intro and our
  hand-picked gifts from `data/gifts.json`, kept simple at Katie's request).
  **Gifts is OFF for now** (Dec 2026): `gifts.json` has `"enabled": false`, so
  `/gifts/` is a small noindex "Gift picks: back soon" page (not in the
  sitemap), NOT a redirect to the home page, which Google treats as a soft
  404. To bring it back: set `enabled` to true, restore the Gifts link in the hotbars (index.html, every
  static header, blog/_TEMPLATE), the burger menu, the home footer and the
  privacy "Affiliate links" section, then `npm run pages`. Add a gift by appending to `gifts.json` `picks` (title, emoji,
  description of only what the listing shows, retailer, https url,
  `affiliate: true` for Amazon Associates links so the page shows Amazon's
  required disclosure) and run `npm run pages`. Built from `blog/_TEMPLATE` (head, ads, footer). They are
  **generated: never hand-edit** `public/beer`, `beers`, `deals`, `gifts`,
  `hops`, `brewery`. Every scrape rebuilds them (`npm run build`, and each scraper's
  push); after editing `beers.json`/`hops.json`/`breweries.json`/grouping
  rules run `npm run pages` (`npm run sitemap` is the same thing). It also
  writes the sitemap block between the GENERATED PAGES markers. A beer that
  leaves the shops keeps a small noindex "not in the shops right now" page at
  its old address. Addresses end in `/` (Cloudflare 307s `/beer/x` to
  `/beer/x/`), so link with the slash: `npm run check` fails on blog links to
  `/beer/x` without it.
  **No `/beer/*` (or `/beers`, `/deals`, `/gifts`) rule in `_redirects`, ever:**
  redirect rules beat static files, so it would hide every page.
  **Slash-less addresses:** Cloudflare serves a folder page at `/x/` and
  307s `/x` to it, but blog posts, `/blog`, `/privacy` and `/terms` use the
  slash-less address everywhere (canonical, sitemap, links). Search Console
  showed this as "Page with redirect" + "Alternate page" (Dec 2026), so
  `_redirects` has a generated block (scripts/staticRewrites.js, written by
  `npm run blog-seo` and `npm run pages`) that rewrites each `/blog/<post>`
  to its folder with a 200, and 301s each old `/beer/<slug>` to
  `/beer/<slug>/`. `npm run check` fails if a post lacks its line.
  `/hops` and `/brewery` (no slash) are still app views; their lists link to
  the static pages. In the app, opening a beer still shows the detail view
  (Share, "☆ Want to try" saved in `bf_want`, "Know the hops?" mailto) and
  pushes `/beer/<slug>/`, so a refresh lands on the static page.
- **Search snippets / SEO:** blog `<title>`s are the search phrase first,
  60 characters or fewer, no " | MyBeerFinder" (Google shows the site name
  from the home page's WebSite schema); descriptions 120 to 160 characters
  and only promising what the post covers. Every post carries BlogPosting +
  BreadcrumbList structured data generated by `npm run blog-seo` (re-run after
  writing or editing a post; `npm run check` fails without it, and warns on
  long titles/descriptions). `npm run thin-posts` lists posts under 700
  words; the weekly site-maintainer expands two a week (thin pages hurt
  rankings and Google ad approval). Only beer pages with curated hops are
  indexable (`beerIsIndexable`): the rest are `noindex` and left out of the
  sitemap (hop, brewery, `/beers/` and `/deals/` pages are all indexable), so Google isn't shown hundreds of pages that just repeat shop
  listings.
- **AdSense readiness:** unfinished sections (Partners, "Near You") are unlinked and `noindex` (`NOINDEX_VIEWS` in script.js), not
  deleted; never link to them or promise their contents until they're real.
  `/demo/` is disallowed in robots.txt. The About page's "Our standards" card
  explains sourcing, checking, independence and corrections.
- Search page extras: "💸 Price Cuts" quick button, Strength / Max price /
  "Price cuts only" filters, "Best value (£ per litre)" sort, "Prices checked
  …" from `meta.json`. On phones the filters fold behind "Filters & sort".
- `style.css` — all styling; theme-aware (light/dark via `data-theme`).
- Real static pages (NOT SPA views): `privacy/`, `terms/`, and the **blog**
  (`blog/index.html`, one folder per post, `blog/_TEMPLATE/` to copy). SPA
  routing was unreliable for direct hits, so these are genuine files.
- Cache-busting: bump the `?v=YYYYMMDD<letter>` query on CSS/JS in the HTML
  whenever you change `style.css`/`script.js`/`beerlogic.js`/`auth.js` (it
  appears in several HTML files — bump them all together).

## Daily social posts (Facebook + Instagram)

Facebook Page "My Beer Finder" (id 1550876204771593) and Instagram
@my_beer_finder (17841437907746845) post automatically every day at 17:43 UK
time via `npm run social` (scripts/social/). Katie authorised fully automatic
posting (Dec 2026), feed and Story.
- **Style (Katie's, don't drift):** alternate every day between a
  *photo* post (beer photography, few words) and a *designed* one (cream or
  navy graphic, list, carousel); mix statics, carousels and videos; never the
  same design twice running. Hooks are conversational and end in a question.
  **Designed posts must not look alike:** rotate the layouts (`cream`, `list`,
  `split`, `scale`, `define`) so no two designed posts in a row (or in the same
  week, where possible) share one, or add a new layout to `design.js`.
  The old data-template posts (same video every day) were rejected.
- **Strict alternation, photo then designed, every single day** (including
  special days), and a designed post never opens on a photo (the grid shows the
  first slide). `npm run check` enforces this on the queue.
- `social/queue.json` holds one hand-written entry per date (`style`,
  `format` image|carousel|reel, `slides`, `caption`). Facts only from the
  site's data and blog, never invented. Keep a few days queued ahead; include
  special days (Christmas, New Year, and the like).
- `design.js` draws the slides (Arima font, pin logo) over photos in
  `social/photos/` (Pexels licence, named by Pexels id; avoid obvious brands).
- `post.js` pushes media to `public/social/` on main, waits for the deploy,
  posts to Instagram and Facebook plus a Story on each (Facebook's Story is a
  still on video days), logs to `social/history.json`, skips if today is
  posted. `npm run social -- --dry-run` renders to a temp folder only.
- The Page token is NOT in the repo: it's a network secret for
  `graph.facebook.com` on the Beer-Finder-Github cloud environment, added by
  the proxy (so the API is called with curl, not Node fetch). It can post and
  read, but not edit Page details (no `pages_manage_metadata`).
- Scheduled task "MyBeerFinder daily social post" fires into session
  `session_018qLNeufiyQfbg9t9DDYdWf` (same set-up as the weekly refresh).
- `brand/facebook/` holds the Page's profile picture, cover and bio text;
  `scripts/socialImage.js` makes one-off branded images.

## Accounts, recommendations & leaderboard (Supabase)

`public/auth.js` + Supabase project `xbjsmbnpcdtohutsofvg`. Passwordless sign-in
(magic-link + Google OAuth), a chosen username, and an "I've had this" button on
each beer. While signed in, Sign out sits next to the username pill in every app header and in the burger's "Your account" group (`updateAccountUI` toggles `#hot-signout`/`#nav-signout` and `body.signed-in`), as well as on the account page, which also shows the signed-in email. Tables `profiles` and `beers_had` (RLS: a user only reads/writes
their own rows). The keys in `auth.js` are the PUBLIC publishable keys — safe in
the browser. Two `security definer` RPCs power the leaderboard: `leaderboard`
(top beer hunters) and `popular_beers` (most-ticked beers). Beers are matched to
ticks by a stable `beerKey(brewery+name)`, so a delisted beer drops off the
chart. Fixing a beer's brewery changes its key, so `beerKeys()` also checks the
old first-word / first-two-words brewery keys (ticks saved before Dec 2026). Leaderboard shows top 10 of each; if the signed-in user is outside the
top 10 hunters, an 11th "your position" tile is appended.

**Database access for Claude:** the claude.ai Supabase connector is tied to a
different Supabase organisation (Katie's other project uses it; don't ask her to
reconnect it). Instead, a Supabase personal access token (account
info@mybeerfinder.co.uk, which only holds this project) is a network secret for
`api.supabase.com` on the Beer-Finder-Github cloud environment. Run SQL with
`curl -s -X POST https://api.supabase.com/v1/projects/xbjsmbnpcdtohutsofvg/database/query -H "Content-Type: application/json" -d '{"query":"…","read_only":true}'`
(drop `read_only` only for an agreed change). The environment also allows
`xbjsmbnpcdtohutsofvg.supabase.co`, so the site's public RPCs can be called with
the publishable key from `auth.js`.

**Keep-alive (don't remove):** Supabase pauses free projects after about a
week of low activity; it paused on 30 Dec 2026 and took sign-in, ticks and the
leaderboard down until restored. `npm run keepalive` (scripts/keepAlive.js)
checks the project's status via the Management API, restores it if paused, and
calls the public `leaderboard` RPC. The daily social post runs it first thing
(`post.js`, not in `--dry-run`), so the database is touched every day.

**Email sign-up needs a custom SMTP provider.** With none set (as of 18 Dec
2026), Supabase's built-in sender only emails members of the Supabase team and
refuses everyone else ("Email address not authorized"), so no one signed up by
email after 1 Sep 2026. `auth.js` shows a friendly "use Continue with Google"
message for that error. Once SMTP is set up (Supabase > Authentication >
Emails > SMTP settings), email sign-up works and that message stops appearing.

Katie-side setup (not code): Supabase Auth Site URL `https://mybeerfinder.co.uk`
+ redirect `https://mybeerfinder.co.uk/**`; Google provider configured. The
Google consent screen shows the `…supabase.co` domain on the free tier (that's
the login server) — removing it needs Supabase Pro Custom Domains.

## Ads / consent

Google AdSense (`ca-pub-6022289335915022`) + Google's certified consent tool
(GDPR). `/privacy` documents cookies/accounts; footer "Cookie settings" reopens
the consent choices via `googlefc.showRevocationMessage`. Every page with ads
must have that footer link (`npm run check` enforces it): static pages load
`public/consent.js`, the home page has the same function in `script.js`. If
Google's tool hasn't loaded (no GDPR message published in AdSense > Privacy &
messaging, or a blocker), the button says so instead of doing nothing. The
banner itself only appears once that GDPR message is published in AdSense. `ads.txt` and
`sitemap.xml`/`robots.txt` are in `public/`.

## Working agreement / deploy flow

- Develop on a feature branch, commit, push, then fast-forward `main` and push
  (`main` auto-deploys to Cloudflare). Katie's scraper runs also push to `main`,
  so fetch/rebase before pushing if it has moved.
- Only add hops from a real source (brewery page / can), never guess.
