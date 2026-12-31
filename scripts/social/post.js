#!/usr/bin/env node
// Daily social post: takes today's entry from social/queue.json, renders it
// (design.js), publishes the media to the site (Instagram can only fetch
// media from a public URL), then posts it to the Facebook Page and Instagram,
// feed and Story, through Meta's Graph API.
//
//   npm run social                    post today's queued entry
//   npm run social -- --dry-run       render + print the caption, post nothing
//   npm run social -- --date=2026-12-31
//
// The Page token is never in this repo: the cloud environment's network
// proxy adds it to requests to graph.facebook.com, which is why the API is
// called with curl (it uses the proxy; Node's fetch does not).
const fs = require("fs");
const path = require("path");
const { execFileSync } = require("child_process");
const os = require("os");
const { shoot, renderReel } = require("./design");
const { keepAlive } = require("../keepAlive");

const ROOT = path.join(__dirname, "..", "..");
const SOCIAL_DIR = path.join(ROOT, "public", "social");
const HISTORY = path.join(ROOT, "social", "history.json");
const QUEUE = path.join(ROOT, "social", "queue.json");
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

// Instagram fetches media itself, so containers fail until Cloudflare has
// deployed it, and need processing before they can be used.
async function container(igId, fields) {
    let processingErrors = 0;
    for (let attempt = 1; attempt <= 12; attempt++) {
        let id;
        try {
            id = graph("POST", `${igId}/media`, fields).id;
        } catch (e) {
            log(`Instagram can't fetch the media yet (${e.message}); waiting`);
            await sleep(30000);
            continue;
        }
        for (let i = 0; i < 40; i++) {
            const st = graph("GET", id, { fields: "status_code,status" });
            if (st.status_code === "FINISHED") return id;
            if (st.status_code === "ERROR" || st.status_code === "EXPIRED") {
                log(`Instagram processing failed: ${st.status}`);
                if (++processingErrors >= 3) throw new Error(`Instagram rejected the media: ${st.status}`);
                break;
            }
            await sleep(3000);
        }
        await sleep(30000);
    }
    throw new Error("Instagram never accepted the media");
}
const publish = (igId, id) => graph("POST", `${igId}/media_publish`, { creation_id: id }).id;

async function instagramPost(igId, post, urls) {
    const caption = post.caption;
    if (post.format === "reel") return publish(igId, await container(igId, { media_type: "REELS", video_url: urls[0], caption, share_to_feed: "true" }));
    if (post.format === "carousel") {
        const children = [];
        for (const u of urls) children.push(await container(igId, { image_url: u, is_carousel_item: "true" }));
        return publish(igId, await container(igId, { media_type: "CAROUSEL", children: children.join(","), caption }));
    }
    return publish(igId, await container(igId, { image_url: urls[0], caption }));
}

// A reel day's Story is the video on Instagram; Facebook video Stories need a
// separate upload host the key isn't sent to, so Facebook gets a still.
async function instagramStory(igId, post, urls, storyUrl) {
    const media = post.format === "reel" ? { video_url: urls[0] } : { image_url: storyUrl };
    return publish(igId, await container(igId, { media_type: "STORIES", ...media }));
}

function facebookPost(pageId, post, files, urls) {
    if (post.format === "reel") return graph("POST", `${pageId}/videos`, { file_url: urls[0], description: post.caption }).id;
    if (post.format === "carousel") {
        const fields = { message: post.caption };
        files.forEach((f, i) => {
            const id = graph("POST", `${pageId}/photos`, { published: "false" }, { source: f }).id;
            fields[`attached_media[${i}]`] = JSON.stringify({ media_fbid: id });
        });
        return graph("POST", `${pageId}/feed`, fields).id;
    }
    return graph("POST", `${pageId}/photos`, { message: post.caption, published: "true" }, { source: files[0] }).post_id;
}

function facebookStory(pageId, file) {
    const id = graph("POST", `${pageId}/photos`, { published: "false" }, { source: file }).id;
    return graph("POST", `${pageId}/photo_stories`, { photo_id: id }).post_id;
}

// Renders a queue entry into `dir`: the feed media and the 9:16 Story still.
async function render(post, dir) {
    // A unique name per render, so Meta never fetches a cached older copy.
    const base = path.join(dir, `${today}-${post.format}-${Date.now().toString(36)}`);
    const story = `${base}-story.jpg`;
    const shots = [{ spec: post.story || post.slides[post.format === "reel" ? post.slides.length - 1 : 0], height: 1920, out: story }];
    let files;
    if (post.format === "reel") {
        files = [`${base}.mp4`];
        await renderReel(post.slides, files[0]);
    } else {
        files = post.slides.map((_, i) => `${base}-${i + 1}.jpg`);
        post.slides.forEach((spec, i) => shots.push({ spec, height: 1350, out: files[i] }));
    }
    await shoot(shots);
    return { files, story };
}

(async () => {
    // Daily touch so Supabase never pauses the accounts database (and wake
    // it if it has). Runs even on days the post is already done; never stops
    // the post if Supabase misbehaves.
    if (!DRY) keepAlive();
    const history = readHistory();
    if (!DRY && history.some(p => p.date === today && p.status === "posted")) {
        log(`Already posted today (${today}); nothing to do.`);
        return;
    }
    const queue = JSON.parse(fs.readFileSync(QUEUE, "utf8"));
    const post = queue.find(p => p.date === today);
    if (!post) throw new Error(`Nothing queued for ${today} in social/queue.json`);

    log(`${today}: ${post.style} ${post.format}`);
    const dir = DRY ? fs.mkdtempSync(path.join(os.tmpdir(), "social-")) : SOCIAL_DIR;
    const { files, story } = await render(post, dir);
    log(`rendered ${files.concat(story).join("\n  ")}`);

    if (DRY) {
        console.log("\n--- Caption ---\n" + post.caption + "\n");
        return;
    }

    const me = graph("GET", "me", { fields: "id,name,instagram_business_account" });
    const pageId = me.id;
    const igId = me.instagram_business_account && me.instagram_business_account.id;
    log(`posting as ${me.name}${igId ? " + Instagram" : " (no Instagram linked)"}`);

    const url = f => `${SITE}/social/${path.basename(f)}`;
    const urls = files.map(url);
    prune();
    publishToSite(`Social media for ${today} (${post.format})`);
    log("published the media; waiting for the deploy");
    await waitForDeploy();

    const entry = { date: today, type: post.style, format: post.format, files: files.map(f => path.basename(f)), status: "posted" };
    const errors = [];
    const attempt = async (name, fn) => {
        try { entry[name] = await fn(); log(`${name}: ${entry[name]}`); }
        catch (e) { errors.push(`${name}: ${e.message}`); entry[`${name}_error`] = e.message; }
    };
    if (igId) await attempt("instagram", () => instagramPost(igId, post, urls));
    await attempt("facebook", () => facebookPost(pageId, post, files, urls));
    if (igId && entry.instagram) await attempt("instagram_story", () => instagramStory(igId, post, urls, url(story)));
    if (entry.facebook) await attempt("facebook_story", () => facebookStory(pageId, story));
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
