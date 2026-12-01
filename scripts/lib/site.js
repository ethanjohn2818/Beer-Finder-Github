// ---------------------------------------------------------------
// Shared helpers for the maintenance scripts (check, campaign, dupes,
// regroup-diff). No dependencies, no browser: it runs the site's own
// public/beerlogic.js in a Node sandbox so these scripts group and match
// beers exactly the way the live site does.
// ---------------------------------------------------------------

const fs = require("fs");
const path = require("path");
const vm = require("vm");

const ROOT = path.join(__dirname, "..", "..");
const PUBLIC = path.join(ROOT, "public");
const DATA = path.join(PUBLIC, "data");

function readJson(file) {
    return JSON.parse(fs.readFileSync(file, "utf8"));
}

// Load beerlogic.js (or another copy of it, e.g. the committed version for a
// before/after diff) and return its top-level functions.
function loadBeerLogic(source) {
    const code = source !== undefined
        ? source
        : fs.readFileSync(path.join(PUBLIC, "beerlogic.js"), "utf8");
    const ctx = {};
    vm.createContext(ctx);
    vm.runInContext(code, ctx, { filename: "beerlogic.js" });
    return ctx;
}

// Build the beer list the site shows, from the given beerlogic + catalogue.
function buildBeers({ logic, catalog } = {}) {
    const L = logic || loadBeerLogic();
    const cat = catalog || readJson(path.join(DATA, "catalog.json"));
    const curated = readJson(path.join(DATA, "beers.json"));
    const breweries = Object.keys(readJson(path.join(DATA, "breweries.json")));
    return L.buildCatalogBeers(cat, curated, breweries);
}

function campaignBeers(campaign, { logic, beers } = {}) {
    const L = logic || loadBeerLogic();
    const all = beers || buildBeers({ logic: L });
    return all.filter(L.campaignMatcher(campaign)).sort((a, b) =>
        (a.brewery || "").localeCompare(b.brewery || "") ||
        (a.name || "").localeCompare(b.name || ""));
}

function blogSlugs() {
    const dir = path.join(PUBLIC, "blog");
    return fs.readdirSync(dir)
        .filter(d => !d.startsWith("_") && fs.statSync(path.join(dir, d)).isDirectory())
        .sort();
}

// Every .html file under public/, as paths relative to public/.
function htmlFiles(dir = PUBLIC, rel = "") {
    let out = [];
    for (const name of fs.readdirSync(dir)) {
        const full = path.join(dir, name);
        const r = rel ? `${rel}/${name}` : name;
        if (fs.statSync(full).isDirectory()) out = out.concat(htmlFiles(full, r));
        else if (name.endsWith(".html")) out.push(r);
    }
    return out;
}

module.exports = {
    ROOT, PUBLIC, DATA, readJson, loadBeerLogic, buildBeers, campaignBeers, blogSlugs, htmlFiles
};
