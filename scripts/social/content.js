// Picks and words each day's social post from the site's live data, so
// every price, hop and flavour matches what the website shows. Nothing here
// is invented: if the data for a post type isn't there, that type returns
// null and the planner falls back to another.
const fs = require("fs");
const path = require("path");
const site = require("../lib/site");

const SITE = "https://mybeerfinder.co.uk";
const L = site.loadBeerLogic();
const beers = site.buildBeers({ logic: L });
const hopData = site.readJson(path.join(site.DATA, "hops.json"));
const meta = (() => { try { return site.readJson(path.join(site.DATA, "meta.json")); } catch (e) { return {}; } })();
const campaign = (() => { try { return site.readJson(path.join(site.DATA, "campaign.json")); } catch (e) { return null; } })();

const checked = meta.lastUpdated ? new Date(meta.lastUpdated) : null;
const checkedText = checked ? checked.toLocaleDateString("en-GB", { day: "numeric", month: "short" }) : "";
const dataAgeDays = checked ? (Date.now() - checked) / 864e5 : Infinity;

const uniq = a => [...new Set(a)];
const listWords = a => a.length <= 1 ? a.join("") : a.slice(0, -1).join(", ") + " and " + a[a.length - 1];
const nameNoAbv = n => String(n).replace(/\s*\(\s*abv[^)]*\)/ig, "").replace(/\s*\d+(?:\.\d+)?\s*%/g, "").replace(/\s{2,}/g, " ").trim();
const abvText = b => (typeof b.abv === "number" ? (b.abv === 0 ? "0.0" : String(b.abv)) + "%" : "");
const slugify = s => String(s || "").toLowerCase().replace(/&/g, " and ").replace(/['’.]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
const allOptions = b => b.offers.flatMap(o => (o.options || []).map(x => ({ ...x, supermarket: o.supermarket })));
const cheapest = b => allOptions(b).reduce((best, x) => (!best || L.priceValue(x.price) < L.priceValue(best.price)) ? x : best, null);
const isAF = b => L.looksAlcoholFree(b.name) || (typeof b.abv === "number" && b.abv <= 0.5);
const sentence = s => s ? s[0].toUpperCase() + s.slice(1) : s;
const hashtag = s => "#" + String(s).replace(/[^A-Za-z0-9]/g, "");
const priceNote = () => checkedText ? ` (price checked ${checkedText})` : "";
const BASE_TAGS = ["#craftbeer", "#ukcraftbeer", "#beer"];

function tasteTags(b) {
    const seen = new Set(), out = [];
    const add = f => { const k = String(f).toLowerCase(); if (!seen.has(k)) { seen.add(k); out.push(f); } };
    (b.flavours || []).forEach(add);
    (b.hops || []).forEach(h => ((hopData[h] || {}).flavours || []).forEach(add));
    return out;
}

// Deterministic "random" pick, so a re-run on the same day picks the same.
function pickBy(list, seed) {
    if (!list.length) return null;
    let h = 0;
    for (const c of seed) h = (h * 31 + c.charCodeAt(0)) >>> 0;
    return list[h % list.length];
}

const recentlyPosted = (history, type, days) => new Set(history
    .filter(p => p.type === type && (Date.now() - new Date(p.date)) / 864e5 < days)
    .map(p => p.key));

// ---------------- post types ----------------

function deals({ history, date }) {
    if (dataAgeDays > 9) return null; // don't call stale prices "this week's"
    const cuts = [];
    for (const b of beers) for (const o of b.offers) for (const x of (o.options || [])) {
        if (x.promo && L.isPriceCut(x.promo, x.price)) {
            const now = L.priceValue(x.price), was = L.priceValue(x.promo.was);
            cuts.push({ b, shop: o.supermarket, x, pct: Math.round((1 - now / was) * 100) });
        }
    }
    cuts.sort((a, b) => b.pct - a.pct);
    const top = [], seen = new Set();
    for (const c of cuts) { if (seen.has(c.b.slug)) continue; seen.add(c.b.slug); top.push(c); if (top.length === 3) break; }
    if (top.length < 2) return null;
    const line = c => `${nameNoAbv(c.b.name)}: ${c.x.price} at ${c.shop}, was ${c.x.promo.was}${/clubcard/i.test(c.x.promo.label) ? " (Clubcard)" : /nectar/i.test(c.x.promo.label) ? " (Nectar)" : ""}`;
    const body = `${top.length} of the biggest craft beer price cuts at the supermarkets right now:\n\n${top.map(c => "🍺 " + line(c)).join("\n")}\n\nThere are ${cuts.length} price cuts in total, plus loads of multibuys. Prices checked ${checkedText}; offers change often, so check the shop before you buy.`;
    return {
        type: "deals", key: date,
        image: { kicker: "This week's price cuts", title: "Craft beer deals", lines: top.map(c => `${nameNoAbv(c.b.name)}: ${c.x.price} at ${c.shop} (was ${c.x.promo.was})`) },
        slides: [
            { kicker: "Craft beer deals", title: `${cuts.length} price cuts this week`, lines: ["The biggest ones, from our latest price check"] },
            ...top.map(c => ({ kicker: `${c.pct}% off at ${c.shop}`, title: nameNoAbv(c.b.name), lines: [`Now ${c.x.price}`, `Was ${c.x.promo.was}`, /clubcard/i.test(c.x.promo.label) ? "Clubcard price" : /nectar/i.test(c.x.promo.label) ? "Nectar price" : ""] })),
            { kicker: "Every deal in one place", title: "mybeerfinder.co.uk/deals", lines: [`Prices checked ${checkedText}`] }
        ],
        facebook: `💸 Craft beer price cuts this week\n\n${body}\n\nEvery deal: ${SITE}/deals/`,
        instagram: `💸 Craft beer price cuts this week\n\n${body}\n\nEvery deal is on our deals page, link in bio.\n\n${[...BASE_TAGS, "#beerdeals", "#tesco", "#sainsburys", "#asda", "#morrisons"].join(" ")}`
    };
}

function beer({ history, date }) {
    const recent = recentlyPosted(history, "beer", 90);
    let pool = beers.filter(b => (b.hops || []).length && L.beerIsIndexable(b) && cheapest(b) && !recent.has(b.slug));
    // In a live seasonal campaign, favour its beers.
    if (campaign && L.campaignIsLive && L.campaignIsLive(campaign)) {
        const inCampaign = new Set(site.campaignBeers(campaign, { logic: L, beers }).map(b => b.slug));
        const seasonal = pool.filter(b => inCampaign.has(b.slug));
        if (seasonal.length && !date.endsWith("1")) pool = seasonal;
    }
    const b = pickBy(pool, date + "beer");
    if (!b) return null;
    const c = cheapest(b);
    const tastes = tasteTags(b).slice(0, 4).map(t => t.toLowerCase());
    const shops = uniq(b.offers.map(o => o.supermarket));
    const style = [b.style, abvText(b)].filter(Boolean).join(", ");
    const name = nameNoAbv(b.name);
    const text = [
        `${name} from ${b.brewery}${style ? ` (${style})` : ""}.`,
        `🌿 Hops: ${listWords(b.hops)}`,
        tastes.length ? `👅 Expect: ${listWords(tastes)}` : "",
        `🛒 From ${c.price} at ${c.supermarket}${priceNote()}${shops.length > 1 ? `. Also at ${listWords(shops.filter(s => s !== c.supermarket))}` : ""}.`
    ].filter(Boolean).join("\n");
    return {
        type: "beer", key: b.slug,
        image: { kicker: "Beer of the day", title: name, lines: [style, `Hops: ${listWords(b.hops)}`, tastes.length ? `Tastes: ${listWords(tastes)}` : "", `From ${c.price} at ${c.supermarket}`] },
        slides: [
            { kicker: "Beer of the day", title: name, lines: [b.brewery, style] },
            { kicker: "What's in it?", title: `Hops: ${listWords(b.hops)}`, lines: b.hops.slice(0, 3).map(h => hopData[h] && hopData[h].flavours ? `${h}: ${hopData[h].flavours.slice(0, 3).join(", ").toLowerCase()}` : "") },
            tastes.length ? { kicker: "What does it taste like?", title: sentence(listWords(tastes)), lines: [] } : null,
            { kicker: "Where's it cheapest?", title: `${c.price} at ${c.supermarket}`, lines: [shops.length > 1 ? `Also at ${listWords(shops.filter(s => s !== c.supermarket))}` : "", checkedText ? `Price checked ${checkedText}` : ""] },
            { kicker: "Compare every shop", title: "mybeerfinder.co.uk", lines: ["Hops, flavours and prices for every craft beer in the supermarkets"] }
        ].filter(Boolean),
        facebook: `🍺 Beer of the day\n\n${text}\n\nFull details and every shop's price: ${SITE}/beer/${b.slug}/`,
        instagram: `🍺 Beer of the day\n\n${text}\n\nCompare every shop's price on MyBeerFinder, link in bio.\n\n${[...BASE_TAGS, hashtag(b.brewery), ...b.hops.slice(0, 2).map(h => hashtag(h + "hops"))].join(" ").toLowerCase()}`
    };
}

function hop({ history, date }) {
    const recent = recentlyPosted(history, "hop", 120);
    const byHop = new Map();
    for (const b of beers) for (const h of (b.hops || [])) {
        if (!byHop.has(h)) byHop.set(h, []);
        byHop.get(h).push(b);
    }
    const pool = [...byHop.entries()]
        .filter(([h, list]) => list.length >= 2 && hopData[h] && hopData[h].notes && (hopData[h].flavours || []).length && !recent.has(h))
        .map(([h]) => h).sort();
    const h = pickBy(pool, date + "hop");
    if (!h) return null;
    const info = hopData[h];
    const list = byHop.get(h).filter(b => cheapest(b));
    const sample = [];
    const seenBrew = new Set();
    for (const b of list.sort((a, b2) => L.priceValue(cheapest(a).price) - L.priceValue(cheapest(b2).price))) {
        if (seenBrew.has(b.brewery)) continue; seenBrew.add(b.brewery); sample.push(b); if (sample.length === 3) break;
    }
    const flav = info.flavours.slice(0, 4).map(f => f.toLowerCase());
    const text = `${info.notes}\n\n👅 Think: ${listWords(flav)}\n\n🛒 Try it in:\n${sample.map(b => `• ${nameNoAbv(b.name)}, from ${cheapest(b).price} at ${cheapest(b).supermarket}`).join("\n")}${checkedText ? `\n(prices checked ${checkedText})` : ""}`;
    return {
        type: "hop", key: h,
        image: { kicker: "Hop spotlight", title: `${h} hops`, lines: [`Tastes of ${listWords(flav)}`, `In ${list.length} supermarket beer${list.length === 1 ? "" : "s"}`, ...sample.slice(0, 2).map(b => nameNoAbv(b.name))] },
        slides: [
            { kicker: "Hop spotlight", title: `What do ${h} hops taste like?`, lines: [] },
            { kicker: h, title: sentence(listWords(info.flavours.slice(0, 4).map(f => f.toLowerCase()))), lines: [info.notes.length < 120 ? info.notes : ""] },
            { kicker: "Try it in", title: `${list.length} supermarket beer${list.length === 1 ? "" : "s"}`, lines: sample.map(b => nameNoAbv(b.name)) },
            { kicker: "Every hop, decoded", title: "mybeerfinder.co.uk", lines: ["Find beers by the hops and flavours you like"] }
        ],
        facebook: `🌿 Hop spotlight: ${h}\n\n${text}\n\nEvery ${h} beer in the supermarkets: ${SITE}/hops/${slugify(h)}/`,
        instagram: `🌿 Hop spotlight: ${h}\n\n${text}\n\nEvery ${h} beer is on MyBeerFinder, link in bio.\n\n${[...BASE_TAGS, "#hops", hashtag(h + "hops").toLowerCase(), "#homebrew"].join(" ")}`
    };
}

function blog({ history }) {
    const shared = new Set(history.filter(p => p.type === "blog").map(p => p.key));
    const order = (fs.readFileSync(path.join(site.PUBLIC, "blog", "index.html"), "utf8").match(/href="\/blog\/[a-z0-9-]+"/g) || [])
        .map(m => m.slice(12, -1));
    const slug = uniq(order).find(s => !shared.has(s) && fs.existsSync(path.join(site.PUBLIC, "blog", s, "index.html")));
    if (!slug) return null;
    const html = fs.readFileSync(path.join(site.PUBLIC, "blog", slug, "index.html"), "utf8");
    const h1 = ((html.match(/<h1[^>]*>([\s\S]*?)<\/h1>/) || [])[1] || "").replace(/<[^>]+>/g, "").replace(/&amp;/g, "&").replace(/&#39;|&rsquo;/g, "'").trim();
    const desc = ((html.match(/<meta name="description" content="([^"]*)"/) || [])[1] || "").replace(/&amp;/g, "&").replace(/&#39;/g, "'");
    if (!h1 || !desc) return null;
    return {
        type: "blog", key: slug,
        image: { kicker: "On the blog", title: h1, lines: [] },
        slides: [
            { kicker: "On the blog", title: h1, lines: [] },
            { kicker: "In this guide", title: desc.length > 110 ? desc.slice(0, desc.lastIndexOf(" ", 105)) + "…" : desc, lines: [] },
            { kicker: "Read it free", title: "mybeerfinder.co.uk/blog", lines: [] }
        ],
        facebook: `📖 ${h1}\n\n${desc}\n\nRead it here: ${SITE}/blog/${slug}`,
        instagram: `📖 ${h1}\n\n${desc}\n\nRead the full guide on our blog, link in bio.\n\n${BASE_TAGS.join(" ")} #beerguide #beerlover`
    };
}

const TYPES = { deals, beer, hop, blog };

// What to post each weekday (0 = Sunday): [type, format]. Reels go out three
// times a week; if a type has nothing to say today, the fallbacks are tried.
const PLAN = {
    0: ["hop", "image"],
    1: ["deals", "image"],
    2: ["beer", "reel"],
    3: ["blog", "image"],
    4: ["hop", "reel"],
    5: ["deals", "reel"],
    6: ["beer", "image"]
};
const FALLBACK = ["beer", "hop", "blog"];

function planPost({ date, history, type, format }) {
    const day = new Date(date + "T12:00:00Z").getUTCDay();
    const [planned, plannedFormat] = PLAN[day];
    const order = uniq([type || planned, ...FALLBACK]);
    for (const t of order) {
        const post = TYPES[t]({ history, date });
        if (post) return { ...post, format: format || plannedFormat, date };
    }
    return null;
}

module.exports = { planPost, TYPES, PLAN };
