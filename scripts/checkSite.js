// ---------------------------------------------------------------
// Pre-publish safety checks.   Run:  npm run check
//
// The weekly refresh agents (and anyone editing by hand) must get a clean
// run before pushing to main, which deploys straight to the live site.
// ERRORS fail the run (exit code 1). WARNINGS are printed but don't block.
//
// Checks: data JSON parses; campaign.json is well-formed and its beers and
// blog links exist; every blog post is linked from the blog index and the
// sitemap; internal /blog/ links resolve; blog posts have their SEO tags;
// house style (no em dashes); JS parses; one cache-buster version site-wide;
// every hop in beers.json has a profile in hops.json.
// ---------------------------------------------------------------

const fs = require("fs");
const path = require("path");
const { execFileSync } = require("child_process");
const site = require("./lib/site");

const errors = [];
const warnings = [];
const err = m => errors.push(m);
const warn = m => warnings.push(m);
const rel = f => path.relative(site.ROOT, f);

// ---- 1. Data files parse -------------------------------------------
const data = {};
for (const name of fs.readdirSync(site.DATA).filter(f => f.endsWith(".json"))) {
    try { data[name] = site.readJson(path.join(site.DATA, name)); }
    catch (e) { err(`public/data/${name} is not valid JSON: ${e.message}`); }
}

// ---- 2. JavaScript parses ------------------------------------------
for (const f of fs.readdirSync(site.PUBLIC).filter(f => f.endsWith(".js"))) {
    try { execFileSync(process.execPath, ["--check", path.join(site.PUBLIC, f)], { stdio: "pipe" }); }
    catch (e) { err(`public/${f} has a syntax error:\n${String(e.stderr || e.message).trim()}`); }
}

