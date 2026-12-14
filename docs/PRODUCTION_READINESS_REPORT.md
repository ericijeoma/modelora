# Production readiness report

Run of 2026-12-13, against the owner's `PRODUCTION_READINESS.md` playbook, on commit `c3774a7`
plus the changes of this run (listed under "Fixed this run"). The ledger, one line per check, is
`docs/PRODUCTION_READINESS_STATUS.md`.

## 1. Verdict: NOT VERIFIED

**No blocker fails.** Two blockers are UNKNOWN, because each needs an event that has not happened
yet:
- **S-18:** the first production backup is restored at 03:23 UTC.
- **O-03:** the owner tries a Vercel rollback.

Once both pass, the verdict is **READY WITH RISKS**, the risks being the majors listed under 4.

| Result | Count |
|---|---|
| PASS | 93 |
| FAIL | 4 (all [M]) |
| UNKNOWN | 4 (2 [B], 2 [M]) |
| Not applicable | sections D, L, M, N, Z, and the authentication checks S-06 to S-12 |

## 2. Discovery

| Found | Proof |
|---|---|
| Language: TypeScript, run directly by Node 26 | `package.json` (`devEngines`), `tsconfig.base.json` |
| Backend service: the read-only viewer API, a Vercel function | `apps/viewer-api`, `api/index.js`, `vercel.json` |
| Frontend web: the viewer | `apps/viewer` (Vite, PixiJS) |
| Command-line tool: the job | `apps/job` (`pnpm job …`) |
| Data pipeline: the hourly run | `.github/workflows/tick.yml`, `packages/managers` |
| ML/AI: language models narrate scenes and read headlines | `packages/engines/src/{narrating,interpreting}`, `config/models.json` |
| Components talking to each other: job, database and viewer, through the `published_*` tables | `docs/ARCHITECTURE.md`, `packages/contracts/src/published` |
| Deployment: Vercel and GitHub Actions | `vercel.json`, `.github/workflows/*` |

**Not present:**
- containers or IaC (D);
- a published library (L);
- a desktop or mobile client (M);
- native code (N);
- personal or regulated data (Z): the database holds public model names, public headlines'
  ids and generated fiction, and no visitor data. The viewer keeps two settings (volumes, tips
  hidden) in the visitor's own `localStorage`.

**Critical workflows:**
1. **The hourly run:** reflect the news, live the missing hours, publish.
2. **A visitor watching the village:** the page plus the 7 API endpoints.
3. **Founding:** once, done 2026-12-13.
4. **Redaction.**
5. **Pause and resume.**
6. **Backup and restore.**

## 3. Blockers

| ID | Result | What is missing | Who supplies it |
|---|---|---|---|
| S-18 | UNKNOWN | RPO 24 h and RTO 4 h are now defined (`docs/RUNBOOK.md` "Targets"). A restore was proven in the Stage 8 rehearsal (`pnpm db:restore`, then `replay --verify` matched every checkpoint). But the first production backup is made at 03:23 UTC on 2026-12-14 | S10.1, by the agent, after the daily run: restore the `backups` branch export into a new file and run `replay --verify` |
| O-03 | UNKNOWN | The rollback procedure is now written (`docs/RUNBOOK.md` "Rolling back"). It has not been exercised on Vercel, which needs the owner's Vercel account | The owner: Vercel → Deployments → the previous deployment → Instant Rollback. Then `pnpm check:live smoke`. Then promote the latest deployment again |

## 4. Majors

| ID | Result | What | Fix or owner |
|---|---|---|---|
| U-07 | UNKNOWN | Actions are pinned by commit hash ✔. Whether `main` requires a passing CI before merge is a repository setting the agent cannot read; the owner pushes to `main` directly | The owner: Settings → Branches → a rule for `main` requiring the `CI` check (it would mean working through pull requests) |
| U-32 | FAIL | `SECURITY.md` is added ✔. There is no `LICENSE`: choosing one is the owner's legal decision (`package.json` says `UNLICENSED`, all rights reserved) | The owner chooses a licence (for example MIT, or keep it proprietary and say so) |
| S-04 | FAIL | No rate limit at the origin. Every endpoint is a single-row read cached by Vercel's CDN (60 s to a year), so a burst is served from the cache; an uncached flood would reach Turso's read allowance | The owner can add a Vercel Firewall rate-limit rule on `/api/` (dashboard → Firewall) |
| O-05 | FAIL | No canary or staged rollout. Vercel swaps a deployment atomically and can roll back at once (O-03); the hourly job has no traffic to split | Accepted for a one-page site: post-deploy checks (O-02) plus instant rollback |
| F-11 | FAIL | Supported browsers are now written down (README). The browser tests run only in Chromium, at a wide and a narrow viewport | Add Firefox and WebKit projects to `playwright.config.ts` if they matter more than CI time |
| O-10 | UNKNOWN | Launch timing and a post-launch review | The owner |

