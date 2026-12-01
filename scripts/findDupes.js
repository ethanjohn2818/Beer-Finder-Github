// ---------------------------------------------------------------
// Likely duplicate beer cards.   Run:  npm run dupes
//
// Lists same-brewery card pairs where one card's identity words are a subset
// of the other's (the usual "one shop dropped/added a word" split), plus
// cards with near-identical names. These are CANDIDATES for a human or agent
// to judge: many are genuinely different beers (Hazy Jane vs Hazy Jane Guava,
// a beer vs its 0.5% version). Fix real ones with a targeted NAME_ALIASES or
// STYLE_SUFFIX rule in public/beerlogic.js, then run `npm run regroup-diff`.
// ---------------------------------------------------------------

const site = require("./lib/site");

const L = site.loadBeerLogic();
const beers = site.buildBeers({ logic: L });
const identity = b => L.identityWords(L.cleanName(b.name), b.brewery);

const byBrewery = new Map();
for (const b of beers) {
    const k = (b.brewery || "").toLowerCase();
    if (!byBrewery.has(k)) byBrewery.set(k, []);
    byBrewery.get(k).push(b);
}

const lines = [];
for (const list of byBrewery.values()) {
    for (const a of list) for (const b of list) {
        if (a === b) continue;
        const A = identity(a), B = identity(b);
        if (!A.size || A.size >= B.size) continue;
        if ([...A].every(w => B.has(w))) {
            const extra = [...B].filter(w => !A.has(w));
            lines.push(`  [${a.brewery}] "${a.name}"  vs  "${b.name}"   (extra words: ${extra.join(", ")})`);
        }
    }
}
console.log(`${beers.length} cards. ${lines.length} candidate duplicate pair(s):\n`);
console.log(lines.sort().join("\n") || "  none");
console.log("\nOnly merge when the extra words are shop wording/marketing, never a flavour,");
console.log("strength (double/triple), alcohol-free version or a genuinely different beer.");
