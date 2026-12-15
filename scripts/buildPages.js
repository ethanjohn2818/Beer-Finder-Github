// Builds real, crawlable HTML pages from the beer data, so search engines see
// proper content without running JavaScript:
//   /beer/<slug>/      one page per beer: prices at every shop, hops, flavours
//   /hops/<slug>/      one page per hop: its profile and every beer that uses it
//   /brewery/<slug>/   one page per brewery: where it's based and its beers
//   /beers/            A to Z of every beer, grouped by brewery
//   /deals/            this week's price cuts and multibuys
//   /gifts/            gift picks (data/gifts.json) + supermarket mixed packs
// and rewrites the generated part of sitemap.xml. Run after every scrape (the
// build does it) and after editing beers.json / hops.json / breweries.json:
//   npm run pages
// Everything in public/beer, public/beers, public/deals and the slug folders
// inside public/hops and public/brewery is generated: never hand-edit it.
const fs = require("fs");
const path = require("path");
const site = require("./lib/site");

const SITE = "https://mybeerfinder.co.uk";
const PUBLIC = site.PUBLIC;
const L = site.loadBeerLogic();
const beers = site.buildBeers({ logic: L });
const hopData = site.readJson(path.join(PUBLIC, "data", "hops.json"));
const breweryData = site.readJson(path.join(PUBLIC, "data", "breweries.json"));
let meta = null;
try { meta = site.readJson(path.join(PUBLIC, "data", "meta.json")); } catch (e) { meta = null; }
const blogSlugs = new Set(site.blogSlugs());
const version = (fs.readFileSync(path.join(PUBLIC, "index.html"), "utf8").match(/\?v=(\d{8}[a-z]?)/) || [])[1] || "";

