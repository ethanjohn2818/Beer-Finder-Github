// Lists blog posts by word count, shortest first, so the thinnest guides get
// expanded first (thin pages hurt search rankings and ad approval). The weekly
// site-maintainer expands two a week. `npm run thin-posts`
const fs = require("fs");
const path = require("path");
const site = require("./lib/site");

const TARGET = 700;
const rows = site.blogSlugs().map(slug => {
    const html = fs.readFileSync(path.join(site.PUBLIC, "blog", slug, "index.html"), "utf8");
    const body = (html.match(/<h1>[\s\S]*?(?=<p class="blog-back">)/) || [""])[0];
    const words = body.replace(/<[^>]*>/g, " ").split(/\s+/).filter(Boolean).length;
    return { slug, words };
}).sort((a, b) => a.words - b.words);

const thin = rows.filter(r => r.words < TARGET);
console.log(`${thin.length} of ${rows.length} posts are under ${TARGET} words (shortest first):`);
thin.forEach(r => console.log(`  ${String(r.words).padStart(4)}  ${r.slug}`));