## 5. Full results

`*` marks a check whose evidence is from this run.

**U: universal**

| ID | Result | Evidence |
|---|---|---|
| U-01 [B] | PASS | Every CI run checks out fresh and runs `pnpm install --frozen-lockfile` and `pnpm gate:9` (run 49160763819 green, 20:51 UTC); `pnpm rehearse clone` passed at Gate 8 |
| U-02 [B] | PASS | `pnpm-lock.yaml`. `packageManager: pnpm@11.1.0`. Node: `devEngines` `^26.15.0`, `node-version: 26` in every workflow (pinned to the major) |
| U-03 [B] | PASS | `pnpm install --frozen-lockfile` in every workflow and in `vercel.json` |
| U-04 [B] | PASS* | `ci.yml` runs build and typecheck, tests, lint and SonarJS, `pnpm audit --audit-level high`, and `secrets:scan --history`. No `continue-on-error` or `\|\| true` in any workflow (grep: none) |
| U-05 [M] | PASS* | Vite production build, minified. No `.map` files in `apps/viewer/dist` |
| U-06 [M] | PASS | Each run records `GITHUB_SHA`, published in `/api/v1/health` `versions.gitCommit`; `pnpm job --version`*. Vercel deploys per commit. The build output holds no `.env` or tests (F-02) |
| U-07 [M] | UNKNOWN | See 4 |
| U-08 [M] | PASS* | `CHANGELOG.md`, naming the migration and the config changes |
| U-09 [B] | PASS* | `pnpm lint` exit 0 with `--max-warnings 0`. No suppressions: `eslint-disable`, `NOSONAR` and `ts-ignore` are banned by the lint config (D-064) |
| U-10 [M] | PASS* | `git grep -E "TODO\|FIXME\|HACK\|XXX"` in source: none |
| U-11 [B] | PASS* | `pnpm test`: 127 files, all passed (section 7). No `.skip`, `.only` or `.todo` (grep: none) |
| U-12 [B] | PASS | Success paths assert stored state: `apps/job/src/commands.test.ts` (a village through every command), `process.test.ts` (exit 0 with hours published), `tests/viewer/api-demo.test.ts`, e2e smoke |
| U-13 [B] | PASS | Failure paths: exit 1 and 2 (`process.test.ts`); degradations (Stage 8 drills); the API's 400 and 404 (`apps/viewer-api/src/*.test.ts`); "a village that cannot be read is said so" (e2e) |
| U-14 [M] | PASS | Mutation testing in CI: simulating 80, utilities 80, interpreting and narrating 70, managers 70, viewer 70, all met (Gate 9) |
| U-15 [M] | PASS | A failing test fails the pipeline: the gate exits 1, and CI is red on any failed step (CI run 49146422902 failed on S2.17). Runs are deterministic: seeded randomness, a fixed clock in tests, the same results locally and in CI's clean runner |
| U-16 [M] | PASS | Boundary tests of every schema (`packages/contracts/src/limits.test.ts`); malformed paths (`server.test.ts`); property tests (fast-check) |
| U-17 [M] | PASS | `pnpm test:coverage` with thresholds is a gate check (S2.4) |
| U-18 [B] | PASS | `pnpm secrets:scan --history` (gitleaks) in CI; its self-test plants a fake key (S2.19) |
| U-19 [B] | PASS | Secrets come from the environment or an ignored `.env`. `.env.example` holds names only |
| U-20 [B] | PASS | `config/*.json` is validated at start-up. A missing key exits 1 naming the file and key (`process.test.ts`) |
| U-21 [B] | PASS | Planted secrets never appear in output (`process.test.ts` S6.3; `check-production` with a bad token*) |
| U-22 [B] | PASS* | `pnpm audit --audit-level high`: 0 high or critical (6 moderate) |
| U-23 [M] | PASS* | `pnpm licenses list --prod`: MIT 41, ISC 3, BSD-3-Clause 3, Apache-2.0 1, OFL-1.1 2 (fonts), none unknown |
| U-24 [M] | PASS | Node 26 (current). Dependencies at current majors (`docs/VERSIONS.md`) |
| U-25 [B] | PASS | Entry points: CLI arguments (`cli.ts`, typed parse, `ConfigError`); API path and query (handler validation, 400); feeds and model replies (zod); stored rows (`validated`) |
| U-26 [B] | PASS | SQL always uses bound arguments; table names come from a strictly checked prefix (`db/index.ts`). Model text is set as `textContent`, never markup (S7.31). No shell built from input |
| U-27 [M] | PASS | SHA-256 for content hashes; seeded sfc32 only for the simulation (not security); TLS verification never disabled |
| U-28 [M] | PASS* | API errors are short JSON (`{"error":{"code":"bad_request",...}}`) with no stack or path. A malformed path is refused by Vercel's edge before the function |
| U-29 [M] | PASS* | Threat model: section 9 below |
| U-30 [B] | PASS* | `README.md`: purpose, environments, build, test, run, deploy, configure. Following it in a fresh clone: section 7 |
| U-31 [M] | PASS | `docs/ARCHITECTURE.md`; the README's diagrams and known limitations* |
| U-32 [M] | FAIL | See 4 |

