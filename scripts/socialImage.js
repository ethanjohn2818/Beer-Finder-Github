// Renders a branded 1080x1350 JPEG for a social post (Instagram needs a
// JPEG at a public URL, so images land in public/social/ and go live on
// the next deploy). Usage from Node:
//   await require("./socialImage").render({ kicker, title, lines, footer, out })
// or from the shell:
//   node scripts/socialImage.js out.jpg "Kicker" "Title" "Line 1" "Line 2"
const fs = require("fs");
const path = require("path");
const { chromium } = require("playwright");

const ROOT = path.join(__dirname, "..");
const esc = s => String(s == null ? "" : s).replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));

function html({ kicker, title, lines = [], footer = "mybeerfinder.co.uk" }) {
  const logo = fs.readFileSync(path.join(ROOT, "public/logo/mbf-icon-dark.png")).toString("base64");
  return `<!doctype html><html><head><meta charset="utf-8"><style>
  *{box-sizing:border-box;margin:0}
  body{width:1080px;height:1350px;font-family:"Helvetica Neue",Arial,sans-serif;color:#fff;
    background:radial-gradient(circle at 85% 10%,rgba(240,140,27,.55),transparent 45%),
               radial-gradient(circle at 0% 100%,rgba(168,86,10,.6),transparent 50%),#2d2e3a;
    display:flex;flex-direction:column;padding:90px 88px 80px}
  .brand{display:flex;align-items:center;gap:22px;font-size:46px;font-weight:800}
  .brand img{width:84px;height:84px}
  .brand b{color:#f08c1b}
  main{flex:1;display:flex;flex-direction:column;justify-content:center}
  .kicker{display:inline-block;align-self:flex-start;background:#f08c1b;color:#2d2e3a;font-weight:800;
    font-size:34px;padding:12px 28px;border-radius:999px;margin-bottom:40px}
  h1{font-size:104px;line-height:1.02;letter-spacing:-1.5px;margin-bottom:44px}
  li{list-style:none;font-size:44px;line-height:1.3;margin:0 0 22px;padding-left:48px;position:relative;color:#f8e4cc}
  li:before{content:"";position:absolute;left:0;top:20px;width:20px;height:20px;border-radius:50%;background:#f08c1b}
  footer{font-size:40px;font-weight:700;color:#f8cc9e;border-top:3px solid rgba(248,204,158,.35);padding-top:34px}
  </style></head><body>
  <div class="brand"><img src="data:image/png;base64,${logo}" alt="">
    <span>My<b>Beer</b>Finder</span></div>
  <main>${kicker ? `<span class="kicker">${esc(kicker)}</span>` : ""}
    <h1>${esc(title)}</h1><ul>${lines.map(l => `<li>${esc(l)}</li>`).join("")}</ul></main>
  <footer>${esc(footer)}</footer></body></html>`;
}

async function render(opts) {
  const out = path.resolve(ROOT, opts.out);
  fs.mkdirSync(path.dirname(out), { recursive: true });
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({ viewport: { width: 1080, height: 1350 } });
    await page.setContent(html(opts), { waitUntil: "load" });
    await page.screenshot({ path: out, type: "jpeg", quality: 90 });
  } finally {
    await browser.close();
  }
  return out;
}

module.exports = { render, html };

if (require.main === module) {
  const [out, kicker, title, ...lines] = process.argv.slice(2);
  if (!out || !title) {
    console.error('Usage: node scripts/socialImage.js public/social/x.jpg "Kicker" "Title" ["Line" ...]');
    process.exit(1);
  }
  render({ out, kicker, title, lines }).then(p => console.log("Wrote", p));
}
