// ---------------------------------------------------------------
// Keep the Supabase project awake.   Run:  npm run keepalive
//
// Supabase pauses free projects after about a week with too little activity
// (it happened on 30 Dec 2026: sign-in, ticks and the leaderboard went down).
// The daily social post (scripts/social/post.js) runs this first, so the
// project sees real traffic every day:
//   1. asks the Supabase Management API for the project's status, and if it
//      has been paused anyway, restores it and waits for it to come back;
//   2. calls the site's public `leaderboard` RPC with the publishable key
//      from public/auth.js (the same request a visitor's browser makes).
//
// Uses curl, not Node fetch: the cloud environment's proxy adds the Supabase
// access token for api.supabase.com. Without that token (e.g. on a laptop)
// step 1 is skipped and step 2 still runs.
//
//   npm run keepalive -- --check-only   report status, restore nothing
// ---------------------------------------------------------------

const fs = require("fs");
const path = require("path");
const { execFileSync } = require("child_process");

const REF = "xbjsmbnpcdtohutsofvg";
const API = `https://api.supabase.com/v1/projects/${REF}`;
const REST = `https://${REF}.supabase.co/rest/v1`;
const CHECK_ONLY = process.argv.includes("--check-only");

const log = m => console.log(`[keepalive] ${m}`);

function curl(args) {
    const out = execFileSync("curl", ["-s", "-m", "30", "-w", "\n%{http_code}", ...args], { encoding: "utf8" });
    const i = out.lastIndexOf("\n");
    return { status: Number(out.slice(i + 1)), body: out.slice(0, i) };
}

function projectStatus() {
    const r = curl([API]);
    if (r.status !== 200) return null;   // no token here, or API down
    try { return JSON.parse(r.body).status; } catch (e) { return null; }
}

function sleep(s) { execFileSync("sleep", [String(s)]); }

function wakeIfPaused() {
    let status = projectStatus();
    if (!status) { log("status: unknown (no Management API access here), skipping the restore check"); return true; }
    log(`status: ${status}`);
    if (status === "ACTIVE_HEALTHY") return true;
    if (/INACTIVE|PAUSED/.test(status)) {
        if (CHECK_ONLY) { log("project is paused (check only, not restoring)"); return false; }
        const r = curl(["-X", "POST", `${API}/restore`, "-H", "Content-Type: application/json", "-d", "{}"]);
        log(`project was paused, restore requested (HTTP ${r.status})`);
        if (r.status >= 300) return false;
    }
    // Restoring (or any other in-between state) takes a few minutes.
    for (let i = 0; i < 40 && status !== "ACTIVE_HEALTHY"; i++) {
        sleep(20);
        status = projectStatus() || status;
    }
    log(`status now: ${status}`);
    return status === "ACTIVE_HEALTHY";
}

function touch() {
    const auth = fs.readFileSync(path.join(__dirname, "..", "public", "auth.js"), "utf8");
    const key = (auth.match(/sb_publishable_[A-Za-z0-9_-]+/) || [])[0];
    if (!key) { log("no publishable key found in public/auth.js"); return false; }
    const r = curl(["-X", "POST", `${REST}/rpc/leaderboard`, "-H", `apikey: ${key}`,
        "-H", `Authorization: Bearer ${key}`, "-H", "Content-Type: application/json", "-d", "{}"]);
    let rows = "?";
    try { rows = JSON.parse(r.body).length; } catch (e) { /* not JSON */ }
    log(`leaderboard RPC: HTTP ${r.status}, ${rows} hunter(s)`);
    return r.status === 200;
}

function keepAlive() {
    let ok = false;
    try { ok = wakeIfPaused() && touch(); }
    catch (e) { log(`failed: ${e.message}`); }
    log(ok ? "Supabase is awake." : "WARNING: Supabase did not answer properly; sign-in and the leaderboard may be down.");
    return ok;
}

module.exports = { keepAlive };

if (require.main === module) process.exitCode = keepAlive() ? 0 : 1;
