// ---------------------------------------------------------------
// Shared scraper library.
//
// All supermarket scrapers are built from createScraper(config).
// This file owns the one shared browser, the caching, and the
// common logic for turning a search page into buy options.
// ---------------------------------------------------------------

const { chromium } = require("playwright");
const fs = require("fs");


// ---- One shared browser for every supermarket -----------------

let browser = null;
let context = null;


async function getContext() {

    if (browser && browser.isConnected()) {
        return context;
    }

    console.log("Starting scraper browser...");

    browser = await chromium.launch({
        // Tesco blocks headless browsers with an "Access Denied" page,
        // so run a VISIBLE browser by default (a window will open while
        // it works). Set HEADLESS=true to hide it - e.g. on a server -
        // but expect Tesco to block that.
        headless: process.env.HEADLESS === "true",
        executablePath: process.env.CHROMIUM_PATH || undefined,
        args: ["--disable-blink-features=AutomationControlled"]
    });

    context = await browser.newContext({ locale: "en-GB" });

    // Hide the main "I'm automated" signal that bot-blockers check.
    await context.addInitScript(() => {
        Object.defineProperty(navigator, "webdriver", { get: () => undefined });
    });

    // Skip heavy resources we don't need. We still read image URLs
    // from the HTML, so we never need the image bytes to download.
    await context.route("**/*", route => {
        const type = route.request().resourceType();
        if (type === "font" || type === "media" ||
            type === "stylesheet" || type === "image") {
            return route.abort();
        }
        route.continue();
    });

    return context;
}


// Launch the browser ahead of time so the first search is fast.
async function warmUp() {
    try {
        await getContext();
    } catch (error) {
        console.log("Browser warm-up skipped:", error.message);
    }
}


// ---- Caching --------------------------------------------------

const FOUND_CACHE_TIME = 24 * 60 * 60 * 1000;      // 24 hours
const NOT_FOUND_CACHE_TIME = 24 * 60 * 60 * 1000;  // 24 hours (a warm run lasts a day)
const ERROR_CACHE_TIME = 5 * 60 * 1000;            // 5 minutes (retry soon after a failure)


// Keep each cache file in memory and share that one object across all
// searches in this process. This makes concurrent searches safe: they
// all mutate the same object, so no save can wipe out another's result.
// (A fresh process reloads from disk, so warming still refreshes it.)
const memCaches = {};


function loadCache(file) {
    if (!(file in memCaches)) {
        try {
            memCaches[file] = JSON.parse(fs.readFileSync(file, "utf8"));
        } catch {
            memCaches[file] = {};
        }
    }
    return memCaches[file];
}


function saveCache(file, cache) {
    memCaches[file] = cache;
    fs.writeFileSync(file, JSON.stringify(cache, null, 2));
}


function cacheValid(entry) {

    if (!entry || !entry.result || !entry.time) {
        return false;
    }

    let expiry;

    if (entry.result.error) {
        // A real failure (timeout / blocked): retry again soon
        expiry = ERROR_CACHE_TIME;
    } else if (entry.result.available) {
        expiry = FOUND_CACHE_TIME;
    } else {
        // Searched fine, Tesco just doesn't stock it: cache for a day
        expiry = NOT_FOUND_CACHE_TIME;
    }

    return (Date.now() - entry.time) < expiry;
}


// ---- Text helpers ---------------------------------------------

// Generic beer words that don't identify a specific beer on their own.
const GENERIC_WORDS = new Set([
    "ale", "ipa", "lager", "session", "stout", "porter", "bitter",
    "pale", "hazy", "double", "extra", "beer", "beers", "can", "cans",
    "brewery", "brewing", "brew", "blonde", "golden", "amber", "red",
    "helles", "pils", "pilsner", "keller", "sour", "new", "england",
    "west", "coast", "the", "and", "india"
]);


// Split text into lowercase words of 3+ letters, punctuation stripped.
function words(text) {
    return String(text || "")
        .toLowerCase()
        .replace(/[^a-z0-9 ]/g, " ")
        .split(/\s+/)
        .filter(word => word.length > 2);
}


// Whole-word match, so "sonoma" doesn't hide inside another word and a
// short beer word can't match part of an unrelated product.
function hasWord(text, word) {
    return new RegExp(`\\b${word}\\b`).test(text);
}


