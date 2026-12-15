// Kept so `npm run sitemap` and older callers still work: the sitemap's
// generated block now comes from scripts/buildPages.js, which also builds the
// static beer / hop / brewery / A to Z / deals pages it lists.
const { buildPages } = require("./buildPages");

function writeBeerSitemap() {
    return buildPages().sitemap;
}

module.exports = { writeBeerSitemap };

if (require.main === module) {
    const r = buildPages();
    console.log(`Pages: ${r.beers} beers (+${r.gone} no longer in the shops), ${r.hops} hops, ${r.breweries} breweries, A to Z, deals. Sitemap lists ${r.sitemap} generated pages.`);
}
