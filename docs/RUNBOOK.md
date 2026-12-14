# Runbook

How to run Modelora, and what to do when something needs you. For "where is the code for X",
see `docs/WHERE_TO_FIX.md`. For why things are as they are, `docs/DECISIONS.md`.

## The one rule to remember

**Every `pnpm job` command that uses a database goes to production when it is not told
otherwise.** On a machine whose `.env` sets `TURSO_DATABASE_URL`, a command without `--database`
reads and writes the production database. Locally, always say which file:

```
pnpm job <command> --database local            # the file .data/modelora.db
pnpm job <command> --database file:<path>      # any other local file
```

`demo-seed` never uses a remote database, and `pnpm dev` and `pnpm serve` read a local file only.
Secrets are never printed by any command: `pnpm job doctor` shows names and pass or fail only.

## Exit codes

| Code | Means | What to do |
|---|---|---|
| 0 | Done; nothing needs attention | Nothing |
| 1 | A bug or a configuration error. Nothing was written for the failing hour | Read the run's log: the last `error` line names the component, the key and the file. Fix, then let the next scheduled run catch up |
| 2 | Done, but something needs the owner | Open the status page: the Feeds, Model and Holds tiles say what |

## What runs by itself

| Workflow | When | Does |
|---|---|---|
| `tick.yml` | 7 minutes past every hour, and by hand | `pnpm job tick`: lives every missing hour up to the lead, publishes, records a `runs` row. With the repository variable `MODELORA_PAUSED=true` it runs `tick --paused` instead: nothing is simulated, status `paused` is published |
| `daily.yml` | 03:23 UTC, and by hand | `pnpm job daily`: checks the day's checkpoint, exports the previous day's log to the `backups` branch, reports budgets, and re-enables the scheduled workflows |
| `nightly.yml` | 02:41 UTC, and by hand | Full mutation run, soak, scenario, and `replay --verify` against production (read-only). Opens an issue when it fails |
| `ci.yml` | Every push and pull request | The gate of the highest finished stage, the secret scan, and the dependency audit |