**S: backend (the viewer API)**

| ID | Result | Evidence |
|---|---|---|
| S-01 [B] | PASS | Every endpoint has a zod schema in `PUBLISHED_ENDPOINTS` (`@modelora/contracts/published`), and answers are validated against it in tests and by `check:live headers` |
| S-02 [B] | PASS | GET only; no request body is read. Vercel limits request size at the edge |
| S-03 [M] | PASS | Invalid paths answer a documented 400 or 404 with no state change (read-only). No list endpoint |
| S-04 [M] | FAIL | See 4 |
| S-05 [M] | PASS | The API is read-only. The job's writes are idempotent: hour primary key, `ON CONFLICT DO NOTHING` (`event-log/index.ts`) |
| S-06 to S-12 | N/A | No authentication: every endpoint is public and read-only by design; the database token can only read |
| S-13 [M] | PASS | Static paths are checked for traversal (`fileFor`, `server.test.ts`). No user-supplied URL is fetched |
| S-14 [B] | PASS | HTTPS only, with HSTS `max-age=63072000; includeSubDomains; preload` (live headers) |
| S-15 [M] | PASS* | `nosniff`, HSTS, no CORS headers (same origin), no cookies (`vercel.json`, `tests/deploy/headers.test.ts`) |
| S-16 [B] | PASS | Migrations in git; a fresh file migrates to exactly the tables of 9.3 (gate S2.17) |
| S-17 [B] | PASS | `0002` is additive, dry-run on a copy of production, and has a written rollback (D-069). Each migration runs in one transaction with its record (`db/index.ts`) |
| S-18 [B] | UNKNOWN | See 3 |
| S-19 [M] | PASS | STRICT tables, unique and check constraints, append-only triggers. Hot reads indexed and bounded (`docs/DATABASE_AUDIT_REPORT.md`) |
| S-20 [M] | PASS | No sensitive data (section 2). TLS to Turso |
| S-21 [B] | PASS* | Timeouts: feeds `timeoutSeconds`; the model `requestTimeoutSeconds`; the database `DATABASE_REQUEST_TIMEOUT_MS` 30 s (new; test with a silent server); the viewer's fetches `AbortSignal.timeout` |
| S-22 [B] | PASS* | Feed retries: bounded (`maxRetries`), only for retryable failures, exponential backoff with jitter (new, `backoffMs`, tested). The model retries once on an invalid reply, then falls back to the next model |
| S-23 [B] | PASS | Each dependency's failure is defined and drilled: a feed down, a rules file corrupt, a model missing (S8.4 to S8.8, S10.5); the viewer shows "cannot be read" (e2e) |
| S-24 [B] | PASS | The job is a batch run: every write is one transaction, and a killed run is completed by the next (idempotent hours). The API is a serverless function with no shutdown to manage |
| S-25 [B] | PASS | A tick's events and its "completed" row are written in one transaction. Exit codes 1 and 2 never report success. Drills S8.6 (an hour ticked twice) and S10.3 |
| S-26 [M] | PASS | `/api/v1/health` reports the heartbeat. Serverless: no probes to manage. The job starts with the database down and exits 1 naming it |
| S-27 [M] | PASS | Killed mid-run: atomic hours, and the next run catches up (S8.6). A catalog glitch is quarantined as a hold (S10.6) |
| S-28 [M] | PASS | Job `timeout-minutes: 20`; model budgets; Vercel function limits. The API answers a failure with a generic 500 |
| S-29 [M] | PASS | Budget guard and model retirement act as circuit breakers; polite feed intervals. Single points of failure are accepted: Turso, GitHub Actions, Groq (README limitations) |
| S-30 [B] | PASS* | Targets: `docs/RUNBOOK.md` "Targets". Load test of the built API, 3,000 requests: p95 29 ms at 25 in flight, 50 ms at 50; 1,160 requests a second; 0 errors. Live manifest from Lagos: p95 305 ms |
| S-31 [M] | PASS | A year of soak in under 300 s (S5.11). Quotas documented with headroom: storage 0.1 % of the allowance projected; model 90 requests a day |
| S-32 [B] | PASS | JSON logs with time, level, `runId` and component (pino), kept in GitHub Actions. The health record carries runs, feeds, models and degradations |
| S-33 [B] | PASS | Alerts reach the owner: GitHub email on a failed run, cron-job.org on a failed trigger, healthchecks.io after 3 h without a run. Each is in `docs/RUNBOOK.md`, verified by drills (HG-6, S10.8) |
| S-34 [M] | PASS* | `runId` follows a run through every log line, its run record and the health record. SLOs with numbers and an error-budget rule: RUNBOOK "Targets" |

