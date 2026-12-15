# PROGRESS.md

> Picking the work up? Read `docs/NEXT_STEPS.md` first: where the build stands, what is left, and exactly how to finish it.

One entry per checklist item of MODELORA.md Section 16: the item ID, the date, the command run,
and the result. An item is ticked only after its check passed. Secret values never appear here.

Legend: `[x]` check passed · `[ ]` not yet passed · `[!]` passed with a note the owner should read.

---

## Human gates

| Gate | Status | Evidence |
|---|---|---|
| HG-0 | **HG-0 done** (2026-12-10) | `docs/HUMAN_INPUTS.md` line 1: repository folder is this one, the repository will be public, `LLM_API_KEY` is in `.env`. Verified by S0.2, S0.5, S0.6 |
| HG-1 | **HG-1 done** (2026-12-10) | `docs/HUMAN_INPUTS.md` line 2. Names verified: `pnpm exec node scripts/env-status.mjs TURSO_DATABASE_URL TURSO_AUTH_TOKEN TURSO_READONLY_TOKEN` printed all three as `set`, exit 0. Reachability is proved later at S3.11 and S3.12 |
| HG-2 | **HG-2 done** (2026-12-10) | `docs/HUMAN_INPUTS.md` lines 3 to 5: both models 30 RPM, 1K RPD, 8K TPM, 200K TPD; live calls may begin. Budget comparison in `DECISIONS.md` D-006; tested at S3.14 |
| HG-3 | **HG-3 done** (2026-12-11) | The owner looked at the local page and answered with thirteen changes (Stage 7 below, `DECISIONS.md` D-058). Contact stays anonymous |
| HG-4 | **HG-4 done** (2026-12-12) | Repository pushed to the public `github.com/ericijeoma/modelora`; site imported into Vercel at `https://modelora-umber.vercel.app`. The owner confirmed on 2026-12-12 that all the keys are added: Actions secrets `LLM_API_KEY`, `TURSO_DATABASE_URL`, `TURSO_AUTH_TOKEN`, `TURSO_READONLY_TOKEN` (the fourth, D-060), variable `MODELORA_PAUSED=false`; Vercel `TURSO_DATABASE_URL` and `TURSO_READONLY_TOKEN` |
| HG-5 | **HG-5 done** (2026-12-13) | The owner approved the dry-run cast after the story search was fixed (D-065): "This list is better", and "if the CI passes, then found the village". CI passed on b2c0a5d at 13:15 UTC; founded at 13:23 UTC |
| HG-6 | **HG-6 done** (2026-12-13) | Alert drill: Tick run 49155997133 (workflow_dispatch with `drill`, 19:52 UTC) failed in its "Alert drill" step, and every later step was skipped. The owner confirmed: "i got the email". GitHub emails the owner on failed runs; cron-job.org emails if the hourly trigger fails or is disabled. Dead-man switch: a healthchecks.io check (period 1 h, grace 2 h, email), its ping URL in the Actions secret `HEALTHCHECK_URL`; the owner saw "last ping 52 seconds ago" after the 20:07 run |
| HG-6, HG-7 | Not reached | |

---

## Stage 0: Site survey

- [x] **S0.1** HG-0 is answered. 2026-12-10. The reply "HG-0 done" is recorded in the table above,
  taken from `docs/HUMAN_INPUTS.md`.
- [x] **S0.2** Git repository. 2026-12-10. `git rev-parse --is-inside-work-tree` → `true`.
- [!] **S0.3** Node.js Active LTS, 22 or higher. 2026-12-10. `pnpm exec node -v` → `v26.15.0`
  (Active LTS "Lithium", `DECISIONS.md` V-3.1).
  **Note for the owner:** a bare `node -v` prints `v24.13.0`, the system-wide install, which moved to
  Maintenance LTS on 2026-10-20. The project pins Node.js 26 through `devEngines.runtime`, so every
  `pnpm` command runs on 26.15.0. See `DECISIONS.md` D-001.
- [x] **S0.4** pnpm available. 2026-12-10. `pnpm -v` → `11.1.0`, exit 0.
- [x] **S0.5** `.env` exists and is ignored. 2026-12-10. `git check-ignore .env` → `.env`.
- [x] **S0.6** `LLM_API_KEY` is set. 2026-12-10. `pnpm exec node scripts/env-status.mjs LLM_API_KEY`
  → `LLM_API_KEY: set`, exit 0. Nothing else printed.
- [x] **S0.7** `MODELORA.md` at the repository root. 2026-12-10. `test -f MODELORA.md` → exit 0.
  (The file is git-ignored by the owner; see `DECISIONS.md` P-001.)
- [x] **S0.8** `docs/PROGRESS.md`, `docs/DECISIONS.md`, `docs/VERSIONS.md` exist. 2026-12-10.
  `test -f` on each → exit 0.
- [x] **S0.9** Tool maintenance check. 2026-12-10. `docs/VERSIONS.md` lists all 14 tools named in
  Sections 4.6, 9, 11, 13, 15 with version and release date; the oldest newest-release is gitleaks
  8.30.1 (2026-03-21), inside the 24-month window. No substitutions. One version held back
  (TypeScript 6.0.3, `DECISIONS.md` D-002).
- [x] **S0.10** VERIFY entries for Sections 3 and 14. 2026-12-10. MODELORA.md has 5 VERIFY marks in
  those sections (lines 86, 117, 1148, 1154, 1155). `docs/DECISIONS.md` has 5 dated entries with URLs:
  V-3.1, V-3.3, V-14.2, V-14.3a, V-14.3b.

**Gate 0:** passed 2026-12-10 (all items ticked; S0.3 carries a note).

---

## Stage 1: Blueprint

All checks below were run on 2026-12-10. `pnpm test` → 3 files, 55 tests, all passed.

- [x] **S1.1** Workspace skeleton with nine packages. `pnpm install --frozen-lockfile` → exit 0.
  `pnpm -r list --depth -1` → nine `@modelora/*` packages.
- [x] **S1.2** Strict TypeScript. `pnpm typecheck` → exit 0. Test "TypeScript strictness (S1.2)" in
  `tests/blueprint/workspace.test.ts` asserts the five flags are `true`.
- [x] **S1.3** Config schemas. `pnpm config:validate` → "config: 4 files valid", exit 0. Tests
  "rejects one wrong value in … and names the key" pass for all four files.
- [x] **S1.4** Rules schemas. `pnpm rules:validate` → "rules: 13 files valid", exit 0.
- [x] **S1.5** 20 signal kinds. Test "has exactly the 20 kinds of Section 6.4" passes.
- [x] **S1.6** Envelope and 43 event types. Tests "has one payload schema for each of the 43 event
  types", "has exactly the envelope fields of Section 9.1" and "allows an empty cause list only
  where Section 9.1 allows it" pass.
- [x] **S1.7** Vocabularies. Test "has the right number of …" passes for 16 verbs, 9 faculties,
  8 emotions, 5 needs, 5 town moods, 10 jobs, 11 storyline types.
- [x] **S1.8** Village state schema. Test "validates a sample state" passes.
- [x] **S1.9** Published schemas. Tests "validates a sample of …" pass for all 7 endpoints.
- [x] **S1.10** Interfaces. `packages/contracts/src/trace.ts` composes the 6 resource access, 3
  engine and 3 manager interfaces into the three call chains; `pnpm typecheck` → exit 0.
- [x] **S1.11** Rulebook covers all 20 signal kinds. Test "has an entry for all 20 signal kinds" passes.
- [x] **S1.12** Templates. Test "has 3 or more lines for each of the 144 combinations" passes (432 lines).
- [x] **S1.13** Features. Test "has at least one row for each of the 9 faculties" passes.
- [x] **S1.14** Real feed responses saved on 2026-12-10: `scenarios/fixtures/openrouter-models.json`
  (474 entries) and `scenarios/fixtures/hn-search.json` (20 hits). Tests under "saved real feed
  responses (S1.14)" parse both.
- [x] **S1.15** `scenarios/fixtures/identity-expected.json`. Tests "holds 40 distinct ids, all from
  the saved catalog" and "covers all six situations of the table in Section 6.2" pass.
- [x] **S1.16** Architecture rules. `pnpm arch` → "no dependency violations found", exit 0. Test
  "names one rule for each of R1 to R8, R11 and R12" passes.
- [x] **S1.17** `docs/ARCHITECTURE.md`. Test "has a heading for each of Sections 4.1 to 4.6" passes.

**Gate 1:** passed 2026-12-10. `pnpm gate:1` → "gate:1 PASSED: 17 passed, 0 failed, 0 not applicable", exit 0.

## Stage 2: Foundation

- [x] **S2.1** ESLint with `typescript-eslint` strict type-checked rules and the bans of 12.1.
  `pnpm lint` → exit 0.
- [x] **S2.2** `pnpm lint:selftest` → "all 11 planted violations were caught", exit 0. Planted: empty
  catch, a catch that swallows, `any`, floating promise, `console.log`, non-exhaustive switch, and
  `Date.now()`, `Math.random()` and a `node:` import inside `engines/src/simulating`; two controls
  (clean code passes; `Date.now()` outside the Simulating engine is allowed).
- [x] **S2.3** `pnpm arch:selftest` → "all 10 planted violations were caught", exit 0. Each plant
  made `depcruise` exit 1 and name its own rule (R1 to R8, R11, R12); the untouched copy passed.
- [x] **S2.4** `pnpm test` → exit 0 (27 files, 450 tests when counted at Gate 3, 2026-12-10).
- [x] **S2.5** `pnpm test:selftest` → the failing property failed the run and printed
  `seed: 1975563250` and `Counterexample: [1000]`.
- [x] **S2.6** `pnpm mutate --scope utilities --full` → mutation score 92.01 (minimum 80), exit 0.
- [x] **S2.7** `pnpm test:coverage` → exit 0: lines 98.7 %, branches 92.9 % for `packages/*`
  (minimum 90). Proved to bite: with the branch minimum raised to 99 the same command exits 1.
- [x] **S2.8** `errors.test.ts` passes: the six typed errors.
- [x] **S2.9** `logging.test.ts` "never writes the value of LLM_API_KEY" passes.
- [x] **S2.10** `random.test.ts` passes: same seed → same first 1,000 values; values stay in range.
- [x] **S2.11** `clock.test.ts` passes: hour id round trip, next and previous, against a `Date` oracle.
- [x] **S2.12** `config.test.ts` "fails on a missing key …, naming the key and the file" passes.
- [x] **S2.13** `secrets.test.ts` passes: no value appears in any output.
- [x] **S2.14** `budget.property.test.ts` passes (P17).
- [x] **S2.15** `invariant.test.ts` passes.
- [x] **S2.16** `tests/foundation/crash.test.ts` passes: real child processes with an unhandled
  rejection and an uncaught exception both exit with code 1.