// Beer style words that mark a product as an actual beer.
const BEER_STYLE_WORDS = [
    "ale", "ipa", "lager", "stout", "porter", "bitter", "pilsner",
    "pils", "sour", "cider", "saison", "gose", "weisse", "hefeweizen",
    "witbier", "tripel", "dubbel", "helles", "kolsch", "bock", "dunkel",
    "pale", "session", "wheat beer", "abv"
];


// Does this product actually look like a beer (and not a same-named
// card, book, toy, sideboard, dessert...)?
//   - If the brewery is named in the title, it's the beer.
//   - Otherwise (supermarket dropped the brewery) require BOTH a beer
//     style AND a liquid volume. A toy might list "50ml" of glitter but
//     has no beer style; a book/card has neither.
// Brewery "suffix" words the shops often drop ("Camden Town" -> "Camden",
// "Brooklyn Brewery" -> "Brooklyn"). Ignore them when checking a brewery is
// present, so a shortened shop name still matches.
const BREWERY_SUFFIX = new Set([
    "brewery", "brewing", "brew", "beer", "beers", "company", "co",
    "ltd", "town", "ales", "the", "and"
]);

function breweryTokens(brewery) {
    return words(brewery).filter(word => !BREWERY_SUFFIX.has(word));
}

function looksLikeDrink(text, brewery) {

    const core = breweryTokens(brewery);
    if (core.length && core.every(word => hasWord(text, word))) {
        return true;
    }

    // Whole-word match so "ale" doesn't match inside "kALEidoscope".
    const hasStyle = BEER_STYLE_WORDS.some(style => hasWord(text, style));
    const hasVolume = /\d\s?(ml|cl|litre|litres|pint|pints)\b/.test(text);

    return hasStyle && hasVolume;
}


// Does a product tile match the beer we're looking for?
//
// Two checks must BOTH pass:
//  1. The tile contains the beer's DISTINCTIVE words (name minus the
//     brewery and generic style words) — e.g. "Neck Oil", "Lost",
//     "Punk". Supermarkets often drop the brewery from the title, so we
//     don't require it; but requiring the distinctive words avoids
//     matching a different beer from the same brewery.
//  2. The product actually looks like a beer (looksLikeDrink), so a
//     "Sonoma" sideboard or a "Strawberry Sundae" dessert is rejected.
function matchesBeer(name, brewery, productText) {

    if (!productText) return false;

    const text = productText.toLowerCase();

    const nameWords = words(name);
    const breweryWords = new Set(words(brewery));

    // Distinctive product words: not the brewery, not a generic style word
    const productWords = nameWords.filter(
        word => !breweryWords.has(word) && !GENERIC_WORDS.has(word)
    );

    let wordsMatch;

    if (productWords.length > 0) {
        // Every distinctive word must be present
        wordsMatch = productWords.every(word => hasWord(text, word));
    } else {
        // Name is only brewery + generic words (e.g. "Cloudwater Pale
        // Ale"). Then we DO need the brewery, plus the style words.
        const styleWords = nameWords.filter(word => !breweryWords.has(word));
        const core = breweryTokens(brewery);
        const breweryPresent = core.length > 0 && core.every(word => hasWord(text, word));
        wordsMatch = breweryPresent && styleWords.every(word => hasWord(text, word));
    }

    return wordsMatch && looksLikeDrink(text, brewery);
}


// Backwards-compatible helper (brewery unknown): treat the whole name
// as the beer identity.
function matchesSearch(searchTerm, name) {
    return matchesBeer(searchTerm, "", name);
}