// ---------- small helpers ----------
const esc = s => String(s == null ? "" : s)
    .replace(/[—–]/g, ", ")                       // house style: no em/en dashes
    .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const slugify = s => String(s || "").toLowerCase().replace(/&/g, " and ").replace(/['’.]/g, "")
    .replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "x";
const money = n => "£" + Number(n).toFixed(2);
const abvText = b => (typeof b.abv === "number" ? (b.abv === 0 ? "0.0" : String(b.abv)) + "%" : "");
const listWords = a => a.length <= 1 ? a.join("") : a.slice(0, -1).join(", ") + " and " + a[a.length - 1];
const uniq = a => [...new Set(a)];
// "Session IPA" -> "session IPA", "American Pale Ale" -> "American pale ale".
const styleText = st => {
    const parts = String(st || "craft beer").split(/\s*·\s*/);
    const main = parts.shift() || "craft beer";
    return [...parts.map(p => p.toLowerCase()), styleWords(main)].join(" ");
};
const styleWords = st => st.split(/\s+/).map(w =>
    /^[A-Z]{2,}s?$/.test(w) || /^(American|Belgian|German|Czech|English|British|Scottish|Irish|Welsh|Irish|Vienna|Munich|Dortmund|Bohemian|Baltic|New|England|Zealand|West|East|Coast|Kölsch|Pilsner|Pilsener|Helles|Dunkel|Märzen|Bock|Weissbier|Hefeweizen|Witbier|Saison|Tripel|Dubbel|Quadrupel|Gose|Kriek|Lambic|Gueuze|Christmas|Trappist|Abbey|Japanese|Mexican|Italian|Spanish|Dutch|Danish|Australian|Pacific|Indian)$/.test(w) ? w : w.toLowerCase()).join(" ");
const nameNoAbv = n => String(n).replace(/\s*\d+(?:\.\d+)?\s*%/g, "").replace(/\s{2,}/g, " ").trim();
const isAF = b => L.looksAlcoholFree(b.name) || (typeof b.abv === "number" && b.abv <= 0.5);
const checkedDate = meta && meta.lastUpdated
    ? new Date(meta.lastUpdated).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" })
    : "";
const breweryLoc = name => breweryData[name] || breweryData[Object.keys(breweryData).find(k => k.toLowerCase() === String(name).toLowerCase())] || "";
const hopSlug = h => slugify(h);
const brewerySlug = b => slugify(b);
const allOptions = b => b.offers.flatMap(o => (o.options || []).map(x => ({ ...x, supermarket: o.supermarket })));
const cheapest = b => allOptions(b).reduce((best, x) => (!best || L.priceValue(x.price) < L.priceValue(best.price)) ? x : best, null);
const beerUrl = b => `/beer/${b.slug}/`;

// Hop name -> blog guide slug, where one exists.
const HOP_GUIDES = {};
for (const s of blogSlugs) {
    const m = s.match(/^(.*)-hops-guide$/);
    if (m && !["english", "new-zealand"].includes(m[1])) HOP_GUIDES[m[1]] = s;
}
for (const h of ["Fuggle", "Fuggles", "Goldings", "East Kent Goldings", "Challenger", "Target", "First Gold", "Bramling Cross", "Progress", "Admiral", "Northdown", "Pilgrim", "Whitbread Golding"]) HOP_GUIDES[hopSlug(h)] = "english-hops-guide";
for (const h of ["Motueka", "Riwaka", "Rakau", "Pacifica", "Nectaron", "Wakatu", "Waimea"]) HOP_GUIDES[hopSlug(h)] = HOP_GUIDES[hopSlug(h)] || "new-zealand-hops-guide";
const guideFor = h => { const s = HOP_GUIDES[hopSlug(h)]; return s && blogSlugs.has(s) ? s : null; };

// Taste tags = the beer's flavours plus its hops' flavours.
function tasteTags(b) {
    const seen = new Set(), out = [];
    const add = f => { const k = String(f).toLowerCase(); if (!seen.has(k)) { seen.add(k); out.push(f); } };
    (b.flavours || []).forEach(add);
    (b.hops || []).forEach(h => ((hopData[h] || {}).flavours || []).forEach(add));
    return out;
}

function similarBeers(beer, limit = 4) {
    const tags = new Set(tasteTags(beer).map(t => t.toLowerCase()));
    const hops = new Set((beer.hops || []).map(h => h.toLowerCase()));
    if (!tags.size && !hops.size) return [];
    const scored = [];
    for (const b of beers) {
        if (b === beer || isAF(b) !== isAF(beer) || b.brewery === beer.brewery) continue;
        let score = 0;
        (b.hops || []).forEach(h => { if (hops.has(h.toLowerCase())) score += 2; });
        tasteTags(b).forEach(t => { if (tags.has(t.toLowerCase())) score += 1; });
        if (score >= 2) scored.push({ b, score });
    }
    scored.sort((x, y) => y.score - x.score || L.priceValue(cheapest(x.b).price) - L.priceValue(cheapest(y.b).price));
    const out = [], seen = new Set();
    for (const { b } of scored) { if (seen.has(b.brewery)) continue; seen.add(b.brewery); out.push(b); if (out.length >= limit) break; }
    return out;
}

function describe(b) {
    const st = styleText(b.style);
    const parts = [`${nameNoAbv(b.name)} is ${/^[aeiou]/i.test(st) && !/^(eu|un[iu])/i.test(st) ? "an" : "a"} ${st}${abvText(b) ? " at " + abvText(b) : ""}${b.brewery ? ` from ${b.brewery}` : ""}${breweryLoc(b.brewery) ? ` in ${breweryLoc(b.brewery)}` : ""}.`];
    const t = tasteTags(b).slice(0, 4).map(x => x.toLowerCase());
    if (t.length) parts.push(`Expect ${listWords(t)} flavours.`);
    if ((b.hops || []).length) parts.push(`It's brewed with ${listWords(b.hops)} hops.`);
    const shops = uniq(b.offers.map(o => o.supermarket));
    const c = cheapest(b);
    if (c) parts.push(`It's sold at ${listWords(shops)}, from ${c.price} at ${c.supermarket}.`);
    return parts.join(" ");
}

// ---------- page shell (head/header/footer from the blog template) ----------
const TEMPLATE = fs.readFileSync(path.join(PUBLIC, "blog", "_TEMPLATE", "index.html"), "utf8");

function page({ url, title, description, robots = "index, follow", body, jsonld, ogType = "website" }) {
    let s = TEMPLATE
        .replace("    <!-- ===== EDIT THESE FOR EACH POST ===== -->\n", "")
        .replace("    <!-- ===================================== -->\n", "");
    s = s.replace(/<title>[^<]*<\/title>/, () => `<title>${esc(title)}</title>`)
        .replace(/<meta name="description" content="[^"]*">/, () => `<meta name="description" content="${esc(description)}">`)
        .replace(/<link rel="canonical" href="[^"]*">/, () => `<link rel="canonical" href="${SITE}${url}">`)
        .replace(/<meta property="og:title" content="[^"]*">/, () => `<meta property="og:title" content="${esc(title)}">`)
        .replace(/<meta property="og:description" content="[^"]*">/, () => `<meta property="og:description" content="${esc(description)}">`)
        .replace(/<meta property="og:url" content="[^"]*">/, () => `<meta property="og:url" content="${SITE}${url}">`)
        .replace(/<meta property="og:type" content="[^"]*">/, () => `<meta property="og:type" content="${ogType}">`)
        .replace(/ {4}<!-- This is the TEMPLATE[\s\S]*?-->\n {4}<meta name="robots" content="[^"]*">/, () => `    <meta name="robots" content="${robots}">`)
        .replace(/<a class="nav-btn" href="\/blog">[^<]*<\/a>/, () => `<a class="nav-btn" href="/search">🔎 Search beers</a>`);
    if (jsonld) {
        const json = JSON.stringify({ "@context": "https://schema.org", "@graph": jsonld }, null, 1).replace(/</g, "\\u003c");
        s = s.replace("</head>", () => `    <script type="application/ld+json">\n${json}\n    </script>\n</head>`);
    }
    const a = s.indexOf("<main>"), z = s.indexOf("</main>") + "</main>".length;
    s = s.slice(0, a) + `<main>\n        <article class="blog-post gen-page">\n${body}\n        </article>\n    </main>` + s.slice(z);
    if (version) s = s.replace(/\?v=\d{8}[a-z]?/g, `?v=${version}`);
    if (/POST TITLE HERE|YOUR-SLUG-HERE/.test(s)) throw new Error("template placeholder left in " + url);
    return s;
}

const crumbs = items => `            <p class="blog-breadcrumb">${items.map(([label, href]) => href ? `<a href="${href}">${esc(label)}</a>` : esc(label)).join(" › ")}</p>`;
const crumbLd = items => ({
    "@type": "BreadcrumbList",
    "itemListElement": items.map(([name, href], i) => ({ "@type": "ListItem", "position": i + 1, "name": name, ...(href ? { "item": SITE + href } : {}) }))
});
const checkedLine = () => checkedDate ? `<p class="muted small">Prices checked ${esc(checkedDate)}. Prices and offers change often, so check the shop's page before you buy.</p>` : "";

function beerRow(b) {
    const c = cheapest(b);
    return `                <li><a href="${beerUrl(b)}">${esc(b.name)}</a>` +
        `<span class="muted"> · ${esc(b.style || "Craft beer")}${abvText(b) ? " · " + abvText(b) : ""}${c ? ` · from ${esc(c.price)} at ${esc(c.supermarket)}` : ""}</span></li>`;
}

// ---------- /beer/<slug>/ ----------
function beerPage(b) {
    const url = beerUrl(b);
    const c = cheapest(b);
    const shops = uniq(b.offers.map(o => o.supermarket));
    const indexable = L.beerIsIndexable(b);
    const nm = nameNoAbv(b.name);
    const title = [`${nm}: price, hops & where to buy`, `${nm}: price & hops`, `${nm} price`, nm].find(t => t.length <= 60) || nm;
    const description = `${b.name}${b.brewery ? " from " + b.brewery : ""}${abvText(b) ? " (" + abvText(b) + ")" : ""}. Compare prices at ${listWords(shops)}${c ? ", from " + c.price : ""}${(b.hops || []).length ? ". Hops: " + b.hops.slice(0, 4).join(", ") : ""}.`.slice(0, 158);
    const img = (allOptions(b).find(x => x.image) || {}).image || "";
    const bc = [["Home", "/"], ["All beers", "/beers/"], ...(b.brewery ? [[b.brewery, `/brewery/${brewerySlug(b.brewery)}/`]] : []), [b.name, null]];

    const rows = b.offers.flatMap(o => (o.options || []).map(x => {
        const ppl = L.pricePerLitre(x.price, x.label);
        const cut = L.isPriceCut(x.promo, x.price);
        const deal = x.promo ? `<span class="deal${cut ? " deal-cut" : ""}">🏷️ ${esc(x.promo.label)}${cut ? `, was <s>${esc(x.promo.was)}</s>` : ""}</span>` : "";
        return `                    <tr><td>${esc(o.supermarket)}</td><td>${esc(x.label)}</td><td><strong>${esc(x.price)}</strong>${ppl ? `<br><span class="ppl">${esc(ppl)}</span>` : ""}${deal ? "<br>" + deal : ""}</td>` +
            `<td>${x.link ? `<a href="${esc(x.link)}" rel="nofollow noopener" target="_blank">Buy at ${esc(o.supermarket)}</a>` : ""}</td></tr>`;
    })).join("\n");

    const hopsHtml = (b.hops || []).length
        ? `            <h2>Hops in ${esc(b.name)}</h2>\n            <ul class="gen-hops">\n` + b.hops.map(h => {
            const p = hopData[h];
            const g = guideFor(h);
            return `                <li><a href="/hops/${hopSlug(h)}/"><strong>${esc(h)}</strong></a>${p ? `: ${esc(p.notes)}` : ""}${g ? ` <a href="/blog/${g}">Read the ${esc(h)} guide</a>.` : ""}</li>`;
        }).join("\n") + "\n            </ul>"
        : `            <h2>Hops</h2>\n            <p>We don't have the hop details for this beer yet. They're usually printed on the can; if you know them, <a href="mailto:hello@mybeerfinder.co.uk?subject=${encodeURIComponent("Hops for " + b.name)}">tell us</a> and we'll add them.</p>`;

    const tags = tasteTags(b);
    const sim = similarBeers(b);
    const body = [
        crumbs(bc),
        `            <h1>${esc(b.name)}</h1>`,
        `            <p class="blog-meta">${esc(b.style || "Craft beer")}${abvText(b) ? " · " + abvText(b) + " ABV" : ""}${b.brewery ? ` · <a href="/brewery/${brewerySlug(b.brewery)}/">${esc(b.brewery)}</a>` : ""}${breweryLoc(b.brewery) ? ` · 📍 ${esc(breweryLoc(b.brewery))}` : ""}</p>`,
        img ? `            <p class="gen-img"><img src="${esc(img)}" alt="${esc(b.name)}" loading="lazy" width="220" height="220"></p>` : "",
        `            <p><strong>${esc(describe(b))}</strong></p>`,
        tags.length ? `            <h2>What it tastes like</h2>\n            <div class="tag-row">${tags.map(t => `<span class="tag">${esc(t)}</span>`).join("")}</div>` : "",
        `            <h2>Where to buy ${esc(b.name)}</h2>`,
        `            <div class="table-wrap"><table class="price-table">\n                <thead><tr><th>Shop</th><th>Pack</th><th>Price</th><th></th></tr></thead>\n                <tbody>\n${rows}\n                </tbody>\n            </table></div>`,
        `            ${checkedLine()}`,
        hopsHtml,
        sim.length ? `            <h2>If you like this, try</h2>\n            <ul class="gen-list">\n${sim.map(beerRow).join("\n")}\n            </ul>` : "",
        `            <p>Compare it with other beers on our <a href="/search">beer search</a>, browse <a href="/beers/">every beer A to Z</a>, or see <a href="/deals/">this week's craft beer deals</a>.</p>`
    ].filter(Boolean).join("\n");

    const prices = allOptions(b).map(x => L.priceValue(x.price)).filter(n => n > 0);
    const product = {
        "@type": "Product",
        "name": b.name,
        "description": describe(b),
        "url": SITE + url,
        ...(img ? { "image": img } : {}),
        ...(b.brewery ? { "brand": { "@type": "Brand", "name": b.brewery } } : {}),
        ...(prices.length ? {
            "offers": {
                "@type": "AggregateOffer",
                "priceCurrency": "GBP",
                "lowPrice": Math.min(...prices).toFixed(2),
                "highPrice": Math.max(...prices).toFixed(2),
                "offerCount": prices.length
            }
        } : {})
    };
    return page({ url, title, description, robots: indexable ? "index, follow" : "noindex, follow", body, jsonld: [product, crumbLd(bc)] });
}

// ---------- /hops/<slug>/ ----------
function hopPage(hop, list) {
    const url = `/hops/${hopSlug(hop)}/`;
    const p = hopData[hop] || {};
    const g = guideFor(hop);
    const flavours = p.flavours || [];
    const title = `${hop} hop beers: UK supermarket prices & flavours`;
    const description = `${list.length} beer${list.length === 1 ? "" : "s"} brewed with ${hop} hops in UK supermarkets${flavours.length ? ", tasting of " + listWords(flavours.slice(0, 3).map(f => f.toLowerCase())) : ""}. Compare prices at Tesco, Sainsbury's, Asda and Morrisons.`.slice(0, 158);
    const similarHops = Object.keys(hopData).filter(h => h !== hop && beersByHop.has(h))
        .map(h => ({ h, s: (hopData[h].flavours || []).filter(f => flavours.includes(f)).length }))
        .filter(x => x.s > 0).sort((a, b) => b.s - a.s).slice(0, 5).map(x => x.h);
    const bc = [["Home", "/"], ["Hops", "/hops"], [hop, null]];
    const body = [
        crumbs(bc),
        `            <h1>${esc(hop)} hops: beers to buy in UK supermarkets</h1>`,
        `            <p><strong>${esc(hop)} is a hop${p.notes ? ` known for ${esc(p.notes.replace(/\.$/, "")).replace(/^./, c => c.toLowerCase())}` : ""}.${flavours.length ? ` Beers brewed with it often taste of ${esc(listWords(flavours.map(f => f.toLowerCase())))}.` : ""} We found ${list.length} beer${list.length === 1 ? "" : "s"} using ${esc(hop)} on UK supermarket shelves.</strong></p>`,
        flavours.length ? `            <div class="tag-row">${flavours.map(t => `<span class="tag">${esc(t)}</span>`).join("")}</div>` : "",
        g ? `            <p>Want the full story? Read our <a href="/blog/${g}">guide to ${esc(g === "english-hops-guide" ? "English hops" : g === "new-zealand-hops-guide" ? "New Zealand hops" : hop + " hops")}</a>.</p>` : "",
        `            <h2>Beers with ${esc(hop)} hops</h2>`,
        `            <ul class="gen-list">\n${list.map(beerRow).join("\n")}\n            </ul>`,
        `            ${checkedLine()}`,
        similarHops.length ? `            <h2>Hops with similar flavours</h2>\n            <p>${similarHops.map(h => `<a href="/hops/${hopSlug(h)}/">${esc(h)}</a>`).join(" · ")}</p>` : "",
        `            <p>See every hop on our <a href="/hops">hop flavour guide</a>, or find beers by taste with <a href="/find">Find Your Flavour</a>.</p>`
    ].filter(Boolean).join("\n");
    const itemList = { "@type": "ItemList", "name": `Beers with ${hop} hops`, "itemListElement": list.map((b, i) => ({ "@type": "ListItem", "position": i + 1, "url": SITE + beerUrl(b), "name": b.name })) };
    return page({ url, title: title.length > 62 ? `${hop} hop beers: UK prices & flavours` : title, description, body, jsonld: [itemList, crumbLd(bc)] });
}

// ---------- /brewery/<slug>/ ----------
function breweryPage(name, list) {
    const url = `/brewery/${brewerySlug(name)}/`;
    const loc = breweryLoc(name);
    const title = `${name} beers: prices at UK supermarkets`;
    const shops = uniq(list.flatMap(b => b.offers.map(o => o.supermarket)));
    const description = `${list.length} ${name} beer${list.length === 1 ? "" : "s"}${loc ? " from " + loc : ""} on UK supermarket shelves, with prices at ${listWords(shops)}, hops and flavours for each.`.slice(0, 158);
    const bc = [["Home", "/"], ["Breweries", "/brewery"], [name, null]];
    const body = [
        crumbs(bc),
        `            <h1>${esc(name)} beers in UK supermarkets</h1>`,
        `            <p><strong>${esc(name)}${loc ? ` is based in ${esc(loc)}` : ""}. We found ${list.length} of its beers at ${esc(listWords(shops))}.</strong> Tap any beer for its hops, flavours and the cheapest shop.</p>`,
        `            <h2>${esc(name)} beers</h2>`,
        `            <ul class="gen-list">\n${list.map(beerRow).join("\n")}\n            </ul>`,
        `            ${checkedLine()}`,
        `            <p>Browse <a href="/beers/">every beer A to Z</a>, all <a href="/brewery">breweries</a>, or <a href="/deals/">this week's deals</a>.</p>`
    ].filter(Boolean).join("\n");
    const org = { "@type": "Organization", "name": name, ...(loc ? { "address": loc } : {}) };
    const itemList = { "@type": "ItemList", "name": `${name} beers`, "itemListElement": list.map((b, i) => ({ "@type": "ListItem", "position": i + 1, "url": SITE + beerUrl(b), "name": b.name })) };
    return page({ url, title: title.length > 62 ? `${name} beers: UK supermarket prices` : title, description, body, jsonld: [org, itemList, crumbLd(bc)] });
}

// ---------- /beers/ ----------
function azPage(byBrewery) {
    const url = "/beers/";
    const names = [...byBrewery.keys()].sort((a, b) => a.localeCompare(b));
    const total = beers.length;
    const bc = [["Home", "/"], ["All beers", null]];
    const body = [
        crumbs(bc),
        `            <h1>Every craft beer in UK supermarkets, A to Z</h1>`,
        `            <p><strong>All ${total} beers we found at Tesco, Sainsbury's, Asda and Morrisons, grouped by brewery.</strong> Tap a beer for its hops, flavours and the cheapest shop, or a brewery for all its beers. Prefer to search? Use our <a href="/search">beer search</a> or <a href="/find">Find Your Flavour</a>.</p>`,
        `            ${checkedLine()}`,
        names.map(n => `            <h2><a href="/brewery/${brewerySlug(n)}/">${esc(n)}</a></h2>\n            <ul class="gen-list">\n${byBrewery.get(n).map(beerRow).join("\n")}\n            </ul>`).join("\n")
    ].join("\n");
    return page({ url, title: "All craft beers in UK supermarkets, A to Z", description: `Every craft beer we found at Tesco, Sainsbury's, Asda and Morrisons (${total} beers), grouped by brewery, with hops, flavours and the cheapest shop for each.`, body, jsonld: [crumbLd(bc)] });
}

// ---------- /deals/ ----------
function dealsPage() {
    const url = "/deals/";
    const cuts = [], multis = new Map();
    for (const b of beers) for (const o of b.offers) for (const x of (o.options || [])) {
        if (!x.promo) continue;
        if (L.isPriceCut(x.promo, x.price)) {
            const now = L.priceValue(x.price), was = L.priceValue(x.promo.was);
            cuts.push({ b, shop: o.supermarket, x, save: was - now, pct: Math.round((1 - now / was) * 100) });
        } else {
            const key = `${o.supermarket}|${x.promo.label}`;
            if (!multis.has(key)) multis.set(key, { shop: o.supermarket, label: x.promo.label, items: [] });
            const m = multis.get(key);
            if (!m.items.includes(b)) m.items.push(b);
        }
    }
    cuts.sort((a, b) => b.pct - a.pct || b.save - a.save);
    const groups = [...multis.values()].sort((a, b) => a.shop.localeCompare(b.shop) || b.items.length - a.items.length);
    const bc = [["Home", "/"], ["Deals", null]];
    const cutRows = cuts.map(c => `                    <tr><td><a href="${beerUrl(c.b)}">${esc(c.b.name)}</a></td><td>${esc(c.shop)}<br><span class="muted">${esc(c.x.label)}</span></td><td><strong>${esc(c.x.price)}</strong><br><span class="muted">was <s>${esc(c.x.promo.was)}</s></span></td><td>${c.pct}% off${/clubcard/i.test(c.x.promo.label) ? "<br><span class=\"muted\">Clubcard</span>" : /nectar/i.test(c.x.promo.label) ? "<br><span class=\"muted\">Nectar</span>" : ""}</td></tr>`).join("\n");
    const body = [
        crumbs(bc),
        `            <h1>Craft beer deals this week</h1>`,
        `            <p><strong>${cuts.length} genuine price cuts and ${groups.length} multibuy offers on craft beer at Tesco, Sainsbury's, Asda and Morrisons${checkedDate ? `, from our latest price check on ${esc(checkedDate)}` : ""}.</strong> Loyalty prices need a Clubcard or Nectar card. Tap any beer to compare every shop's price.</p>`,
        `            <h2>Biggest price cuts</h2>`,
        cuts.length ? `            <div class="table-wrap"><table class="price-table">\n                <thead><tr><th>Beer</th><th>Shop</th><th>Price</th><th>Saving</th></tr></thead>\n                <tbody>\n${cutRows}\n                </tbody>\n            </table></div>` : `            <p>No price cuts in our latest check.</p>`,
        `            <h2>Multibuy offers</h2>`,
        groups.map(gp => `            <h3>${esc(gp.shop)}: ${esc(gp.label)}</h3>\n            <p class="muted">${gp.items.length} beer${gp.items.length === 1 ? "" : "s"}, including: ${gp.items.slice(0, 8).map(b => `<a href="${beerUrl(b)}">${esc(b.name)}</a>`).join(", ")}${gp.items.length > 8 ? ` and ${gp.items.length - 8} more` : ""}.</p>`).join("\n"),
        `            ${checkedLine()}`,
        `            <p>Want the best value rather than the biggest discount? Sort by <strong>Best value (£ per litre)</strong> on our <a href="/search">beer search</a>. For more money-saving tips, read <a href="/blog/craft-beer-on-a-budget">craft beer on a budget</a>.</p>`
    ].join("\n");
    return page({ url, title: "Craft beer deals and offers this week (UK supermarkets)", description: `This week's craft beer price cuts and multibuys at Tesco, Sainsbury's, Asda and Morrisons: Clubcard and Nectar prices, "any 4 for 3" deals and more.`, body, jsonld: [crumbLd(bc)] });
}

// ---------- /gifts/ ----------
// Hand-picked gifts from public/data/gifts.json first, then the mixed packs
// the supermarkets stock right now (from the catalogue), then gift guides.
function giftsPage() {
    const url = "/gifts/";
    let picks = [];
    try { picks = (site.readJson(path.join(PUBLIC, "data", "gifts.json")).picks || []).filter(p => p && p.title && /^https:\/\//.test(p.url || "")); }
    catch (e) { picks = []; }
    const affiliate = picks.some(p => p.affiliate);
    const packs = beers.filter(b => /\b(mixed|selection|variety|cube|gift|advent|tasting)\b/i.test(b.name) &&
        allOptions(b).some(x => (L.packLitres(x.label) || 0) >= 1))
        .sort((a, b) => L.priceValue(cheapest(a).price) - L.priceValue(cheapest(b).price));
    const bc = [["Home", "/"], ["Gifts", null]];
    const guides = [
        ["christmas-beer-gift-ideas", "Christmas beer gift ideas"],
        ["beer-glassware-guide", "Beer glassware guide: which glass for which beer"],
        ["best-beers-for-beginners", "Best beers for beginners"],
        ["alcohol-free-christmas-beers", "Alcohol-free Christmas beers"],
        ["craft-beer-guide", "Craft beer: the complete UK beginner's guide"]
    ].filter(([s]) => blogSlugs.has(s));
    const pickCards = picks.map(p => `                <div class="gift-card">
                    <div class="gift-emoji" aria-hidden="true">${esc(p.emoji || "🎁")}</div>
                    <h3>${esc(p.title)}</h3>
                    <p>${esc(p.description || "")}</p>
                    <a class="buy-btn" href="${esc(p.url)}" rel="sponsored nofollow noopener" target="_blank">View on ${esc(p.retailer || "the shop")}</a>
                </div>`).join("\n");
    const body = [
        crumbs(bc),
        `            <h1>Craft beer gifts for beer lovers</h1>`,
        `            <p><strong>Gifts for craft beer fans: our hand-picked glassware and accessories, plus the mixed packs on UK supermarket shelves right now, so you can give a selection of beers without paying specialist-shop prices.</strong> Beer gifts are for adults only: the person you're buying for must be 18 or over.</p>`,
        `            <p class="muted small">${affiliate ? "As an Amazon Associate we earn from qualifying purchases. " : ""}Some links on this page may be affiliate links: if you buy through them we may earn a small commission, at no extra cost to you. It never affects what we recommend; see <a href="/about">our standards</a>.</p>`,
        picks.length ? `            <h2>Our gift picks</h2>\n            <div class="gifts-grid">\n${pickCards}\n            </div>` : "",
        packs.length ? `            <h2>Mixed packs at the supermarket</h2>\n            <p>A mixed pack is an easy gift: several different beers from one brewery, often cheaper per can than buying singles. These are in stock now; tap one to compare prices at every shop.</p>\n            <ul class="gen-list">\n${packs.map(beerRow).join("\n")}\n            </ul>\n            ${checkedLine()}` : "",
        `            <h2>Choosing a beer gift</h2>`,
        `            <ul>`,
        `                <li><strong>Know their style:</strong> a hop lover will enjoy an IPA selection; a stout fan will appreciate the right glass. Our <a href="/find">Find Your Flavour</a> tool helps if you're not sure.</li>`,
        `                <li><strong>Go for variety:</strong> a mixed pack or four different single cans lets them try something new.</li>`,
        `                <li><strong>Check the price per litre:</strong> gift packs aren't always better value than singles; <a href="/beers/">every beer's page</a> shows the price per litre at each shop.</li>`,
        `                <li><strong>Don't forget alcohol-free:</strong> plenty of good alcohol-free craft beers make thoughtful gifts too.</li>`,
        `            </ul>`,
        guides.length ? `            <h2>Gift guides</h2>\n            <ul>\n${guides.map(([s, t]) => `                <li><a href="/blog/${s}">${esc(t)}</a></li>`).join("\n")}\n            </ul>` : "",
        `            <p>Looking for deals to stock up? See <a href="/deals/">this week's craft beer deals</a>.</p>`
    ].filter(Boolean).join("\n");
    return page({ url, title: "Craft beer gifts for beer lovers (UK)", description: "Craft beer gift ideas: hand-picked glassware and accessories plus the mixed beer packs in UK supermarkets now, with prices at Tesco, Sainsbury's, Asda and Morrisons.", body, jsonld: [crumbLd(bc)] });
}

// ---------- write everything ----------
function emptyDir(dir, keep = () => false) {
    if (!fs.existsSync(dir)) return;
    for (const e of fs.readdirSync(dir)) if (!keep(e)) fs.rmSync(path.join(dir, e), { recursive: true, force: true });
}
function write(rel, html) {
    const file = path.join(PUBLIC, rel, "index.html");
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, html);
}

const beersByHop = new Map();
for (const b of beers) for (const h of (b.hops || [])) { if (!beersByHop.has(h)) beersByHop.set(h, []); beersByHop.get(h).push(b); }
// One page per brewery slug: "Rooster's"/"Roosters" and "Wiper & True"/
// "Wiper and True" share a page, named after the spelling used most.
const byBrewery = new Map();
{
    const bySlug = new Map();
    for (const b of beers) {
        const k = brewerySlug(b.brewery || "Other");
        if (!bySlug.has(k)) bySlug.set(k, { names: {}, list: [] });
        const e = bySlug.get(k);
        e.names[b.brewery || "Other"] = (e.names[b.brewery || "Other"] || 0) + 1;
        e.list.push(b);
    }
    for (const e of bySlug.values()) {
        const name = Object.keys(e.names).sort((x, y) => (breweryLoc(y) ? 1 : 0) - (breweryLoc(x) ? 1 : 0) || e.names[y] - e.names[x])[0];
        byBrewery.set(name, e.list);
    }
}

// A beer that leaves the shops keeps a small "not in the shops right now" page
// (noindex) at its old address, so old links and search results still land
// somewhere useful instead of a 404. Its name is read back from the old page.
function previousBeerNames() {
    const dir = path.join(PUBLIC, "beer"), out = new Map();
    if (!fs.existsSync(dir)) return out;
    for (const slug of fs.readdirSync(dir)) {
        try {
            const html = fs.readFileSync(path.join(dir, slug, "index.html"), "utf8");
            const m = html.match(/<h1>([^<]*)<\/h1>/);
            if (m) out.set(slug, m[1].replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"'));
        } catch (e) { /* not a page */ }
    }
    return out;
}

function gonePage(slug, name) {
    const url = `/beer/${slug}/`;
    const bc = [["Home", "/"], ["All beers", "/beers/"], [name, null]];
    const q = encodeURIComponent(name.split(/\s+/).slice(0, 3).join(" "));
    const body = [
        crumbs(bc),
        `            <h1>${esc(name)}</h1>`,
        `            <p class="blog-meta" data-delisted="1">Not in the supermarkets right now</p>`,
        `            <p><strong>We can't find ${esc(name)} at Tesco, Sainsbury's, Asda or Morrisons at the moment.</strong> Supermarkets rotate their craft beer ranges, so it may come back; we check prices regularly and this page will fill in again if it does.</p>`,
        `            <p>In the meantime, <a href="/search?q=${q}">search for similar beers</a>, browse <a href="/beers/">every beer in the shops A to Z</a>, or see <a href="/deals/">this week's craft beer deals</a>.</p>`
    ].join("\n");
    return page({ url, title: `${nameNoAbv(name)}: not in the shops right now`.slice(0, 70), description: `${name} isn't on Tesco, Sainsbury's, Asda or Morrisons shelves at the moment. Browse the craft beers you can buy now and this week's deals.`, robots: "noindex, follow", body });
}

function buildPages() {
    const previous = previousBeerNames();
    for (const d of ["beer", "beers", "deals", "gifts"]) emptyDir(path.join(PUBLIC, d));
    emptyDir(path.join(PUBLIC, "hops"));
    emptyDir(path.join(PUBLIC, "brewery"));
    const urls = [];   // indexable pages, for the sitemap
    for (const b of beers) { write(`beer/${b.slug}`, beerPage(b)); if (L.beerIsIndexable(b)) urls.push([beerUrl(b), "weekly", "0.5"]); }
    const live = new Set(beers.map(b => b.slug));
    let gone = 0;
    for (const [slug, name] of previous) if (!live.has(slug) && /^[a-z0-9-]+$/.test(slug)) { write(`beer/${slug}`, gonePage(slug, name)); gone++; }
    for (const [h, list] of beersByHop) { write(`hops/${hopSlug(h)}`, hopPage(h, list)); urls.push([`/hops/${hopSlug(h)}/`, "weekly", "0.6"]); }
    for (const [n, list] of byBrewery) { write(`brewery/${brewerySlug(n)}`, breweryPage(n, list)); urls.push([`/brewery/${brewerySlug(n)}/`, "weekly", "0.5"]); }
    write("beers", azPage(byBrewery)); urls.push(["/beers/", "weekly", "0.7"]);
    write("deals", dealsPage()); urls.push(["/deals/", "daily", "0.8"]);
    write("gifts", giftsPage()); urls.push(["/gifts/", "weekly", "0.7"]);

    // Sitemap: replace the generated block.
    const file = path.join(PUBLIC, "sitemap.xml");
    let xml = fs.readFileSync(file, "utf8");
    xml = xml.replace(/^\s*<!-- BEER PAGES[\s\S]*?<!-- END BEER PAGES -->\n?/m, "")
        .replace(/^\s*<!-- GENERATED PAGES[\s\S]*?<!-- END GENERATED PAGES -->\n?/m, "");
    const date = (meta && meta.lastUpdated ? new Date(meta.lastUpdated) : new Date()).toISOString().slice(0, 10);
    const block = ["  <!-- GENERATED PAGES: scripts/buildPages.js (npm run pages), do not edit by hand -->",
        ...urls.map(([u, f, p]) => `  <url>\n    <loc>${SITE}${u}</loc>\n    <lastmod>${date}</lastmod>\n    <changefreq>${f}</changefreq>\n    <priority>${p}</priority>\n  </url>`),
        "  <!-- END GENERATED PAGES -->"].join("\n");
    xml = xml.replace("</urlset>", block + "\n</urlset>");
    fs.writeFileSync(file, xml);
    require("./staticRewrites").writeStaticRewrites();
    return { beers: beers.length, gone, hops: beersByHop.size, breweries: byBrewery.size, sitemap: urls.length };
}

module.exports = { buildPages };

if (require.main === module) {
    const r = buildPages();
    console.log(`Pages: ${r.beers} beers (+${r.gone} no longer in the shops), ${r.hops} hops, ${r.breweries} breweries, A to Z, deals. Sitemap lists ${r.sitemap} generated pages.`);
}
