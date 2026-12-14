# Next steps: where the build stands, and how to finish it

Written 2026-12-14 at 09:00 UTC for whoever picks the work up: the owner, a new session, or
another agent. Read this first, then `docs/PROGRESS.md` (the evidence, stage by stage) and
`docs/RUNBOOK.md` (how to operate the village). The specification is `MODELORA.md`. It is on the
owner's machine only (P-001), and its Section 16 is the checklist.

## Where it stands

| Stage | State |
|---|---|
| 0 to 8 | Done; Gate 8 passed 2026-12-12 |
| 9, production | Done; Gate 9 passed 2026-12-13. The village was founded at 2026-12-13T13 and has been live since |
| 10, autonomy drills | S10.1 to S10.8 done (PROGRESS "Stage 10"). **S10.9 and S10.10 open** (below) |
| 11, go-live | Open: the 7-day hands-off run ends at about **13:00 UTC on 2026-12-20** |

**Human gates:**
- HG-0 to HG-6 are done.
- HG-7, the handover, is the last one (S11.5).

**Production readiness** (`docs/PRODUCTION_READINESS_REPORT.md`): READY WITH RISKS. Four
accepted majors remain: U-07, S-04, O-05, F-11.

## What runs by itself

| What | When | Started by |
|---|---|---|
| `tick.yml`: the hourly run | Minute 7 of every hour | cron-job.org "Modelora hourly tick" (D-068); GitHub's schedule as a second chance |
| `daily.yml`: checkpoint, backup to the `backups` branch, keep-alive | 03:23 UTC | cron-job.org "Modelora daily" (D-072) |
| `nightly.yml`: thirty-day scenario, year soak, replay of production, full mutation run (about 2.5 h) | 02:41 UTC | cron-job.org "Modelora nightly" (D-072) |
| `ci.yml`: `pnpm gate:9` on every push | On push | GitHub |
| `post-deploy.yml`: live smoke and headers | After CI passes on `main` | GitHub (`workflow_run`) |

**Alerts go to the owner by email:**
- a failed run (GitHub);
- a failed trigger (cron-job.org);
- 3 hours without a completed run (healthchecks.io, `HEALTHCHECK_URL`).

## What is left, and exactly how

Tick each item in `docs/PROGRESS.md` as `- [x] **S10.9** …` with its evidence: commands, run ids,
figures and dates. The gate checks look for exactly that form (`scripts/gate.ts`, `recorded()`).

### S10.9: the model budget in production (after 13:23 UTC on 2026-12-14)

24 hours after the founding, `llm_usage` must be within Section 8.5 for each model and day:
- at most 90 requests a day (`config/budgets.json`);
- at most 150,000 tokens a day.

Read it with the **read-only** token, from the repository root:

```
node --env-file=.env -e '
const {createRequire}=require("node:module");const r=createRequire(process.cwd()+"/packages/resource-access/package.json");
import(require("node:url").pathToFileURL(r.resolve("@libsql/client")).href).then(async({createClient})=>{
const db=createClient({url:process.env.TURSO_DATABASE_URL,authToken:process.env.TURSO_READONLY_TOKEN,intMode:"number"});
for (const row of (await db.execute("SELECT date, model_id, requests, tokens, fallbacks FROM llm_usage ORDER BY date, model_id")).rows) console.log(JSON.stringify(row))})'
```

At 07:30 UTC on 2026-12-14, 2026-12-13 read: `gpt-oss-120b` 10 requests and 21,431 tokens;
`gpt-oss-20b` 6 requests and 10,182 tokens. Well within.

### S10.10: one green Nightly

The owner started it by hand: run **49237357753** (07:41 UTC, 2026-12-14). A second, from the
cron-job.org test, is queued behind it (49246442227). Check:

```
curl -s -A "status-check" "https://api.github.com/repos/ericijeoma/modelora/actions/runs/49237357753" | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{const r=JSON.parse(s);console.log(r.status,r.conclusion,r.updated_at)})'
```

`completed success` closes S10.10. On a failure, the workflow opens an issue holding the failing
output; read it, fix the cause, and run Nightly again. The GitHub API allows 60 anonymous
requests an hour: poll sparingly.

### Gate 10

Once S10.9 and S10.10 are ticked, every item of Stage 10 is recorded:
1. Change `pnpm gate:9` to `pnpm gate:10` in `.github/workflows/ci.yml`.
2. When that CI run is green, run the owner-machine checks on the owner's machine (they need
   `.env`): `node scripts/gate.ts 10 --only S10.1`, and so on. Stage 10's checks are records, so
   this is quick.
3. Write `**Gate 10:** passed <date>. …` in PROGRESS, with the CI run id.

`tests/foundation/workflows.test.ts` fails if CI runs a lower gate than the highest one recorded
as passed.

### Stage 11 (from about 13:00 UTC on 2026-12-20)

| Item | Command (repository root, owner's machine) | Passes when |
|---|---|---|
| S11.1 seven days unattended | `pnpm check:production uptime` | "PASSED": 168 hours published, no gap over 3 h between completed runs, no run that exited 1 |
| S11.2 the log is sound | `pnpm job replay --verify` | "every checkpoint matches", exit 0. It only reads |
| S11.3 storage | `pnpm check:production storage` | "PASSED": projected month under 80 % of 10 million writes (0.1 % on 2026-12-13) |
| S11.4 status page | Open https://modelora-umber.vercel.app/status/ | No red tile, or each red tile explained in PROGRESS |
| S11.5 HG-7 | The owner reads `docs/RUNBOOK.md` and accepts | PROGRESS records "**HG-7 done**" with the owner's words |

Then:
1. `pnpm gate:11` (owner's machine, long: it re-runs every gate, mutation included).
2. Record `**Gate 11:** passed`.
3. Change CI to `pnpm gate:11`.
4. Write the final report in the format of `PREF.md` §7.

If S11.1 fails, the window starts again from the gap. Read the run logs and the status page, fix
the cause, and wait seven more days.

## Rules that must not be broken

- **`.env` points at the production database.**
  - Any `pnpm job …` without `--database local` or `--database file:<path>` acts on production.
  - Read production with `TURSO_READONLY_TOKEN`, or with `pnpm check:production`.
  - Run every destructive drill on a local copy (PROGRESS "Stage 10" says how a copy is made).
- **Never print, log or commit a secret.** Show names, or set/unset, only. The write token never
  goes to Vercel.
- **The owner commits and pushes.** An agent prepares the change, verifies it, and gives the
  commit command.
- **Every change is checked before it is handed over:**
  - typecheck, `pnpm lint`, SonarJS (recommended rules) on every changed TypeScript file,
    `pnpm arch`, `pnpm knip`;
  - `pnpm test`;
  - `pnpm test:e2e` when the viewer changes.
- **No warning or finding is ever silenced:** no `eslint-disable`, `NOSONAR` or `ts-ignore`. It is
  fixed in the code.
- **A check is never weakened to pass.** If a check is wrong, say why and record the change as a
  decision in `docs/DECISIONS.md`.
- **A migration reaches production by hand.** Run `pnpm job migrate` after CI passes and before
  the next run at :07 (RUNBOOK).
- **Each decision gets a D-record** in `docs/DECISIONS.md`. Each piece of work gets its evidence
  in `docs/PROGRESS.md`.