// Pull just the SELLING price out of a messy product tile.
//
// Two traps to avoid:
//   • unit rates like "£7.61/litre" or "(£4.17/litre)" — never the price;
//   • Morrisons lists the real price after the word "Price", e.g.
//     "...(£7.61/litre) | Price | £3.35 | Add" — so the first £ on the tile
//     is the per-litre rate, not what you pay.
// So: prefer an explicit "Price £X" label; otherwise strip per-unit rates
// AND multibuy offer amounts ("Any 2 for £10"), then take the first
// remaining £. "£5.50 Clubcard Price" -> "£5.50".
function extractPrice(text) {
    if (!text) return null;
    const s = String(text);

    // 1. Morrisons-style explicit price label ("Price" then the amount).
    const labelled = s.match(/\bPrice\b\s*£\s?(\d+(?:\.\d{1,2})?)/i);
    if (labelled) return "£" + labelled[1];

    // 2. Remove things that AREN'T the single price, then take the first £:
    //    - per-unit rates ("£7.61/litre", "£4.17 per litre");
    //    - multibuy offers ("Any 2 for £10", "Buy 2 for £10") — Tesco lists
    //      these before the real per-item price.
    const cleaned = s
        .replace(
            /£\s?\d+(?:\.\d{1,2})?\s*(?:\/|per\b)\s*(?:litre|liter|l\b|100\s?ml|100g|cl|ml|kg|g\b|each)/gi,
            " "
        )
        .replace(/\bfor\s*£\s?\d+(?:\.\d{1,2})?/gi, " ");

    const match = cleaned.match(/£\s?\d+(?:\.\d{1,2})?/);
    return match ? match[0].replace(/\s/g, "") : null;
}


// Numeric value of a "£X.XX" string (0 if missing/unparseable).
function priceValue(price) {
    if (!price) return 0;
    const n = Number(String(price).replace(/[£,\s]/g, ""));
    return Number.isFinite(n) ? n : 0;
}


// Work out the pack size from a product name.
// "Neck Oil 4 x 330ml" -> "4 × 330ml"
function detectPackLabel(text) {

    if (!text) return "Pack";

    const t = text.toLowerCase();

    const multi = t.match(/(\d+)\s*[x×]\s*(\d+)\s*ml/);
    if (multi) {
        const count = Number(multi[1]);
        const vol = multi[2];
        if (count === 1) return `Single (${vol}ml)`;
        return `${count} × ${vol}ml`;
    }

    // Reversed orderings some shops use (e.g. Sainsbury's): the count comes
    // after an "x" then the volume ("x4 330ml"), or after the volume
    // ("330ml x 4"). Only reached when the "4 x 330ml" form above didn't match,
    // so Tesco/Morrisons are unaffected. Volume constrained to 3–4 digits.
    let rev = t.match(/\b[x×]\s*(\d+)\b.*?(\d{3,4})\s*ml/);
    if (rev && Number(rev[1]) > 1) return `${Number(rev[1])} × ${rev[2]}ml`;
    rev = t.match(/(\d{3,4})\s*ml\s*[x×]\s*(\d+)\b/);
    if (rev && Number(rev[2]) > 1) return `${Number(rev[2])} × ${rev[1]}ml`;

    if (/\b(case|crate)\b/.test(t)) return "Case";

    const pack = t.match(/(\d+)\s*-?\s*pack/);
    if (pack) return `${pack[1]} pack`;

    const single = t.match(/(\d+)\s*ml/);
    if (single) return `Single (${single[1]}ml)`;

    return "Pack";
}


// Does this product tile actually look like a beer? Sainsbury's (and, via a
// stray nav link, Morrisons) sometimes surface non-beers on a "craft beer"
// search — nappies, cod loin, a "skip to content" link. A real beer tile
// always carries a drink volume (ml/cl/litre/pint) OR a beer style word, and
// never the obvious household/nav phrases below. Anything failing this is
// dropped before it reaches the catalogue.
// Drop Tesco "Marketplace" third-party listings (gift hampers, advent
// calendars, even whiskey) whose tiles carry the "Sold by Marketplace seller"
// line and a useless "Marketplace." title; and groceries that sneak onto a
// beer search, milk is sold in "pints" so it trips the volume check below.
// The milk pattern deliberately spares "milk stout" and "milkshake" beers.
// innocent fruit smoothies ("innocent 750ml ... Creamy Smoothie") also turn
// up on a Sainsbury's beer search; the 750ml passes the volume check.
// Soft drinks (J2O, Fever-Tree mixers, Supermalt...) pass it too; the same
// list is SOFT_DRINK in public/beerlogic.js, which hides any that get through.
const NON_BEER = /(drynites|dry nites|incontinence|bed[\s-]?mat|bed[\s-]?wetting|huggies|nappy|nappies|baby wipes|skip to content|pepsi|coca.cola|fentimans|dandelion\s*&?\s*burdock|lemonade|schweppes|sold by marketplace seller|\bmilk\b(?!\s*(?:stout|shake))|semi[\s-]?skimmed|skimmed milk|whole milk|\binnocent\s+\d+\s*ml\b|creamy smoothie|j2o|fever[\s-]?tree|supermalt|malt drink|flavoured drink|still drink|fruit blend|appletiser|belvoir|bottlegreen|old jamaica|irn[\s-]?bru|ribena|lucozade|red bull|monster energy|san pellegrino|tango\b)/i;

