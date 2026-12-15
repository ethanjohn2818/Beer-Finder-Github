// Adds (or refreshes) the structured data on every blog post: a BlogPosting
// plus a BreadcrumbList (Home > Blog > post), built from the post's own
// <title>, description, <h1> and "Published / Updated" line. Safe to re-run:
// it replaces its own block. Run after adding or editing posts:
//   npm run blog-seo
const fs = require("fs");
const path = require("path");
const site = require("./lib/site");

const SITE = "https://mybeerfinder.co.uk";
const START = "<!-- BLOG STRUCTURED DATA (scripts/blogSeo.js) -->";
const END = "<!-- END BLOG STRUCTURED DATA -->";
const MONTHS = ["january", "february", "march", "april", "may", "june", "july",
    "august", "september", "october", "november", "december"];

function isoDate(text) {
    const m = String(text || "").match(/(\d{1,2}) ([A-Za-z]+) (\d{4})/);
    if (!m) return null;
    const month = MONTHS.indexOf(m[2].toLowerCase());
    if (month < 0) return null;
    return `${m[3]}-${String(month + 1).padStart(2, "0")}-${String(m[1]).padStart(2, "0")}`;
}

const decode = s => String(s || "")
    .replace(/<[^>]*>/g, "")
    .replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&#39;/g, "'")
    .replace(/&rsquo;|&lsquo;/g, "'").replace(/&rsaquo;/g, "›").replace(/&middot;/g, "·")
    .replace(/&lt;/g, "<").replace(/&gt;/g, ">")
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&([a-z]+)uml;/gi, (_, l) => ({ a: "ä", e: "ë", i: "ï", o: "ö", u: "ü" }[l.toLowerCase()] || l))
    .trim();

function blogLd(html, slug) {
    const headline = decode((html.match(/<h1>([\s\S]*?)<\/h1>/) || [])[1]);
    const description = decode((html.match(/<meta name="description" content="([^"]*)"/) || [])[1]);
    const meta = decode((html.match(/<p class="blog-meta">([\s\S]*?)<\/p>/) || [])[1]);
    const published = isoDate((meta.match(/Published ([^·]+)/) || [])[1]);
    const updated = isoDate((meta.match(/Updated ([^·]+)/) || [])[1]) || published;
    const url = `${SITE}/blog/${slug}`;
    const org = { "@type": "Organization", "name": "MyBeerFinder", "url": `${SITE}/` };
    const graph = [
        {
            "@type": "BlogPosting",
            "@id": `${url}#article`,
            "headline": headline,
            "description": description,
            "url": url,
            "mainEntityOfPage": url,
            ...(published ? { "datePublished": published, "dateModified": updated } : {}),
            "inLanguage": "en-GB",
            "author": org,
            "publisher": { ...org, "logo": { "@type": "ImageObject", "url": `${SITE}/logo.png` } }
        },
        {
            "@type": "BreadcrumbList",
            "itemListElement": [
                { "@type": "ListItem", "position": 1, "name": "Home", "item": `${SITE}/` },
                { "@type": "ListItem", "position": 2, "name": "Blog", "item": `${SITE}/blog` },
                { "@type": "ListItem", "position": 3, "name": headline, "item": url }
            ]
        }
    ];
    const json = JSON.stringify({ "@context": "https://schema.org", "@graph": graph }, null, 2)
        .replace(/</g, "\\u003c");
    return `    ${START}\n    <script type="application/ld+json">\n${json}\n    </script>\n    ${END}\n`;
}

function writeBlogSeo() {
    const dir = path.join(site.PUBLIC, "blog");
    let count = 0;
    for (const slug of fs.readdirSync(dir)) {
        if (slug === "_TEMPLATE") continue;
        const file = path.join(dir, slug, "index.html");
        if (!fs.existsSync(file)) continue;
        let html = fs.readFileSync(file, "utf8");
        html = html.replace(new RegExp(`\\s*${START.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}[\\s\\S]*?${END.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\n?`), "\n");
        html = html.replace("</head>", blogLd(html, slug) + "</head>");
        fs.writeFileSync(file, html);
        count++;
    }
    return count;
}

module.exports = { writeBlogSeo };

if (require.main === module) {
    console.log(`Structured data written to ${writeBlogSeo()} blog posts.`);
    // New posts also need their slash-less address rule in _redirects.
    console.log(`_redirects: ${require("./staticRewrites").writeStaticRewrites()} slash-less page addresses.`);
}
