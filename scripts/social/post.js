#!/usr/bin/env node
// Daily social post: picks today's post from the site data (content.js),
// renders the image or reel (render.js), publishes the media to the site
// (Instagram can only fetch media from a public URL), then posts to the
// Facebook Page and Instagram through Meta's Graph API.
//
//   npm run social                    post today's planned post
//   npm run social -- --dry-run       render + print captions, post nothing
//   npm run social -- --type=hop --format=reel --date=2026-12-17
//
// The Page token is never in this repo: the cloud environment's network
// proxy adds it to requests to graph.facebook.com, which is why the API is
// called with curl (it uses the proxy; Node's fetch does not).
const fs = require("fs");
const path = require("path");
const { execFileSync } = require("child_process");
const { planPost } = require("./content");
const { renderImage, renderReel } = require("./render");

const ROOT = path.join(__dirname, "..", "..");
const SOCIAL_DIR = path.join(ROOT, "public", "social");
const HISTORY = path.join(ROOT, "social", "history.json");
const SITE = "https://mybeerfinder.co.uk";
const GRAPH = "https://graph.facebook.com/v21.0";
const KEEP_DAYS = 21; // media older than this is deleted (Meta has its own copy)

const args = Object.fromEntries(process.argv.slice(2).map(a => {
    const m = a.match(/^--([^=]+)(?:=(.*))?$/);
    return m ? [m[1], m[2] === undefined ? true : m[2]] : [a, true];
}));
const DRY = !!args["dry-run"];
const today = args.date || new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/London" }).format(new Date());
const sleep = ms => new Promise(r => setTimeout(r, ms));
const log = (...a) => console.log("[social]", ...a);

function readHistory() {
    try { return JSON.parse(fs.readFileSync(HISTORY, "utf8")); } catch (e) { return []; }
}
function writeHistory(h) {
    fs.mkdirSync(path.dirname(HISTORY), { recursive: true });
    fs.writeFileSync(HISTORY, JSON.stringify(h, null, 2) + "\n");
}

function graph(method, endpoint, fields = {}, files = {}) {
    const a = ["-sS", "--max-time", "300", "-X", method];
    let url = `${GRAPH}/${endpoint}`;
    if (method === "GET") {
        const q = new URLSearchParams(fields).toString();
        if (q) url += "?" + q;
    } else {
        for (const [k, v] of Object.entries(fields)) a.push("--form-string", `${k}=${v}`);
        for (const [k, f] of Object.entries(files)) a.push("-F", `${k}=@${f}`);
    }
    a.push(url);
    const out = execFileSync("curl", a, { encoding: "utf8" });
    let json;
    try { json = JSON.parse(out); } catch (e) { throw new Error(`Graph API ${endpoint}: not JSON: ${out.slice(0, 300)}`); }
    if (json.error) {
        const err = new Error(`Graph API ${endpoint}: ${json.error.message}`);
        err.graph = json.error;
        throw err;
    }
    return json;
}

function git(...a) {
    return execFileSync("git", a, { cwd: ROOT, encoding: "utf8" }).trim();
}
function publishToSite(message) {
    git("add", "-A", "--", "public/social", "social");
    if (!git("status", "--porcelain", "--", "public/social", "social")) return;
    git("commit", "-q", "-m", message);
    for (let i = 0; i < 4; i++) {
        try {
            git("pull", "-q", "--rebase", "origin", "main");
            git("push", "-q", "origin", "HEAD:main");
            return;
        } catch (e) {
            log(`push failed (${i + 1}/4), retrying`);
            execFileSync("sleep", [String(5 * 2 ** i)]);
        }
    }
    throw new Error("Could not push the social media files to main");
}

// Wait for Cloudflare to deploy the pushed media (the "Workers Builds"
// check on the commit). Without gh, just give it a few minutes.
async function waitForDeploy() {
    const sha = git("rev-parse", "HEAD");
    let gh = true;
    try { execFileSync("gh", ["--version"], { stdio: "ignore" }); } catch (e) { gh = false; }
    if (!gh) { log("gh not available; waiting 4 minutes for the deploy"); await sleep(240000); return; }
    for (let i = 0; i < 40; i++) {
        let state = "";
        try {
            state = execFileSync("gh", ["api", `repos/ethanjohn2818/Beer-Finder-Github/commits/${sha}/check-runs`,
                "--jq", '.check_runs[] | "\\(.status)|\\(.conclusion)"'], { encoding: "utf8" }).trim();
        } catch (e) { /* not reported yet */ }
        if (state === "completed|success") { log("deploy finished"); await sleep(20000); return; }
        if (/failure/.test(state)) throw new Error("The Cloudflare deploy of the media failed");
        await sleep(15000);
    }
    log("deploy status unknown after 10 minutes; trying anyway");
}