function looksLikeBeer(text) {
    if (!text) return false;
    if (NON_BEER.test(text)) return false;
    const hasVolume = /\d\s?(ml|cl|l|litre|litres|pint|pints)\b/i.test(text);
    const hasStyle  = /\b(ipa|neipa|dipa|apa|xpa|lager|pilsner|pils|stout|porter|bitter|saison|gose|ale|pale|beer|cider)\b/i.test(text);
    return hasVolume || hasStyle;
}


// Order options: singles first, then packs, then cases.
function packRank(label) {
    if (/single/i.test(label)) return 0;
    if (/case/i.test(label)) return 2;
    return 1;
}


// Click through a cookie-consent banner if one is shown. Best-effort:
// tries a few common "accept" buttons and quietly gives up if none exist.
async function dismissCookieBanner(page) {

    const selectors = [
        "#onetrust-accept-btn-handler",              // OneTrust (Tesco et al.)
        "button#accept-all-cookies",
        "button[aria-label*='accept' i]",
        "button:has-text('Accept all cookies')",
        "button:has-text('Accept all')",
        "button:has-text('I accept')"
    ];

    for (const selector of selectors) {
        try {
            const button = page.locator(selector).first();
            await button.click({ timeout: 2000 });
            // Give the page a moment to re-render after accepting
            await page.waitForTimeout(500);
            return;
        } catch {
            // this selector wasn't present; try the next
        }
    }
}


// Pull the real product NAME out of a tile's text.
//
// The first line of a tile is often a badge ("New", "Sponsored", "Vegan")
// or an ad disclaimer, not the beer's name — e.g. Morrisons tiles read
// "New\nBeavertown Rumble DIPA 440ml\n(0)\nRating,...". Taking line 0 blindly
// gave dozens of beers the name "New". So skip those noise lines and return
// the first line that actually looks like a product name.
const NAME_NOISE_EXACT = /^(new|sponsored|vegan|best ?seller|bestseller|more like this|reduced|new lower price|add|price|new in|add to favourites?|nectar price)$/i;
const NAME_NOISE_START = /^(these are ads|rating,|offer name:|buy \d|any \d|save \d|ordinarily |£\d|now £|was £)/i;

function productName(text) {
    if (!text) return "";
    const lines = String(text).split("\n").map(s => s.trim()).filter(Boolean);
    for (const line of lines) {
        if (line.length < 3) continue;
        if (NAME_NOISE_EXACT.test(line)) continue;      // a badge on its own line
        if (NAME_NOISE_START.test(line)) continue;      // ratings / offers / prices
        if (/^\(\d+\)$/.test(line)) continue;            // "(0)" review count
        if (/^\d+\s*(ml|cl|l|litre|litres|pint|pints)\b/i.test(line)) continue; // pure volume
        return line;
    }
    return lines[0] || "";
}


// Make a link/image URL absolute against a base site.
function absolute(baseUrl, url) {
    if (!url) return null;
    if (url.startsWith("http")) return url;
    if (url.startsWith("//")) return "https:" + url;
    if (url.startsWith("/")) return baseUrl + url;
    return url;
}


// ---- The scraper factory --------------------------------------
//
// config = {
//   name:            "Tesco"            (shown to users)
//   cacheFile:       absolute path to this store's cache json
//   baseUrl:         "https://www.tesco.com"
//   searchUrl:       (term) => full search URL
//   productSelector: CSS selector that matches product links
//   imageHint:       substring that marks a real product image URL
// }
//
// NOTE: for stores other than Tesco the selectors/URLs below are
// best-effort and will likely need adjusting against the live site.

