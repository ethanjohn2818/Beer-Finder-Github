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

## Running unattended

Nobody is watching this run, and nobody can answer a question.
- **The run ends the moment your turn ends.** Anything still running in the
  background is killed and nothing wakes you up again. Never end your turn to
  "wait for a notification"; don't use background tasks, sleeps or scheduled
  check-ins. Keep working until step 7's summary is written.
- **So do every step yourself: don't spawn subagents.** For each step, read
  that role's file in `.claude/agents/` and carry it out directly in this
  session. (The Agent tool can move a subagent to the background even when
  you ask for the foreground, and a background subagent dies with the run.
  Both early test runs were lost this way.) Subagents are only safe when a
  person is watching the session.
- Never stop to ask. Make the safest reasonable choice, carry on, and note
  the choice in your summary.
- Use only non-destructive git: no `checkout -B`, `reset --hard`,
  `branch -D`, `clean`, or force pushes. Create branches with
  `git switch -c` from an up-to-date base.
- If a command is refused by a permission check, don't try to get round it
  another way. Finish the rest, and quote the refusal in your summary.
- **Never lose the week's work.** If publishing to `main` fails for any
  reason (refused, conflicts you can't resolve, check failing), push your
  commits to a `weekly-YYYY-MM-DD` branch instead and open a PR (step 6.3),
  so Katie can publish it with one click.

## 0. Set up

1. Make sure you're in the repository root (the folder with `CLAUDE.md`).
   Read `CLAUDE.md`, then `public/data/campaign.json`.
2. Start from the latest live site, non-destructively:
   `git fetch origin main`, then `git switch -c weekly-$(date +%F) origin/main`
   (if that branch name exists, add `-2`). If your session gives you a
   branch name to use, use it; you still publish by pushing to `main` in
   step 6.
3. Run `npm run check`. If it fails before you've changed anything, the
   maintainer's first job (step 4) is to fix that; if it can't, finish the
   other steps anyway and report what's broken.

## 1. Campaign planner

Do the **campaign-planner** role: follow `.claude/agents/campaign-planner.md`
(in a watched session you may run it as the `campaign-planner` subagent). Tell it today's date. Get back
its keep/switch decision and its brief for the curator.
Commit: `Weekly refresh: campaign <name> (<kept|switched>)` if anything changed.

## 2. Beer curator

Do the **beer-curator** role (`.claude/agents/beer-curator.md`) with the planner's brief. It owns `campaign.json`
`match`. If it reports fewer than 3 honest matches, send that back to the
planner once to choose another theme (or set `active: false`), then curate
again. Commit if changed.

## 3. Blog writer

Do the **blog-writer** role (`.claude/agents/blog-writer.md`). Usually 2 posts for the campaign (or 1 to 2 evergreen
posts once the campaign has 10). Commit: `Weekly refresh: blog posts (<titles>)`.

## 4. Site maintainer

Do the **site-maintainer** role (`.claude/agents/site-maintainer.md`). Commit its publishable fixes here. If it produced a
change for review, it must be on a separate branch (created from your
weekly branch's base, `origin/main`), never in the commits you publish.

## 5. Review before publishing

- If any file in `public/` ending `.css` or `.js` changed, bump the `?v=`
  cache-buster in EVERY html file together (today as `YYYYMMDD` plus a
  letter; use the next letter if today's is already in use).
- Run `npm run pages` (rebuilds the generated beer/hop/brewery/A to Z/deals
  pages and their sitemap block; needed after any data edit or `?v=` bump),
  then `git add -A public/beer public/beers public/deals public/gifts
  public/hops public/brewery public/sitemap.xml public/_redirects`. Those folders can show hundreds of
  changed files; that's expected.
- `npm run check` must pass. If it doesn't, fix it. If a step's change can't
  be fixed, revert just that change (`git revert` / `git checkout` the files)
  and say so in the summary. Never publish a failing check.
- Skim `git diff origin/main --stat` and the diff itself: only the files you
  expect, no secrets, no em dashes, no stray debug files.

## 6. Publish (skip in a dry run)

1. `git fetch origin main && git rebase origin/main` (Katie's scraper runs
   also push to main). If the rebase conflicts, `git rebase --abort`, make a
   new branch from the fresh `origin/main` (`git switch -c weekly-DATE-2
   origin/main`), `git cherry-pick` your commits onto it, and redo any
   conflicting change by hand (for `catalog.json`, re-apply your row
   removals to the fresh file). Run `npm run check` again.
2. `git push origin HEAD:main`. It must be a fast-forward: never force-push
   main. On a network error retry up to 4 times (2s, 4s, 8s, 16s). If it's
   rejected because main moved, go back to 6.1.
3. Review branch (if any), or the whole week's work if step 6.2 couldn't
   publish: push the branch and open a PR against `main` with
   `gh api repos/ethanjohn2818/Beer-Finder-Github/pulls -f title=... -f head=BRANCH -f base=main -f body=...`
   explaining what it does and why it needs Katie's eye. If `gh` isn't
   available, push the branch and give its name in the summary.
4. Confirm: `git fetch origin main && git log --oneline -5 origin/main`
   shows your commits (or the PR exists). Say which in the summary.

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