function prune() {
    if (!fs.existsSync(SOCIAL_DIR)) return;
    for (const f of fs.readdirSync(SOCIAL_DIR)) {
        const m = f.match(/^(\d{4}-\d{2}-\d{2})-/);
        if (m && (new Date(today) - new Date(m[1])) / 864e5 > KEEP_DAYS) fs.rmSync(path.join(SOCIAL_DIR, f));
    }
}

// Instagram fetches the media itself, so the first tries fail until
// Cloudflare has deployed it. Keep retrying for up to ~12 minutes.
async function instagramPost(igId, post, mediaUrl) {
    const fields = post.format === "reel"
        ? { media_type: "REELS", video_url: mediaUrl, caption: post.instagram, share_to_feed: "true" }
        : { image_url: mediaUrl, caption: post.instagram };
    let processingErrors = 0;
    for (let attempt = 1; attempt <= 12; attempt++) {
        let container;
        try {
            container = graph("POST", `${igId}/media`, fields).id;
        } catch (e) {
            log(`Instagram can't fetch the media yet (${e.message}); waiting`);
            await sleep(30000);
            continue;
        }
        // Wait for Instagram to process it.
        for (let i = 0; i < 40; i++) {
            const st = graph("GET", container, { fields: "status_code,status" });
            if (st.status_code === "FINISHED") return graph("POST", `${igId}/media_publish`, { creation_id: container }).id;
            if (st.status_code === "ERROR" || st.status_code === "EXPIRED") {
                log(`Instagram processing failed: ${st.status}`);
                if (++processingErrors >= 3) throw new Error(`Instagram rejected the media: ${st.status}`);
                break;
            }
            await sleep(post.format === "reel" ? 10000 : 3000);
        }
        await sleep(30000);
    }
    throw new Error("Instagram never accepted the media");
}

function facebookPost(pageId, post, file, mediaUrl) {
    if (post.format === "reel") {
        return graph("POST", `${pageId}/videos`, { file_url: mediaUrl, description: post.facebook }).id;
    }
    return graph("POST", `${pageId}/photos`, { message: post.facebook, published: "true" }, { source: file }).post_id;
}

(async () => {
    const history = readHistory();
    if (!DRY && history.some(p => p.date === today && p.status === "posted")) {
        log(`Already posted today (${today}); nothing to do.`);
        return;
    }
    const post = planPost({ date: today, history, type: args.type, format: args.format });
    if (!post) throw new Error("No post could be built from the data today");
    const ext = post.format === "reel" ? "mp4" : "jpg";
    // A unique name per render, so Meta never fetches a cached older copy.
    const file = path.join(SOCIAL_DIR, `${today}-${post.type}-${Date.now().toString(36)}.${ext}`);
    const mediaUrl = `${SITE}/social/${path.basename(file)}`;

    log(`${today}: ${post.type} (${post.key}) as ${post.format}`);
    if (post.format === "reel") await renderReel(post.slides, file);
    else await renderImage(post.image, file);
    log(`rendered ${path.relative(ROOT, file)}`);

    if (DRY) {
        console.log("\n--- Facebook ---\n" + post.facebook + "\n\n--- Instagram ---\n" + post.instagram + "\n");
        return;
    }

    const me = graph("GET", "me", { fields: "id,name,instagram_business_account" });
    const pageId = me.id;
    const igId = me.instagram_business_account && me.instagram_business_account.id;
    log(`posting as ${me.name}${igId ? " + Instagram" : " (no Instagram linked)"}`);

    prune();
    publishToSite(`Social media for ${today} (${post.type} ${post.format})`);
    log(`published ${mediaUrl}; waiting for the deploy`);
    await waitForDeploy();

    const entry = { date: today, type: post.type, key: post.key, format: post.format, file: path.basename(file), status: "posted" };
    const errors = [];
    if (igId) {
        try { entry.instagram = await instagramPost(igId, post, mediaUrl); log(`Instagram: ${entry.instagram}`); }
        catch (e) { errors.push(e.message); entry.instagram_error = e.message; }
    }
    try { entry.facebook = facebookPost(pageId, post, file, mediaUrl); log(`Facebook: ${entry.facebook}`); }
    catch (e) { errors.push(e.message); entry.facebook_error = e.message; }
    if (!entry.facebook && !entry.instagram) entry.status = "failed";

    history.push(entry);
    writeHistory(history);
    publishToSite(`Social post log for ${today}`);
    if (errors.length) {
        console.error("[social] finished with errors:\n" + errors.join("\n"));
        process.exitCode = 1;
    } else {
        log("done");
    }
})().catch(e => { console.error("[social]", e.message); process.exit(1); });
