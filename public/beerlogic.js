// ---------------------------------------------------------------
// Beer logic (runs in the browser).
//
// The live site is static: it loads two files, data/beers.json (our
// hop database) and data/tesco-catalog.json (the crawled Tesco beers),
// and does all the matching / grouping here, so no server is needed.
// ---------------------------------------------------------------


// ---- Text helpers ---------------------------------------------

const GENERIC_WORDS = new Set([
    "ale", "ipa", "lager", "session", "stout", "porter", "bitter",
    "pale", "hazy", "double", "extra", "beer", "beers", "can", "cans",
    "brewery", "brewing", "brew", "blonde", "golden", "amber", "red",
    "helles", "pils", "pilsner", "keller", "sour", "new", "england",
    "west", "coast", "the", "and", "india", "abv",
    // Always-noise words: units, brewery-suffix and marketing words that are
    // never a distinctive beer name. Without these, an entry like "Leffe Blonde
    // 0% Alcohol Free Beer" would key on "alcohol free" and match every AF beer,
    // or "Harbour Brewing Company …" would key on "brewing company".
    "vol", "alcohol", "free", "original", "brewing", "company",
    "proper", "premium", "unfiltered",
    // Style/marketing words shared by beers from many different breweries.
    // Left un-generic, a curated entry like "Cloudwater DIPA" or "Shipyard
    // American Pale Ale" reduces to just "dipa"/"american", so ANY other
    // brewery's beer containing that one word (e.g. "Seven Bro7hers ... Krush
    // Dipa", "Williams Bros. ... American Pale Ale") wrongly inherits
    // Cloudwater's/Shipyard's brewery and hops. Generic-ing these forces a
    // real brewery-name match instead (see matchesBeer's productWords===0
    // branch), so only that brewery's own beers can still match.
    "american", "apa", "dipa", "best", "citra", "gold",
    // Same problem, different words: each is the sole leftover word for one
    // curated entry, and each also turns up in an unrelated brewery's real
    // product name, so it was wrongly inheriting that curated entry's
    // brewery + hops (Verdant Pulp -> Brooklyn's "Pulp Art", Camden Easy IPA
    // -> Northern Monk's "Easy Juice", BrewDog Triple Hazy -> Vault City's
    // "Triple Fruited Mango", Leffe Blonde Abbey Beer -> Northern Monk's
    // "Bobbi Abbey", Kirkstall Mango IPA -> that same Vault City beer again
    // once "triple" stopped being the culprit, Seven Brothers Juicy IPA is
    // the same risk class even though no live mismatch was found for it).
    "pulp", "easy", "triple", "abbey", "mango", "juicy"
]);

const BEER_STYLE_WORDS = [
    "ale", "ipa", "lager", "stout", "porter", "bitter", "pilsner",
    "pils", "sour", "cider", "saison", "gose", "weisse", "hefeweizen",
    "witbier", "tripel", "dubbel", "helles", "kolsch", "bock", "dunkel",
    "pale", "session", "wheat beer", "abv"
];


function words(text) {
    return String(text || "")
        .toLowerCase()
        .replace(/[^a-z0-9 ]/g, " ")
        .split(/\s+/)
        .filter(word => word.length > 2);
}

function hasWord(text, word) {
    return new RegExp(`\\b${word}\\b`).test(text);
}


// ---- Prices ---------------------------------------------------

// Pull the SELLING price out of a messy product tile. Avoids two traps:
// unit rates like "£7.61/litre" (never the price), and Morrisons listing
// the real price after the word "Price" (so the first £ on the tile is the
// per-litre rate). Prefer an explicit "Price £X" label, else strip per-unit
// rates and take the first remaining £.
function extractPrice(text) {
    if (!text) return null;
    const s = String(text);

    const labelled = s.match(/\bPrice\b\s*£\s?(\d+(?:\.\d{1,2})?)/i);
    if (labelled) return "£" + labelled[1];

    const cleaned = s
        .replace(
            /£\s?\d+(?:\.\d{1,2})?\s*(?:\/|per\b)\s*(?:litre|liter|l\b|100\s?ml|100g|cl|ml|kg|g\b|each)/gi,
            " "
        )
        .replace(/\bfor\s*£\s?\d+(?:\.\d{1,2})?/gi, " ");
    const match = cleaned.match(/£\s?\d+(?:\.\d{1,2})?/);
    return match ? match[0].replace(/\s/g, "") : null;
}

// ---- Supermarket deals + value --------------------------------
// The scrapers capture each listing's tile text, which includes the shop's
// promotion wording. Turn it into a short, plain label ("Any 4 for 3",
// "Clubcard price", "Was £6.25") so cards can show an "On offer" badge.
// Returns null when there's no deal. Loyalty prices say which card is needed.
function parseOffer(store, text) {
    const t = String(text || "").replace(/\s+/g, " ");
    const money = s => "£" + Number(s).toFixed(2).replace(/\.00$/, "");
    let label = null, was = null;
    const multi = t.match(/\b(?:buy\s+)?any\s+(\d+)\s+for\s+(£?\d+(?:\.\d{1,2})?)/i)
        || t.match(/\b(?:buy\s+)?(\d+)\s+for\s+(£\d+(?:\.\d{1,2})?)/i)
        || t.match(/\bbuy\s+(\d+)\s+for\s+the\s+price\s+of\s+(\d+)/i);
    if (multi) {
        const second = multi[2].startsWith("£") ? money(multi[2].slice(1)) : multi[2];
        label = `Any ${multi[1]} for ${second}`;
    }
    if (store === "Tesco") {
        const cc = t.match(/£(\d+(?:\.\d{1,2})?) (?:Save \d+% )?Clubcard Price \(£[\d.]+\/litre\).*?until \d\d\/\d\d\/\d{4} £(\d+(?:\.\d{1,2})?)/i);
        if (cc) { label = label || "Clubcard price"; was = money(cc[2]); }
        else if (label && /Clubcard Price/i.test(t)) label += " (Clubcard)";
    } else if (store === "Sainsbury's") {
        if (/^\s*Nectar price/i.test(t)) {
            const prices = [...t.matchAll(/£(\d+(?:\.\d{1,2})?)£[\d.]+ \/ ltr/g)].map(m => m[1]);
            label = label ? label + " (Nectar)" : "Nectar price";
            if (prices.length >= 2) was = money(prices[1]);
        } else if (label && /with Nectar/i.test(t)) label += " (Nectar)";
    } else if (store === "Asda") {
        const w = t.match(/\bwas £(\d+(?:\.\d{1,2})?)\s+actual price/i);
        if (w) { was = money(w[1]); label = label || "Price drop"; }
    } else if (store === "Morrisons") {
        const w = t.match(/\bNow £(\d+(?:\.\d{1,2})?), Was £(\d+(?:\.\d{1,2})?)/i);
        if (w) { was = money(w[2]); label = label || "Price drop"; }
    }
    if (!label) return null;
    return { label, was };
}

