# Database audit report

Audit of 2026-12-13, against the eleven checks of the owner's `database-optimization-audit.md`.
That playbook was written for shops with checkout, payment and stock. Its checks are applied
here as they fit an hourly simulation that writes one event log, and one finding outside its
eleven checks is added (X1). Decisions: D-069. Ledger: `PREF_LOG.md` [DB1].

## Verdict: ACCEPTABLE WITH RISKS

The one blocker, X1, is fixed by migration `0002_cheap_reads`. The risks left are two major
findings, A1 and X2. Both are measured, and both are recommended rather than applied.

## Inventory

| What | Where |
|---|---|
| Engine | libSQL: Turso in production, a local file in development and tests (`packages/resource-access/src/db/index.ts`) |
| Query layer | Raw SQL with bound arguments, one resource access class per store (`packages/resource-access/src/*/index.ts`); the viewer API reads only (`apps/viewer-api/src/reader.ts`) |
| Migrations | Numbered files in `migrations/`, applied by `pnpm job migrate`, each in one transaction with its row in `schema_migrations`, checksummed, forward only |
| Connections | One client per process over HTTP; one job at a time (`concurrency: tick` in `.github/workflows/tick.yml`) |
| Critical operations | Writing a tick (the source of truth), publishing what the viewer shows, the model budget (`llm_usage`) |
| Production size, 18:00 UTC on 2026-12-13 | 775 events, 7 ticks, 3 runs, 1 checkpoint, 732 aliases, 466 observations |
| Write rate | About 100 events an hour (run records: 377 events in 3 hours, 396 in 4) |
| Free plan | 500 million rows read and 10 million rows written a month; every row a query scans counts as read |

## Checks

| ID | Result | Evidence | Fix (PREF tier) |
|---|---|---|---|
| X1 [B] Reads that grow with the log | **FAIL → fixed** | Each hourly run scanned whole tables. `counts()` read every event twice: `COUNT(*)`, then `at LIKE`, which no index can serve. `latestCompletedTick()` scanned and sorted `ticks` (plan: `SCAN ticks \| USE TEMP B-TREE`), up to five times a run. `recentRuns()` did the same to `runs`. On a synthetic year (876,000 events, 8,760 ticks and runs), those reads reach about 518 million rows a month during the fifth month, over the 500 million allowance. | Migration `0002_cheap_reads` adds a partial index for the latest completed tick, an index on `ticks.started_at`, and `runs (started_at, id)` in place of `runs_by_start`. It also adds a per-month event count in `kv` (`log.rows.YYYY-MM`), kept by an insert trigger; no table is added. `counts()` now uses ranges, not LIKE. After: 1 row for the latest tick, an index range for each month, no scan of events. Projected reads stay at roughly 10,000 rows a run (an estimate from the code), about 7 million a month, whatever the village's age. (T2) |
| A1 [M] Round trips per operation | **FAIL, measured minor** | `publishLived` reads and then writes each due citizen page one by one: up to 70 round trips a run (`packages/managers/src/broadcast/index.ts`). One round trip from the owner's machine to Turso took 324 ms. From the GitHub runner it is not measured. A run lasts 150 to 165 s, and most of that is the 60 s gap between model requests (`config/budgets.json`). | Recommended, not applied: `getCitizens(ids)` with one `IN (...)` read, and a `putCitizens` batch. That changes the published access contract, its fake and its contract suite. Apply it if runs come close to the hour. (T1) |
| A2 [B] Hot-row contention | PASS | `llm_usage` changes only through atomic `requests = requests + 1`, `tokens = tokens + ?` and `fallbacks = fallbacks + 1`. Ticks are idempotent by primary key, and a second writer of the same hour must bring the same seed. One tick runs at a time (concurrency group, never cancelled). The daily job makes no model requests (`model: 'usage-only'`), and its only write is an idempotent checkpoint. | — |
| A3 [M] What has to finish before the response | PASS | The viewer API only reads, one row a request. The job pings `HEALTHCHECK_URL` after its writes, never inside them. | — |
| A4 [M] Repeated joins on a hot read path | PASS | No joins on the read path. Each endpoint reads one prepared row by primary key from its `published_*` table, which is the denormalized "card" this check recommends. | — |
| A5 [B] Transaction held open across something slow | PASS | Every `inTransaction` body in the code (found, begin and write a tick, checkpoint, publish an hour, save an observation, resolve a hold, migrate) runs only database statements. Model and feed calls happen before or after. | — |
| B1 [B] Durability tiering | PASS | Every write is awaited. A tick is one transaction: its events and its `completed` row, or nothing. The manifest is published after the hours it names. | — |
| B2 [B] Isolation level match | PASS | SQLite transactions are serializable. Write transactions open as `write` (`BEGIN IMMEDIATE`). | — |
| B3 [M] Single owner per field | PASS | Each table is written by one resource access class. The viewer API holds a read-only token (S9.9), and its code may not call batch, transaction or migrate (`apps/viewer-api/src/sql.test.ts`). | — |
| C1 [M] History, not just current state | PASS | The log is append-only, enforced by triggers (S2.18). The `published_*` tables are derived and can be rebuilt from it. `llm_usage` keeps one row per model per day. Each run keeps its record. | — |
| C2 [B] Migration classification | PASS | `0001` creates the schema. `0002` is additive except one index, which is dropped and replaced by a wider one; no data changes shape. It was dry-run on a copy of production: applied, `replay --verify` matched every checkpoint, then a three-hour tick ran with the counter exact (1,019 counted, 1,019 stored). Rollback is a `0003` that drops the trigger and the new indexes, deletes the `log.rows.` keys and recreates `runs_by_start` (D-069). A first draft added a table, and gate check S2.17 (the tables are exactly those of 9.3) failed on it in CI, so the count moved into `kv`. The second dry run kept the counter exact (1,128 counted, 1,128 stored). | — |
| C3 [M] fsync / group commit | N/A | Turso is managed. | — |
| X2 [M] Rows-written gauge | **FAIL, recommended** | `rowsWrittenThisMonth` counts events, ticks, checkpoints and runs. It leaves out the published tables, feed items, registry, `kv` and `llm_usage`: about 60 more rows a run, so it reads low by roughly 40 %. At about 130,000 rows a month against 10 million (1.3 %), no alert is near. | Recommended: S11.3 should be read against Turso's own usage figures, or the gauge should be widened. (T1) |

## How the fix is held in place

- `packages/resource-access/src/event-log/contract.test.ts`: the query plans of the latest tick,
  the recent runs and the counts must use the new indexes. They must have no sort and no scan of
  `events`, `ticks` or `runs`.
- `packages/resource-access/src/db/db.test.ts`: the `log.rows.` counts must match the stored events. An
  insert that is skipped, refused or rolled back must count nothing. Events stored before the
  migration must be counted when it is applied.
- These tests fail when the indexes or the trigger are taken out of `0002`: 7 tests fail, checked
  on 2026-12-13.
