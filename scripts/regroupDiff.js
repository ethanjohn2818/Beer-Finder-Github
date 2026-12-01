// ---------------------------------------------------------------
// What did my grouping change do?   Run:  npm run regroup-diff
//
// Groups the catalogue with the COMMITTED beerlogic.js + catalog.json (git
// HEAD, or any commit you name: `npm run regroup-diff -- 501f21c`) and with
// your working copy, and prints the cards that disappeared (merged away) and
// appeared. Use it after editing NAME_ALIASES / STYLE_SUFFIX to prove only
// the intended duplicates merged and nothing distinct was swallowed.
// ---------------------------------------------------------------

const { execFileSync } = require("child_process");
const site = require("./lib/site");

const ref = process.argv[2] || "HEAD";
const show = file => execFileSync("git", ["show", `${ref}:${file}`], { cwd: site.ROOT, encoding: "utf8", maxBuffer: 1e8 });
const label = b => `${b.brewery} :: ${b.name}`;
const before = new Set(site.buildBeers({
    logic: site.loadBeerLogic(show("public/beerlogic.js")),
    catalog: JSON.parse(show("public/data/catalog.json"))
}).map(label));
const after = new Set(site.buildBeers({ logic: site.loadBeerLogic() }).map(label));

const gone = [...before].filter(x => !after.has(x)).sort();
const added = [...after].filter(x => !before.has(x)).sort();
console.log(`Compared with ${ref}. Cards: ${before.size} -> ${after.size}\n`);
console.log("Gone (merged into another card, or renamed):");
console.log(gone.map(x => `  - ${x}`).join("\n") || "  none");
console.log("\nNew (merged result, or renamed):");
console.log(added.map(x => `  + ${x}`).join("\n") || "  none");