A failed workflow run emails the repository owner (GitHub's own notification).

### The hourly trigger

GitHub runs scheduled workflows on a "best effort" basis: on this repository the hourly schedule of
`tick.yml` fired once in sixteen hours (D-068). So an outside clock starts the Tick every hour,
through the same API as the Run workflow button. The schedule in `tick.yml` stays as a second
chance; a tick that finds its hours already lived does nothing (7.9).

Set it up once:

1. **A token that can start workflows, and nothing else.** GitHub → your picture → Settings →
   Developer settings → Personal access tokens → Fine-grained tokens → Generate new token. Name it
   `modelora-tick`; expiration one year; Repository access: only `modelora`; Permissions →
   Repository permissions → **Actions: Read and write**. Leave every other permission at No access.
   Copy the token: GitHub shows it once.
2. **An hourly call.** At cron-job.org (free), create a job:
   - URL: `https://api.github.com/repos/ericijeoma/modelora/actions/workflows/tick.yml/dispatches`
   - Schedule: every hour at minute 7.
   - Advanced → Request method **POST**; Request body `{"ref":"main"}`; Headers:
     `Accept: application/vnd.github+json`, `Authorization: Bearer <the token>`,
     `X-GitHub-Api-Version: 2022-11-28`, `Content-Type: application/json`.
   - A good call answers **204** (No Content). Use the job's "Test run" to see it, then check that a
     Tick run appears under Actions.
3. **The daily and nightly runs, the same way** (D-072). The schedules of `daily.yml` and
   `nightly.yml` are as unreliable as the hourly one. Make two more jobs at cron-job.org, copies of
   the hourly one with the same token, headers and body. Set each job's time zone to UTC, or
   convert the times:
   - `…/actions/workflows/daily.yml/dispatches`, every day at **03:23 UTC**: the checkpoint, the
     backup export, and the keep-alive;
   - `…/actions/workflows/nightly.yml/dispatches`, every day at **02:41 UTC**: the full checks and
     the live checks.
4. **When the token expires**, make a new one the same way and paste it into the three jobs.

The token can start a workflow of this repository and read their runs; it cannot read or change
code, secrets or settings. If it ever leaks, delete it under Fine-grained tokens: the village goes
on with the schedule of `tick.yml` and a manual Run workflow until a new one is set.

### The alert drill (HG-6)

Use it to check that a failed run reaches you.
1. Go to Actions → Tick → Run workflow.
2. Tick **Alert drill** and press Run workflow.
3. The run fails in its first step. It checks nothing out, reads no secret and leaves the village
   untouched.
4. GitHub's "Run failed" email for it should arrive within a few minutes. If it does not, check
   Settings → Notifications → Actions on GitHub ("Send notifications for failed workflows only")
   and the email address it sends to.

The next hourly run is unaffected.

## Every command of the job (MODELORA.md 14.1)

### `pnpm job doctor`
Checks the environment, the configuration, the rules data, that the database answers, and the
schema version. Prints each check's name and PASS or FAIL, never a value. Run it first whenever
something seems wrong. Exits 1 when a check fails.

### `pnpm job migrate`
Applies pending migrations to the database. Safe to run again: it applies only what is missing
and says "schema version: N". Run once before founding, and after an update that adds a
migration. `pnpm db:migrate` does the same for a local file only.

A tick refuses a database whose schema version is not the one its code expects ("run `pnpm job
migrate`"). So, when a push adds a file to `migrations/`:
1. Wait for CI to pass.
2. Run `pnpm job migrate` against production. Use a machine whose `.env` holds the write token.
3. Do both before the next hourly run, at minute 7.

A tick that starts in between fails, the alert email arrives, and the next one succeeds once the
migration is in.

### `pnpm job found --dry-run` / `--confirm`
`--dry-run` computes the founding cast from the live catalog and the story counts and prints it,
writing nothing. `--confirm` founds the village: it writes the Founding Hour. **This cannot be
undone** (HG-5): run `--dry-run` first and read the cast. Options: `--now <iso>`,
`--feeds live|fixture:<dir>`.

### `pnpm job tick [--now <iso>] [--feeds live|fixture:<dir>] [--model live|fake] [--paused]`
One run: News, Town and Broadcast for every hour that is missing, up to the lead. This is what
`tick.yml` runs every hour. Running it twice for the same hour changes nothing. After a long gap
it writes one `world.time_skipped` event and resumes at the current hour. `--paused` publishes
status `paused` and simulates nothing. Locally, add `--database local`, and `--model fake` to
spend no model budget.

### `pnpm job daily [--now <iso>] [--backups <dir>]`
The day's housekeeping: checks the checkpoint, exports the previous day's log (compressed) for
backup, and reports budgets. `daily.yml` commits the export to the `backups` branch.

### `pnpm job replay --verify`
Rebuilds the village from the event log and compares its hash with every checkpoint. Exits 0
when they all match. Run it against production (read-only) when anything seems inconsistent;
`nightly.yml` runs it every night.

### `pnpm job scenario thirty-days`
Lives the thirty scripted days of Section 11.4 on fakes and checks every assertion. A developer
check: run it after changing rules or engines. Exits 0 when every assertion holds.

### `pnpm job soak --days <n> --seed <s>`
Lives `n` days on fakes with a seed and checks the bands of Section 11.5 (moods, deaths,
storylines, arguments). `pnpm job soak --days 365 --seed 1` is the year the gate runs.

### `pnpm job redact <eventId> --reason <text> [--line <n>]`
Takes down a published scene, or one line of it: appends `moderation.redacted` and republishes
the hour with a new `rev`, so caches fetch the new text. Use it when a line must come down. The
event id is in the hour's published scene (`id`).

### `pnpm job release-hold <id>`
Applies a quarantined change. When the catalog changes in a way that looks like a glitch (many
models vanishing at once, for example), the change is held and the Holds tile on the status page
turns red with its id. Read what it is; if it is real, release it with this command. Holds that
are not released are kept, not lost.

### `pnpm job pause` / `pnpm job resume`
Sets or clears the `kv.paused` flag in the database. A paused village publishes status `paused`
and shows the paused banner; on `resume` the next run catches up. The repository variable
`MODELORA_PAUSED` pauses the scheduled runs without touching the database.

### `pnpm job demo-seed [--now <iso>] --database file:<path>`
Local only. Founds a village in a local file from the saved real model catalog
(`scenarios/fixtures/openrouter-models.json`), ranked by the saved story counts
(`scenarios/demo/story-counts.json`), and lives 72 hours with no news and no model: the lines
come from `rules/templates.json`. Takes a minute or two. Then `pnpm serve --database file:<path>`
and open http://127.0.0.1:4173. The village is live for about two hours after `--now`.

## Looking at the village on this machine

```
pnpm job demo-seed --database file:.data/review.db     # a village to look at
pnpm viewer:build
pnpm serve --database file:.data/review.db              # http://127.0.0.1:4173
pnpm dev --database file:.data/review.db                # the same, with the page rebuilt as you edit
pnpm viewer:shots                                       # pictures of the page in many moods: .data/review/
pnpm viewer:art                                         # every picture the village draws: .data/art/
```

## When something is wrong

| You see | Do |
|---|---|
| The site says `QUIET` or `ASLEEP` | Status page Heartbeat tile. GitHub Actions: did `tick.yml` run? Is `MODELORA_PAUSED` set? Start a tick run by hand |
| An email about a failed run | Open the run; follow the exit code above, then `docs/WHERE_TO_FIX.md` |
| A red Holds tile | Read the hold; `pnpm job release-hold <id>` if the change is real |
| A red Model tile | A model may be retired or out of budget. `config/models.json` (replace a retired id); `config/budgets.json` |
| A red Feeds tile | `pnpm test:live:feeds` shows which source fails. Set `"enabled": false` for it in `config/feeds.json` until it is back; docs/VERSIONS.md lists checked replacements |
| A line that must come down | `pnpm job redact <eventId> --reason "..."` |
| The scheduled runs stopped altogether | GitHub disables schedules after 60 days without activity. Re-enable them in the Actions tab; the daily run normally prevents it |
| The state looks wrong | `pnpm job replay --verify` (against production, read-only) |
| A failed CI run | Its log names the check (`FAIL  S…`). After a fix, repeat that check alone: `node scripts/gate.ts <stage> --only <item>`, for example `node scripts/gate.ts 5 --only S5.10`; then the whole gate |

## Restoring from a backup

The `backups` branch holds the compressed exports of the event log, one per day, under `log/`
(what `pnpm job daily --backups <folder>` writes). To rebuild the village from them into a new
local file, and prove the result whole:

```
pnpm db:restore <backup folder> .data/restored.db        # a new local file only
pnpm job replay --verify --database file:.data/restored.db
```

## The contact form

Visitors write through **About → Write to the maintainer**. Each message is emailed to `CONTACT_TO` through
Resend; nothing is stored (D-073).

- **Settings (Vercel only):** `RESEND_API_KEY` and `CONTACT_TO`. Without both, the form answers
  "the contact form is not set up". After changing either, redeploy, so the function reads the new
  values.
- **The sender** is `onboarding@resend.dev`. Resend delivers from it only to the address the
  Resend account was opened with, so `CONTACT_TO` must be that address. To receive at another
  address, verify a domain in Resend, then change `RESEND_FROM` in
  `apps/viewer-api/src/resend.ts` to an address of it.
- **If messages stop arriving:** check that the visitor saw "Thank you" (sent) and not "Not sent".
  Then:
  - look at the Resend dashboard (Emails, Logs);
  - look at Vercel's function logs: `contact.not_sent` names Resend's status;
  - the Resend free plan sends 100 emails a day.
- **Spam:** robots that fill the hidden field are dropped silently, and an address may send 3
  messages per 10 minutes. A flood needs a rate-limit rule on `/api/v1/contact` in Vercel →
  Firewall.

## Targets: recovery, service levels, performance

| Target | Value | How it is met, and checked |
|---|---|---|
| RPO (most data that may be lost) | 24 hours of the log | The daily export to the `backups` branch at 03:23 UTC. Turso's free plan also keeps one day of point-in-time restore, so within a day nothing is lost |
| RTO (longest the village may stay down) | 4 hours | A failed run alerts at once (GitHub email); no completed run for 3 hours alerts (healthchecks.io). A restore takes minutes (above), and a run then catches up by itself |
| Freshness SLO | A completed hourly run at least every 3 hours, over any 7 days | `pnpm check:production uptime` (S11.1). Error budget: a gap over 3 hours is a breach. After one, the next change to the job waits until its cause is written in `docs/PROGRESS.md` |
| Site availability | The page and `/api/v1/manifest` answer 200 | `pnpm check:live smoke` after every production deployment (`post-deploy.yml`) |
| API latency (origin, without the CDN) | p95 under 300 ms at 50 requests in flight; errors under 1 % | Load test of the built API on 2026-12-13: p95 29 ms at 25 in flight, 50 ms at 50, no errors (`docs/PRODUCTION_READINESS_REPORT.md`, S-30) |
| Page | LCP under 2.5 s, CLS under 0.1, INP under 200 ms; first frame under 4 s; initial JavaScript at most 500 KB compressed | Lab measurement (report, F-10); `pnpm viewer:size` and the first-frame test in CI (S7.33) |
| Model use | At most 90 requests and 150,000 tokens per model per day | The budget guard (`config/budgets.json`); the Model tile turns red at 80 % |
| Storage | Row writes under 80 % of the free 10 million a month; reads under 500 million | `pnpm check:production storage` (S11.3); D-069 keeps reads flat |

## Rolling back

| What | How |
|---|---|
| The site (page and API) | In Vercel, open the project, then **Deployments**, then the last good deployment, then **Instant Rollback**. The site serves it within seconds; the database is not touched. Then revert the bad commit on `main`, so the next push does not bring it back |
| The hourly job | Revert the bad commit on `main` (`git revert <commit>` and push). Every run checks out `main`, so the next run uses the reverted code |
| A migration | Migrations are forward only. Write the next numbered migration to undo it (D-069 gives the one for `0002`), apply it with `pnpm job migrate`, then deploy the code that matches |
| A published line | `pnpm job redact <eventId> --reason <text> [--line <n>]` |

After any rollback, run `pnpm check:live smoke https://modelora-umber.vercel.app`, and check that
the next hourly run is green.

## Secrets

Names only; the values live in `.env` on the owner's machine, in GitHub Actions secrets, and on
Vercel (`docs/HUMAN_INPUTS.md`). `TURSO_AUTH_TOKEN` (write) goes to GitHub only, never to
Vercel; the site reads with `TURSO_READONLY_TOKEN`. `pnpm env:check` shows which are set.
GitHub holds four secrets: `LLM_API_KEY`, `TURSO_DATABASE_URL`, `TURSO_AUTH_TOKEN` (for the
hourly tick) and `TURSO_READONLY_TOKEN` (for the daily and nightly runs, which only read; D-060).

## The Vercel function

The viewer API runs on Vercel as one generated file, `api/index.js`: `apps/viewer-api` bundled
with everything it needs (D-061). After changing anything under `apps/viewer-api`,
`packages/contracts` or `packages/utilities`, run `pnpm build:api` and commit `api/index.js` with
the change. The unit tests fail while the file is out of date (`tests/deploy/vercel-function.test.ts`).
A 500 page saying `FUNCTION_INVOCATION_FAILED` means the function did not start: read the error
in Vercel → the project → Logs. A 503 with "the village records cannot be read just now" means it
started but could not read the database; the cause is in the same log.

## Checking the live site

`pnpm check:live <smoke|headers> https://modelora-umber.vercel.app` reads the live site as a visitor
does, and changes nothing.

- `smoke` (S9.7): the manifest answers 200, validates and names a founding hour; in a headless
  browser the page draws the village, shows no problem, has Chronicle entries and the disclaimer,
  logs no console error, and asks nothing of another site.
- `headers` (S9.8): each of the seven endpoints of 9.4 answers 200 and validates, and is cached as
  9.4 says. Vercel's CDN keeps an answer for its `s-maxage` and hands the browser
  `public, max-age=0`; hours and states keep `max-age=31536000, immutable`. So each endpoint is
  asked twice: the second answer must come from the CDN (`X-Vercel-Cache: HIT` or `STALE`) with an
  `Age` no longer than its lifetime.

Each line says PASS or FAIL; the command exits 1 on any failure.

## Weekly, monthly

Weekly: open `/status`. If every tile is non-red, do nothing. Monthly: check the free-plan terms
of Groq, Turso and Vercel (MODELORA.md 18).