**F: frontend**

| ID | Result | Evidence |
|---|---|---|
| F-01 [B] | PASS | Production build, typecheck and lint pass; no source maps |
| F-02 [B] | PASS* | grep of `apps/viewer/dist` and `api/index.js` for keys, tokens and `libsql://`: none |
| F-03 [B] | PASS | No `innerHTML` with outside data: text only (S7.31 test: a script marker in a line stays text) |
| F-04 [B] | PASS | `window` error and rejection handlers show a readable problem with a retry, no stack (`main.ts`; e2e "a village that cannot be read is said so") |
| F-05 [B] | PASS | 33 browser tests* over every journey: watch, card, panels, recap, replay, camera, sound, status page |
| F-06 [M] | PASS* | CSP `script-src 'self'`, no `unsafe-inline` or `unsafe-eval`; `nosniff`, `X-Frame-Options: DENY`, `frame-ancestors 'none'`, referrer policy, HSTS. 0 CSP violations on both pages (e2e, under the same headers) |
| F-07 [M] | PASS | `localStorage` holds two harmless settings. No third-party script: every request stays on the origin (S7.3 e2e) |
| F-08 [M] | PASS | Every fetch has an abort timeout (`data/client.ts`). Loading, error, empty and retry states are shown. The server validates everything again |
| F-09 [M] | PASS | axe-core WCAG 2.1 AA: 0 serious or critical; keyboard-only and reduced-motion tests (S7.32); contrast 4.5:1 tested in `tokens.test.ts`. SonarQube's HTML rules (Web:S6819, S6843) were fixed this run |
| F-10 [M] | PASS* | Budget 500 KB compressed (S7.33). Lab vitals, built page, Chrome with the GPU of an ordinary laptop (Intel UHD 620), 3 runs: LCP 0.9 to 2.0 s, CLS 0.004 to 0.016, slowest interaction 80 to 144 ms. Under software rendering (SwiftShader, CI-like): LCP 1.7 to 1.9 s, CLS up to 0.11, interaction up to 560 ms |
| F-11 [M] | FAIL | See 4 |
| F-12 [M] | PASS* | `/assets/*`: `public, max-age=31536000, immutable`; pages are not cached by the browser (`max-age=0`) |

**C: command line (the job)**

| ID | Result | Evidence |
|---|---|---|
| C-01 [B] | PASS | Exit codes 0, 1 and 2, documented (RUNBOOK) and tested (`process.test.ts`). Logs go to stdout as JSON, failures to stderr |
| C-02 [B] | PASS* | `--help` (snapshot test); `--version` added this run (`process.test.ts`). Invalid arguments give one line naming the word, no stack on stderr |
| C-03 [M] | PASS | `found` needs `--confirm` and offers `--dry-run`; `redact` needs `--reason`; `demo-seed` refuses a remote database |
| C-04 [M] | PASS | Secrets only from the environment or `.env`, never arguments |
| C-05 [M] | PASS | Runs with no TTY (GitHub Actions). Every command is safe to run again (idempotent ticks, migrations) |

**P: the pipeline**