- [x] **S2.17** `pnpm db:migrate <fresh file>` → the 18 tables of Section 9.3 plus
  `schema_migrations`, compared name by name in the gate.
- [x] **S2.18** `db.test.ts` passes: UPDATE and DELETE on `events` are both rejected.
- [x] **S2.19** `pnpm secrets:selftest` → the untouched tree passes the scan (exit 0); a planted
  fake key fails it (exit 1). Pre-commit hook in `.githooks/`; CI scans the whole history.
- [x] **S2.20** `pnpm knip` → exit 0, nothing reported.
- [x] **S2.21** `.github/workflows/ci.yml` runs `pnpm gate:2` (actions pinned to commit hashes,
  `contents: read` only). `pnpm gate:2` → exit 0 locally.

**Gate 2:** passed 2026-12-10. `pnpm gate:2` → "gate:2 PASSED: 27 passed, 0 failed, 0 not applicable", exit 0.

### Open items found in Stage 2

- **O-1 Mutation score of `packages/contracts` is 69.34, below the 80 of Section 11.6.**
  `pnpm mutate --scope contracts` exits 1 (2026-12-10; `time.ts` 92, `rules.ts` 78, `forms.ts` 11,
  `registry.ts` 19, `events.ts` 44, `signal.ts` 45). No checklist item of Stage 2 runs this scope.
  The weak files are schemas whose limits are first exercised by the components of Stages 3 and 4.
  It is measured again at Gate 4, and schema-limit tests are added until it reaches 80.
  **Closed 2026-12-11:** `pnpm mutate --scope contracts --full` → mutation score 87.34, exit 0
  (1,123 killed, 122 survived, 41 not covered). Added: `packages/contracts/src/limits.test.ts`
  (every bounded field of every schema, at its edge and one past it) and `time.test.ts` (the
  calendar arithmetic against the platform's own calendar). An earlier run on the same day read
  59.24 because it reused cached results from before those tests existed; a run that checks the
  score must use `--full`, as the nightly workflow does.
- **O-2 `pnpm audit`** reports 6 moderate advisories, all in `qs` and `minimatch`, which are
  dependencies of development tools only. None is high, so CI (`--audit-level high`) passes.

## Stage 3: Resource access

All checks run on 2026-12-10.

- [x] **S3.1** Event log access (`SqlEventLog`, `FakeEventLog`). `pnpm exec vitest run
  packages/resource-access` → exit 0; the event-log contract suite passes on the fake and on a
  local file (append in one transaction, read by hour range, read after a sequence number, begin
  and complete a tick, save and load checkpoints).
- [x] **S3.2** Appending the same tick twice writes once: contract test "writing the same tick
  again writes nothing" passes on both.
- [x] **S3.3** Registry access (`SqlRegistry`, `FakeRegistry`): observations, entities, aliases,
  holds. Contract suite passes on both.
- [x] **S3.4** Rules access (`FileRules`, `FakeRules`). `rules.test.ts` changes one byte of each of
  the 13 rules files in turn and gets a different `rulesVersion` each time (D-031).
- [x] **S3.5** Parsers pass on the saved real fixtures: OpenRouter catalog, Hacker News search, and
  a real RSS feed (`scenarios/fixtures/rss-google-ai.xml`, summaries blanked, D-035).
- [x] **S3.6** `feeds.test.ts` against a local stub server: success, timeout, 500 and malformed
  body, each mapping to `ExternalError`; User-Agent sent, 15-second timeout from config, at most 2
  retries with backoff, interval respected.
- [x] **S3.7** `model.test.ts` against a local stub server: valid reply; invalid then valid on
  retry; 429 moves to the next model; 404 marks the model retired; timeout; budget exceeded makes
  zero HTTP requests. 32 tests pass.
- [x] **S3.8** Published access (`SqlPublished`, `FakePublished`): all seven `published_*` tables,
  validation before writing, `rev` bumped on change. Contract suite passes on both.
- [x] **S3.9** `tests/access/fakes.test.ts`: the six fakes are exported from the testkit and each
  is used; `FakeModel` has the modes invalid-json, rate-limited, timeout and injection (plus budget).
- [x] **S3.10** `tests/setup/no-network.ts` throws on any socket to a non-local address;
  `tests/access/network-guard.test.ts` proves it bites (`net`, `tls`, `fetch`) and that a local
  server still works. `pnpm test` → exit 0 with the guard installed (27 files, 450 tests).
- [x] **S3.11** `pnpm env:check` → `TURSO_DATABASE_URL: set`, `TURSO_AUTH_TOKEN: set`,
  `TURSO_READONLY_TOKEN: set`, exit 0. Names only; no value is printed.
- [x] **S3.12** `pnpm test:live:db` → exit 0, 37 tests. The three contract suites ran against Turso
  in private prefixed copies of the schema (D-033); the last test and the teardown both found no
  `zt_` table left.
- [x] **S3.13** `pnpm test:live:feeds` → exit 0, 3 tests (OpenRouter catalog and one Hacker News
  search, with the configured User-Agent).
- [x] **S3.14** `tests/access/budgets.test.ts` reads the four limits recorded in D-006 and checks
  `config/budgets.json` against 90 percent of each. It found the tokens-per-minute gap that D-006
  missed; the minimum gap is now 60 seconds (D-032).
- [x] **S3.15** `pnpm test:live:model` → exit 0. Exactly 2 requests, one per model, each
  schema-constrained, each with usage recorded from the provider's own numbers (D-036).

Also run for the whole tree: `pnpm lint` exit 0; `pnpm arch` exit 0 (no violations); `pnpm knip`
exit 0; `pnpm test:coverage` exit 0 (lines 99.12 %, branches 93.63 %); `pnpm secrets:selftest`
exit 0. The scan caught a key-shaped test value written in this stage; it was replaced before the gate.

**Gate 3:** passed 2026-12-10. `pnpm gate:3` → "gate:3 PASSED: 34 passed, 0 failed, 0 not applicable", exit 0.

## Stage 4: Engines

All checks run on 2026-12-11, after the last change to the engines and the rules.

Simulating engine. `pnpm exec vitest run packages/engines/src/simulating` → exit 0.

- [x] **S4.1** `applyEvent` folds all 43 event types in one exhaustive switch (`fold.ts`,
  `fold.test.ts`). `pnpm typecheck` exit 0; P2 passes (`simulating.property.test.ts`).
- [x] **S4.2** `map.test.ts`: the same rules give the identical map; every spot is reachable from
  the gate; at least 12 empty plots.
- [x] **S4.3** `map.test.ts`: shortest paths on hand-made grids; walking time is length divided by
  10 tiles per minute.
- [x] **S4.4** `calendar.test.ts`: week days, market day, seasons, birthdays, seeded weather.
- [x] **S4.5** `signals.test.ts`: one test per signal kind, all 20, with the paced follow-ups of 7.2.
- [x] **S4.6** `appraisal.test.ts`: one test per row of 7.3 with worked numbers, and the
  indifference threshold. One row is tuned (D-051) and its test says so in its title.
- [x] **S4.7** Half-lives and decay: `calendar.test.ts` "turn half-lives into the share of an
  emotion left after one hour", `fold.test.ts` "lowers needs by the hourly decay and fades emotions
  by their retention". Stabilisers of 7.7: `calendar.test.ts` "daily stabilisers",
  `actions.test.ts` "the repetition stabiliser", `storylines.test.ts` (the feud stabiliser).
- [x] **S4.8** P6 passes; `actions.test.ts` shows each mood bias changing the chosen verb.
- [x] **S4.9** `actions.test.ts` "gossip (S4.9)": news reaches a third citizen through two
  conversations, and `gossip.spread` is emitted.
- [x] **S4.10** `news.test.ts` "the cap of 40 memories (S4.10)" and merging; relationship labels
  in `world.test.ts` and `aftermath.test.ts`.
- [x] **S4.11** `actions.test.ts` "work and the economy (S4.11)": a same-job newcomer of higher
  fame takes a rival's customers; jobs in `citizens.test.ts`.
- [x] **S4.12** `citizens.test.ts`: assignment and progress, one test per ambition.
- [x] **S4.13** `storylines.test.ts`: all 11 types open, advance and close, one test per type.
- [x] **S4.14** `world.test.ts`: one test per row of 7.6, in priority order. The mourning row is
  tuned (D-051) and its test says so in its title.
- [x] **S4.15** `calendar.test.ts`: an election every 30 town days, decided by fame and affinity.
- [x] **S4.16** P12 passes; `signals.test.ts`: admission, the cap, the outskirts, building on plots.
  Gate 5 found a real fault here through P3 and it is fixed (D-052).
- [x] **S4.17** `aftermath.test.ts` "scene scoring (S4.17)"; the brief of a scene in `scenes.test.ts`.
- [x] **S4.18** `pnpm test:property --scope simulating` → exit 0 (P1, P3, P4, P5, P10, P11, 200
  runs each). P3 was run 1,200 more times after the fix of D-052.
- [x] **S4.19** `engine.test.ts`: `Date.now`, `Math.random` and `fetch` replaced by functions that
  throw, then 24 simulated hours run.
- [x] **S4.20** `pnpm bench:simulate` → "100 citizens in town, 24 hours, average 35.5 ms per hour
  (slowest 81.1 ms, 3945 events), limit 250 ms", exit 0.
- [x] **S4.21** `pnpm mutate --scope simulating` → mutation score 88.72 (minimum 80), exit 0.
  Every file of the engine was re-tested from scratch (`--only <file> --full`) after the last
  change to the engine and to the rules; lowest file `actions.ts` 77.07, highest `citizens.ts` 99.36.

Interpreting engine. `pnpm exec vitest run packages/engines/src/interpreting` → exit 0.

- [x] **S4.22** `identity.test.ts`: all 40 hand-labelled expectations match; P15 passes.
- [x] **S4.23** `identity.test.ts` "the saved real catalog (S4.23)": each of the 474 entries of the saved real catalog lands in
  exactly one category; 2 unclassified (0.4 percent, limit 5). The counts are written to
  `docs/DECISIONS.md` (D-039) by the test.
- [x] **S4.24** `identity.test.ts` "the backtest (S4.24)": the saved catalog fed in order of
  creation date over 12 months never throws.
- [x] **S4.25** `catalog.test.ts`: the persistence windows 3, 3 and 72, one test each.
- [x] **S4.26** P9 passes (quarantine thresholds).
- [x] **S4.27** `headlines.test.ts`: batches of at most 20, the prompt of Appendix B, reply
  validation, id checks, rejection counts; P14 passes.
- [x] **S4.28** `headlines.test.ts`: with the fake model in `injection` mode no accepted item
  carries an id that was not sent, and no title text appears in a summary longer than 140 characters.
- [x] **S4.29** P18 passes; `headlines.test.ts` "loudness (S4.29)" and merging.
- [x] **S4.30** `headlines.test.ts` "rumors and strangers (S4.30)".

Narrating engine. `pnpm exec vitest run packages/engines/src/narrating` → exit 0.

- [x] **S4.31** `narrating.test.ts`: no raw feed title appears in any prompt.
- [x] **S4.32** P13 passes (validation and the output filter).
- [x] **S4.33** `narrating.test.ts`: with the fake model in `timeout` mode every scene gets lines,
  for every verb and emotion.
- [x] **S4.34** `narrating.test.ts`: an episode has a title, summary, highlights and cliffhanger,
  from the model or from templates.
- [x] **S4.35** `pnpm mutate --scope interpreting,narrating` → interpreting 84.98, narrating 89.42
  (minimum 70 each), exit 0.

**Gate 4:** passed 2026-12-11. `pnpm gate:4` → "gate:4 PASSED: 41 passed, 0 failed, 0 not applicable", exit 0.

## Stage 5: Managers and the job

All checks run on 2026-12-11.

- [x] **S5.1** `packages/managers/src/news/news.test.ts` "reflect the world (S5.1)": catalog and
  headlines through the fakes to `signal.received` events.
- [x] **S5.2** `pnpm test:property --scope managers` → exit 0: P7 (the same hour twice appends
  once) and P8 (catch-up in one run equals separate runs), 200 runs each. Each tick is one
  transaction (`town.test.ts` "live an hour").
- [x] **S5.3** `town.test.ts` "the hours a run lives (S5.3, 7.9)": one test per row of the table.
- [x] **S5.4** `broadcast.test.ts` "broadcast (S5.4)": hour, state, day, citizens, recap, manifest
  and health, each parsed by its published schema. `publish.test.ts` and `telling.test.ts` check
  every rule of their making on hand-made villages.
- [x] **S5.5** `news.test.ts` "the founding cast (S5.5, 6.2)"; `town.test.ts` "founding (S5.5)":
  Founding Hour is recorded once, and a second founding fails with `InvariantError`.
- [x] **S5.6** `broadcast.test.ts` "redaction (S5.6, 15.4)": `moderation.redacted` is appended,
  the hour is republished, `rev` goes up.
- [x] **S5.7** `town.test.ts` "replay (S5.7)": state rebuilt from the log matches every checkpoint hash.
- [x] **S5.8** `apps/job/src/alerts.test.ts` (one test per alert condition of 12.2) and
  `run.test.ts` (degradations in the run record, exit codes).
- [x] **S5.9** `pnpm job scenario thirty-days` → "722 hours lived …; every assertion holds",
  exit 0. All 22 assertions of 11.4: population 39; 4 arrivals, 1 heir, 3 abilities gained, 1
  death; the glitch held with no death; `feature.unmapped` on day 13 and the ability on day 14;
  tense for 11 hours on days 18 to 19; mourning for 43 hours on days 24 to 25; a funeral with 13
  mourners the day after the death; the rumor resolved on the arrival day (26); an election
  decided on day 30; 30 episodes closed; each of the 8 no-news days with 9 to 11 verbs and at
  least 2 storylines advancing; the replay of 48,485 events matched all 31 checkpoints.
- [x] **S5.10** `apps/job/src/scenario/thirty-days.test.ts` "the thirty days with the model
  rate-limited throughout (S5.10)": all 722 hours lived, every `scene.narrated` and every
  `episode.closed` has source `template`, no run exits 1.
- [x] **S5.11** `pnpm job soak --days 365 --seed 1` → exit 0 in 228.0 s as timed by the gate
  (limit 300): calm 74.0 %, unrest 11.2 %, tense 9.6 %, mourning 4.0 %, festive 1.2 %; 0 of
  11,231 pairs at an affinity of 90 or more; longest repeated action 6 waking hours; busiest day
  3,436 events; at least 13 verbs in every week; population 57 to 60. Seeds 2 and 3 hold every
  band as well. Run alone on this laptop it takes 228 to 240 s; with another job running beside
  it, 292 s.
- [x] **S5.12** `pnpm mutate --scope managers` → mutation score 84.71 (minimum 70), exit 0.
  The first full run read 69.16; `telling.test.ts` and `publish.test.ts` were written for the two
  weak files (`telling.ts` 18 → 98, `broadcast/publish.ts` 48 → 96).

Also run for the whole tree: `pnpm lint` exit 0; `pnpm arch` exit 0; `pnpm arch:selftest` all 10
plants caught; `pnpm knip` exit 0; `pnpm test` exit 0 (62 files, 1,313 tests); `pnpm test:coverage` exit 0 (lines 99.76 %, branches 95.49 %); the live checks
of Stage 3 again (Turso, feeds, both models) exit 0. Mutation scores of every finished scope, on
results measured after the last change: utilities 90.66, contracts 87.34, simulating 88.72,
interpreting 84.98, narrating 89.42, managers 84.71.

What Gate 5 caught on its first run, all fixed before the run recorded below:

- P3 found that the order news arrived in could decide an admission (D-052).
- `pnpm arch:selftest` failed in its untouched copy once the Simulating engine existed (D-030).
- The utilities mutation scope tried to run the month-long scenario for every mutant (D-047).
- `pnpm arch` and `pnpm knip` found the scenario reaching past the composition root (R7) and
  nine exports nothing used; both were corrected.

**Gate 5:** passed 2026-12-11. `pnpm gate:5` → "gate:5 PASSED: 48 passed, 0 failed, 0 not applicable", exit 0.

## Stage 6: Client: the job and workflows

All checks run on 2026-12-11. Decisions of this stage are in `DECISIONS.md` D-053 and D-054.

- [x] **S6.1** `pnpm arch` → "no dependency violations found (183 modules, 887 dependencies
  cruised)", exit 0. Real resource access (`SqlEventLog`, `SqlRegistry`, `SqlPublished`,
  `FileRules`, `HttpFeeds`, `HttpModel`) is constructed in `apps/job/src/composition.ts` only.