function createScraper(config) {

    async function search(searchTerm, brewery = "", force = false) {

        const cache = loadCache(config.cacheFile);

        // Use the cache unless we're forcing a fresh scrape (warm run)
        // or in debug mode.
        if (!force && !process.env.DEBUG && cacheValid(cache[searchTerm])) {
            return cache[searchTerm].result;
        }

        console.log(`Searching ${config.name} for`, searchTerm);

        const ctx = await getContext();
        const page = await ctx.newPage();

        let result = {
            supermarket: config.name,
            name: null,
            price: null,
            image: null,
            link: null,
            available: false,
            options: [],
            error: false
        };

        let failed = false;

        try {

            await page.goto(config.searchUrl(searchTerm), {
                waitUntil: "domcontentloaded",
                timeout: 20000
            });

            // Dismiss a cookie-consent banner if one appears, otherwise
            // the product grid may never render. Covers Tesco's OneTrust
            // banner and common "Accept all cookies" buttons. Best-effort.
            await dismissCookieBanner(page);

            // Give products a chance to appear. If none show up, that
            // usually just means Tesco doesn't stock this beer (zero
            // results) - NOT an error - so we don't fail here; we let
            // the empty result fall through as a genuine "not found".
            await page
                .locator(config.productSelector)
                .first()
                .waitFor({ timeout: 12000 })
                .catch(() => {});

            // Grab several product tiles off the search page
            const tiles = await page.evaluate(({ selector, imageHint }) => {

                const anchors = Array.from(
                    document.querySelectorAll(selector)
                );

                const seen = new Set();
                const out = [];

                for (const a of anchors) {

                    const href = a.getAttribute("href");
                    if (!href || seen.has(href)) continue;
                    seen.add(href);

                    // Start from a sensible tile container...
                    let tile =
                        a.closest("li, article, [class*='tile'], [class*='product']")
                        || a.parentElement;

                    // ...but climb up to the smallest ancestor that actually
                    // shows a price, so we capture the name AND the £ price
                    // together (Tesco keeps them in separate sub-elements).
                    let node = a.parentElement;
                    for (let i = 0; i < 8 && node; i++) {
                        if ((node.innerText || "").includes("£")) {
                            tile = node;
                            break;
                        }
                        node = node.parentElement;
                    }

                    const text = (tile.innerText || "").trim();

                    let image = null;
                    const img = tile.querySelector("img");
                    if (img) {
                        const candidates = [
                            img.getAttribute("src"),
                            img.src,
                            img.currentSrc,
                            img.getAttribute("data-src")
                        ].filter(Boolean);

                        image = (imageHint
                            ? candidates.find(s => s.includes(imageHint))
                            : null) || candidates[0] || null;
                    }

                    out.push({ text, href, image });
                    // Scan a good chunk of the results so every pack size
                    // (single / 4-pack / case) is captured even when
                    // unrelated products are mixed in.
                    if (out.length >= 24) break;
                }

                return out;
            }, { selector: config.productSelector, imageHint: config.imageHint });


            // Keep only tiles that match the beer we searched for
            const matching = tiles.filter(tile =>
                matchesBeer(searchTerm, brewery, tile.text)
            );

            // Debug: show every product on the page and whether it matched,
            // and save a screenshot so you can SEE what the scraper sees.
            if (process.env.DEBUG) {
                console.log(`\n[debug] ${config.name} "${searchTerm}" — ${tiles.length} products on page:`);
                if (tiles.length === 0) {
                    console.log("   (none — page had no product links: not stocked, blocked, or slow to load)");
                }
                tiles.forEach(tile => {
                    const firstLine = (tile.text || "").split("\n")[0].slice(0, 55);
                    if (matchesBeer(searchTerm, brewery, tile.text)) {
                        const label = detectPackLabel(tile.text);
                        const price = extractPrice(tile.text) || "NO PRICE FOUND";
                        console.log(`   MATCH | ${label} @ ${price} | ${firstLine}`);
                    } else {
                        console.log(`     --  | ${firstLine}`);
                    }
                });
                await page.screenshot({ path: "debug-page.png", fullPage: true }).catch(() => {});
                console.log("   (saved a screenshot of the page to debug-page.png)\n");
            }

            // One buy option per pack size
            const options = [];
            const usedLabels = new Set();

            for (const tile of matching) {

                const price = extractPrice(tile.text);

                // Skip anything without a real positive price. Tesco never
                // sells for £0.00, so a missing/zero price means the "match"
                // is junk (e.g. a cookie-consent page artifact).
                if (priceValue(price) <= 0) continue;

                const label = detectPackLabel(tile.text);
                if (usedLabels.has(label)) continue;
                usedLabels.add(label);

                options.push({
                    label,
                    price,
                    image: absolute(config.baseUrl, tile.image),
                    link: absolute(config.baseUrl, tile.href),
                    name: tile.text.split("\n")[0] || tile.text
                });
            }

            if (options.length > 0) {

                options.sort((a, b) =>
                    packRank(a.label) - packRank(b.label)
                );

                result.options = options;
                result.available = true;

                const first = options[0];
                result.name = first.name;
                result.price = first.price;
                result.image = first.image;
                result.link = first.link;
            }

        } catch (error) {
            failed = true;
            console.log(`${config.name} failed:`, searchTerm, error.message);
        }

        await page.close().catch(() => {});

        if (failed) {
            result.name = null;
            result.error = true;
        }

        cache[searchTerm] = { time: Date.now(), result };
        saveCache(config.cacheFile, cache);

        return result;
    }

    // enabled defaults to true; a store can set enabled:false to be skipped
    return {
        name: config.name,
        search,
        enabled: config.enabled !== false
    };
}