| ID | Result | Evidence |
|---|---|---|
| P-01 [B] | PASS | Idempotent hours; catch-up of missed hours; failures alert (S-33); bounded retries (S-22) |
| P-02 [B] | PASS | Malformed feed items are counted and skipped. A catalog that shrinks by more than 20 % is quarantined as a hold (S10.6). Every model reply is validated |
| P-03 [M] | PASS | Duplicates removed by id (`feed_items`). Late or missed hours caught up, and a long sleep skipped and recorded (S10.7). The backfill is the catch-up itself |
| P-04 [M] | PASS | Schedule: hourly at :07 by an outside clock; healthchecks.io alerts on a missed run. SLO in RUNBOOK |
| P-05 [M] | PASS | No personal data. Access through the two tokens only |

**A: AI components**

| ID | Result | Evidence |
|---|---|---|
| A-01 [B] | PASS | No model is trained here. The hosted models are named exactly in `config/models.json` (versioned in git), and each run records which model answered (`runs.modelUsage`) |
| A-02 [B] | PASS | Interpreting is measured on held-out saved data with thresholds: the identity of 474 real catalog entries, at most 5 % unclassified (S4.23); labelled headline fixtures (S4.27 to S4.30) |
| A-03 [M] | PASS | The model's health is watched (Model tile: requests, tokens, fallbacks, retired). A failing model is retired and the next takes over: drilled in S10.5 |
| A-04 [M] | PASS | Model output is schema-validated and safety-filtered before it reaches the log or the page. Prompt-injection tests: S4.28 ("Ignore all previous instructions" headlines) |
| A-05 [M] | PASS | Budgets per model per day (90 requests, 150,000 tokens); request timeouts; usage on the status page |

**X: components talking to each other**

| ID | Result | Evidence |
|---|---|---|
| X-01 [B] | PASS | Contract suites run against a real database file (`*.contract.test.ts`); the API is tested over the demo database (`tests/viewer/api-demo.test.ts`); e2e runs page, API and database together |
| X-02 [B] | PASS | Published `schemaVersion` in every answer. A job refuses a database whose schema differs (RUNBOOK, migrations). The viewer and the API deploy together |
| X-03 [B] | PASS | Database down: the job exits 1 naming it, and the viewer says it cannot be read. Feeds or model down: degradations (S8.4 to S8.8) |
| X-04 [M] | PASS | One schema package, `@modelora/contracts/published`, is imported by the job and the viewer; it is not generated, so it cannot drift |
| X-05 [M] | PASS | `runId` across a run (S-34). Viewer requests carry Vercel's `x-vercel-id` |

**O: deployment and operations**

| ID | Result | Evidence |
|---|---|---|
| O-01 [B] | PASS | Vercel deploys `main` automatically; the job runs `main` from the workflow; no manual server |
| O-02 [B] | PASS* | `post-deploy.yml` runs `check:live smoke` and `headers` against the production address once CI passes on `main` (Vercel has deployed by then); a failure fails the run and emails the owner. First written for `deployment_status`, which never fired because Vercel does not report deployments to the repository; changed 2026-12-14. Both checks passed by hand on the deployed 2fc084f (07:25 UTC) |
| O-03 [B] | UNKNOWN | See 3 |
| O-04 [B] | PASS | `docs/RUNBOOK.md` and `docs/WHERE_TO_FIX.md`, one entry per alert and failure mode; the owner is the named owner and receiver |
| O-05 [M] | FAIL | See 4 |
| O-06 [M] | PASS | `vercel.json`, workflows, migrations and config are in git. The two outside services (cron-job.org, healthchecks.io) are configured by hand and documented in RUNBOOK |
| O-07 [M] | PASS | One flag, `MODELORA_PAUSED`: owner, default `false`, both states tested in production (S10.3) |
| O-08 [M] | PASS | The commit is in `/api/v1/health`. Secrets rotate in GitHub and Vercel settings without a rebuild |
| O-09 [M] | PASS | The public side holds a read-only token; workflows have least permissions (tested); usage is held under free tiers by budgets |
| O-10 [M] | UNKNOWN | See 4 |

## 6. Needs human confirmation

- **O-03:** a Vercel Instant Rollback drill, then a roll forward.
- **U-07:** branch protection on `main`.
- **U-32:** a licence.
- **O-10:** launch timing.
- **S-04:** a Vercel Firewall rate limit, if wanted.
- **S-18:** confirmed by the agent after tonight's backup (S10.1), not by a person.

## 7. Fixed this run

