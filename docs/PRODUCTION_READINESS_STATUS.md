# Production readiness: status ledger

One line per check of `PRODUCTION_READINESS.md` that applies; the report, with the verdict, is
`docs/PRODUCTION_READINESS_REPORT.md`. Checked at: `c3774a7` plus the changes of 2026-12-13 (22:00 UTC),
to be committed by the owner. A check whose commit has moved on is re-verified before it is trusted.

ID | Result | Evidence or blocker | Checked at
U-01 [B] | PASS | Every CI run checks out fresh and runs `pnpm install --frozen-lockfile` and `pnpm gate:9` (run 49160763819 green, 20:51 UTC); `pnpm rehearse clone` passed at Gate 8 | c3774a7+
U-02 [B] | PASS | `pnpm-lock.yaml`. `packageManager: pnpm@11.1.0`. Node: `devEngines` `^26.15.0`, `node-version: 26` in every workflow (pinned to the major) | c3774a7+
U-03 [B] | PASS | `pnpm install --frozen-lockfile` in every workflow and in `vercel.json` | c3774a7+
U-04 [B] | PASS | `ci.yml` runs build and typecheck, tests, lint and SonarJS, `pnpm audit --audit-level high`, and `secrets:scan --history`. No `continue-on-error` or `\/\/ true` in any workflow (grep: none) | c3774a7+
U-05 [M] | PASS | Vite production build, minified. No `.map` files in `apps/viewer/dist` | c3774a7+
U-06 [M] | PASS | Each run records `GITHUB_SHA`, published in `/api/v1/health` `versions.gitCommit`; `pnpm job --version`*. Vercel deploys per commit. The build output holds no `.env` or tests (F-02) | c3774a7+
U-07 [M] | UNKNOWN | Actions pinned by hash; whether main requires passing CI is a repository setting only the owner can see or set | c3774a7+
U-08 [M] | PASS | `CHANGELOG.md`, naming the migration and the config changes | c3774a7+
U-09 [B] | PASS | `pnpm lint` exit 0 with `--max-warnings 0`. No suppressions: `eslint-disable`, `NOSONAR` and `ts-ignore` are banned by the lint config (D-064) | c3774a7+
U-10 [M] | PASS | `git grep -E "TODO\/FIXME\/HACK\/XXX"` in source: none | c3774a7+
U-11 [B] | PASS | `pnpm test`: 127 files, all passed (section 7). No `.skip`, `.only` or `.todo` (grep: none) | c3774a7+
U-12 [B] | PASS | Success paths assert stored state: `apps/job/src/commands.test.ts` (a village through every command), `process.test.ts` (exit 0 with hours published), `tests/viewer/api-demo.test.ts`, e2e smoke | c3774a7+
U-13 [B] | PASS | Failure paths: exit 1 and 2 (`process.test.ts`); degradations (Stage 8 drills); the API's 400 and 404 (`apps/viewer-api/src/*.test.ts`); "a village that cannot be read is said so" (e2e) | c3774a7+
U-14 [M] | PASS | Mutation testing in CI: simulating 80, utilities 80, interpreting and narrating 70, managers 70, viewer 70, all met (Gate 9) | c3774a7+
U-15 [M] | PASS | A failing test fails the pipeline (gate exits 1; CI run 49146422902 failed on S2.17); seeded randomness and fixed test clocks make runs deterministic | c3774a7+
U-16 [M] | PASS | Boundary tests of every schema (`packages/contracts/src/limits.test.ts`); malformed paths (`server.test.ts`); property tests (fast-check) | c3774a7+
U-17 [M] | PASS | `pnpm test:coverage` with thresholds is a gate check (S2.4) | c3774a7+
U-18 [B] | PASS | `pnpm secrets:scan --history` (gitleaks) in CI; its self-test plants a fake key (S2.19) | c3774a7+
U-19 [B] | PASS | Secrets come from the environment or an ignored `.env`. `.env.example` holds names only | c3774a7+
U-20 [B] | PASS | `config/*.json` is validated at start-up. A missing key exits 1 naming the file and key (`process.test.ts`) | c3774a7+
U-21 [B] | PASS | Planted secrets never appear in output (`process.test.ts` S6.3; `check-production` with a bad token*) | c3774a7+
U-22 [B] | PASS | `pnpm audit --audit-level high`: 0 high or critical (6 moderate) | c3774a7+
U-23 [M] | PASS | `pnpm licenses list --prod`: MIT 41, ISC 3, BSD-3-Clause 3, Apache-2.0 1, OFL-1.1 2 (fonts), none unknown | c3774a7+
U-24 [M] | PASS | Node 26 (current). Dependencies at current majors (`docs/VERSIONS.md`) | c3774a7+
U-25 [B] | PASS | Entry points: CLI arguments (`cli.ts`, typed parse, `ConfigError`); API path and query (handler validation, 400); feeds and model replies (zod); stored rows (`validated`) | c3774a7+
U-26 [B] | PASS | SQL always uses bound arguments; table names come from a strictly checked prefix (`db/index.ts`). Model text is set as `textContent`, never markup (S7.31). No shell built from input | c3774a7+
U-27 [M] | PASS | SHA-256 for content hashes; seeded sfc32 only for the simulation (not security); TLS verification never disabled | c3774a7+
U-28 [M] | PASS | API errors are short JSON (`{"error":{"code":"bad_request",...}}`) with no stack or path. A malformed path is refused by Vercel's edge before the function | c3774a7+
U-29 [M] | PASS | Threat model: section 9 below | c3774a7+
U-30 [B] | PASS | `README.md`: purpose, environments, build, test, run, deploy, configure. Following it in a fresh clone: section 7 | c3774a7+
U-31 [M] | PASS | `docs/ARCHITECTURE.md`; the README's diagrams and known limitations* | c3774a7+
U-32 [M] | PASS | SECURITY.md; LICENSE (MIT, chosen by the owner 2026-12-14); package.json license MIT | ac99ea9+
S-01 [B] | PASS | Every endpoint has a zod schema in `PUBLISHED_ENDPOINTS` (`@modelora/contracts/published`), and answers are validated against it in tests and by `check:live headers` | c3774a7+
S-02 [B] | PASS | GET only; no request body is read. Vercel limits request size at the edge | c3774a7+
S-03 [M] | PASS | Invalid paths answer a documented 400 or 404 with no state change (read-only). No list endpoint | c3774a7+
S-04 [M] | FAIL | No origin rate limit; single-row endpoints behind the CDN. Owner may add a Vercel Firewall rule on /api/ | c3774a7+
S-05 [M] | PASS | The API is read-only. The job's writes are idempotent: hour primary key, `ON CONFLICT DO NOTHING` (`event-log/index.ts`) | c3774a7+
S-06 to S-12 | N/A | No authentication: every endpoint is public and read-only by design; the database token can only read | c3774a7+
S-13 [M] | PASS | Static paths are checked for traversal (`fileFor`, `server.test.ts`). No user-supplied URL is fetched | c3774a7+
S-14 [B] | PASS | HTTPS only, with HSTS `max-age=63072000; includeSubDomains; preload` (live headers) | c3774a7+
S-15 [M] | PASS | `nosniff`, HSTS, no CORS headers (same origin), no cookies (`vercel.json`, `tests/deploy/headers.test.ts`) | c3774a7+
S-16 [B] | PASS | Migrations in git; a fresh file migrates to exactly the tables of 9.3 (gate S2.17) | c3774a7+
S-17 [B] | PASS | `0002` is additive, dry-run on a copy of production, and has a written rollback (D-069). Each migration runs in one transaction with its record (`db/index.ts`) | c3774a7+
S-18 [B] | PASS | Backup branch export restored and replayed (every checkpoint matches, state = production's); pre-founding events were missing from the export: fixed, 1,087/1,087 events restored (PROGRESS S10.1) | 2cd50ba+
S-19 [M] | PASS | STRICT tables, unique and check constraints, append-only triggers. Hot reads indexed and bounded (`docs/DATABASE_AUDIT_REPORT.md`) | c3774a7+
S-20 [M] | PASS | No sensitive data (section 2). TLS to Turso | c3774a7+
S-21 [B] | PASS | Timeouts: feeds `timeoutSeconds`; the model `requestTimeoutSeconds`; the database `DATABASE_REQUEST_TIMEOUT_MS` 30 s (new; test with a silent server); the viewer's fetches `AbortSignal.timeout` | c3774a7+
S-22 [B] | PASS | Feed retries: bounded (`maxRetries`), only for retryable failures, exponential backoff with jitter (new, `backoffMs`, tested). The model retries once on an invalid reply, then falls back to the next model | c3774a7+
S-23 [B] | PASS | Each dependency's failure is defined and drilled: a feed down, a rules file corrupt, a model missing (S8.4 to S8.8, S10.5); the viewer shows "cannot be read" (e2e) | c3774a7+
S-24 [B] | PASS | The job is a batch run: every write is one transaction, and a killed run is completed by the next (idempotent hours). The API is a serverless function with no shutdown to manage | c3774a7+
S-25 [B] | PASS | A tick's events and its "completed" row are written in one transaction. Exit codes 1 and 2 never report success. Drills S8.6 (an hour ticked twice) and S10.3 | c3774a7+
S-26 [M] | PASS | `/api/v1/health` reports the heartbeat. Serverless: no probes to manage. The job starts with the database down and exits 1 naming it | c3774a7+
S-27 [M] | PASS | Killed mid-run: atomic hours, and the next run catches up (S8.6). A catalog glitch is quarantined as a hold (S10.6) | c3774a7+
S-28 [M] | PASS | Job `timeout-minutes: 20`; model budgets; Vercel function limits. The API answers a failure with a generic 500 | c3774a7+
S-29 [M] | PASS | Budget guard and model retirement act as circuit breakers; polite feed intervals. Single points of failure are accepted: Turso, GitHub Actions, Groq (README limitations) | c3774a7+
S-30 [B] | PASS | Targets: `docs/RUNBOOK.md` "Targets". Load test of the built API, 3,000 requests: p95 29 ms at 25 in flight, 50 ms at 50; 1,160 requests a second; 0 errors. Live manifest from Lagos: p95 305 ms | c3774a7+
S-31 [M] | PASS | A year of soak in under 300 s (S5.11). Quotas documented with headroom: storage 0.1 % of the allowance projected; model 90 requests a day | c3774a7+
S-32 [B] | PASS | JSON logs with time, level, `runId` and component (pino), kept in GitHub Actions. The health record carries runs, feeds, models and degradations | c3774a7+
S-33 [B] | PASS | Alerts reach the owner: GitHub email on a failed run, cron-job.org on a failed trigger, healthchecks.io after 3 h without a run. Each is in `docs/RUNBOOK.md`, verified by drills (HG-6, S10.8) | c3774a7+
S-34 [M] | PASS | `runId` follows a run through every log line, its run record and the health record. SLOs with numbers and an error-budget rule: RUNBOOK "Targets" | c3774a7+
F-01 [B] | PASS | Production build, typecheck and lint pass; no source maps | c3774a7+
F-02 [B] | PASS | grep of `apps/viewer/dist` and `api/index.js` for keys, tokens and `libsql://`: none | c3774a7+
F-03 [B] | PASS | No `innerHTML` with outside data: text only (S7.31 test: a script marker in a line stays text) | c3774a7+
F-04 [B] | PASS | `window` error and rejection handlers show a readable problem with a retry, no stack (`main.ts`; e2e "a village that cannot be read is said so") | c3774a7+
F-05 [B] | PASS | 33 browser tests* over every journey: watch, card, panels, recap, replay, camera, sound, status page | c3774a7+
F-06 [M] | PASS | CSP `script-src 'self'`, no `unsafe-inline` or `unsafe-eval`; `nosniff`, `X-Frame-Options: DENY`, `frame-ancestors 'none'`, referrer policy, HSTS. 0 CSP violations on both pages (e2e, under the same headers) | c3774a7+
F-07 [M] | PASS | `localStorage` holds two harmless settings. No third-party script: every request stays on the origin (S7.3 e2e) | c3774a7+
F-08 [M] | PASS | Every fetch has an abort timeout (`data/client.ts`). Loading, error, empty and retry states are shown. The server validates everything again | c3774a7+
F-09 [M] | PASS | axe-core WCAG 2.1 AA: 0 serious or critical; keyboard-only and reduced-motion tests (S7.32); contrast 4.5:1 tested in `tokens.test.ts`. SonarQube's HTML rules (Web:S6819, S6843) were fixed this run | c3774a7+
F-10 [M] | PASS | Budget 500 KB compressed (S7.33). Lab vitals, built page, Chrome with the GPU of an ordinary laptop (Intel UHD 620), 3 runs: LCP 0.9 to 2.0 s, CLS 0.004 to 0.016, slowest interaction 80 to 144 ms. Under software rendering (SwiftShader, CI-l | c3774a7+
F-11 [M] | FAIL | Supported browsers written down (README); e2e covers Chromium only | c3774a7+
F-12 [M] | PASS | `/assets/*`: `public, max-age=31536000, immutable`; pages are not cached by the browser (`max-age=0`) | c3774a7+
C-01 [B] | PASS | Exit codes 0, 1 and 2, documented (RUNBOOK) and tested (`process.test.ts`). Logs go to stdout as JSON, failures to stderr | c3774a7+
C-02 [B] | PASS | `--help` (snapshot test); `--version` added this run (`process.test.ts`). Invalid arguments give one line naming the word, no stack on stderr | c3774a7+
C-03 [M] | PASS | `found` needs `--confirm` and offers `--dry-run`; `redact` needs `--reason`; `demo-seed` refuses a remote database | c3774a7+
C-04 [M] | PASS | Secrets only from the environment or `.env`, never arguments | c3774a7+
C-05 [M] | PASS | Runs with no TTY (GitHub Actions). Every command is safe to run again (idempotent ticks, migrations) | c3774a7+
P-01 [B] | PASS | Idempotent hours; catch-up of missed hours; failures alert (S-33); bounded retries (S-22) | c3774a7+
P-02 [B] | PASS | Malformed feed items are counted and skipped. A catalog that shrinks by more than 20 % is quarantined as a hold (S10.6). Every model reply is validated | c3774a7+
P-03 [M] | PASS | Duplicates removed by id (`feed_items`). Late or missed hours caught up, and a long sleep skipped and recorded (S10.7). The backfill is the catch-up itself | c3774a7+
P-04 [M] | PASS | Schedule: hourly at :07 by an outside clock; healthchecks.io alerts on a missed run. SLO in RUNBOOK | c3774a7+
P-05 [M] | PASS | No personal data. Access through the two tokens only | c3774a7+
A-01 [B] | PASS | No model is trained here. The hosted models are named exactly in `config/models.json` (versioned in git), and each run records which model answered (`runs.modelUsage`) | c3774a7+
A-02 [B] | PASS | Interpreting is measured on held-out saved data with thresholds: the identity of 474 real catalog entries, at most 5 % unclassified (S4.23); labelled headline fixtures (S4.27 to S4.30) | c3774a7+
A-03 [M] | PASS | The model's health is watched (Model tile: requests, tokens, fallbacks, retired). A failing model is retired and the next takes over: drilled in S10.5 | c3774a7+
A-04 [M] | PASS | Model output is schema-validated and safety-filtered before it reaches the log or the page. Prompt-injection tests: S4.28 ("Ignore all previous instructions" headlines) | c3774a7+
A-05 [M] | PASS | Budgets per model per day (90 requests, 150,000 tokens); request timeouts; usage on the status page | c3774a7+
X-01 [B] | PASS | Contract suites run against a real database file (`*.contract.test.ts`); the API is tested over the demo database (`tests/viewer/api-demo.test.ts`); e2e runs page, API and database together | c3774a7+
X-02 [B] | PASS | Published `schemaVersion` in every answer. A job refuses a database whose schema differs (RUNBOOK, migrations). The viewer and the API deploy together | c3774a7+
X-03 [B] | PASS | Database down: the job exits 1 naming it, and the viewer says it cannot be read. Feeds or model down: degradations (S8.4 to S8.8) | c3774a7+
X-04 [M] | PASS | One schema package, `@modelora/contracts/published`, is imported by the job and the viewer; it is not generated, so it cannot drift | c3774a7+
X-05 [M] | PASS | `runId` across a run (S-34). Viewer requests carry Vercel's `x-vercel-id` | c3774a7+
O-01 [B] | PASS | Vercel deploys `main` automatically; the job runs `main` from the workflow; no manual server | c3774a7+
O-02 [B] | PASS | post-deploy.yml runs check:live smoke and headers once CI passes on main (deployment_status never fired: Vercel does not report deployments); both passed by hand on 2fc084f, 2026-12-14 07:25 UTC | 2fc084f+
O-03 [B] | PASS | Owner rolled production back to 8f96ed7 and promoted f53d99f again (2026-12-14 08:50 to 08:54 UTC); check:live smoke and headers passed on both | f53d99f
O-04 [B] | PASS | `docs/RUNBOOK.md` and `docs/WHERE_TO_FIX.md`, one entry per alert and failure mode; the owner is the named owner and receiver | c3774a7+
O-05 [M] | FAIL | No canary; atomic Vercel deployments, post-deploy checks and instant rollback instead | c3774a7+
O-06 [M] | PASS | `vercel.json`, workflows, migrations and config are in git. The two outside services (cron-job.org, healthchecks.io) are configured by hand and documented in RUNBOOK | c3774a7+
O-07 [M] | PASS | One flag, `MODELORA_PAUSED`: owner, default `false`, both states tested in production (S10.3) | c3774a7+
O-08 [M] | PASS | The commit is in `/api/v1/health`. Secrets rotate in GitHub and Vercel settings without a rebuild | c3774a7+
O-09 [M] | PASS | The public side holds a read-only token; workflows have least permissions (tested); usage is held under free tiers by budgets | c3774a7+
O-10 [M] | UNKNOWN | Launch timing and post-launch review: the owner | c3774a7+
