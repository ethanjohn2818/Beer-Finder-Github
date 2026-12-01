// ---------------------------------------------------------------
// Which beers would the seasonal campaign page show?
//
//   npm run campaign                       (uses public/data/campaign.json)
//   npm run campaign -- path/to/draft.json (test a draft campaign first)
//
// Uses the site's own matcher (beerlogic.js campaignMatcher), so the list
// printed here is exactly what /seasonal/<slug> will show.
// ---------------------------------------------------------------

const path = require("path");
const site = require("./lib/site");

const file = process.argv[2] || path.join(site.DATA, "campaign.json");
const campaign = site.readJson(file);
const L = site.loadBeerLogic();
const all = site.buildBeers({ logic: L });
const beers = site.campaignBeers(campaign, { logic: L, beers: all });

console.log(`Campaign: ${campaign.name} (${campaign.slug})  live today: ${L.campaignIsLive(campaign)}`);
console.log(`${beers.length} of ${all.length} beers match:\n`);
for (const b of beers) {
    const shops = (b.offers || []).map(o => o.supermarket).join(", ");
    const abv = typeof b.abv === "number" ? `${b.abv}%` : "?%";
    console.log(`  ${b.brewery} | ${b.name} | ${b.style || "-"} | ${abv} | ${shops}`);
}