// ---- 2b. Generated pages (scripts/buildPages.js) + their sitemap block ----
// Every beer has a real page at /beer/<slug>/ (plus /hops/<hop>/,
// /brewery/<name>/, /beers/ and /deals/). The scraper build regenerates them;
// after hand-editing beers.json / hops.json / breweries.json or the grouping
// rules, run `npm run pages` so the pages and sitemap match the data.
{
    const LB = site.loadBeerLogic();
    const all = site.buildBeers({ logic: LB });
    const beerDir = path.join(site.PUBLIC, "beer");
    const onDisk = new Set(fs.existsSync(beerDir) ? fs.readdirSync(beerDir) : []);
    const missingPages = all.filter(b => !fs.existsSync(path.join(beerDir, b.slug, "index.html"))).length;
    const live = new Set(all.map(b => b.slug));
    // Pages for beers that left the shops stay as "not in the shops" stubs.
    const stalePages = [...onDisk].filter(x => !live.has(x) &&
        !/data-delisted="1"/.test(fs.readFileSync(path.join(beerDir, x, "index.html"), "utf8"))).length;
    if (!onDisk.size) err("public/beer/ has no beer pages; run `npm run pages`");
    else if (missingPages || stalePages) warn(`beer pages are out of date (${missingPages} missing, ${stalePages} for beers no longer listed); run \`npm run pages\``);
    for (const f of ["beers", "deals", "gifts"]) if (!fs.existsSync(path.join(site.PUBLIC, f, "index.html"))) err(`public/${f}/index.html is missing; run \`npm run pages\``);
    // Gift picks (data/gifts.json): real https links, the fields the page shows.
    const gifts = data["gifts.json"];
    if (gifts) (gifts.picks || []).forEach((g, i) => {
        const where = `gifts.json pick ${i + 1}${g && g.title ? ` ("${g.title}")` : ""}`;
        if (!g || !g.title || !g.description) err(`${where} needs a title and a description`);
        if (!/^https:\/\/[^\s"<>]+$/.test((g && g.url) || "")) err(`${where} needs an https url`);
        if (g && /[—–]/.test(`${g.title}${g.description}`)) err(`${where} contains an em/en dash`);
        if (g && g.affiliate !== undefined && typeof g.affiliate !== "boolean") err(`${where}: affiliate must be true or false`);
    });

    const xml = fs.readFileSync(path.join(site.PUBLIC, "sitemap.xml"), "utf8");
    if (!xml.includes("<!-- GENERATED PAGES")) err("sitemap.xml has no generated pages block; run `npm run pages`");
    const listed = new Set([...xml.matchAll(/\/beer\/([a-z0-9-]+)\/<\/loc>/g)].map(m => m[1]));
    const indexable = new Set(all.filter(LB.beerIsIndexable).map(b => b.slug));
    const missing = [...indexable].filter(x => !listed.has(x)).length;
    const stale = [...listed].filter(x => !indexable.has(x)).length;
    if (missing || stale) warn(`sitemap.xml beer pages are out of date (${missing} missing, ${stale} gone); run \`npm run pages\``);
    if (/\/beer\/[a-z0-9-]+<\/loc>/.test(xml)) err("sitemap.xml lists a /beer/ page without its trailing slash; run `npm run pages`");
}

// ---- 3. Blog posts: index cards, sitemap, SEO tags -------------------
const slugs = site.blogSlugs();
const slugSet = new Set(slugs);
const blogIndex = fs.readFileSync(path.join(site.PUBLIC, "blog", "index.html"), "utf8");
const sitemap = fs.readFileSync(path.join(site.PUBLIC, "sitemap.xml"), "utf8");
const cards = new Set([...blogIndex.matchAll(/class="blog-card" href="\/blog\/([a-z0-9-]+)"/g)].map(m => m[1]));
const sitemapBlogs = new Set([...sitemap.matchAll(/\/blog\/([a-z0-9-]+)<\/loc>/g)].map(m => m[1]));

for (const s of slugs) {
    if (!cards.has(s)) err(`blog post "${s}" has no card in public/blog/index.html`);
    if (!sitemapBlogs.has(s)) err(`blog post "${s}" is missing from public/sitemap.xml`);
    const html = fs.readFileSync(path.join(site.PUBLIC, "blog", s, "index.html"), "utf8");
    if (!/<title>[^<]{10,}<\/title>/.test(html)) err(`blog/${s}: missing or empty <title>`);
    if (!/<meta name="description" content="[^"]{30,}"/.test(html)) err(`blog/${s}: missing meta description`);
    if (!html.includes(`<link rel="canonical" href="https://mybeerfinder.co.uk/blog/${s}">`)) err(`blog/${s}: canonical URL doesn't match its folder`);
    if (/noindex/.test(html)) err(`blog/${s}: has noindex (copied from _TEMPLATE without changing it?)`);
    if (/POST TITLE HERE|YOUR-SLUG-HERE|DD Month/.test(html)) err(`blog/${s}: still contains _TEMPLATE placeholder text`);
    // Search snippets: Google cuts titles at about 60 characters and
    // descriptions at about 160, and shows the site name separately.
    const title = (html.match(/<title>([^<]*)<\/title>/) || [])[1] || "";
    const desc = (html.match(/<meta name="description" content="([^"]*)"/) || [])[1] || "";
    if (title.length > 62) warn(`blog/${s}: <title> is ${title.length} characters, Google will cut it off (aim for 60 or under, no " | MyBeerFinder")`);
    if (desc.length && (desc.length < 110 || desc.length > 165)) warn(`blog/${s}: meta description is ${desc.length} characters (aim for 120 to 160)`);
    if (!html.includes("BLOG STRUCTURED DATA (scripts/blogSeo.js)")) err(`blog/${s}: no structured data; run \`npm run blog-seo\``);
}
for (const c of cards) if (!slugSet.has(c)) err(`blog index card links to /blog/${c}, which doesn't exist`);

// Blog links to beer pages (/beer/<slug>/): warn when the beer has been
// delisted or renamed, so the link can be updated, and when the trailing slash
// is missing (that costs visitors and Google a redirect).
{
    const liveSlugs = new Set(site.buildBeers().map(b => b.slug));
    for (const s of slugs) {
        const html = fs.readFileSync(path.join(site.PUBLIC, "blog", s, "index.html"), "utf8");
        for (const m of html.matchAll(/href="\/beer\/([a-z0-9-]+)(\/?)"/g)) {
            if (!liveSlugs.has(m[1])) warn(`blog/${s} links to /beer/${m[1]}/, which isn't a current beer page (delisted or renamed)`);
            else if (!m[2]) err(`blog/${s} links to /beer/${m[1]} without the trailing slash; use /beer/${m[1]}/`);
        }
        for (const m of html.matchAll(/href="\/(hops|brewery)\/([a-z0-9-]+)\/?"/g)) {
            if (!fs.existsSync(path.join(site.PUBLIC, m[1], m[2], "index.html"))) warn(`blog/${s} links to /${m[1]}/${m[2]}/, which has no page`);
        }
    }
}
for (const s of sitemapBlogs) if (!slugSet.has(s)) err(`sitemap lists /blog/${s}, which doesn't exist`);

// Sitemap basic shape + duplicates.
const locs = [...sitemap.matchAll(/<loc>([^<]+)<\/loc>/g)].map(m => m[1]);
if ((sitemap.match(/<url>/g) || []).length !== (sitemap.match(/<\/url>/g) || []).length) err("sitemap.xml has unbalanced <url> tags");
const dupLocs = locs.filter((l, i) => locs.indexOf(l) !== i);
if (dupLocs.length) err(`sitemap.xml has duplicate URLs: ${[...new Set(dupLocs)].join(", ")}`);

// ---- 3c. Every page that shows ads offers "Cookie settings" ----------
// UK/EU consent rules: visitors must be able to change their choice from any
// page with ads. Static pages load consent.js; the home page has it in script.js.
for (const f of site.htmlFiles()) {
    if (f.startsWith("demo/") || f.includes("_TEMPLATE")) continue;
    const html = fs.readFileSync(path.join(site.PUBLIC, f), "utf8");
    if (!html.includes("adsbygoogle.js")) continue;
    if (!/onclick="openCookieSettings\(\)"/.test(html)) err(`${f} shows ads but has no "Cookie settings" link in its footer`);
    else if (f !== "index.html" && !html.includes('src="consent.js')) err(`${f} has a "Cookie settings" link but doesn't load consent.js`);
}

// ---- 4. Every HTML page: /blog links resolve, no em dashes, one ?v= --
const versions = new Map();
for (const f of site.htmlFiles()) {
    const html = fs.readFileSync(path.join(site.PUBLIC, f), "utf8");
    for (const m of html.matchAll(/href="\/blog\/([a-z0-9-]+)"/g)) {
        if (!slugSet.has(m[1])) err(`${f} links to /blog/${m[1]}, which doesn't exist`);
    }
    if (html.includes("—")) err(`${f} contains an em dash (—); house style is commas or full stops`);
    // The owner doesn't want her name on the site (no bylines, no credits).
    if (/\bkatie\b/i.test(html)) err(`${f} mentions the owner's name; it must not appear anywhere on the site`);
    for (const m of html.matchAll(/\?v=([0-9a-z]+)/g)) {
        if (!versions.has(m[1])) versions.set(m[1], f);
    }
}
if (versions.size > 1) {
    err(`mixed cache-buster versions in the HTML (${[...versions.keys()].join(", ")}); bump them all together`);
}

// ---- 5. Seasonal campaign -------------------------------------------
const c = data["campaign.json"];
if (c) {
    const L = site.loadBeerLogic();
    const isStr = v => typeof v === "string" && v.trim().length > 0;
    if (typeof c.active !== "boolean") err("campaign.json: \"active\" must be true or false");
    if (!/^[a-z0-9-]+$/.test(String(c.slug || ""))) err("campaign.json: \"slug\" must be lowercase letters, numbers and hyphens");
    if (!isStr(c.name)) err("campaign.json: \"name\" is required");
    for (const k of ["heading", "text", "button"]) if (!isStr((c.banner || {})[k])) err(`campaign.json: banner.${k} is required`);
    for (const k of ["title", "intro", "meta_title", "meta_description"]) if (!isStr((c.page || {})[k])) err(`campaign.json: page.${k} is required`);

    const dateRe = /^\d{4}-\d{2}-\d{2}$/;
    for (const k of ["starts", "ends"]) if (c[k] !== undefined && !dateRe.test(c[k])) err(`campaign.json: "${k}" must be YYYY-MM-DD`);
    if (c.starts && c.ends && c.starts > c.ends) err("campaign.json: \"starts\" is after \"ends\"");

    const theme = c.theme || {};
    let coloursOk = true;
    for (const [k, v] of Object.entries(theme)) {
        if (!/^#([0-9a-f]{3}|[0-9a-f]{6})$/i.test(String(v))) { err(`campaign.json: theme.${k} must be a hex colour like #1e6b4f`); coloursOk = false; }
    }
    // Readability: WCAG AA contrast (4.5:1) for every text/background pair the
    // banner uses, so a theme can't ship unreadable text. Defaults mirror the CSS.
    if (coloursOk) {
        const lum = hex => {
            let h = hex.slice(1);
            if (h.length === 3) h = h.split("").map(x => x + x).join("");
            const ch = [0, 2, 4].map(i => parseInt(h.slice(i, i + 2), 16) / 255)
                .map(v => v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4));
            return 0.2126 * ch[0] + 0.7152 * ch[1] + 0.0722 * ch[2];
        };
        const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
        const t = Object.assign({ from: "#1e6b4f", to: "#14503b", text: "#ffffff", kicker_bg: "#e8b84b",
            kicker_text: "#14503b", button: "#b23a2e", button_hover: "#933025" }, theme);
        const pairs = [["text", "from"], ["text", "to"], ["kicker_text", "kicker_bg"]];
        for (const [fg, bg] of pairs) {
            const r = ratio(t[fg], t[bg]);
            if (r < 4.5) err(`campaign.json: theme.${fg} on theme.${bg} is hard to read (contrast ${r.toFixed(2)}:1, needs 4.5:1)`);
        }
        for (const bg of ["button", "button_hover"]) {
            const r = ratio("#ffffff", t[bg]);
            if (r < 4.5) err(`campaign.json: white button text on theme.${bg} is hard to read (contrast ${r.toFixed(2)}:1, needs 4.5:1)`);
        }
    }

    const m = c.match || {};
    for (const key of ["words", "classics", "exclude"]) {
        if (m[key] !== undefined && !Array.isArray(m[key])) { err(`campaign.json: match.${key} must be a list`); continue; }
        (m[key] || []).forEach(src => {
            try { new RegExp(src, "i"); } catch (e) { err(`campaign.json: match.${key} pattern "${src}" is not a valid regex (${e.message})`); }
        });
    }

    // Text only: the site inserts every campaign string as plain text.
    const walk = (v, where) => {
        if (typeof v === "string") {
            if (where.startsWith("match.")) return;   // regexes may contain < etc.
            if (/<[a-z!/]/i.test(v)) err(`campaign.json: ${where} contains HTML; use plain text only`);
            if (v.includes("—")) err(`campaign.json: ${where} contains an em dash (—)`);
        } else if (Array.isArray(v)) v.forEach((x, i) => walk(x, `${where}[${i}]`));
        else if (v && typeof v === "object") Object.entries(v).forEach(([k, x]) => walk(x, where ? `${where}.${k}` : k));
    };
    walk(c, "");

    for (const b of c.blogs || []) {
        if (!slugSet.has(b.slug)) err(`campaign.json: blogs lists "${b.slug}", which isn't a blog post`);
        if (!isStr(b.title)) err(`campaign.json: blog "${b.slug}" needs a title`);
    }

    if (L.campaignIsLive(c)) {
        const beers = site.campaignBeers(c, { logic: L });
        if (beers.length === 0) err(`campaign "${c.name}" is live but matches 0 beers; broaden match rules, pick another theme, or set active:false`);
        else if (beers.length < 3) warn(`campaign "${c.name}" only matches ${beers.length} beer(s)`);
        if (c.blog_category && !blogIndex.includes(`data-cat="${c.blog_category}"`)) {
            warn(`campaign blog_category "${c.blog_category}" has no filter button/cards in the blog index`);
        }
        console.log(`Campaign "${c.name}" is live (${c.starts || "?"} to ${c.ends || "?"}), ${beers.length} matching beers, ${(c.blogs || []).length} linked posts.`);
    } else {
        console.log(`Campaign "${c.name || c.slug}" is not live today (banner hidden).`);
    }

    // Sitemap should list the live campaign page, and no ended ones.
    const seasonalLocs = locs.filter(l => l.includes("/seasonal/")).map(l => l.split("/seasonal/")[1]);
    if (L.campaignIsLive(c) && !seasonalLocs.includes(c.slug)) err(`sitemap.xml is missing https://mybeerfinder.co.uk/seasonal/${c.slug}`);
    for (const s of seasonalLocs) {
        if (!(L.campaignIsLive(c) && s === c.slug)) warn(`sitemap.xml lists /seasonal/${s}, which isn't the live campaign; replace or remove it`);
    }

    // Cloudflare Workers rejects a wildcard rewrite to /index.html as an
    // infinite loop (it broke every deploy from 1 Dec 2026), so each campaign
    // gets its own explicit line instead.
    const redirects = fs.readFileSync(path.join(site.PUBLIC, "_redirects"), "utf8");
    if (/^\S*\*\S*\s+\/index\.html\s+200/m.test(redirects)) err("_redirects has a wildcard rewrite to /index.html; Cloudflare rejects it as an infinite loop. Rewrite to \"/\" or use one explicit line per path");
    {
        // Slash-less addresses of folder pages (blog posts, /privacy, /terms)
        // need a rewrite line, or Cloudflare 307s them and Google sees
        // "Page with redirect" (scripts/staticRewrites.js).
        const { wantedRules } = require("./staticRewrites");
        const missing = wantedRules().filter(p => !new RegExp(`^${p.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\s+${p.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}/\\s+200\\s*$`, "m").test(redirects));
        const ruleCount = redirects.split("\n").filter(l => l.trim() && !l.trim().startsWith("#")).length;
        if (ruleCount > 1900) err(`_redirects has ${ruleCount} rules; Cloudflare allows 2,000 static rules, so trim the list`);
        if (missing.length) err(`_redirects is missing the rewrite for ${missing.slice(0, 5).join(", ")}${missing.length > 5 ? ` and ${missing.length - 5} more` : ""}; run \`npm run blog-seo\``);
    }
    if (/^\/beer\/\*/m.test(redirects)) err('_redirects has a /beer/* rule: redirect rules beat static files, so it would hide every real beer page (public/beer/<slug>/)');
    for (const d of ["beer", "beers", "deals", "gifts"]) if (new RegExp(`^/${d}/?\\s`, "m").test(redirects)) err(`_redirects has a /${d} rule, which would hide the generated /${d}/ pages`);
    // A rewrite to /index.html is bounced to the home page (307) by Workers, so
    // deep links like /search landed on home. Rewrite to "/" instead.
    if (/^\/\S*\s+\/index\.html\s+200/m.test(redirects)) err('_redirects rewrites a page to /index.html; on Cloudflare Workers that bounces to the home page. Use "/" as the destination');
    if (L.campaignIsLive(c) && !new RegExp(`^/seasonal/${c.slug}\\s+/\\s+200`, "m").test(redirects)) {
        err(`_redirects is missing the line "/seasonal/${c.slug}  /  200" the live campaign page needs`);
    }
}

// ---- 5b. Hand-picked favourites (home page slideshow) ----------------
const fav = data["favourites.json"];
if (fav) {
    if (!Array.isArray(fav.picks)) err("favourites.json: \"picks\" must be a list");
    else {
        const L = site.loadBeerLogic();
        const beers = site.buildBeers({ logic: L });
        let found = 0;
        fav.picks.forEach((p, i) => {
            if (!p || typeof p.brewery !== "string" || typeof p.name !== "string") {
                err(`favourites.json: pick ${i + 1} needs "brewery" and "name"`);
                return;
            }
            if (L.findFavourite(beers, p)) found++;
            else warn(`favourites.json: "${p.brewery} / ${p.name}" isn't stocked right now (skipped on the site)`);
        });
        if (fav.picks.length && !found) err("favourites.json: none of the picks match a stocked beer");
    }
    for (const v of [fav.heading, ...(fav.picks || []).flatMap(p => [p && p.brewery, p && p.name])]) {
        if (typeof v === "string" && /<[a-z!/]/i.test(v)) err("favourites.json: use plain text only (no HTML)");
        if (typeof v === "string" && v.includes("—")) err("favourites.json: contains an em dash (—)");
    }
}

// ---- 6. Hop integrity (CLAUDE.md rule) -------------------------------
if (data["beers.json"] && data["hops.json"]) {
    const known = new Set(Object.keys(data["hops.json"]).map(k => k.toLowerCase()));
    const missing = new Set();
    for (const b of data["beers.json"]) for (const h of b.hops || []) if (!known.has(String(h).toLowerCase())) missing.add(h);
    if (missing.size) err(`hops named in beers.json with no profile in hops.json: ${[...missing].join(", ")}`);
}

// ---- 7. Social queue: photo and designed posts alternate -------------
// Katie's rule. A "designed" post must also LOOK designed on the profile
// grid, so its first slide (the cover) is never a photo.
try {
    const queue = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "social", "queue.json"), "utf8"))
        .filter(p => p.date >= "2026-12-31").sort((a, b) => a.date.localeCompare(b.date));
    let prev = null, lastDesign = "";
    for (const p of queue) {
        const cover = p.slides[0].type;
        if (prev && prev.style === p.style) err(`social/queue.json: ${prev.date} and ${p.date} are both "${p.style}" posts; alternate photo and designed`);
        if (p.style === "designed") {
            if (cover === "photo") err(`social/queue.json: ${p.date} is designed but opens on a photo`);
            if (cover === lastDesign) err(`social/queue.json: ${p.date} repeats the last designed layout (${cover})`);
            lastDesign = cover;
        } else if (p.slides.some(s => s.type !== "photo")) {
            err(`social/queue.json: ${p.date} is a photo post but has designed slides`);
        }
        prev = p;
    }
} catch (e) { err(`social/queue.json: ${e.message}`); }

// ---- Report ------------------------------------------------------------
for (const w of warnings) console.log(`WARN  ${w}`);
for (const e of errors) console.log(`ERROR ${e}`);
console.log(errors.length
    ? `\n✗ ${errors.length} error(s), ${warnings.length} warning(s). Fix the errors before publishing.`
    : `\n✓ All checks passed (${slugs.length} blog posts, ${warnings.length} warning(s)).`);
process.exit(errors.length ? 1 : 0);