// A real price cut (loyalty price or "was £X"), as opposed to a multibuy.
function isPriceCut(promo, price) {
    return !!(promo && promo.was && priceValue(promo.was) > priceValue(price));
}

// Litres in a pack label ("4 × 330ml", "Single (440ml)"), or 0 if unknown.
// Ignores implausible can sizes (a typo like "15 × 40ml") so value maths
// never shows nonsense.
function packLitres(label) {
    const s = String(label || "");
    const m = s.match(/(\d+)\s*[×x]\s*(\d+)\s*ml/i) || s.match(/\((\d+)\s*ml\)/i);
    if (!m) return 0;
    const count = m.length === 3 ? Number(m[1]) : 1;
    const ml = Number(m.length === 3 ? m[2] : m[1]);
    if (!(ml >= 150 && ml <= 1000) || !(count >= 1 && count <= 48)) return 0;
    return count * ml / 1000;
}

// "£4.17/litre" for a price + pack label, or "" when we can't tell.
function pricePerLitre(price, label) {
    const litres = packLitres(label);
    const p = priceValue(price);
    if (!litres || !p) return "";
    return "£" + (p / litres).toFixed(2) + "/litre";
}

function priceValue(price) {
    if (!price) return 0;
    const n = Number(String(price).replace(/[£,\s]/g, ""));
    return Number.isFinite(n) ? n : 0;
}


// ---- Pack sizes -----------------------------------------------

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
    if (/\b(case|crate)\b/.test(t)) return "Case";
    const pack = t.match(/(\d+)\s*-?\s*pack/);
    if (pack) return `${pack[1]} pack`;
    const single = t.match(/(\d+)\s*ml/);
    if (single) return `Single (${single[1]}ml)`;
    return "Pack";
}

function packRank(label) {
    if (/single/i.test(label)) return 0;
    if (/case/i.test(label)) return 2;
    return 1;
}


// ---- Matching a beer to a Tesco product -----------------------

// Brewery "suffix" words the shops often drop ("Camden Town" -> "Camden",
// "Brooklyn Brewery" -> "Brooklyn"). Ignore them when checking a brewery is
// present, so a shortened shop name still matches.
const BREWERY_SUFFIX = new Set([
    "brewery", "brewing", "brew", "beer", "beers", "company", "co",
    "ltd", "town", "ales", "the", "and", "craft"
]);

// Some shops (Asda in particular) sneak Cyrillic look-alike letters into
// product names, e.g. "Proper Јоb" uses a Cyrillic Ј and о, which stops the
// beer matching its real spelling. Map the common homoglyphs back to Latin.
const HOMOGLYPHS = {
    "а": "a", "е": "e", "о": "o", "р": "p", "с": "c", "у": "y", "х": "x",
    "ѕ": "s", "і": "i", "ј": "j", "А": "A", "Е": "E", "О": "O", "Р": "P",
    "С": "C", "У": "Y", "Х": "X", "Ј": "J", "В": "B", "К": "K", "М": "M",
    "Н": "H", "Т": "T"
};
const HG_RE = new RegExp("[" + Object.keys(HOMOGLYPHS).join("") + "]", "g");
function deHomoglyph(s) {
    return String(s || "").replace(HG_RE, ch => HOMOGLYPHS[ch] || ch);
}

function breweryTokens(brewery) {
    return words(brewery).filter(w => !BREWERY_SUFFIX.has(w));
}

function looksLikeDrink(text, brewery) {
    const core = breweryTokens(brewery);
    if (core.length && core.every(w => hasWord(text, w))) {
        return true;
    }
    const hasStyle = BEER_STYLE_WORDS.some(style => hasWord(text, style));
    const hasVolume = /\d\s?(ml|cl|litre|litres|pint|pints)\b/.test(text);
    return hasStyle && hasVolume;
}

function matchesBeer(name, brewery, productText) {
    if (!productText) return false;
    const text = productText.toLowerCase();
    const nameWords = words(name);
    const breweryWords = new Set(words(brewery));
    const productWords = nameWords.filter(
        w => !breweryWords.has(w) && !GENERIC_WORDS.has(w)
    );

    let wordsMatch;
    if (productWords.length > 0) {
        wordsMatch = productWords.every(w => hasWord(text, w));
    } else {
        const styleWords = nameWords.filter(w => !breweryWords.has(w));
        const core = breweryTokens(brewery);
        const breweryPresent = core.length > 0 && core.every(w => hasWord(text, w));
        wordsMatch = breweryPresent && styleWords.every(w => hasWord(text, w));
    }

    // If 2+ distinctive name words all matched, that's already a strong,
    // specific hit, accept it even when the shop's title carries no style
    // word or brewery name (e.g. "Old Speckled Hen Cans", brewery Greene King
    // never printed). The looksLikeDrink guard still covers weaker 0-1 word
    // cases.
    if (wordsMatch && productWords.length >= 2) return true;
    return wordsMatch && looksLikeDrink(text, brewery);
}


// ---- Building the site's beer list from the catalogue ---------