| Check | Before | Fix |
|---|---|---|
| F-06 | No CSP or security headers | `vercel.json` headers. PixiJS's eval-free code paths (`pixi.js/unsafe-eval`) and zod `jitless`: without them the policy would have stopped the village drawing (PixiJS throws when `eval` is refused). The local server sends the same headers; e2e asserts 0 violations |
| F-12 | Hashed files sent with `max-age=0` | `/assets/*` cached a year, immutable |
| F-09 | SonarQube Web:S6819 ×8, S6843 ×1 on `index.html` | `<output>`, `<fieldset>` with legends, a named region, and no role on the focusable canvas (S6843 forbids `img` and `application` there) |
| S-21 | No timeout on database requests | `DATABASE_REQUEST_TIMEOUT_MS` 30 s, tested against a silent server |
| S-22 | Backoff without jitter | Equal jitter, seeded by URL and retry |
| C-02 | No `--version` | `pnpm job --version` |
| O-02 | Nothing checked the site after a deployment | `post-deploy.yml`; `check:live headers` now also checks the headers of `vercel.json` |
| S-18, S-30, S-34 | Targets not defined | RUNBOOK "Targets" (RPO, RTO, SLOs, latency, page, budgets) and "Rolling back" |
| U-08, U-30, U-31, U-32 (part) | No changelog, README or security policy | `CHANGELOG.md`, `README.md` (diagrams, setup, known limitations), `SECURITY.md` |
| SEO | No favicon, sitemap, robots or preview | Icons drawn from the theme, `robots.txt`, `sitemap.xml`, canonical address, JSON-LD, a 1200 × 630 picture for shared links, status page `noindex` |
| S10.3 (found by the drill) | A paused run failed for want of a model key | A paused run composes its model `usage-only` (c6ba2ab) |

Verification of this run, all on the final tree:
- typecheck 0; lint 0; SonarJS 0 on every changed TypeScript file;
- arch, knip, workflow lint clean;
- `pnpm test`: 127+ files, all passed;
- `pnpm test:e2e`: 33 passed under the production headers;
- `check:production founded` and `storage` pass against production.

The README was followed in a fresh copy of the tree, with no `.env` (U-30):
1. `pnpm install --frozen-lockfile`;
2. `pnpm job migrate --database local` (schema version 2);
3. `pnpm job demo-seed --database local` (74 published hours);
4. `pnpm dev`: the page answered 200 at `localhost:5173` and `/api/v1/manifest` validated.

`git status` was clean afterwards.

Commit: the owner's next push.

## 8. Other problems noticed

- **`check:live headers` fails against the live site until this run is deployed.** It found the
  missing headers itself; `post-deploy.yml` re-checks after the deployment.
- **SonarQube's HTML (`Web:`) rules are not in the local SonarJS run.** They need SonarQube or
  SonarLint itself. The page's HTML was fixed against the rules the owner exported.
- **The narrating fallback model once returned HTTP 400 on a valid request** (Groq refusing a reply
  that failed its strict schema). The scene fell back to template lines, as designed (S10.5).

## 9. Threat model (U-29)

| Trust boundary | Threats | Mitigations |
|---|---|---|
| Visitor → page and API (public internet) | Script injection; clickjacking; scraping or flooding the API; path traversal | Text-only rendering of all generated text; strict CSP; `frame-ancestors 'none'`; read-only single-row endpoints behind the CDN; path checks; GET only |
| API → database | A leaked token; SQL injection | Read-only token on Vercel (S9.9); bound arguments; only `published_*` tables (R9 test) |
| News feeds → job | Hostile or malformed headlines; prompt injection; a feed that hangs; a catalog glitch | zod validation and size limits; injection-resistant prompts and tests (S4.28); timeouts and bounded retries; quarantine of large catalog changes (holds) |
| Model provider → job | Malformed, unsafe or off-topic output; a provider outage; cost overrun | Strict JSON schemas and validation; the safety filter; fallback chain and retirement; daily budgets |
| GitHub Actions → database (write) | A leaked write token; a malicious workflow change | The token only in Actions secrets; no secrets on pull requests (tested); actions pinned by hash; least permissions per workflow (tested) |
| Outside clock → GitHub | A leaked dispatch token | Fine-grained token: Actions on this repository only; it can start a workflow, nothing else. A spurious run is harmless (idempotent) |
| Owner's machine → production | Mistakes with the write token | `pnpm dev` and `pnpm serve` never use production; read-only token for checks; drills on staging copies |