- [x] **S6.2** `apps/job/src/process.test.ts` "pnpm job --help (S6.2)": the job is started as a
  process and its output is compared with the snapshot `apps/job/src/help.snapshot.txt`.
  `cli.test.ts` "the commands (S6.2)": the commands are exactly the thirteen of 14.1, each is
  described in the help and nothing else is.
- [x] **S6.3** `process.test.ts` "pnpm job doctor (S6.3)": the job is started with five planted
  values (model key, database address, both tokens, healthcheck address); its output is the six
  names with PASS or FAIL, and none of the planted values appears on either stream.
  `commands.test.ts` plants a value in a configuration file as well.
- [x] **S6.4** `process.test.ts` "the exit codes of Section 12.3 (S6.4)": the job is started and
  exits 1 (schema behind; unknown command), 0 (migrate, found, tick), and 2 (a hold waits).
- [x] **S6.5** `commands.test.ts` "a tick lives the missing hours, writes a `runs` row and a
  Markdown summary (S6.5)"; the same for a paused tick, a tick that exits 2, and a tick stopped by
  a corrupted rules file (the row has exit code 1). `summary.test.ts` checks the text.
- [x] **S6.6** `pnpm job:demo-check` → "demo-seed: 74 published hours, 4705 events",
  "published_hours holds 74 rows (72 or more are needed)", exit 0.
- [x] **S6.7** `pnpm job:ticks` → "24 consecutive ticks exited 0 and published 24 new hours", exit 0.
  The script starts the job once for each hour, stepping `--now`, on `scenarios/thirty-days`
  with the fake model.
- [x] **S6.8** `pnpm job:live` → "the live tick exited 0, published 3 hour(s), and usage is within
  budget", exit 0. A village of 35 was founded in a throwaway local file from the live catalog and
  story counts; the tick took in 17 signals and narrated 12 scenes with the live model
  (`openai/gpt-oss-20b` 1 of 90 requests, `openai/gpt-oss-120b` 3 of 90). The production database
  was not touched: every command was given `--database file:`.
- [x] **S6.9** `pnpm lint:workflows` → "no problems found" (actionlint 1.7.12, SHA-256 checked),
  exit 0. `tests/foundation/workflows.test.ts` "the four workflows (S6.9)": every `uses:` line of
  `ci.yml`, `tick.yml`, `daily.yml` and `nightly.yml` is pinned to a 40-character commit hash and
  each file declares `permissions`; further tests hold each file to its row of 14.2.
- [x] **S6.10** `commands.test.ts` "tick --paused simulates nothing and publishes the status
  `paused` (S6.10)": the number of event rows is unchanged and the manifest status is `paused`.
  `tick.yml` runs `pnpm job tick --paused` when `MODELORA_PAUSED` is `true`.

Beyond the checklist, because a backup that was never restored is not a backup:
`backup.test.ts` and `commands.test.ts` export a village's log, restore it into an empty
database (`pnpm db:restore`), and `replay --verify` finds every checkpoint to match (S10.1 ahead of time).

Also run for the whole tree: `pnpm lint` exit 0; `pnpm knip` exit 0; `pnpm test` exit 0
(67 files, 1,404 tests).

Two things the live run showed, written up for the owner: P-003 (hidden text stays readable in
the public `backups` branch) and P-004 (short, common model names rank far too high in the
founding cast; to be settled at HG-5).

What Gate 6 caught on its first run, both fixed before the run recorded below:

- S2.19: the secret scan took a planted fake key in `apps/job/src/commands.test.ts` for a real
  one. The test now builds the fake at run time, so no key-shaped text is in the file.
- The coverage group: property P3 drew a seed on which the order two signals arrived in changed
  what was known of a candidate. Two causes in `receiveSignal`, both there since Stage 4 and both
  rare; fixed and written up in D-054.

