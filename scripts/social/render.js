// Renders social media in the MyBeerFinder brand:
//   renderImage(card, out)      1080x1350 JPEG (feed post)
//   renderReel(slides, out)     1080x1920 MP4, one card per slide with
//                               crossfades and a silent audio track
//                               (Instagram rejects some videos with none).
// A card is { kicker, title, lines: [], footer }.
const fs = require("fs");
const os = require("os");
const path = require("path");
const { execFileSync } = require("child_process");

const ROOT = path.join(__dirname, "..", "..");
const esc = s => String(s == null ? "" : s).replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const LOGO = () => fs.readFileSync(path.join(ROOT, "public/logo/mbf-icon-dark.png")).toString("base64");

function titleSize(t, tall) {
    const n = String(t || "").length;
    let s = n <= 18 ? 104 : n <= 30 ? 90 : n <= 45 ? 76 : n <= 65 ? 64 : 54;
    if (tall) s = Math.round(s * 1.08);
    // The longest word must fit on one line (about 0.6em per character).
    const longest = Math.max(...String(t || "").split(/\s+/).map(w => w.length), 1);
    return Math.min(s, Math.floor(860 / (longest * 0.6)));
}

function cardHtml({ kicker, title, lines = [], footer = "mybeerfinder.co.uk", step, steps }, { width = 1080, height = 1350 } = {}) {
    const tall = height > 1500;
    // Reels: keep text clear of Instagram's caption/buttons (bottom and right).
    const pad = tall ? "150px 110px 420px 88px" : "90px 88px 80px";
    const dots = steps > 1
        ? `<div class="dots">${Array.from({ length: steps }, (_, i) => `<i class="${i === step ? "on" : ""}"></i>`).join("")}</div>` : "";
    return `<!doctype html><html><head><meta charset="utf-8"><style>
  *{box-sizing:border-box;margin:0}
  body{width:${width}px;height:${height}px;font-family:"Helvetica Neue",Arial,sans-serif;color:#fff;
    background:radial-gradient(circle at 85% 10%,rgba(240,140,27,.55),transparent 45%),
               radial-gradient(circle at 0% 100%,rgba(168,86,10,.6),transparent 50%),#2d2e3a;
    display:flex;flex-direction:column;padding:${pad}}
  .brand{display:flex;align-items:center;gap:22px;font-size:46px;font-weight:800}
  .brand img{width:84px;height:84px}
  .brand b{color:#f08c1b}
  main{flex:1;display:flex;flex-direction:column;justify-content:center}
  .kicker{display:inline-block;align-self:flex-start;background:#f08c1b;color:#2d2e3a;font-weight:800;
    font-size:34px;padding:12px 28px;border-radius:999px;margin-bottom:40px}
  h1{font-size:${titleSize(title, tall)}px;line-height:1.04;letter-spacing:-1px;margin-bottom:44px}
  li{list-style:none;font-size:${tall ? 48 : 44}px;line-height:1.3;margin:0 0 24px;padding-left:48px;position:relative;color:#f8e4cc}
  li:before{content:"";position:absolute;left:0;top:${tall ? 22 : 20}px;width:20px;height:20px;border-radius:50%;background:#f08c1b}
  footer{font-size:40px;font-weight:700;color:#f8cc9e;border-top:3px solid rgba(248,204,158,.35);padding-top:34px;
    display:flex;justify-content:space-between;align-items:center}
  .dots{display:flex;gap:12px}.dots i{width:18px;height:18px;border-radius:50%;background:rgba(248,204,158,.35)}
  .dots i.on{background:#f08c1b}
  </style></head><body>
  <div class="brand"><img src="data:image/png;base64,${LOGO()}" alt=""><span>My<b>Beer</b>Finder</span></div>
  <main>${kicker ? `<span class="kicker">${esc(kicker)}</span>` : ""}
    <h1>${esc(title)}</h1><ul>${lines.filter(Boolean).map(l => `<li>${esc(l)}</li>`).join("")}</ul></main>
  <footer><span>${esc(footer)}</span>${dots}</footer></body></html>`;
}

async function shoot(htmls, size, outs) {
    const { chromium } = require("playwright");
    const browser = await chromium.launch();
    try {
        const page = await browser.newPage({ viewport: size });
        for (let i = 0; i < htmls.length; i++) {
            await page.setContent(htmls[i], { waitUntil: "load" });
            await page.screenshot({ path: outs[i], type: outs[i].endsWith(".png") ? "png" : "jpeg", quality: outs[i].endsWith(".png") ? undefined : 90 });
        }
    } finally {
        await browser.close();
    }
}

async function renderImage(card, out) {
    fs.mkdirSync(path.dirname(out), { recursive: true });
    await shoot([cardHtml(card)], { width: 1080, height: 1350 }, [out]);
    return out;
}

// Each slide shows for `hold` seconds; slides crossfade over `fade` seconds.
async function renderReel(slides, out, { hold = 3.2, fade = 0.6 } = {}) {
    fs.mkdirSync(path.dirname(out), { recursive: true });
    const size = { width: 1080, height: 1920 };
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "reel-"));
    const pngs = slides.map((_, i) => path.join(tmp, `s${i}.png`));
    await shoot(slides.map((s, i) => cardHtml({ ...s, step: i, steps: slides.length }, size)), size, pngs);

    const n = pngs.length;
    const seg = hold + fade; // each input clip's length
    const args = ["-y", "-loglevel", "error"];
    for (const p of pngs) args.push("-loop", "1", "-t", String(seg), "-framerate", "30", "-i", p);
    args.push("-f", "lavfi", "-t", String(n * hold + fade), "-i", "anullsrc=channel_layout=stereo:sample_rate=48000");
    let filter = "", last = "[0:v]";
    for (let i = 1; i < n; i++) {
        const label = `[v${i}]`;
        filter += `${last}[${i}:v]xfade=transition=fade:duration=${fade}:offset=${(i * hold).toFixed(2)}${label};`;
        last = label;
    }
    filter += `${last}fps=30,scale=1080:1920,setsar=1,format=yuv420p[vout]`;
    // Conservative settings Instagram's Reels API accepts: H.264 High 4.1,
    // SDR bt709 tags, constant 30 fps, 2s keyframes, AAC 48 kHz stereo.
    args.push("-filter_complex", filter, "-map", "[vout]", "-map", `${n}:a`,
        "-c:v", "libx264", "-preset", "medium", "-crf", "20", "-profile:v", "high", "-level:v", "4.1",
        "-g", "60", "-keyint_min", "60", "-sc_threshold", "0", "-maxrate", "8M", "-bufsize", "16M",
        "-colorspace", "bt709", "-color_primaries", "bt709", "-color_trc", "bt709", "-color_range", "tv",
        "-c:a", "aac", "-b:a", "128k", "-ar", "48000", "-ac", "2",
        "-shortest", "-movflags", "+faststart", out);
    execFileSync("ffmpeg", args, { stdio: "inherit" });
    fs.rmSync(tmp, { recursive: true, force: true });
    return out;
}

module.exports = { cardHtml, renderImage, renderReel };