// Scrape every product tile from a supermarket search results URL.
// Returns raw tiles: { text, href, image }.
//   opts.productSelector : CSS selector for product links (default Tesco's)
//   opts.imageHint       : substring that marks a real product image
//   opts.screenshotPath  : save a picture of the page (to diagnose crawls)
async function scrapeSearchPage(url, opts = {}) {

    const productSelector = opts.productSelector || "a[href*='/products/']";
    const imageHint = opts.imageHint || "";
    const screenshotPath = opts.screenshotPath;

    const ctx = await getContext();
    const page = await ctx.newPage();

    let tiles = [];

    try {

        await page.goto(url, {
            waitUntil: "domcontentloaded",
            timeout: 20000
        });

        await dismissCookieBanner(page);

        await page
            .locator(productSelector)
            .first()
            .waitFor({ timeout: 12000 })
            .catch(() => {});

        // Some shops (SPAs like Morrisons) lazy-load the main product grid
        // after the initial paint. Wait for the network to settle, scroll
        // to trigger lazy loading, then settle again before scraping.
        if (opts.scroll) {
            await page.waitForLoadState("networkidle", { timeout: 8000 }).catch(() => {});
            await page.evaluate(async () => {
                for (let i = 0; i < 10; i++) {
                    window.scrollTo(0, document.body.scrollHeight);
                    await new Promise(r => setTimeout(r, 800));
                }
                window.scrollTo(0, 0);
            }).catch(() => {});
            await page.waitForLoadState("networkidle", { timeout: 8000 }).catch(() => {});
            await page.waitForTimeout(1500);
        }

        if (screenshotPath) {
            await page.screenshot({ path: screenshotPath, fullPage: true }).catch(() => {});
        }

        tiles = await page.evaluate(({ selector, hint }) => {

            const anchors = Array.from(
                document.querySelectorAll(selector)
            );

            const seen = new Set();
            const out = [];

            for (const a of anchors) {

                const href = a.getAttribute("href");
                if (!href || seen.has(href)) continue;
                seen.add(href);

                let tile =
                    a.closest("li, article, [class*='tile'], [class*='product']")
                    || a.parentElement;

                let node = a.parentElement;
                for (let i = 0; i < 8 && node; i++) {
                    if ((node.innerText || "").includes("£")) {
                        tile = node;
                        break;
                    }
                    node = node.parentElement;
                }

                const text = (tile.innerText || "").trim();

                let image = null;
                const img = tile.querySelector("img");
                if (img) {
                    const candidates = [
                        img.getAttribute("src"),
                        img.src,
                        img.currentSrc,
                        img.getAttribute("data-src")
                    ].filter(Boolean);
                    image = (hint
                        ? candidates.find(s => s.includes(hint))
                        : null) || candidates[0] || null;
                }

                out.push({ text, href, image });
            }

            return out;
        }, { selector: productSelector, hint: imageHint });

    } catch (error) {
        console.log("Page failed:", url, error.message);
    }

    await page.close().catch(() => {});

    return tiles;
}


module.exports = {
    createScraper,
    warmUp,
    getContext,
    scrapeSearchPage,
    // exported for reuse / testing
    extractPrice,
    priceValue,
    detectPackLabel,
    packRank,
    absolute,
    productName,
    looksLikeBeer,
    matchesSearch,
    matchesBeer
};