**Gate 6:** passed 2026-12-11. `pnpm gate:6` → "gate:6 PASSED: 55 passed, 0 failed, 0 not applicable", exit 0.

## Stage 7: The viewer

All checks run on 2026-12-11. Decisions of this stage are in `DECISIONS.md` D-055, D-056 and
D-057; versions and the Vercel documentation read for it are in `VERSIONS.md`.

*Foundation and data*

- [x] **S7.1** `pnpm arch` → "no dependency violations found (290 modules, 1216 dependencies
  cruised)", exit 0. The viewer imports `@modelora/contracts/published` only; the viewer API
  imports that and utilities.
- [x] **S7.2** `tests/viewer/sources.test.ts`: no six-digit hex colour under `apps/viewer/src`
  outside `theme/tokens.ts` and its test (the stylesheet takes its colours from the tokens as
  custom properties set by `ui/theme.ts`). The same test bans `innerHTML` and its kin from the
  viewer's source, and any address of another site.
- [x] **S7.3** `tests/e2e/smoke.spec.ts` "every request stays on the page's own origin, fonts
  included": every request of the village page, a panel and the status page is same-origin, font
  files are among them, and Inter and Fraunces report as loaded.
- [x] **S7.4** `tests/viewer/api-demo.test.ts` against the demo-seed database: the seven
  endpoints, each validating against its published schema, each with the cache header of 9.4,
  and 400 and 404 replies. `apps/viewer-api/src/handler.test.ts` covers the rest (405, 503,
  HEAD, the rewritten address).
- [x] **S7.5** `apps/viewer-api/src/sql.test.ts`: every SQL statement of the viewer API names
  only `published_*` tables.
- [x] **S7.6** `pnpm dev:check` → "GET http://127.0.0.1:<port>/api/v1/manifest answered 200 with
  a valid manifest (latest hour 2026-12-10T14)", "GET / answered 200 with the village page",
  exit 0. `pnpm dev` reads a local file only (D-056).
