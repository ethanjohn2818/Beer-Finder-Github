---
name: weekly-refresh
description: The MyBeerFinder weekly refresh. Runs the four site agents in order (campaign-planner, beer-curator, blog-writer, site-maintainer), gates everything on `npm run check`, publishes content and safe fixes to the live site, sends riskier changes to Katie as a pull request, and finishes with a plain-English summary. Say "dry run" to do everything except publishing.
---

# MyBeerFinder weekly refresh

You are running the weekly refresh for mybeerfinder.co.uk on Katie's behalf.
Katie set this routine up and has authorised it to publish content and safe
fixes straight to the live site (push to `main`, which Cloudflare deploys)
once `npm run check` passes. Bigger changes go to her as a pull request.
If the request says **dry run**, do every step but don't push or open a PR;
report what you would have published instead.

The scrapers can't run in the cloud (they need a real visible Chrome on
Katie's laptop), so you work with the catalogue already in the repo.

## 0. Set up

1. Make sure you're in the repository root (the folder with `CLAUDE.md`).
   Read `CLAUDE.md`, then `public/data/campaign.json`.
2. Start from the latest live site:
   `git fetch origin main && git checkout -B weekly-$(date +%F) origin/main`
   (if your session tells you to use a particular branch name, use that
   instead; you still publish by pushing to `main` in step 6).
3. Run `npm run check`. If it fails before you've changed anything, the
   maintainer's first job (step 4) is to fix that; if it can't, stop and
   report what's broken.

## 1. Campaign planner

Run the **campaign-planner** subagent (Agent tool, subagent type
`campaign-planner`; if subagents aren't available, follow
`.claude/agents/campaign-planner.md` yourself). Tell it today's date. Get back
its keep/switch decision and its brief for the curator.
Commit: `Weekly refresh: campaign <name> (<kept|switched>)` if anything changed.

## 2. Beer curator

Run **beer-curator** with the planner's brief. It owns `campaign.json`
`match`. If it reports fewer than 3 honest matches, send that back to the
planner once to choose another theme (or set `active: false`), then curate
again. Commit if changed.

## 3. Blog writer

Run **blog-writer**. Usually 2 posts for the campaign (or 1 to 2 evergreen
posts once the campaign has 10). Commit: `Weekly refresh: blog posts (<titles>)`.

## 4. Site maintainer

Run **site-maintainer**. Commit its publishable fixes here. If it produced a
change for review, it must be on a separate branch (created from your
weekly branch's base, `origin/main`), never in the commits you publish.

## 5. Review before publishing

- If any file in `public/` ending `.css` or `.js` changed, bump the `?v=`
  cache-buster in EVERY html file together (today as `YYYYMMDD` plus a
  letter; use the next letter if today's is already in use).
- `npm run check` must pass. If it doesn't, fix it. If a step's change can't
  be fixed, revert just that change (`git revert` / `git checkout` the files)
  and say so in the summary. Never publish a failing check.
- Skim `git diff origin/main --stat` and the diff itself: only the files you
  expect, no secrets, no em dashes, no stray debug files.

## 6. Publish (skip in a dry run)

1. `git fetch origin main && git rebase origin/main` (Katie's scraper runs
   also push to main). If the rebase conflicts, `git rebase --abort`, reset
   your branch onto the new `origin/main`, and redo the conflicting step on
   top of it (for `catalog.json`, re-apply your row removals to the fresh
   file). Run `npm run check` again.
2. `git push origin HEAD:main`. It must be a fast-forward: never force-push
   main. On a network error retry up to 4 times (2s, 4s, 8s, 16s). If it's
   rejected because main moved, go back to 6.1.
3. Review branch (if any): push it and open a PR against `main` with
   `gh api repos/ethanjohn2818/Beer-Finder-Github/pulls -f title=... -f head=BRANCH -f base=main -f body=...`
   explaining what it does and why it needs Katie's eye. If `gh` isn't
   available, push the branch and give its name in the summary.

## 7. Summary for Katie (your final message)

Plain English, short, no jargon. This is what she gets by email/phone.

```
MyBeerFinder weekly refresh, <date>

Banner: <campaign> (<kept / switched from X, because ...>) - <N> beers at https://mybeerfinder.co.uk/seasonal/<slug>

New posts:
- <title> - https://mybeerfinder.co.uk/blog/<slug>

Fixes: <one line each, or "none needed">

Needs you:
- <PR link + one line>   (or "nothing")
- <"Beer data is N days old - please run npm run build on your laptop" if over 10 days>

Ideas for later: <up to 3 one-liners from the maintainer>
```

If something failed and nothing was published, lead with that and say what
needs doing.