function baseKey(title) {
    return String(title || "")
        .toLowerCase()
        .replace(/\d+\s*[x×]\s*\d+\s*ml/g, " ")
        .replace(/\d+\s*(ml|cl|l|litre|litres|pint|pints)\b/g, " ")
        .replace(/\b(case|crate|pack|cans?|bottles?|multipack)\b/g, " ")
        .replace(/[^a-z0-9 ]/g, " ")
        .replace(/\s+/g, " ")
        .trim();
}

// Known shop spelling quirks for the SAME beer, one shop writes it one way,
// another slightly differently. Normalising these lets the same beer stack
// instead of splitting into look-alike cards.
const NAME_ALIASES = [
    // Brewery spelling: some shops write "Brew Dog" (with a space), which leaks
    // the words "brew" + "dog" into the beer's identity and splits every BrewDog
    // beer in two. Normalise to the one-word brand so they stack.
    [/\bbrew\s+dog\b/gi, "BrewDog"],
    [/innis\s*&\s*gun\b/gi, "Innis & Gunn"],   // shop typo: missing final "n"
    // A bare "Innis & Gunn (ABV 4.6%)" with no style word is the 4.6% Lager
    // (the Original is 6.6%); name it so it stacks with the other Lager cards.
    [/innis\s*&\s*gunn\s*\(abv\s*4\.6\s*%\)/gi, "Innis & Gunn Lager"],
    // Siren list their brewery as "Siren Craft Brew" at some shops; the extra
    // "Craft Brew" leaks into the beer's identity and splits it. Normalise.
    [/\bsiren craft brew\b/gi, "Siren"],
    [/\bpin ball\b/gi, "Pinball"],             // BrewDog Pinball
    [/\bdouble dry[\s-]?hopped\b/gi, "DDH"],   // process descriptor, not strength
    [/\btiger'?s? blood\b/gi, "Tigerblood"],   // Tiny Rebel Tigerblood
    [/\bclwb tropical\b/gi, "Clwb Tropica"],   // Tiny Rebel Clwb Tropica misspelt
    [/\blil tropical\b/gi, "Lil Tropic"],      // Vault City Lil Tropic misspelt
    [/\btropica tropical\b/gi, "Tropica"],     // drop the redundant descriptor
    // BrewDog Elvis Juice IS the grapefruit IPA, but only some shops print
    // "Grapefruit". Drop that descriptor so all the regular Elvis listings
    // reduce to {elvis, juice} and stack (the AF "Elvis" stays separate).
    [/\belvis juice grapefruit\b/gi, "Elvis Juice"],
    [/\belvis juice citrus\b/gi, "Elvis Juice"],   // Asda's wording for the same beer
    // Old Speckled Hen Zero IS the alcohol-free version; Asda sometimes drops
    // "Alcohol-Free", which split it from the same beer listed in full.
    [/\bspeckled hen zero\b(?!\s*alcohol)/gi, "Speckled Hen Zero Alcohol-Free"],
    // Asda descriptor quirks for beers other shops name more plainly.
    [/\bfar out cosmic\b/gi, "Far Out"],           // Northern Monk Far Out
    [/\bjudicious juicy\b/gi, "Judicious"],         // Kirkstall Judicious
    // BrewDog Double Hazy Jane: two shops shorten it to just "Double Hazy".
    // Only rewrite when "Double Hazy" is the WHOLE tail of the name (the
    // standalone product), so we don't touch "Double Hazy <something> IPA"
    // like Northern Monk's "Double Hazy Even More Faith IPA".
    [/\bdouble hazy\s*$/i, "Double Hazy Jane"],
    // Mixed packs: one shop writes "Mix", another "Mixed". Normalise to "Mixed".
    [/\bmix\b(?!ed)/gi, "Mixed"],
    // Vault City Jumbo Jungle Juice: shops write it "Jumbo Jungle Juice",
    // plain "Jungle Juice", and with a redundant trailing "Tropical".
    // Normalise all of them to the real name so they stack as one card.
    [/\bjumbo jungle juice\b/gi, "Jungle Juice"],
    [/\bjungle juice tropical\b/gi, "Jungle Juice"],
    [/\bjungle juice\b/gi, "Jumbo Jungle Juice"],
    // BrewDog x Mackie's Triple Ripple: Morrisons abbreviates "Rasp".
    [/\brasp\b/gi, "Raspberry"],
    // Asda's "Duvel Original - Belgian Strong Blond" is plain Duvel.
    [/\bduvel\s+original\s*-?\s*belgian\s+strong\s+blond\b/gi, "Duvel"],
    // "La Chouffe Belgian Blonde" == "La Chouffe Strong Blonde Golden Ale".
    [/\b(la\s+chouffe)\s+(belgian\s+blonde|strong\s+blonde\s+golden)\b/gi, "$1 Blonde"],
    // Tesco says "Oddballs Foundation Hippy Jungle", Morrisons just "Oddballs".
    [/\boddballs\s+foundation\b/gi, "Oddballs"],
    // Shop taglines on beers the brewery names more plainly (all the same
    // product): Greene King's 5% Abbot Ale is sold as "Abbot Rich & Malty
    // Premium Ale"; Morrisons calls Landlord "Landlord Strong Pale Ale";
    // Asda calls Northern Monk Heathen "Extra Hazy"; Kirkstall's own page
    // calls Virtuous an "Aromatic Session IPA".
    [/\babbot rich\s*&\s*malty\b/gi, "Abbot"],
    [/\blandlord strong pale ale\b/gi, "Landlord Pale Ale"],
    [/\bheathen extra hazy\b/gi, "Heathen Hazy"],
    [/\bvirtuous aromatic\b/gi, "Virtuous"],
    // Dec 2026 scrape (Tesco's full range): the same beer under two wordings.
    // A brand printed twice ("Greene King Greene King ...").
    [/\b([A-Za-z']+\s+[A-Za-z']+)\s+\1\b/gi, "$1"],
    [/\bcorona extra la cerveza mas fina\b/gi, "Corona Extra"],
    [/\bsol cerveza original de mexico\b/gi, "Sol Original"],
    [/\bmodelo especial (cerveza|mexican lager)\b/gi, "Modelo Especial"],
    [/\befes pilsener the mediterranean\b/gi, "EFES The Mediterranean Beer"], // Efes Pilsener's tagline
    [/\bestrella damm barcelona\b/gi, "Estrella Damm"],
    [/\bstella artois belgium premium lager\b/gi, "Stella Artois Lager"],
    [/\bnastro azzurro italian beer\b/gi, "Nastro Azzurro Lager Beer"],
    [/\bcarlsberg danish pilsner\b/gi, "Carlsberg Pilsner"],
    [/\bbirra moretti premium\b/gi, "Birra Moretti"],                   // its one regular lager,
    [/\bsan miguel premium lager\b/gi, "San Miguel Especial Premium Lager"],
    [/\babbot ale strong bitter\b/gi, "Abbot Ale"],
    [/\bspeckled hen distinctive\b/gi, "Speckled Hen"],
    [/\bstout beer in\b/gi, "Stout Beer"],                      // "... Beer In Can"
    [/\btrooper iron maiden premium british beer\b/gi, "Trooper"], // Robinsons Trooper
    [/^king goblin imperial ruby\b/gi, "Hobgoblin King Goblin"],
    [/\bhoegaarden white beer\b/gi, "Hoegaarden Belgian Wheat Beer"],
    [/\btimothy taylors\b/gi, "Timothy Taylor's"],
    [/\bshipyard session apa\b/gi, "Shipyard American Session Pale"],
    [/\bgriffin gold golden ale\b/gi, "Griffin Gold Ale"],
    [/\bmorland oak-aged strong ale\b/gi, "Old Crafty Hen"],          // shops once listed it "Morland Old Crafty Hen Oak-Aged Strong Ale"
    [/\bfullers\b/gi, "Fuller's"],                                  // "Fullers Griffin Gold"
    [/\btangle foot\b/gi, "Tanglefoot"],                          // Badger Tanglefoot
    [/\balcohol by volume\b/gi, "ABV"],
    [/\u2019/g, "'"],                                            // curly apostrophe (McEwan’s)
    [/^budweiser\s*$/i, "Budweiser Lager"]                        // "Budweiser 660ml"
];

function applyAliases(s) {
    for (const [re, to] of NAME_ALIASES) s = s.replace(re, to);
    return s;
}

function cleanName(title) {
    return applyAliases(cleanNameRaw(title));
}

// cleanName without the NAME_ALIASES fixes: the wording a card had before a
// merge rule existed (kept on the beer so older ticks still match it).
function cleanNameRaw(title) {
    const s = deHomoglyph(String(title || ""))
        .replace(/\d+\s*[x×]\s*\d+\s*ml/gi, " ")
        .replace(/\d+\s*(ml|cl|l|litre|litres|pint|pints)\b/gi, " ")
        // Standalone pack counts a shop tacks on ("... x4", "4 x", "x 6"),
        // once the "NxNml" form above has already gone. Otherwise "x4" leaks
        // into a beer's identity and splits it from the same beer without it.
        .replace(/\b\d+\s*[x×]\b/gi, " ")
        .replace(/\b[x×]\s*\d+\b/gi, " ")
        .replace(/\b(case|crate|pack|cans?|bottles?|multipack)\b/gi, " ")
        // Collapse an accidentally doubled word ("BrewDog BrewDog Hazy Jane",
        // "Hobgoblin Gold Gold Ale") that a shop's title sometimes carries.
        .replace(/\b([A-Za-z]{2,})\s+\1\b/gi, "$1")
        .replace(/\s+/g, " ")
        .replace(/[-–,]\s*$/, "")
        .trim();
    return s;
}

// Supermarket own-brand beers are brewed by third parties but sold only under
// the shop's name. We don't track the real brewer, so label the "brewery" as an
// exclusive range rather than pretending the shop brews it.
function displayBrewery(name) {
    return /^asda$/i.test(String(name || "").trim()) ? "Asda Exclusive" : name;
}

// Brands whose first word isn't the brewery, or that a bigger brewery makes
// under another name. Checked before the breweries.json prefix match, so
// "Full Circle Oddballs" is Full Circle Brew Co (not "Full") and "Hobgoblin
// Gold" is Wychwood. Only add a brand here from a real source (the can, the
// shop's "brewed by" line, or the brewery's own site).
const BRAND_BREWERY = [
    ["the garden brewery", "The Garden Brewery"],
    ["full circle", "Full Circle Brew Co"],
    ["birra moretti", "Birra Moretti"],
    ["san miguel", "San Miguel"],
    ["john smith's", "John Smith's"],
    ["bud light", "Budweiser"],
    ["estrella damm", "Estrella Damm"],
    ["tomos watkin", "Tomos Watkin"],
    ["hobgoblin", "Wychwood"],
    ["big hug", "Big Hug"],
    ["shandy shack", "Shandy Shack"],
    ["tooth & claw", "Tooth & Claw"],
    ["tooth and claw", "Tooth & Claw"],
    ["liquid visions", "BrewDog"],          // BrewDog's Liquid Visions series
    ["lumen east coast", "Williams Bros"],   // Morrisons: brewed by Williams Bros, Alloa
    ["impale ipa", "Williams Bros"],        // Morrisons: brewed by Williams Bros, Alloa
    ["tula ", "Hawkshead"],                 // Hawkshead's Tula infused lagers
    ["blood of your empire", "Ossett"],     // Morrisons: Ossett's Rat range
    ["outland ", "Badger"],                 // Badger's Outland range
    ["neon raptor", "Neon Raptor"],
    ["seven bro7hers", "Seven Brothers"],
    ["polly's", "Polly's Brew Co"],
    ["fullers ", "Fuller's"],
    ["stewart ", "Stewart Brewing"],
    ["double maxim", "Double Maxim"],
    ["la goudale", "La Goudale"],
    ["fierce ", "Fierce Beer"],
    ["morland ", "Greene King"],            // Old Crafty Hen etc, a Greene King brand
    ["cherry chouffe", "La Chouffe"],
    ["chouffe ", "La Chouffe"],
    ["old crafty hen", "Greene King"],      // Morland brand, Greene King
    ["peculier assassin", "Rooster's"],     // Rooster's x Theakston collab; Rooster's brews the cans
    ["asquith", "Asda"],                    // Asda's own Asquith 1965 range (shown as Asda Exclusive)
    ["budweiser budvar", "Budweiser Budvar"],
    ["angelo poretti", "Angelo Poretti"],
    ["banks caribbean", "Banks Beer"],      // Banks Barbados, not Banks's of Wolverhampton
    ["blue moon", "Blue Moon"],
    ["red stripe", "Red Stripe"],
    ["super bock", "Super Bock"],
    ["stella artois", "Stella Artois"],
    ["estrella galicia", "Estrella Galicia"],
    ["daura damm", "Damm"],
    ["desperados", "Heineken"],            // a Heineken brand
    ["wold top", "Wold Top"],
    ["days brewing", "Days Brewing"]
];

// Soft drinks that turn up on the shops' beer searches (J2O, Fever-Tree
// mixers, Supermalt...). Dropped before grouping, so they never show as beers
// even if a scrape lets one through. Keep scrapers/lib.js NON_BEER in step.
const SOFT_DRINK = /\b(?:j2o|fever[\s-]?tree|supermalt|malt drink|flavoured drink|still drink|fruit blend|appletiser|belvoir|bottlegreen|old jamaica|irn[\s-]?bru|ribena|lucozade|red bull|monster energy|san pellegrino|tango\b)/i;

function isSoftDrink(title) { return SOFT_DRINK.test(String(title || "")); }

function deriveBrewery(name, breweries) {
    const lower = name.toLowerCase();
    const brand = BRAND_BREWERY.find(([prefix]) => lower.startsWith(prefix));
    if (brand) return brand[1];
    const hit = breweries
        .filter(b => lower.startsWith(b.toLowerCase() + " ") || lower === b.toLowerCase())
        .sort((a, b) => b.length - a.length)[0];
    return hit || name.split(" ")[0];
}


// Style / packaging / descriptor words that shops add or drop inconsistently
// ("New England IPA" vs "IPA" vs nothing; "Session IPA"; "Beer Can"). We strip
// these when building a beer's IDENTITY, so the same beer matches across shops.
// We deliberately KEEP strength and flavour words (double, triple, imperial,
// tropical, guava...) because those mark a DIFFERENT beer, not the same one.
const STYLE_SUFFIX = new Set([
    "ipa", "neipa", "dipa", "apa", "xpa", "ale", "lager", "pilsner", "pils",
    "stout", "porter", "bitter", "saison", "gose",
    "beer", "beers", "keg", "cask", "can", "cans", "single",
    "new", "world", "england", "west", "coast", "american", "cornish", "welsh",
    "scottish", "london", "yorkshire",
    "session", "hazy", "pale", "unfiltered", "craft", "premium", "original",
    "classic", "infused", "style", "vol", "abv", "gluten", "vegan", "edition",
    "limited", "special",
    // "India Pale Ale" == "IPA"; and BrewDog's "Post Modern Classic" tagline
    // (plus shops' "Modern Pale Ale" wording) doesn't change a beer's identity.
    "india", "post", "modern",
    // Marketing tails shops add to the SAME beer: "cali" (Siren Every Minute
    // Matters Cali), "citrusy"/"sessionable" (Sierra Nevada California IPA's
    // tagline), "transcending" (Northern Monk Above The Clouds).
    "cali", "citrusy", "sessionable", "transcending",
    // More style / format / marketing words shops add inconsistently:
    // "amber" (amber ale), "sour"/"ice"/"cream"/"lolly" (Vault City's ice-cream
    // sours), "cut" (Jubel "beer cut with peach"), "bold" (Northern Monk),
    // "opulent" (NM Oath), "cooler" (Fierce). Strength/flavour words are still
    // KEPT elsewhere on purpose.
    "amber", "sour", "ice", "cream", "lolly", "cut", "bold", "opulent", "cooler",
    // Descriptors Asda's wording adds that others don't: "english"/"indian"
    // (India Pale Ale), "pint" (packaging), "everyday" (marketing).
    "english", "indian", "pint", "everyday", "craft",
    // Generic "brewery" words some shops append and others don't
    // ("Vocation Brewery ..." vs "Vocation ...").
    "brewery", "brewing", "brewers", "brewco", "company", "ltd", "town", "ales",
    // Process / marketing descriptors that don't change the beer's identity
    // ("Emerald Daze Terpene Infused Hazy IPA" == "Emerald Daze Hazy IPA").
    "terpene", "ddh", "tdh", "ndh", "dry", "hopped", "cold",
    // Filler words some shops add ("Brooklyn The Stonewall Inn" vs
    // "Brooklyn Brewery Stonewall Inn").
    "the", "and", "of", "with", "an", "for",
    // Place / brand descriptors some shops append and others don't
    // ("Adnams Southwold Ghost Ship" == "Adnams Ghost Ship"), and the
    // "Abbey" style word on Belgian abbey ales ("Leffe Blonde Abbey Beer"
    // == "Leffe Blonde").
    "southwold", "abbey",
    // Collab partner some shops print and others don't (BrewDog x Mackie's
    // Triple Ripple == BrewDog Triple Ripple).
    "mackies"
]);

// Words of 2+ chars, lowercased, punctuation stripped (keeps "af"). We also
// normalise "alcohol free" / "non alcoholic" to the single token "af" so the
// two ways shops write it ("Punk AF" vs "Punk Alcohol Free") merge into one.
function nameTokens(name) {
    return new Set(
        String(name || "")
            .toLowerCase()
            .replace(/alcohol[\s-]?free/g, " af ")
            .replace(/non[\s-]?alcoholic/g, " af ")
            .replace(/low[\s-]?alcohol/g, " af ")
            .replace(/[^a-z0-9 ]/g, " ")
            .split(/\s+/)
            .filter(w => w.length >= 2)
    );
}

// A beer's IDENTITY words: its name words, minus the brewery's words, minus
// the style/packaging words above. Two products are the SAME beer only if
// these match exactly. Falls back to the un-stripped words if stripping
// leaves nothing (e.g. a beer literally called "Pale Ale").
// Pure "noise" words, packaging, "beer", brewery-suffix, stray label bits,
// that carry no identity. Used only in the fallback below, when a name has
// nothing BUT these plus style words.
const IDENTITY_NOISE = new Set([
    "brewery", "brewing", "brewers", "brewco", "company", "co", "ltd", "town",
    "ales", "the", "and", "of", "with",
    "beer", "beers", "can", "cans", "bottle", "bottles", "keg", "cask",
    "pack", "multipack", "case", "crate", "cooler", "abv", "vol"
]);

function identityWords(clean, brewery) {
    const words = nameTokens(clean);
    for (const bw of nameTokens(brewery)) words.delete(bw);
    let identity = new Set([...words].filter(w => !STYLE_SUFFIX.has(w)));
    if (!identity.size) {
        // Nothing left after stripping style words, the name is only brewery +
        // style/packaging (e.g. "Camden Pale Ale", "Innis & Gunn Lager Beer").
        // Fall back to those words but drop pure noise, so one shop's "Lager
        // Beer (Abv 4.6%)" and another's "Lager Beer 10x330ml" both reduce to
        // {lager}.
        identity = new Set([...words].filter(w => !IDENTITY_NOISE.has(w)));
    }
    // An alcohol-free / low-alcohol version is its own beer. A bare "0.5%" /
    // "0.0%" doesn't create an "af" token by itself, so tag it here to keep it
    // a separate card from the full-strength one.
    if (looksAlcoholFree(clean)) identity.add("af");
    return identity;
}

// Does this beer read as alcohol-free? (name says AF / alcohol-free / 0.0 / 0.5)
function looksAlcoholFree(name) {
    // Lucky Saint and Days only brew alcohol-free beer, but not every title says so.
    return /\baf\b|alcohol[\s-]?free|non[\s-]?alcoholic|\b0\.0\b|\b0\.5\b|\blucky saint\b|\bdays brewing\b/i.test(String(name || ""));
}


// Turn the raw catalogue + hop database into the list of beers to show.
//
// Products are grouped by their IDENTITY (brewery + identity words). This
// merges the SAME beer sold at different shops even when they word the style
// differently, Morrisons "BrewDog Triple Hazy IPA" and Tesco "BrewDog Triple
// Hazy New England IPA" both reduce to {triple}, while keeping genuinely
// different beers apart: "Hazy Jane" {jane}, "Hazy Jane Tropical" {jane,
// tropical}, "Double Hazy Jane" {double, jane} and "Hazy Jane Guava" {jane,
// guava} stay as separate cards.
//
// Each beer keeps the LONGEST (most detailed) name, takes hop data from
// whichever listing our hop DB recognised, and carries one "offer" per shop
// (shop toggle) with that shop's pack sizes (buy-option toggle).
function buildCatalogBeers(catalog, curated, knownBreweries = []) {

    // Breweries we can recognise by name-prefix when a beer isn't in the hop
    // DB: the curated brewers, plus every brewery in breweries.json. This lets
    // a listing like "Mad Squirrel Foggy Pale" resolve to "Mad Squirrel"
    // instead of the first word "Mad".
    const breweries = [...new Set([
        ...curated.map(c => c.brewery).filter(Boolean),
        ...knownBreweries.filter(Boolean)
    ])];

    // An entry may list "exclude" words: a listing containing any of them is a
    // DIFFERENT beer that merely shares the name words ("Old Golden Hen" must
    // not claim "Old Crafty Hen"; "Coney" must not claim "Giant Coney DIPA").
    function findCurated(text) {
        return curated.find(c => matchesBeer(c.name, c.brewery, text) &&
            !(c.exclude || []).some(w => hasWord(String(text).toLowerCase(), String(w).toLowerCase()))) || null;
    }

    const groups = new Map();

    for (const product of catalog) {

        if (priceValue(product.price) <= 0) continue;
        if (isSoftDrink(product.title)) continue;   // not beer

        const clean = cleanName(product.title);
        if (!clean) continue;

        const text = product.text || product.title;
        // Try the shop's own wording first, then our cleaned-up name, so an
        // alias fix ("Tangle Foot" -> "Tanglefoot") also finds its hop entry.
        const match = findCurated(text) || findCurated(clean);
        const brewery = match ? match.brewery : deriveBrewery(clean, breweries);

        const identity = identityWords(clean, brewery);
        // Key the brewery by its core words only, so "Fierce" and "Fierce Beer"
        // (or "Camden" and "Camden Town Brewery") group as the same brewer.
        const breweryKey = breweryTokens(brewery).sort().join(" ") || (brewery || "").toLowerCase();
        const sig = `${breweryKey}||${[...identity].sort().join(" ")}`;

        if (!groups.has(sig)) {
            groups.set(sig, { brewery, names: [], rawNames: [], match: null, stores: new Map() });
        }

        const g = groups.get(sig);
        g.names.push(clean);
        g.rawNames.push(cleanNameRaw(product.title));
        if (match && !g.match) g.match = match;
        // Keep the longest brewery description we've seen for this beer (if a
        // scraper has captured a real product description, not the tile text).
        if (product.description && product.description.length > (g.description || "").length) {
            g.description = product.description;
        }

        const store = product.supermarket || "Tesco";
        if (!g.stores.has(store)) g.stores.set(store, []);
        const options = g.stores.get(store);

        const label = product.pack || "Buy";
        if (!options.some(o => o.label === label)) {
            options.push({ label, price: product.price, image: product.image, link: product.link,
                promo: parseOffer(store, product.text) });
        }
    }

    // ---- Build the beer list --------------------------------------
    const beers = [];

    for (const g of groups.values()) {

        const offers = [];
        for (const [store, options] of g.stores) {
            if (options.length === 0) continue;
            options.sort((a, b) => packRank(a.label) - packRank(b.label));
            const first = options[0];
            offers.push({ supermarket: store, options, price: first.price, image: first.image, link: first.link });
        }
        if (offers.length === 0) continue;

        // Cheapest shop first (card defaults to the best price).
        offers.sort((a, b) => priceValue(a.price) - priceValue(b.price));

        // Keep the LONGEST name, the most detailed one (your rule).
        const name = g.names.slice().sort((a, b) => b.length - a.length)[0];
        const match = g.match;

        // Alcohol-free beers must never inherit a full-strength ABV from a
        // matched regular beer (e.g. Punk AF matching Punk IPA at 5.4%).
        let abv = match ? match.abv : null;
        // A shop title that states the ABV ("... 5.6% Abv") wins: the hop DB
        // may hold another format's strength (Broadside is 4.7% on cask, 6.0%
        // in the bottle the shop sells).
        const nameAbv = g.names.join(" ").match(/\b(\d{1,2}(?:\.\d)?)\s*%/);
        if (nameAbv && Number(nameAbv[1]) > 0 && Number(nameAbv[1]) < 20) abv = Number(nameAbv[1]);
        let style = match ? match.style : "";
        if (looksAlcoholFree(name)) {
            // "0.0%" beers really are 0.0%; other alcohol-free beers are up to 0.5%.
            abv = /(^|[^\d.])0(?:\.0)?\s*%/.test(g.names.join(" ")) ? 0 : 0.5;
            if (!/alcohol[\s-]?free|\baf\b/i.test(style)) {
                style = (style ? style + " · " : "") + "Alcohol-free";
            }
        } else if (/\blow[\s-]?alcohol\b/i.test(name)) {
            // "Low alcohol" (up to 1.2% in the UK) isn't alcohol-free, and must
            // never show the full-strength beer's ABV either.
            abv = null;
            if (!/low[\s-]?alcohol/i.test(style)) style = (style ? style + " · " : "") + "Low alcohol";
        }

        // Flavours come from the curated hop DB first. When a beer isn't in the
        // DB (so we have no hops for it), fall back to any flavour words we can
        // read off its name, and off a brewery `description` if the scraper has
        // captured one, so it can still surface in Find Your Flavour even
        // without a known hop bill.
        let flavours = match ? (match.flavours || []) : [];
        if (!flavours.length) {
            flavours = deriveFlavours(`${name} ${g.description || ""}`);
        }

        beers.push({
            name,
            // Every wording this beer was listed under, so a tick saved
            // against an older card name still counts after cards merge.
            names: [...new Set([...g.names, ...g.rawNames])],
            brewery: displayBrewery(match ? match.brewery : (g.brewery || deriveBrewery(name, breweries))),
            style,
            abv,
            hops: match ? (match.hops || []) : [],
            flavours,
            offers,
            onOffer: offers.some(o => (o.options || []).some(x => x.promo))
        });
    }

    beers.sort((a, b) => a.name.localeCompare(b.name));

    // A web address for each beer: /beer/<slug>. Duplicates get -2, -3...
    const usedSlugs = new Set();
    for (const b of beers) {
        let slug = beerSlug(b), n = 2;
        while (usedSlugs.has(slug)) slug = `${beerSlug(b)}-${n++}`;
        usedSlugs.add(slug);
        b.slug = slug;
    }

    return beers;
}


// Read flavour words out of free text (a beer name, or a brewery description).
// Used as a fallback for beers with no known hop bill, so the brewery's own
// stated flavours can still place them in Find Your Flavour. Deliberately
// conservative: only maps clear, unambiguous flavour words to the tags the
// flavour finder understands.
const FLAVOUR_KEYWORDS = [
    [/\btropical\b/,                 "Tropical"],
    [/\bmango(es)?\b/,               "Mango"],
    [/\bpassion\s?fruit\b|\bpassionfruit\b/, "Passionfruit"],
    [/\bpineapple\b/,                "Pineapple"],
    [/\bguava\b/,                    "Guava"],
    [/\blychee\b/,                   "Lychee"],
    [/\bpapaya\b/,                   "Tropical"],
    [/\b(citrus|zest[y]?)\b/,        "Citrus"],
    [/\bgrapefruit\b/,               "Grapefruit"],
    [/\blemon\b/,                    "Lemon"],
    [/\blime\b/,                     "Lime"],
    [/\borange\b|\btangerine\b/,     "Orange"],
    [/\b(juicy|juice)\b/,            "Juicy"],
    [/\bhazy\b|\bneipa\b|new england/, "Juicy"],
    [/\bberry|berries|raspberr|blackberr|blueberr\b/, "Berry"],
    [/\bstrawberr/,                  "Strawberry"],
    [/\bpeach|apricot\b/,            "Peach"],
    [/\bpine\b|\bresin/,             "Pine"],
    [/\bfloral\b/,                   "Floral"],
    [/\bherbal\b/,                   "Herbal"],
    [/\bcoffee|espresso|mocha\b/,    "Coffee"],
    [/\bchocolate|\bchoc\b|cocoa\b/, "Chocolate"],
    [/\b(caramel|toffee)\b/,         "Caramel"],
    [/\bvanilla\b/,                  "Vanilla"],
    [/\bbiscuit|bready|\bmalty\b/,   "Malty"],
    [/\bhoney\b/,                    "Honey"],
    [/\bcrisp\b/,                    "Crisp"],
    [/\broast(ed|y)?\b/,             "Roasted"]
];
function deriveFlavours(text) {
    const t = String(text || "").toLowerCase();
    const out = [];
    for (const [re, tag] of FLAVOUR_KEYWORDS) {
        if (re.test(t) && !out.includes(tag)) out.push(tag);
    }
    return out;
}


// ---- Seasonal campaign (data/campaign.json) ----------------------
//
// The home-page banner, the menu link and the /seasonal/<slug> page all come
// from data/campaign.json, which the weekly refresh agents edit. This matcher
// decides which catalogue beers belong on the campaign page. It lives here
// (not in script.js) so the agents' Node scripts use exactly the same rules
// as the live site.
//
// match.words     regex strings tested against name + style
// match.classics  regex strings tested against name + style + brewery
// match.breweries exact brewery names (case-insensitive)
// match.alcohol_free  true to include every alcohol-free beer
// match.exclude   regex strings that veto a beer (name + style + brewery)
// match.min_abv / match.max_abv  bounds, applied only when a beer's ABV is known
// A pattern that fails to compile is skipped, never fatal.
function compileCampaignPattern(list) {
    const parts = [];
    (Array.isArray(list) ? list : []).forEach(src => {
        try { new RegExp(src, "i"); parts.push(`(?:${src})`); } catch (e) { /* skip bad pattern */ }
    });
    return parts.length ? new RegExp(parts.join("|"), "i") : null;
}

function campaignMatcher(campaign) {
    const m = (campaign && campaign.match) || {};
    const words = compileCampaignPattern(m.words);
    const classics = compileCampaignPattern(m.classics);
    const exclude = compileCampaignPattern(m.exclude);
    const breweries = new Set((m.breweries || []).map(b => String(b).trim().toLowerCase()));

    return function (beer) {
        const text = `${beer.name || ""} ${beer.style || ""}`;
        const all = `${text} ${beer.brewery || ""}`;
        if (exclude && exclude.test(all)) return false;
        if (typeof beer.abv === "number") {
            if (typeof m.min_abv === "number" && beer.abv < m.min_abv) return false;
            if (typeof m.max_abv === "number" && beer.abv > m.max_abv) return false;
        }
        if (words && words.test(text)) return true;
        if (classics && classics.test(all)) return true;
        if (breweries.size && breweries.has(String(beer.brewery || "").trim().toLowerCase())) return true;
        if (m.alcohol_free &&
            ((typeof beer.abv === "number" && beer.abv > 0 && beer.abv <= 0.5) || looksAlcoholFree(text))) return true;
        return false;
    };
}

// Is the campaign live today? Needs active:true, and today within
// starts..ends (inclusive) when those dates are given.
function campaignIsLive(campaign, today = new Date()) {
    if (!campaign || campaign.active !== true || !campaign.slug) return false;
    const day = today.toISOString().slice(0, 10);
    if (campaign.starts && day < campaign.starts) return false;
    if (campaign.ends && day > campaign.ends) return false;
    return true;
}


// ---- Hand-picked favourites (data/favourites.json) ---------------
//
// Find the catalogue beer a favourites pick refers to: same brewery (as
// displayed, case-insensitive) and every word of pick.name in the beer's
// name. If several match, prefer the one stocked in most shops. Returns null
// when the beer isn't currently stocked, so the pick is simply skipped.
function findFavourite(beers, pick) {
    const brewery = String((pick && pick.brewery) || "").trim().toLowerCase();
    const words = String((pick && pick.name) || "").toLowerCase().split(/\s+/).filter(Boolean);
    if (!brewery || !words.length) return null;
    const hits = beers.filter(b =>
        String(b.brewery || "").trim().toLowerCase() === brewery &&
        words.every(w => String(b.name || "").toLowerCase().includes(w)));
    hits.sort((a, b) => (b.offers || []).length - (a.offers || []).length);
    return hits[0] || null;
}


// Free-text search across name, brewery, style, hop and flavour.
// "beavertown-neck-oil-session-ipa": brewery + name, without repeating the
// brewery when the shop's name already starts with it.
function beerSlug(beer) {
    const brewery = String(beer.brewery || "").trim();
    const name = String(beer.name || "").trim();
    let text = name.toLowerCase().startsWith(brewery.toLowerCase()) ? name : `${brewery} ${name}`;
    // Strength and pack noise doesn't belong in an address ("... 4.3% Abv").
    const af = looksAlcoholFree(text) || /low[\s-]?alcohol/i.test(text);
    text = text.replace(/\(?\s*(?:abv\s*)?\d+(?:\.\d+)?\s*%\s*(?:abv|vol)?\s*\)?/gi, " ")
        .replace(/\b(?:abv|vol)\b/gi, " ");
    if (af && !/alcohol[\s-]?free|low[\s-]?alcohol|\baf\b/i.test(text)) text += " alcohol free";
    return text.toLowerCase().replace(/&/g, " and ").replace(/['’]/g, "")
        .replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 90).replace(/-+$/, "") || "beer";
}

// Beer pages Google should index: ones with our own curated hop data, which
// adds something beyond the shops' listings. The rest still work for visitors
// but are "noindex" and left out of the sitemap (thin/duplicate otherwise).
function beerIsIndexable(beer) {
    return (beer.hops || []).length > 0;
}

function beerSearchText(beer) {
    return [beer.name, beer.brewery, beer.style, ...(beer.hops || []), ...(beer.flavours || [])]
        .filter(Boolean).join(" ").toLowerCase();
}

function beerMatchesQuery(beer, query) {
    const q = query.toLowerCase().trim();
    if (!q) return false;
    const text = beerSearchText(beer);
    if (text.includes(q)) return true;
    // Several words ("beavertown neck oil", "citra stout"): every word must
    // appear somewhere in the beer's name, brewery, style, hops or flavours.
    const words = q.split(/\s+/).filter(w => w.length >= 2);
    return words.length > 1 && words.every(w => text.includes(w));
}

function editDistance(a, b) {
    const dp = Array.from({ length: a.length + 1 }, (_, i) => [i]);
    for (let j = 1; j <= b.length; j++) dp[0][j] = j;
    for (let i = 1; i <= a.length; i++) {
        for (let j = 1; j <= b.length; j++) {
            dp[i][j] = Math.min(dp[i - 1][j] + 1, dp[i][j - 1] + 1,
                dp[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
        }
    }
    return dp[a.length][b.length];
}

// Typo-tolerant fallback ("jaipor" -> Jaipur, "bewdog" -> BrewDog), used only
// when an exact search finds nothing. Words of 4+ letters may be 1 letter out
// (2 for 7+ letters).
function beerMatchesFuzzy(beer, query) {
    const tokens = query.toLowerCase().split(/[^a-z0-9]+/).filter(t => t.length >= 3);
    if (!tokens.length) return false;
    const words = beerSearchText(beer).split(/[^a-z0-9]+/).filter(Boolean);
    return tokens.every(t => words.some(w =>
        w.includes(t) ||
        (t.length >= 4 && Math.abs(w.length - t.length) <= 2 &&
         editDistance(w, t) <= (t.length >= 7 ? 2 : 1))));
}