- [x] **S7.7** `apps/viewer/src/data/client.test.ts`: every answer is validated, the clock offset
  is taken from the `Date` header, and an invalid answer becomes the failure `invalid`, which
  `ui/problem.ts` shows in words with a way to try again (`ui/panels.test.ts`,
  `tests/viewer/page/village.test.ts`, and in a browser `smoke.spec.ts` "a village that cannot
  be read is said so in words").

*The world*

- [x] **S7.8** `apps/viewer/src/iso/projection.property.test.ts`: tile → screen → tile is the
  identity for every tile of a 64 by 64 map, and for any tile by property.
- [x] **S7.9** `apps/viewer/src/art/manifest.test.ts`: every key of 10.2 (and the six extra ones)
  resolves to a drawing that paints; `render/stage.test.ts` makes a texture from a drawing and
  from a file; the browser tests draw them for real.
- [x] **S7.10** `apps/viewer/src/world/depth.test.ts` and `scene.test.ts` (sort order);
  `tests/e2e/snapshots.spec.ts` "noon, calm" matches its baseline within 1 percent.

*People*

- [x] **S7.11** `apps/viewer/src/world/scene.test.ts` and `app/hour-scene.test.ts`: house colour,
  emblem, the picture of the verb and the direction walked, the mood icon only above 30.
- [x] **S7.12** `apps/viewer/src/playback/timeline.property.test.ts` (P16) and `timeline.test.ts`,
  `player.test.ts`.
- [x] **S7.13** `apps/viewer/src/playback/bubbles.test.ts`: bubbles queue, and no two rectangles
  on show overlap.
- [x] **S7.14** `apps/viewer/src/world/townsfolk.test.ts`.
- [x] **S7.15** `tests/e2e/panels.spec.ts` "a click on a citizen opens their card, with every
  field of Section 10.8"; `apps/viewer/src/ui/card.test.ts`.

*Time and camera*

- [x] **S7.16** `apps/viewer/src/clock/town-time.test.ts`: fixed times, each season boundary, the
  local-time tooltip.
- [x] **S7.17** `apps/viewer/src/clock/badge.test.ts`: the table of LIVE, REPLAY, QUIET, ASLEEP
  and paused.
- [x] **S7.18** `apps/viewer/src/clock/replay.test.ts`; in the page,
  `tests/viewer/page/village.test.ts` "replays faster, jumps where the scrubber is put, and comes
  back to live".
- [x] **S7.19** `apps/viewer/src/camera/director.test.ts`: a scripted sequence of hints; holds of
  8 to 40 seconds; the 1.2-second ease; the pan along the main street.
- [x] **S7.20** `apps/viewer/src/camera/view.test.ts` and `modes.test.ts`;
  `tests/e2e/camera.spec.ts` (five tests: the resume button, the wheel between exactly 0.5x and
  2.5x, the drag that cannot leave the village, the keyboard, Follow).

*Environment*

- [x] **S7.21** `apps/viewer/src/env/daylight.test.ts`: the table for hours 0, 6, 12, 19 and 23.
- [x] **S7.22** `apps/viewer/src/env/ambience.test.ts` and `particles.test.ts`;
  `snapshots.spec.ts` "night" and "festival" match within 1 percent, and a fourth test shows the
  three pictures differ from one another.

*Panels and pages*

- [x] **S7.23** `tests/e2e/panels.spec.ts`: Chronicle and Storylines from what is published,
  Episodes (and the replay of a day), About, the recap.
- [x] **S7.24** `panels.spec.ts` "the recap plays by itself on the first visit of the day, can be
  skipped, and does not come back".
- [x] **S7.25** `smoke.spec.ts` "the first sentence of the disclaimer is always in sight" (also
  with a panel open and on a narrow screen). Amended by the owner at HG-3 (D-058): the "fiction"
  mark is off the canvas, and the same test now checks the note on how to look around in its
  place.
- [x] **S7.26** `apps/viewer/src/status/tiles.test.ts` (the table) and `tests/e2e/status.spec.ts`
  (nine tiles; three turned red by a village behind the clock, a failed run and an open hold).

*Sound*

- [x] **S7.27** `tests/e2e/sound.spec.ts`; `apps/viewer/src/audio/engine.test.ts`. Amended by the
  owner at HG-3 (D-058): the sound is on by default; the test now checks that no audio context
  exists before the visitor's first click or key press, that the first click starts it with the
  music of the moment, and that "off" is kept from one visit to the next.
- [x] **S7.28** `apps/viewer/src/audio/manifest.test.ts`: every key of 10.3 resolves to a file
  or to a generator; `tests/viewer/credits.test.ts` "holds exactly the files the sound manifest
  plays: none missing, none unused" ties that table to what is under `public/audio`.
- [x] **S7.29** `apps/viewer/src/storage/safe-storage.test.ts` (storage that throws on reading
  and on writing) and `sound.spec.ts` "the volumes a visitor sets are kept for the next visit".
- [x] **S7.30** `tests/viewer/credits.test.ts`: each of the 43 files under `public/audio` has its
  row in `docs/CREDITS.md`, and each pack has its licence file beside it saying CC0. There is no
  `public/art`: the art is generated (D-057).

*Polish*

- [x] **S7.31** `panels.spec.ts` "model text is shown as text and never run": the line is in the
  Chronicle and on the card as written, no element was made from it, no dialog opened.
  `tests/viewer/page/village.test.ts` does the same for a speech bubble.
- [x] **S7.32** `tests/e2e/a11y.spec.ts`: the axe scan of the village page, three panels and the
  status page reports nothing serious or critical (it found four things on its first runs, all
  fixed and listed in D-057: two scroll areas the keyboard could not reach, and two kinds of
  button whose accessible name did not hold their visible words); the keyboard alone reaches and
  works every control; reduced motion gives no particles, no confetti, and a camera that cuts.
- [x] **S7.33** `pnpm viewer:size` → "index.html loads 155.8 KB of JavaScript at first,
  compressed (limit 500 KB)"; `smoke.spec.ts` "the first frame is drawn within four seconds";
  `pnpm bench:viewer` → "average 0.274 ms a frame, slowest 0.98 ms (limit 4 ms average)" with
  100 citizens and 200 townsfolk.
- [x] **S7.34** `smoke.spec.ts` "the village loads: a painted canvas, the clock of the held
  instant, no console errors": clock "Day 4 · Thu 10 Dec · 12:20 · Winter" under frozen time.
- [x] **S7.35** `pnpm mutate --scope viewer` → score 88.70 (camera 88.35, clock 92.28, playback
  87.40; 1,042 killed, 49 timed out, 133 survived, 6 without coverage), exit 0.
- [x] **S7.36** Human Gate 3 answered on 2026-12-11 (below); its thirteen changes are applied and
  checked, and `tests/viewer/page/approved.test.ts` shows the About panel carries the approved
  disclaimer and no contact address. Before the answer: The review pictures are made by
  `pnpm viewer:shots` (18 pictures in `.data/review/`). The About panel shows the disclaimer of
  15.3 as written and no contact address yet.

Whole suite on 2026-12-11: 112 files, 1,950 tests; coverage 99.26 percent of lines and 94.84 of
branches overall, 99.76 / 95.56 for `packages/*`, 98.05 / 92.69 for `apps/viewer/src` (11.7 asks
for 90 and 80). End-to-end: 30 tests in headless Chromium.

### What the first browser runs caught

Each of these passed its unit tests and was wrong in a browser; each is fixed and now has a test
that fails without the fix.

- The camera could be dragged to where no tile was in sight (it was held to the box around the
  diamond-shaped map, not to the tiles).
- With the banner hidden, the row of the page that stretches fell to the control bar, not to the
  village: on a narrow screen the buttons grew to fill a third of the page.
- The director's fallback pan began at the end of the main street, at the edge of the map, so the
  first thing a visitor saw was half a screen of nothing.
- Under a clock that does not move, the Chronicle stayed empty after its data had arrived.
- Four accessibility findings (S7.32 above).

### Gate 7, first run (2026-12-11)

`pnpm gate:7` → "gate:7 FAILED: 67 passed, 3 failed, 0 not applicable", exit 1. Every Stage 7
check passed except S7.36. The three failures:

- **S7.36**: expected. It needs the owner's answer at Human Gate 3.
- **S3.12** (Turso contract suites) and **S6.8** (one live local run): the network dropped during
  the run. The log shows `getaddrinfo ENOTFOUND` and a connect timeout for the database, and
  `hackernews: network_error` for the founding of the throwaway village. Nothing in the code had
  changed for either. Both were run again by themselves once the network was back:
  `pnpm test:live:db` → 37 tests passed, including "leaves no test tables behind" (the run first
  removes any test tables a cut-off run left in the database, and there are none now);
  `pnpm job:live` → "the live tick exited 0, published 3 hour(s), and usage is within budget".

Gate 7 is not passed. It is run again in full after Human Gate 3.


### Human Gate 3 (2026-12-11)

**HG-3 done.** The owner looked at the local page and answered on 2026-12-11: the look and sound
are approved subject to the thirteen changes below; the disclaimer text is approved as written
in MODELORA.md 15.3; the contact is to stay anonymous for now (no address in the About panel);
no music files were supplied, and I am asked to find suitable music myself.

Changes asked for, in the owner's order. Each is ticked when it is applied and checked; the
decisions they lead to are in `DECISIONS.md` D-058.

- [x] **H1** Find music online that suits Modelora.
  Seven pieces by Kevin MacLeod (incompetech.com), CC BY 4.0, read on each track's page on
  2026-12-11: "Village Consort" (day), "Teller of the Tales" (night), "Master of the Feast"
  (festival), "Lord of the Land" (tense), "Master Disorder" (unrest), "Heavy Heart" (mourning),
  "Suonatore di Liuto" (indoors). `audio/manifest.test.ts` "chooses the music by the mood first";
  `tests/viewer/credits.test.ts` "credits the music as its author asks".
- [x] **H2** Leave the contact anonymous for now.
  The About panel has no contact section (`tests/viewer/page/approved.test.ts`).
- [x] **H3** The disclaimer is fine; remove the "fiction" mark from the canvas completely, and
  put in its place something that tells a visitor how to move about the village and the camera.
  The mark is gone (`render/stage.test.ts` "writes no word on the canvas"); a note at the bottom
  left says how to look around, and can be hidden and called back (`smoke.spec.ts`,
  `tests/viewer/page/village.test.ts` "keeps the look-around tips hidden").
- [x] **H4** Citizens step on each other, and some are not layered properly with the ground:
  they seem to walk in it or beside it, and some have part of their head missing.
  Everyone standing still keeps 0.42 tiles from everyone else (`world/scene.test.ts` "keeps
  people who stand still apart"); indoor spots are inside the buildings, and the drawing order
  knows open rooms (`world/depth.test.ts`).
- [x] **H5** Use the real names of the models, or a short name that gives an idea of the model,
  so that a click gives the full name.
  Names come from the catalog (`identity.test.ts` "name a model as its maker does"); the demo
  village is founded from the real saved catalog (D-058).
- [x] **H6** Remove the sources shown in About and add more reliable sources: the two are not
  enough.
  About lists none; ten verified feeds added (`docs/VERSIONS.md`, `docs/CREDITS.md`).
- [x] **H7** Scenes inside some of the buildings: not everything happens outdoors.
  Rooms with furniture for every building type; people walk in and out through the door
  (`world/interiors.test.ts`, `world/scene.test.ts` "walks a citizen at a seat in through the
  door"); seen inside by the director, by following, by a click, or zoomed in
  (`panels.spec.ts` "a click on a building lifts its roof").
- [x] **H8** The sound of a button, and of a dialog closing, is too sharp: pick something gentler.
  Soft sine tones under 700 Hz (`audio/manifest.test.ts` "makes the interface sounds soft",
  `audio/engine.test.ts` "plays the interface as soft tones").
- [x] **H9** Sound on by default, with music for the different scenes and settings; the visitor
  can still turn the volume down or up.
  On from the first click or key press, as browsers allow (D-058); a music slider beside the
  other three (`sound.spec.ts`, `tests/viewer/page/village.test.ts` "has the sound on by
  default").
- [x] **H10** The conversations seen are taken to be placeholders, to become natural in time.
  They were: the demo had no model, and its lines came from a canned reply. In the live village
  the language model writes every line (the narrating engine); the demo now speaks with the
  village's own fallback lines, with more of them for everyday talk (`rules/templates.json`).
- [x] **H11** Animate as much as possible.
  Trees sway, banners flutter, people breathe, lamps flicker, chimneys smoke, water glints, birds
  fly by day, cloud shadows drift, fireflies come out on warm nights; none under reduced motion
  (`env/life.test.ts`, `render/stage.test.ts` "the life of the village").
- [x] **H12** In some frames a grey rectangle blocks the town.
  Buildings under construction were flat slabs; now drawn by stage (`art/manifest.test.ts`
  "puts up a building by stages").
- [x] **H13** People who look like people, not stick figures.
  Twelve looks with faces, hair, clothes and six skin tones, a pose per verb, and a portrait on
  the card (`art/manifest.test.ts` "the art asked for at HG-3", `ui/portrait.test.ts`).


The owner's goal: "Make this as realistic as possible and easily relatable by people. That is
what will make them come back again."

### Gate 7, second run (after HG-3, 2026-12-11)

`pnpm gate:7` → "gate:7 FAILED: 68 passed, 2 failed, 0 not applicable", exit 1. Every check of
Stage 7 passed, S7.36 included. The two failures were the network of this machine dropping
during the run, as in the first run: S3.12 (Turso contract suites: `ConnectTimeoutError`) and
S3.13 (two of the new feeds, `blog.google` and `huggingface.co`: `getaddrinfo ENOTFOUND`). Run
again by themselves once the network was back: `pnpm test:live:feeds` → 13 passed;
`pnpm test:live:db` → 37 passed, including "leaves no test tables behind". Gate 7 is run a third
time in full.

**Gate 7:** passed 2026-12-11. `pnpm gate:7` → "gate:7 PASSED: 70 passed, 0 failed, 0 not applicable", exit 0 (the third full run; the owner's HG-3 changes in place).

## Stage 8: Full local rehearsal

Run on 2026-12-11, on local files only (`pnpm rehearse`, `scripts/rehearse.ts`): every job run is
given `--database file:` under `.data/rehearsal/`, and the job is handed an environment holding the
model key and nothing else, so nothing in the rehearsal can reach the production database.
Decisions of this stage are in `DECISIONS.md` D-059.

- [x] **S8.1** `pnpm rehearse clone` on commit b953cd7 → "gate:7 PASSED: 62 passed, 0 failed, 8
  not applicable" in a fresh clone, after `pnpm install --frozen-lockfile`; "PASS S8.1". The 8 not
  applicable are the owner-machine checks: a clone has no `.env` (P-001). Its first try found that
  the script ran `git clone` through a shell, which split the path at the space in "Eric Ijeoma";
  fixed (git without a shell; spaced arguments quoted for pnpm).
- [x] **S8.2** `pnpm rehearse demo` → "PASS S8.2 ... badge LIVE; 57 Chronicle entries; 12 citizens
  in sight, 24 indoors; 0 console errors". demo-seed into a local file, `pnpm dev` on it
  (`startDev`), the page opened in headless Chromium; the recap a first visit plays is skipped.
- [x] **S8.3** `pnpm rehearse hours`, 2026-12-11 18:52 to 2026-12-11 23:07 UTC, a run at seven past
  each hour as `tick.yml` will run, on a village founded from the live catalog in a local file →
  "PASS S8.3 ... 6 runs, exit codes 0, 0, 0, 0, 0, 0; 8 hours published; llm_usage within budget".
- [x] **S8.4** `pnpm rehearse drills` → "PASS S8.4 a feed is unreachable: the run exited 2; its
  degradations name the source; the status page's Feeds tile is red and names it". The source is
  an address under `.invalid`, which never resolves (RFC 2606).
- [x] **S8.5** "PASS S8.5 a rules file is corrupted: exit 1; the message names rules/behavior.json
  and choice.maxActionsPerHour; events 135 -> 135, published hours 4 -> 4". One good run first,
  then the rules of a copy corrupted.
- [x] **S8.6** "PASS S8.6 the same hour is ticked twice: caught up after 3 run(s); the same hour
  again exited 0 and lived 0 hours; events 289 before, 289 after". Its first try found a bug: a
  run given `--now` was named for that hour alone, so a second run of the same hour could not
  record itself (`UNIQUE constraint failed: runs.id`) and exited 1. Fixed (D-059), with a test in
  `apps/job/src/commands.test.ts`.
- [x] **S8.7** "PASS S8.7 the clock jumps forward 60 hours: 1 world.time_skipped event; the latest
  published hour is 2027-03-03T17, the jump went to 2027-03-03T15" (the lead of two hours).
- [x] **S8.8** "PASS S8.8 the first model in a chain does not exist: exit 2; the missing model is
  marked retired; 16 scenes were still told". The live model, with a made-up first model put at
  the head of a copy's narrating chain.
- [x] **S8.9** `tests/docs/documents.test.ts`: the six documents exist; `docs/RUNBOOK.md` has a
  heading for each of the 13 commands of 14.1 (checked against `COMMANDS` in
  `apps/job/src/cli.ts`); `docs/WHERE_TO_FIX.md` holds the 25 rows of Section 17 word for word
  (compared with MODELORA.md where it is present), and ten more for what HG-3 added.

**Gate 8:** passed 2026-12-12. `pnpm gate:8` (00:08 to 04:32) → "gate:8 PASSED: 75 passed, 0
failed, 0 not applicable", exit 0. In it S8.1 cloned and passed `gate:7` again (12,270 s); S8.3
checked the record of the six hourly runs above (`pnpm rehearse hours --check`); the drills ran
again, all five passing.

---

## Stage 9: Production

- [x] **S9.1** HG-4 is answered. 2026-12-12. `git remote -v` → `origin
  https://github.com/ericijeoma/modelora.git` (fetch and push). The owner confirmed the secrets,
  the variable and the Vercel settings by name (table above). Their values were never read here.
- [x] **S9.2** CI passes on GitHub. 2026-12-12. The GitHub API lists the latest `ci.yml` run on
  `main`, for commit 2fae367, as `completed success` (19:53 to 21:21 UTC). The run before it, on
  a69e763, failed; what it found is fixed (D-062).
- [x] **S9.3** Production schema is migrated. 2026-12-12. `pnpm job migrate` against Turso →
  "applied: 0001_initial", "schema version: 1"; run again → "applied: nothing pending", "schema
  version: 1", exit 0. Afterwards `GET https://modelora-umber.vercel.app/api/v1/manifest` answers
  404 "the manifest is not published" where it answered 503 "no such table" before.
- [x] **S9.4** HG-5 is answered. 2026-12-13. The first dry run (2026-12-12) ranked short common
  names high (P-004). After D-065 the dry run ranked the models Hacker News had discussed; the owner
  answered "This list is better" and "All right if the CI passes, then found the village and keep me
  posted". Two CI runs failed first (the demo's counts, then P16's frame window) and were fixed;
  CI passed on b2c0a5d (13:15 UTC).
- [x] **S9.5** The village is founded. 2026-12-13. `pnpm job found --confirm` on b2c0a5d, a clean
  working tree equal to `origin/main` → "35 founders, from 200 lines weighed", "the village is
  founded. Founding Hour is 2026-12-13T13.", exit 0 (13:20:47 to 13:23:36 UTC). A read-only query
  with the read-only token: kv `founding.hour` = `2026-12-13T13` (the key is written
  `founding.hour` in the code; 16.0 calls it `kv.founding_hour`), and the genesis checkpoint is
  stored. The cast: Inkling 2 Mini, GPT-6.3 Astra, Qwen4 35B A3B, Gemini 4 Neon, Amazon Ergo,
  DeepSeek V4.1 Flash, GLM 5.4, Qwen3.8 27B, Claude Opus 5.5, MiniMax M4, Hy4, Kimi K3, GPT-5.5,
  GPT-6.2 Sol, Hy4 flash, Nano Banana 2, Nano Banana 3, ERNIE-5.5-Flash-Preview, Ember-1, Gemini 4
  Hydrogen, Muse Ember 1.1, Claude Fable 5.2, Kimi K3.1 Pro, Gemini 4 Carbon, Qwen4 Max, Step 5,
  Claude Mythos 5.2, GPT-6 Luna, Qwen3.8 Flash, Inkling 2 Small, GLM 5.3 Flash, Claude Haiku 5.5,
  Claude Sonnet 5.5, Gemma 4 31B, Muse Spark 1.3.

**SonarLint findings fixed in the code (D-064), 2026-12-13.** Nothing silenced: no `NOSONAR`,
`eslint-disable` or `ts-ignore` in the repository, and `.vscode/settings.json` switches no rule
off. Afterwards: `pnpm typecheck` 0 errors; `pnpm lint` exit 0; `pnpm arch` "no dependency
violations found (311 modules, 1308 dependencies cruised)"; `pnpm knip` clean; `pnpm build:api
--check` up to date; `pnpm secrets:scan` clean; `pnpm test:coverage` 124 files, 2046 tests passed,
lines 99.24 %, branches 94.64 %; `pnpm test:e2e` 31 passed. Whole-repository checkers: no
function over cognitive complexity 15, no `await` in a loop, no site of S107, S1479, S2004 or
S2871; one S2301 site kept on purpose (`invariant`, an assertion function, D-064). The mutation
scores are checked by CI's `gate:8` on the push.

**SonarJS, the page before founding, and the founding search (D-064, D-065), 2026-12-13.**
SonarSource's own rules (`eslint-plugin-sonarjs` 4.2.3, recommended profile, with type
information) over all 357 files: 60 findings, all fixed; now 0. The viewer reads `foundingHour` to
know the village is not founded, and asks for no day before then. Stories are counted by each
model's name as one exact phrase (D-065); the dry run now ranks the models Hacker News has talked
about (GPT-6.3 Astra, Qwen4 35B A3B, Amazon Ergo, MiniMax M4, Nano Banana 3). Afterwards:
typecheck 0 errors; lint exit 0; arch clean; knip clean; bundle up to date; secrets clean;
`pnpm test:coverage` 124 files, 2051 tests passed, lines 99.26 %, branches 94.59 %; `pnpm test:e2e`
31 passed.

**P16's frame window, 2026-12-13.** CI's mutation run for the viewer stopped in its first test run:
property P16 found, with seed 1537720390, a teleport at minute 32 that it took for a forbidden
jump. Replayed against the timeline code before and after D-064, the track is identical, and
correct; the test judged it wrong because it recomputed the earlier frame's time as `minute -
frame`, which rounds to just after 32 when the frame was drawn just before it. The test now compares
with the time the earlier frame was drawn at, and keeps CI's counterexample as a fixed example: with
the old window it fails, with the new one it passes, as do five runs of new random inputs.
`pnpm mutate --scope viewer` → 88.49 (minimum 70). The other mutation scores passed on CI.
- [x] **S9.6** A manually started tick workflow succeeds. 2026-12-13. The owner started Tick by hand
  (`workflow_dispatch`, 13:26:57 UTC, on b2c0a5d): `completed success` at 13:30 UTC. The live
  manifest then: HTTP 200, `foundingHour` 2026-12-13T13, status `live`, `latestHour` 2026-12-13T15
  (at or after the current hour, 13), `currentDay` 1, the map present. The page in a headless
  browser: every API request 200 (manifest, day, state, hours 13 to 15, recap), no console error,
  the probe `ready: true`, scenes and the Chronicle shown.
- [x] **S9.7** The Vercel site is live. 2026-12-13. `pnpm check:live smoke https://modelora-umber.vercel.app`
  (scripts/check-live.ts; the demo-bound `tests/e2e/smoke.spec.ts` expects the demo's fixed day, so
  the URL check asserts the same things without it) → "the manifest: 200, valid, founded
  2026-12-13T13, status live"; "the village is drawn: 99 % of the canvas painted"; no problem
  shown; Chronicle entries; the disclaimer; "no console error"; "every request stays on the site";
  "check-live smoke: PASSED", exit 0.
- [x] **S9.8** Production responses carry the cache headers of 9.4. 2026-12-13.
  `pnpm check:live headers https://modelora-umber.vercel.app` → all seven endpoints PASS: manifest,
  day 2026-12-13, hour 2026-12-13T13 (`?rev=1`), state 2026-12-13T13, citizen amazon.ergo.1-0,
  recap, health; each 200 and valid; hour and state `public, max-age=31536000, immutable`; the others
  `public, max-age=0` to the browser with the CDN keeping them (`X-Vercel-Cache: HIT`, `Age` within
  the lifetime); "check-live headers: PASSED", exit 0. Unit tests of the judging:
  `tests/deploy/check-live.test.ts` (5).
- [x] **S9.9** The write token is not on Vercel. 2026-12-13. The owner listed the Vercel environment
  variable names: "TURSO_DATABASE_URL and TURSO_READONLY_TOKEN are the only ones on Vercel".
  `TURSO_AUTH_TOKEN` is absent. Their values were never read here.
- [x] **S9.10** The schedule works unaided. 2026-12-13.
  - GitHub's own schedule fired once in about 16 hours, so the outside clock of D-068 starts each
    hour (cron-job.org → workflow_dispatch, nobody pressing anything).
  - Three consecutive hourly runs succeeded unaided: 18:07 (65ab04b), 19:07 (3392778, the first
    on schema 2) and 20:07 (b5a1b1a) UTC.
  - The run at 17:25 was the cron-job.org test run, started by the owner, and is not counted.

**Gate 9:** passed 2026-12-13.
- CI ran `pnpm gate:9` on e68c59e and passed (run 49160763819, finished 20:51 UTC). That covers
  stages 0 to 8 and the recorded Stage 9 items.
- The owner-machine checks of Stage 9 passed here at 20:20 UTC (`node scripts/gate.ts 9 --only
  S9.n`):
  - `pnpm job doctor` passes the schema version (S9.3);
  - `check-production founded` (S9.5);
  - `pnpm check:live smoke` and `headers` against https://modelora-umber.vercel.app (S9.7, S9.8).
- `scripts/gate.ts` now has stages 9 to 11, and CI runs `gate:9`.

**Weather and more told scenes (D-066), 2026-12-13.** Outdoor activity in rain 13 % and in snow
11 %, against 35 % on clear days (1,000 test hours; 31 to 40 % in every weather before). Scenes
told per hour 8 by day and 2 at night. Afterwards: typecheck 0; lint 0; SonarJS clean on every
changed file; arch, knip clean; `pnpm build:api` rebuilt for the changed contracts; rules and
config validate; `pnpm test` 125 files, 2059 tests passed; `pnpm test:e2e` 31 passed.

**Small talk (D-067), 2026-12-13.** Every action outside a told scene publishes one line from the
`chatter` templates; the viewer shows it as a lighter bubble when the speaker is in sight. Tests:
`broadcast/chatter.test.ts` (14), the publishing of it, the bubble lane (11 new), and the page on
the demo village (fails with small talk switched off). Afterwards: typecheck 0; lint 0; SonarJS
clean on every changed file; arch, knip clean; `pnpm build:api` current; `pnpm test` 126 files,
2086 tests passed; `pnpm test:e2e` 31 passed. CI passed on the weather change (2157c39).

**Database audit (D-069), 2026-12-13.** Verdict: ACCEPTABLE WITH RISKS
(`docs/DATABASE_AUDIT_REPORT.md`). The blocker was the hourly run reading whole tables that grow
with the log, on course to pass Turso's 500 million free reads a month in its fifth month. It is
fixed by migration `0002_cheap_reads`.

On a synthetic year of rows:

| Query | Before | After |
|---|---|---|
| Latest completed tick | 42 ms, a scan and a sort | 1.1 ms, one row of an index |
| Newest runs | 31 ms | 0.5 ms |
| Log counts | every event read twice | 0.1 ms |

Dry run on a copy of production:
- the migration applied;
- `replay --verify` matched every checkpoint;
- a three-hour tick ran with the counter exact, 1,019 counted and 1,019 stored.

New tests check the query plans and the counter. 7 of them fail when the indexes or the trigger
are taken out.


**Production migrated to schema 2, 2026-12-13 19:01 UTC.** CI passed on `3392778` (19:00).
`pnpm job migrate` applied `0002_cheap_reads`, and `pnpm job doctor` passes every check. The
`log.rows.2026-12` count is 871, equal to the 871 events stored. The first draft of `0002` failed
gate S2.17 (run 49146422902) because it added a table. The count now lives in `kv`, and the check
was left as it is.

**The village's tint covered only part of the canvas on high-density screens, fixed 2026-12-13.**
The owner's screenshot showed the dusk tint ending in a sharp rectangle.
- Cause: `Stage.screen` divided PixiJS 8's `renderer.width`, which is already in CSS pixels, by
  the resolution.
- Effect at pixel ratio 1.5: the veil, the weather, the camera's centre, the bubble bounds and the
  zoom anchor all worked on two thirds of the canvas, and `resize()` resized the renderer every
  frame.
- Reproduced on the live site at pixel ratio 1.5.
- Fixed by reading `renderer.screen`. The fake renderer of `stage.test.ts` now models PixiJS 8,
  and a new test pins pixel ratio 1.5.
- Checked on a local build at pixel ratio 1.5 by night: the veil covers the whole canvas.
- Afterwards: lint, typecheck and SonarJS clean; the viewer's tests (611) pass.

**Speech bubbles are wide enough for the speaker's name, 2026-12-13.** Bubbles were measured from
the line alone (`bubbleSize(text, '')`), so a long name over a short line wrapped or was cut off.
`bubbleSize` now lives in `playback/bubbles.ts`. It is measured with the speaker's name (bold, 7 px
a character) for scenes and small talk alike, and is tested there (3 new tests). Ambient sound
defaults to 15 % (D-070). Afterwards: typecheck, lint, arch and knip clean; SonarJS and the
complexity check clean on the changed files; `pnpm test` 126 files, 2095 tests passed;
`pnpm test:e2e` 31 passed.

## Stage 10: autonomy drills

Staging, for every drill marked "on staging", means a local file: `pnpm job migrate` built it
from every migration, then production was copied into it read-only, without `schema_migrations`
and without the trigger-kept `log.rows.` counts, which the trigger rebuilt as the events were
copied (968 counted, 968 stored). Nothing was written to production. The feeds were the fixtures
of `scenarios/thirty-days`.

- [x] **S10.5** Narrator retirement, on staging. 2026-12-13.
  - The first narrating model was set to `modelora/no-such-model` in `config/models.json` for the
    one run, and the file was restored afterwards (`git diff` clean).
  - `pnpm job tick --model live`: exit 2, "needs the owner: modelora/no-such-model was marked
    retired".
  - kv `model.retired` = `["modelora/no-such-model"]`. The published health shows it `retired:
    true`, so the Model tile is red.
  - Hour 2026-12-13T22 was published with its 2 scenes; hours 23 and 00 have none, the same as
    the run with the fake model.
  - Seen in the same run: `openai/gpt-oss-20b` once answered HTTP 400 to the narration request.
    That scene fell back to template lines, as designed. A second run, with the 20b model first,
    succeeded (200, 342 tokens), so the 400 was intermittent: Groq refuses a reply that fails a
    strict JSON schema.
- [x] **S10.6** Quarantine, on staging. 2026-12-13.
  - A tick at 2026-12-13T22:10 met the fixture catalog of 35 entries, against 466 stored. It
    opened hold `2fb857731e775024ff8bf2ea9910481b`, "the catalog went from 466 to 35 entries, a
    change of more than 20 percent", and exited 2.
  - The status page (`pnpm serve` on the file) showed the Holds tile as NEEDS A LOOK, with that
    id and reason.
  - `pnpm job release-hold 2fb857731e775024ff8bf2ea9910481b` exited 0 ("released").
  - The next tick exited 0 and applied the change: 466 entries absent, 35 present, no open hold,
    published holds `[]`.
- [x] **S10.7** Long sleep, on staging. 2026-12-13.
  - The latest tick was 2026-12-13T21. A tick at 2026-12-16T09:10, 60 hours later, wrote one
    `world.time_skipped` {fromHour 2026-12-13T22, toHour 2026-12-16T09, hours 59}.
  - It then lived 09 to 11. Counted 1,256 events, 1,256 stored.
  - `pnpm job replay --verify`: "every checkpoint matches", state `3f7742907fd8`, the same in
    both runs of the drill.
- [x] **S10.8** Alerting (HG-6). 2026-12-13.
  - `tick.yml` has a `drill` input: a manual run with it ticked fails in its first step, before
    checkout or any secret (`tests/foundation/workflows.test.ts`; `docs/RUNBOOK.md` "The alert
    drill").
  - Run 49155997133 (19:52 UTC, commit b5a1b1a): "Alert drill" failure; checkout, pnpm, Node,
    install, Tick and Tick, paused all skipped.
  - The owner confirmed receipt of the failure email: "i got the email".
- [x] **S10.4** Redaction, in production, with the owner's approval ("Ok, run the reaction drill").
  2026-12-13 20:09 UTC.
  - `pnpm job redact 774952adae38c1306632ab61e50c6861 --reason "S10.4 redaction drill" --line 0`
    printed "hidden; hour 2026-12-13T17 is republished as rev 2".
  - `GET /api/v1/hours/2026-12-13T17?rev=2` shows line 0 as "(These words have been withdrawn.)"
    and line 1 unchanged. After its 60 s cache, `/days/2026-12-13` lists T17 at rev 2.
  - The live page, replayed to 17:10, shows "Qwen3.8 27B: (These words have been withdrawn.)" in
    the chronicle.
  - The line was a harmless one ("The rain's rhythm matches my thoughts tonight."). The original
    stays in the append-only log (P-003).
- [x] **S10.3** Pause, in production. 2026-12-13.
  - Before: 1,050 events, latest hour 2026-12-13T22, status live. The owner set
    `MODELORA_PAUSED=true`.
  - The scheduled run at 21:07 UTC (49163916182) failed in "Tick, paused": the job asked for
    `LLM_API_KEY`, which tick.yml rightly withholds from a paused run. Nothing was written.
  - Fixed in c6ba2ab: a paused tick composes its model as `usage-only`. A process test runs it as
    tick.yml does, with no key, and fails without the fix.
  - Paused run 49165363119 (21:20 UTC, c6ba2ab): success. Events still 1,050; the manifest
    `paused`. The live page shows the PAUSED badge and the banner "Modelora is paused. The
    village rests until its keeper returns."
  - The owner set `MODELORA_PAUSED=false` and started run 49165779680 (21:24 UTC): success. It
    caught up 2026-12-13T23, and events rose to 1,087.
  - After the 60 s cache: manifest `live`, latest hour 2026-12-13T23, badge LIVE, banner hidden.

**Production readiness (D-071), 2026-12-13.**
- The playbook was run against every section that applies (U, S, F, C, P, A, X, O). Verdict: NOT
  VERIFIED, because 2 blockers wait on events: the first production backup restore (S-18, with
  S10.1) and an owner's Vercel rollback drill (O-03). After those: READY WITH RISKS. Counts: 93
  PASS, 4 FAIL (all major), 4 UNKNOWN. Details: `docs/PRODUCTION_READINESS_REPORT.md`; ledger:
  `docs/PRODUCTION_READINESS_STATUS.md`.
- Fixed:
  - SonarQube Web:S6819 and S6843 on `index.html`;
  - CSP and security headers, with 0 violations (e2e), after making the viewer eval-free;
  - immutable caching of hashed files;
  - a 30 s timeout on database requests;
  - jitter in feed retries;
  - `pnpm job --version`;
  - `post-deploy.yml` (smoke and headers after every production deployment);
  - RPO, RTO, SLOs and performance targets, and the rollback procedure (RUNBOOK);
  - README, CHANGELOG and SECURITY;
  - icons, `robots.txt`, `sitemap.xml`, canonical address, JSON-LD and the link-preview picture.
- Measured:
  - Load test of the built API: p95 29 ms at 25 requests in flight, 50 ms at 50; 0 errors.
  - Page vitals with a GPU: LCP 0.9 to 2.0 s, CLS at most 0.016, slowest interaction at most
    144 ms.

**Stage 10, 2026-12-14.** GitHub's schedule did not start `nightly.yml` (02:41 UTC) or
`daily.yml` (03:23 UTC), so the owner ran both by hand at 07:41 UTC. Two more cron-job.org jobs
start them from now on (D-072).

- [x] **S10.2** Keep-alive. 2026-12-14. Daily run 49237338716 (07:41 UTC, 2cd50ba): the step "Keep
  the scheduled workflows enabled" succeeded, like every other step of the run.
- [x] **S10.1** Backup and restore. 2026-12-14.
  - The `backups` branch has the export of the day before: commit 09efaf7 "Log export up to
    2026-12-13", holding `log/genesis.json.gz` and `log/days/2026-12-13.jsonl.gz`.
  - Taken from the branch (`git archive origin/backups`), `pnpm db:restore` rebuilt a new local
    file: 1 day, 11 ticks, 1,085 events, 1 checkpoint.
  - `pnpm job replay --verify` on it: "every checkpoint matches", exit 0, state `5d3a76479628`.
    Production's own checkpoint of 2026-12-13T23 has the same hash, `5d3a764796287760…`.
  - **Found by comparing with production:** production holds 1,087 events before 2026-12-14, the
    restore 1,085. The two missing were `identity.unclassified` events at 2026-12-12T21, written
    by a run before the founding. The export began at the founding day, so the log's earlier days
    were never backed up.
  - **Fixed** in `apps/job/src/backup.ts`:
    - the export starts at the day of the log's first event, and `genesis.json.gz` records it as
      `firstDay`, only when it is before the founding day, so the file is otherwise unchanged;
    - the restore starts there, still refusing a missing day;
    - a test fails without the fix.
  - **Re-checked:** a copy of production exported with the fix (`pnpm job daily --backups` on the
    copy) and restored gives 2 days (12 and 13 December), 1,087 events (equal to production), and
    "every checkpoint matches", state `5d3a76479628`. The next daily run writes the 12 December
    file to the branch.

- **O-02 (post-deploy check), 2026-12-14.** After the trigger moved to `workflow_run` (D-072), CI
  passed on 2cd50ba and `post-deploy.yml` started on its own: run 49239469453 (07:56 UTC),
  success. Before that, `check:live smoke` and `headers` passed by hand against the deployed
  2fc084f, the new security headers included.
- **D-072 in place, 2026-12-14.** The owner made the cron-job.org jobs "Modelora daily" (every
  day 04:23 Africa/Lagos, 03:23 UTC) and "Modelora nightly" (03:41 Lagos, 02:41 UTC). Both test
  runs answered 204 and started runs: daily 49245079064 (08:32 UTC, success) and nightly
  49246442227.
- **The backup fix, proven on the real branch.** That daily run, on ac99ea9, wrote
  `log/days/2026-12-12.jsonl.gz` beside 2026-12-13 (backups commit fd6d955). Restored from the
  branch: 2 days, 11 ticks, 1,087 events, equal to production. `replay --verify`: "every
  checkpoint matches", state `5d3a76479628`.
- **Rollback drill (PRODUCTION_READINESS O-03), 2026-12-14.**
  - The owner pushed the MIT licence (f53d99f), then in Vercel used Instant Rollback to the
    previous production deployment (8f96ed7, reason left empty).
  - Against the rolled-back site: `check:live smoke` passed (drawn 98 %, no console error, every
    request on the site) and `check:live headers` passed.
  - The owner promoted f53d99f again; both checks passed again (08:54 UTC).
  - The two builds had the same viewer code (the pushes between them changed documents and the job
    only), so from outside the site looked the same, with the same ETag.
  - Readiness verdict: READY WITH RISKS (`docs/PRODUCTION_READINESS_REPORT.md`).

- **No request for a day before the founding, 2026-12-14.**
  - The owner saw `GET /api/v1/days/2026-12-12 404` in the console. The village was founded on
    the 13th, and the stack showed the player loading an hour of the 12th.
  - Not reproduced from outside: a fresh visit with the recap tour, Episodes, replaying day 1 and
    the scrubber all asked for the 13th and 14th only. Whatever the path, the request was for
    something that never existed.
  - The player now knows the founding hour, and takes any earlier hour as unpublished without
    asking the API. The Chronicle does not fetch a day before the founding day.
  - Test: `player.test.ts` "asks nothing for an hour before the founding", which fails without the
    fix.
  - Afterwards: typecheck, lint, SonarJS and the complexity check clean; `pnpm test` 129 files,
    2,134 tests passed.
- [x] **S10.9** Budget in production: a day of `llm_usage` within Section 8.5. 2026-12-14, read
  at 13:25 UTC (24 hours after the founding) with the read-only token (the query in
  `docs/NEXT_STEPS.md`). The limits are 90 requests and 150,000 tokens a model a day
  (`config/budgets.json`).
  - 2026-12-13 (founding at 13:00 to midnight): `gpt-oss-120b` 10 requests, 21,431 tokens;
    `gpt-oss-20b` 6 requests, 10,182 tokens; no fallbacks.
  - 2026-12-14 (to 13:25): `gpt-oss-120b` 13 requests, 26,830 tokens; `gpt-oss-20b` 10 requests,
    7,390 tokens, 2 fallbacks (scenes kept by the per-scene fallback, as designed).
  - The highest is 14 % of the request limit and 18 % of the token limit.
- [x] **S10.10** Nightly checks run. 2026-12-14. Nightly run 49237357753 (started by the owner
  07:41 UTC, ended 10:38 UTC, commit 2cd50ba): success. Its steps: the thirty-day scenario, the
  soak of one year, the replay of the production log, the full mutation run. (The cron-job.org test
  run 49246442227 followed it.)
- **The contact form (D-073), 2026-12-14.**
  - What was added: About → "Write to the maintainer", which opens the form; `POST /api/v1/contact`, emailed through Resend
    with `RESEND_API_KEY` and `CONTACT_TO` set on Vercel by the owner; `ContactMessageSchema`; the
    local server forwards a POST body and can write to an outbox.
  - Tests: `contact.test.ts` (16), `resend.test.ts` (3), a server test of a forwarded POST,
    `ui/contact.test.ts` (8), and `tests/e2e/contact.spec.ts` (under the production headers, axe
    clean, the message read back from the outbox).
  - `pnpm build:api` was rebuilt.
  - In production: commit 4ea60cd, CI and the post-deploy check green (11:41 and 11:43 UTC). The
    owner sent a message from the live site, and it arrived by email (12:20 UTC).

**Gate 10:** passed 2026-12-14.
- CI ran `pnpm gate:10` on 1f7520c and passed (run 49297214861, finished 13:44 UTC). That covers
  stages 0 to 9 and every Stage 10 item.
- Each Stage 10 check also passed here at 13:26 UTC (`node scripts/gate.ts 10 --only S10.n`,
  S10.1 to S10.10).
- Next: Stage 11, from about 13:00 UTC on 2026-12-20, when the seven hands-off days are over.

**What the village is reacting to (D-074), 2026-12-14.**
- Asked by the owner: rumors in the Storylines panel read like `Puffinadeterministicdeflaterecompressorf`.
  The owner also wanted the Chronicle to say what real news the models are reacting to.
- What changed: published scenes, ticker items and rumor storylines carry `about`, the
  interpreter's checked one-line summary of the news behind them. A rumor's storyline names its
  stranger. The Chronicle and the Storylines panel show "In the news: …". Nothing new is stored;
  there are no event, rule or prompt changes.
- Tests:
  - `broadcast/publish.test.ts`: 5 new, for the storyline, the scene (loudest, then by id, and
    nothing told elsewhere) and the ticker item. Each fails when the lookup is broken.
  - `ui/chronicle.test.ts` (3 new) and `ui/panels.test.ts` (1 new).
- Checked on the production log, read-only and in memory: the three hours to 2026-12-14T20.
  15 of 16 told scenes got their news; the other is an arrival. Every rumor storyline is named.
- Afterwards:
  - typecheck, lint, arch and knip clean; SonarJS clean on every changed file; no function over
    15 in complexity;
  - `pnpm build:api` rebuilt;
  - `pnpm test` 132 files, 2,170 tests passed; `pnpm test:e2e` 34 passed;
  - the docs and foundation tests passed (56); the secrets scan found nothing.

**People go in and out through the door (D-075), 2026-12-15.**
- Reported by the owner: people walked through the walls of houses.
- Found:
  - The engine's paths are sound: six real hours, 385 walks, none on a building tile.
  - Three real hours played through the viewer's frame code every 3 seconds, rooms shut and open:
    nobody drawn inside a building but their own room.
  - The cause was the art. The door was always on the right front wall, but the entrance people
    walk through is beyond the left front wall for 57 of 61 buildings, and beyond a back wall for
    the school, the infirmary and the workshop row.
- Fixed in the viewer only: the door is drawn on the entrance's wall, and the walk goes through it.
- Tests:
  - `world/interiors.test.ts`: 3 new, and 2 changed from the entrance spot to the door.
  - `art/manifest.test.ts`: 1 new, and the cache key gained the door.
  - With the old door put back, 5 fail.
- Reference pictures:
  - `tests/e2e/snapshots/noon-calm.png` and `festival.png` were remade, because the doors moved.
  - Checked first: on the code before this change, with no tolerance, `noon-calm` already differed
    from its picture of the first commit by 2,282 pixels, all of them people. That is under the 1 %
    the test allows. The change adds only the doors and the windows beside them.
- Afterwards:
  - typecheck, lint, arch and knip clean; SonarJS clean on every changed file; no function over
    15 in complexity;
  - `pnpm test` 132 files, 2,174 tests passed; `pnpm test:e2e` 34 passed;
  - the docs and foundation tests passed (56); the secrets scan found nothing.

**Nobody walks or stands through what stands on the ground (D-076), 2026-12-15.**
- Asked by the owner: a full collision audit, after people were seen walking through trees.
- The audit played 13 consecutive real hours through the viewer's own code, every 6 seconds of
  town time, rooms shut and open. The hours were 2026-12-14T10 to T17 and 2026-12-15T06 to T10.
  - Before the fix, walks went through trees 110 times, stalls 77, benches 57, notice boards 40,
    and the stage and the well 12.
  - People stood in furniture 251 times, and townsfolk in things 68 times. Townsfolk also stood
    inside the walls of the new Xiaomi buildings (2,400 frames). Nobody walked through a
    building or the water.
  - After the fix, nothing, in either view.
- Tests:
  - `world/obstacles.test.ts` (12, new);
  - `world/interiors.test.ts`: 2 new, every room type and size;
  - `world/townsfolk.test.ts` (3 new) and `playback/timeline.test.ts` (2 new).
- Afterwards:
  - typecheck, lint, arch and knip clean; SonarJS clean on every changed file; no function over
    15 in complexity;
  - `pnpm test` 133 files, 2,193 tests passed; `pnpm test:e2e` 34 passed, the reference pictures
    within their tolerance.

**The director goes where things happen (D-077) and the village lies in countryside (D-078), 2026-12-15.**
- Asked by the owner: a camera that is "smart and never stuck", and no dark space past the edge of
  the town.
- Camera audit: the page's own code at 1x on a 1280 by 720 screen, every 100 ms.
  - 2026-12-15T07 to T10: nobody on screen 12.9 % of the time with the old director (at most
    17 minutes), 0.2 % with the new (at most 0.8 s). The street pan went from 25.2 % to 0 %, and
    lines shown from 50 to 53 of 56.
  - 2026-12-14T12 to T15, not used while tuning: nobody on screen from 2.6 % (at most 89 s) to
    0.1 % (at most 0.7 s); lines shown from 46 to 50 of 50.
  - The night of 2026-12-14T22 to 2026-12-15T01: nobody on screen from 74.3 % (at most 59
    minutes) to 8.6 % (at most 5.3 s).
- Speed, `pnpm bench:viewer` (limit 4 ms a frame):
  - 1.53 ms before D-076, 3.86 ms at D-076 (the cost of D-076 was missed then: the benchmark is
    not in `pnpm test`);
  - 8.8 ms with D-077 and D-078 before the frame kept its scenery work;
  - 2.07 and 2.20 ms after, over two runs.
- The edges were looked at in pictures taken with the camera free, zoomed right out, at the west
  edge and the north-west corner. The river runs on where it leaves the map, the woods thicken
  outwards, and the land beyond is woodland green.
- Tests:
  - `camera/director.test.ts` (7 new) and `camera/cues.test.ts` (7, new);
  - `playback/bubbles.test.ts` (1 new) and `world/depth.test.ts` (2 new, one of them a property
    test that the new draw order is the old one);
  - `world/obstacles.test.ts` (1 new);
  - `world/scene.test.ts` (2 new, 2 changed for the countryside), `render/stage.test.ts` (1 new),
    `app/hour-scene.test.ts` (1 changed).
- Reference pictures: `tests/e2e/snapshots/noon-calm.png`, `night.png` and `festival.png` were
  remade. The director now opens on the market crowd at noon, and on the homes where people are at
  night, where it used to show the start of the main street.
- Afterwards:
  - typecheck, lint, arch and knip clean; SonarJS clean on every changed file; no function over
    15 in complexity;
  - `pnpm test` 134 files, 2,214 tests passed; `pnpm test:e2e` 34 passed;
  - the docs and foundation tests passed (56); the secrets scan found nothing.
