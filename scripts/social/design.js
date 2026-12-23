// Draws the social posts in the style of the page's own designs: beer
// photography with a dark shade, the pin logo, white and orange pills, and
// cream / navy graphics. Each slide is a small spec (see social/queue.json):
//   { type:"photo", photo, pos, shade, pin, pill, text, or, bottom }
//   { type:"cream", pill, big, text }
//   { type:"list", title, accent, rows:[[name, detail]] }
// Photos live in social/photos/ (Pexels licence, file name = Pexels id).
const fs = require("fs");
const os = require("os");
const path = require("path");
const { execFileSync } = require("child_process");

const ROOT = path.join(__dirname, "..", "..");
const esc = s => String(s == null ? "" : s).replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const rich = s => esc(s).replace(/\*\*(.+?)\*\*/g, "<b>$1</b>").replace(/\n/g, "<br>");
const b64 = (file, mime) => `data:${mime};base64,${fs.readFileSync(path.join(ROOT, file)).toString("base64")}`;

const SHADES = {
    bottom: "linear-gradient(rgba(20,16,20,.55),rgba(20,16,20,0) 35%,rgba(20,16,20,0) 55%,rgba(20,16,20,.85))",
    light: "rgba(25,18,18,.35)",
    mid: "rgba(25,18,18,.5)",
    dark: "rgba(25,20,22,.65)"
};

function html(s, H) {
    const tall = H > 1500;
    const fonts = [400, 600, 700].map(w => `@font-face{font-family:Arima;font-weight:${w};src:url(${b64(`scripts/social/fonts/arima-latin-${w}-normal.woff2`, "font/woff2")})}`).join("");
    const css = `<meta charset=utf-8><style>${fonts}
*{margin:0;box-sizing:border-box}body{width:1080px;height:${H}px;font-family:Arima;color:#fff;text-align:center;overflow:hidden;position:relative;background:#2b2c38}
.bg{position:absolute;inset:0;background-size:cover}.c{position:absolute;inset:0;display:flex;flex-direction:column;align-items:center;justify-content:center;padding:${tall ? "220px 80px 320px" : "70px 80px"}}
.pin{width:150px;margin-bottom:36px}.pill{background:#fff;color:#2b2c38;border-radius:28px;padding:10px 44px;font-size:58px;font-weight:700;line-height:1.3}
.or{background:#ee8c1c;border-radius:28px;padding:14px 40px;font-size:42px;font-weight:600;margin-top:24px}
.url{position:absolute;left:0;right:0;bottom:${tall ? 230 : 48}px;font-size:34px}
.cream{background:#fae3c8;color:#2b2c38}.cream .url{color:#c96f08}
.navy{background:radial-gradient(circle at 100% 0,rgba(238,140,28,.45),transparent 45%),radial-gradient(circle at 0 100%,rgba(238,140,28,.35),transparent 45%),#2b2c38}
h1{font-size:92px;line-height:1.1;font-weight:700}h1 b{color:#ee8c1c}p{font-size:44px;line-height:1.45}
.row{width:100%;background:#fff;color:#2b2c38;border-radius:28px;padding:22px 36px;margin-top:22px;text-align:left;font-size:38px;line-height:1.35}
.row b{display:block;color:#c96f08;font-size:44px}</style>`;
    const url = "<div class=url>www.mybeerfinder.co.uk</div>";
    const pin = `<img class=pin src=${b64("public/logo/mbf-icon-dark.png", "image/png")}>`;

    if (s.type === "photo") {
        const img = b64(`social/photos/${s.photo}.jpg`, "image/jpeg");
        const down = s.bottom ? `justify-content:flex-end;padding-bottom:${tall ? 340 : 140}px` : "";
        return `${css}<body><div class=bg style="background-image:url(${img});background-position:${s.pos || "50% 50%"}"></div>
<div class=bg style="background:${SHADES[s.shade || "mid"]}"></div><div class=c style="${down}">${s.pin ? pin : ""}
${s.pill ? `<div class=pill>${esc(s.pill)}</div>` : ""}${s.text ? `<p style="margin-top:34px">${rich(s.text)}</p>` : ""}${s.or ? `<div class=or>${esc(s.or)}</div>` : ""}</div>${url}</body>`;
    }
    if (s.type === "cream") {
        return `${css}<body class=cream><div class=c>${pin}<div class=pill>${esc(s.pill)}</div>
<h1 style="font-size:66px;margin-top:60px">${rich(s.big)}</h1><p style="margin-top:40px">${rich(s.text)}</p></div>${url}</body>`;
    }
    if (s.type === "list") {
        return `${css}<body class=navy><div class=c>${pin}<h1>${esc(s.title)}<br><b>${esc(s.accent)}</b></h1>
<div style="width:100%;margin-top:28px">${s.rows.map(([a, c]) => `<div class=row><b>${esc(a)}</b>${esc(c)}</div>`).join("")}</div></div>${url}</body>`;
    }
    throw new Error(`Unknown slide type "${s.type}"`);
}

// shots: [{ spec, height, out }]
async function shoot(shots) {
    const { chromium } = require("playwright");
    const browser = await chromium.launch();
    try {
        const page = await browser.newPage();
        for (const { spec, height, out } of shots) {
            fs.mkdirSync(path.dirname(out), { recursive: true });
            await page.setViewportSize({ width: 1080, height });
            await page.setContent(html(spec, height), { waitUntil: "load" });
            await page.evaluate(() => document.fonts.ready);
            await page.screenshot({ path: out, type: "jpeg", quality: 92 });
        }
    } finally {
        await browser.close();
    }
}

// A 1080x1920 MP4 of the slides with crossfades and a silent audio track
// (Instagram rejects some videos with none, and untagged colour).
async function renderReel(specs, out, { hold = 2.6, fade = 0.6 } = {}) {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "reel-"));
    const stills = specs.map((spec, i) => ({ spec, height: 1920, out: path.join(tmp, `s${i}.jpg`) }));
    await shoot(stills);
    const n = stills.length;
    const args = ["-y", "-loglevel", "error"];
    for (const s of stills) args.push("-loop", "1", "-framerate", "30", "-t", String(hold + fade), "-i", s.out);
    args.push("-f", "lavfi", "-t", String(n * hold + fade), "-i", "anullsrc=channel_layout=stereo:sample_rate=48000");
    let filter = "", last = "[0:v]";
    for (let i = 1; i < n; i++) {
        filter += `${last}[${i}:v]xfade=transition=fade:duration=${fade}:offset=${(i * hold).toFixed(2)}[v${i}];`;
        last = `[v${i}]`;
    }
    filter += `${last}fps=30,scale=1080:1920,setsar=1,format=yuv420p[vout]`;
    fs.mkdirSync(path.dirname(out), { recursive: true });
    args.push("-filter_complex", filter, "-map", "[vout]", "-map", `${n}:a`,
        "-c:v", "libx264", "-preset", "medium", "-crf", "20", "-profile:v", "high", "-level:v", "4.1",
        "-g", "60", "-keyint_min", "60", "-sc_threshold", "0", "-maxrate", "8M", "-bufsize", "16M",
        "-colorspace", "bt709", "-color_primaries", "bt709", "-color_trc", "bt709", "-color_range", "tv",
        "-c:a", "aac", "-b:a", "128k", "-ar", "48000", "-ac", "2", "-shortest", "-movflags", "+faststart", out);
    execFileSync("ffmpeg", args, { stdio: "inherit" });
    fs.rmSync(tmp, { recursive: true, force: true });
}

module.exports = { shoot, renderReel };
