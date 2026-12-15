# DECISIONS.md

Three kinds of entry live here:

1. **Verifications (V-…)**: one per **VERIFY** mark in MODELORA.md, with the URL read and the date.
   Reality wins for facts; MODELORA.md wins for design (rule 0.8).
2. **Decisions (D-…)**: choices made where MODELORA.md is silent (rule 0.7).
3. **Proposed changes (P-…)**: objections to locked decisions. The build keeps following the
   spec until the owner answers (rule 0.6).

---

## Verifications

### Section 3

#### V-3.1 Node.js Active LTS version (Section 3.1)

- **Checked:** 2026-12-10
- **Sources:** https://raw.githubusercontent.com/nodejs/Release/main/schedule.json and https://nodejs.org/dist/index.json
- **Found:** Node.js 26 "Lithium" is the Active LTS line (LTS start 2026-10-28, maintenance from
  2027-10-20, end of life 2029-04-30). Newest release 26.15.0 (2026-12-07). Node.js 24 "Krypton"
  moved to Maintenance LTS on 2026-10-20. Node.js 22 has been in maintenance since 2025-10-21.
- **Consequence:** the project runs on Node.js 26. See D-001 for how it is pinned.

#### V-3.3 Groq reasoning parameter name and values (Section 3.3)

- **Checked:** 2026-12-10
- **Sources:** https://console.groq.com/docs/reasoning , https://console.groq.com/docs/structured-outputs ,
  https://console.groq.com/docs/rate-limits , https://console.groq.com/docs/models ,
  https://console.groq.com/docs/model/openai/gpt-oss-20b , https://console.groq.com/docs/model/openai/gpt-oss-120b ,
  https://console.groq.com/docs/errors , https://console.groq.com/docs/deprecations
- **Found:**
  - The parameter is `reasoning_effort`. For `openai/gpt-oss-20b` and `openai/gpt-oss-120b` the allowed
    values are `low`, `medium`, `high`. `none` and `default` are not listed for these models.
  - `include_reasoning` (boolean, default `true`) controls whether reasoning text is returned in
    `message.reasoning`. `reasoning_format` is **not supported** for the gpt-oss models and cannot be
    combined with `include_reasoning`.
  - Output length is set with `max_completion_tokens` (documented default 1024). `max_tokens` is not
    mentioned in the pages read.
  - Strict structured output: `response_format = {"type":"json_schema","json_schema":{"name","strict":true,"schema"}}`.
    Both models are listed as supporting `strict: true`. Strict mode requires every property to be listed
    in `required`, every object to set `additionalProperties: false`, and optional values to be expressed
    as a union with `null`. Supported types: string, number, boolean, integer, object, array, enum, `anyOf`.
    The docs do not say whether `minLength`, `maxLength`, `minimum`, `maximum`, or `pattern` are accepted
    in strict mode.
  - Both models are listed as production models with no deprecation entry. Context window 131,072 tokens.
  - Rate-limit table rows for both models: 30 RPM, 1K RPD, 8K TPM, 200K TPD (matches the owner's
    console report at HG-2). Limits apply per organisation. A 429 carries `retry-after` in seconds.
  - Error body shape: `{"error":{"message","type"}}`. The docs list 404 as "resource could not be found"
    but do not document a `model_not_found` or `model_decommissioned` code.
  - The `usage` object shape is not documented on the pages read.
- **Consequence for the build:**
  - Requests send `reasoning_effort: "low"` and `include_reasoning: false`, and never send `reasoning_format`.
  - JSON schemas sent to Groq use only the documented strict subset (types, `enum`, `required`,
    `additionalProperties: false`, null unions). Length and range limits are enforced by local validation
    only, which Section 8.3 requires anyway.
  - Retirement detection (Section 8.6) treats HTTP 404, or an error message containing "not found",
    "decommissioned", or "deprecated" (case-insensitive), as a retired model. This is deliberately
    tolerant because the exact error code is undocumented.
  - `usage` is parsed as the OpenAI-compatible shape (`prompt_tokens`, `completion_tokens`,
    `total_tokens`) and validated locally. If it is absent, the local estimate is recorded instead and
    the fact is logged. **Confirmed against real responses at S3.15 on 2026-12-10 (D-036).**

### Section 14

#### V-14.2 Does a commit to a non-default branch count as repository activity? (Section 14.2)

- **Checked:** 2026-12-10
- **Sources:** https://docs.github.com/en/actions/how-tos/manage-workflow-runs/disable-and-enable-workflows ,
  https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows ,
  https://docs.github.com/en/rest/actions/workflows , https://docs.github.com/en/actions/reference/limits
- **Found:** "In a public repository, scheduled workflows are automatically disabled when no repository
  activity has occurred in 60 days." The documentation does **not** define "repository activity" and does
  not say whether a push to a non-default branch counts. It also does not say whether calling the enable
  endpoint resets the timer.
- **Consequence:** as Section 14.2 instructs, the re-enable call is the guard:
  `PUT /repos/{owner}/{repo}/actions/workflows/{workflow_id}/enable` (returns 204), called by
  `daily.yml` for each scheduled workflow. The backup commit to `backups` stays as a second,
  unproven guard.
- **Open point:** the REST page only states the scope for classic tokens (`repo`). It does not state
  the `GITHUB_TOKEN` permission. The workflow will request `actions: write`; drill S10.2 proves whether
  the call succeeds. Also noted: scheduled workflows run only on the default branch, the shortest
  interval is 5 minutes, and runs can be delayed or dropped under load, especially at the start of the
  hour (the spec's `7 * * * *` already avoids minute 0).

#### V-14.3a Vercel configuration keys (Section 14.3)

- **Checked:** 2026-12-10
- **Sources:** https://vercel.com/docs/project-configuration/vercel-json ,
  https://vercel.com/docs/project-configuration/git-configuration , https://vercel.com/docs/package-managers ,
  https://vercel.com/docs/functions/runtimes/node-js/node-js-versions , https://vercel.com/docs/plans/hobby ,
  https://vercel.com/docs/schedules/cron-jobs/usage-and-pricing
- **Found:**
  - `vercel.json` is still fully supported (`"$schema": "https://openapi.vercel.sh/vercel.json"`).
    A `vercel.ts` alternative exists; only one of the two may be used.
  - Keys: `buildCommand` (string or null), `installCommand` (string or null), `outputDirectory`
    (string or null), `framework` (slug or `null`, where `null` selects "Other"),
    `git.deploymentEnabled` (boolean, or a map of branch name or glob to boolean; unspecified branches
    default to `true`), `rewrites`, `headers`, `functions`.
  - Node.js 26.x is available and is the default; `engines.node` in `package.json` overrides the
    project setting.
  - pnpm 11 and 12 are supported. With Corepack, the `packageManager` field selects the version.
  - Hobby: cron at most once per day, function duration up to 300 s, 100 deployments per day.
- **Consequence:** `vercel.json` uses `buildCommand`, `outputDirectory: "apps/viewer/dist"`,
  `framework: null`, and `git.deploymentEnabled: { "backups": false }`.
- **Not confirmed from the pages read:** the Hobby plan's non-commercial wording (the plan page shows
  limits only). MODELORA.md Appendix C already cites it; it does not affect the build.

#### V-14.3b Vercel function conventions (Section 14.3)

- **Checked:** 2026-12-10
- **Sources:** https://vercel.com/docs/functions/functions-api-reference ,
  https://vercel.com/docs/functions/runtimes/node-js , https://vercel.com/docs/caching/cdn-cache ,
  https://vercel.com/docs/monorepos
- **Found:**
  - Node.js functions accept web-standard handlers: `export function GET(request: Request)` or
    `export default { fetch(request: Request) { … } }`.
  - Vercel creates one function per source file under the root `api/` directory, and recommends one
    shared function that routes by URL pathname, fed by `rewrites`.
  - Bracket file names for dynamic segments in a non-Next project are not documented on these pages.
  - TypeScript in `api/` is supported, but tsconfig path mappings and project references are not.
    ESM needs `"type": "module"` in the nearest `package.json`.
  - CDN caching is driven by `Cache-Control` with `s-maxage` (and optional `stale-while-revalidate`).
    Without a separate `CDN-Cache-Control`, Vercel strips `s-maxage` before the browser sees it.
    Only GET and HEAD without `Authorization` or `Set-Cookie` are cached.
- **Consequence (design for Stage 7):** one adapter file `api/index.ts` re-exports a single
  `fetch`-style handler from `@modelora/viewer-api`, which routes all seven endpoints by pathname.
  `vercel.json` rewrites `/api/v1/:path*` to it. Each response sets
  `Cache-Control: public, max-age=0, s-maxage=<n>` (plus `immutable` rules from Section 9.4).
- **Not confirmed, to prove at S9.7 and S9.8:** (a) that `request.url` still carries the original
  pathname after a rewrite, (b) that the query string (`?rev=`) is part of the CDN cache key, and
  (c) how workspace packages imported from `api/` are bundled. The handler will be written to accept
  the path from either the pathname or a `path` query parameter, so (a) has a fallback that needs no
  redesign.
- **Answered at the first deployment (2026-12-12):** (c) Vercel does not carry the workspace
  packages into the function; the function is now one bundled file (D-061).

---

## Decisions

### D-001 Node.js 26 is pinned per project, not installed system-wide (2026-12-10)

- **Situation:** S0.3 requires Active LTS. The machine's system-wide Node.js is 24.13.0, which became
  Maintenance LTS on 2026-10-20 (V-3.1).
- **Decision:** pin Node.js `^26.15.0` in the root `package.json` under `devEngines.runtime` with
  `onFail: "download"`. pnpm 11 downloads that runtime into the project and runs every `pnpm run` and
  `pnpm exec` command with it. `engines.node` is `>=24.0.0`: pnpm itself starts on the system-wide Node.js 24 and warned on every
  command while the range excluded it. The runtime of every project command is still 26, set by
  `devEngines.runtime`; Vercel resolves the range to its newest supported major, 26 (V-14.3a).
- **Why not replace the system install:** that is a machine-wide change affecting the owner's other
  projects, and was not asked for. The pin is also what CI and Vercel need, so it is the more
  reproducible option regardless.
- **Evidence:** `pnpm exec node -v` prints `v26.15.0`. A bare `node -v` in a shell still prints
  `v24.13.0`.
- **Flag for the owner:** S0.3's check text is "`node -v` prints a qualifying version". It was run as
  `pnpm exec node -v`, which is how every project command runs. If the owner wants the bare command
  to qualify as well, install Node.js 26 system-wide; nothing in the repository needs to change.
- **Source:** https://pnpm.io/11.x/package_json and https://pnpm.io/11.x/cli/runtime (2026-12-10).

### D-002 TypeScript 6.0.3, not 7.0.2 (2026-12-10)

- **Situation:** the newest TypeScript is 7.0.2, but `typescript-eslint` 8.75.0 (required by
  Section 4.6 for strict type-checked lint rules) declares peer `typescript >=4.8.4 <6.1.0`.
- **Decision:** use TypeScript 6.0.3 (released 2026-04-16, well inside the 24-month rule).
- **Revisit when:** `typescript-eslint` publishes a release whose peer range includes TypeScript 7.

### D-003 pnpm 11.1.0 and where settings live (2026-12-10)

- **Decision:** keep the installed pnpm 11.1.0 (S0.4 passes with it; Vercel supports pnpm 11) and
  record it in `packageManager`. Upgrading the owner's global pnpm was not asked for.
- **Fact used (https://pnpm.io/11.x/settings):** pnpm 11 reads project settings from
  `pnpm-workspace.yaml`. `.npmrc` is only for registry, auth, and network settings, and the `pnpm`
  field in `package.json` is ignored. Dependency build scripts are approved through `allowBuilds`.

### D-004 Files the owner has git-ignored (2026-12-10)

- **Observed:** the owner's `.gitignore` already lists `.env`, `PREF.md`, and `MODELORA.md`.
- **Decision:** respect it. `PREF_LOG.md` (the working ledger that `PREF.md` asks for) is ignored
  alongside `PREF.md`. Everything the build needs at runtime or in CI must therefore live outside
  `MODELORA.md`; `docs/ARCHITECTURE.md` and the other `docs/` files carry what a clone needs.
- **Consequence to resolve before S8.1:** see P-001.

### D-005 No commits until the owner asks (2026-12-10)

- **Decision:** the working tree is built and verified in place, uncommitted. The first commit is the
  owner's call (it is also the moment the secret scan of S2.19 first matters).
- **Why:** committing was not requested, and the repository is going to be public.

### D-006 Budget file versus the limits reported at HG-2 (2026-12-10)

- **Reported at HG-2** (`docs/HUMAN_INPUTS.md`), for both `openai/gpt-oss-20b` and
  `openai/gpt-oss-120b`: 30 requests per minute, 1,000 requests per day, 8,000 tokens per minute,
  200,000 tokens per day.
- **90 percent of each:** 27 requests per minute, 900 requests per day, 7,200 tokens per minute,
  180,000 tokens per day.
- **Section 8.5 values:** 90 requests per day, 150,000 tokens per day, 6,000 tokens per request, one
  request per 30 seconds (2 per minute). The per-day values and the request rate are at or below
  90 percent of the reported limits. **Corrected by D-032:** the tokens-per-minute limit was not
  compared here; the minimum gap is now 60 seconds. S3.14 tests all four limits mechanically.

### D-007 TypeScript runs directly, with no build step for the Town System (2026-12-10)

- **Decision:** internal packages export their `.ts` sources (`exports` → `./src/index.ts`). Node.js
  26 runs them by stripping types. `tsc -b` only type-checks (declarations go to
  `node_modules/.cache/tsbuild`). `erasableSyntaxOnly` and `verbatimModuleSyntax` keep the code to
  syntax Node.js can strip, and relative imports carry the `.ts` extension.
- **Why:** no compiled copy to fall out of step with the source, and stack traces point at real
  lines. **Not** a bundler or `tsx`: one more tool with nothing to add here.
- **Evidence:** `pnpm config:validate` runs `node scripts/validate-data.ts`, which imports
  `@modelora/contracts` as TypeScript; exit 0.

### D-008 Two extra nullable fields on the interpreting form (2026-12-10)

- **Decision:** each headline record of Section 8.2 also has `effectiveDate` (a date or null) and
  `unknownName` (a name or null).
- **Why:** Section 6.3 kills a citizen only on catalog evidence "on or after an announced
  retirement date", and Section 6.4 creates a named stranger from a rumor. Neither is possible
  unless the form carries the date and the name. Both are extraction, not judgement, and both are
  validated like every other field.

### D-009 Vitest projects live in `vitest.config.ts`; repository-wide tests live in `tests/` (2026-12-10)

- **Decision:** `vitest.config.ts` with `test.projects` replaces the `vitest.workspace.ts` of Section
  4.4. Tests of the repository as a whole (rules data, documents, structure) live in `tests/`.
- **Why:** Vitest 5 has no workspace file. Tests about `rules/*.json` belong to no single package.
- **Evidence:** `pnpm test` → 3 files, 55 tests passed.

### D-010 The state is a fold of events, and the fold never reads rules files (2026-12-10)

- **Decision:** `state = fold(genesis state, events)`. Every number that changes state travels in
  the event that causes the change (the `effects` of a payload: need, emotion and relation deltas).
  Constants that act as time passes (need decay, emotion half-lives, daily drift) travel as `laws`
  in `calendar.day_started`. The fold advances the clock when it meets an event of a later hour.
- **Why:** replay must give the same state after `rules/` is retuned (R10 with property P2). If the
  fold read today's rules, yesterday's events would replay differently.
- **Cost accepted:** events are larger. Volume stays inside the Section 9 estimate because
  `mood.changed` and `relationship.changed` remain throttled.

### D-011 Founding writes a genesis checkpoint, not founding events (2026-12-10)

- **Decision:** `found` builds the first state with a pure function and stores it as checkpoint zero.
- **Why:** the 30-day scenario expects exactly 4 `citizen.arrived` events over 30 days. Founding 35
  citizens as arrival events would break that count and flood day one with scenes.

### D-012 `gossip.spread` is the one event for "these citizens learned of this signal" (2026-12-10)

- **Decision:** payload `{signalId, fromId | null, toIds, placeId}`; `fromId: null` means witnessed
  first-hand. Appraisals follow as `memory.formed` events caused by it.
- **Why:** Section 9.2 has no "witnessed" type, and one type keeps the causal chain of P5 uniform.

### D-013 Death needs catalog evidence; the two wordings of the rule are one rule (2026-12-10)

- **Decision:** a citizen dies when its catalog entry has been absent for 72 consecutive
  observations, or is absent on or after an announced retirement date. Text alone never kills.
- **Why:** Sections 6.2 and 6.3 state the rule from two sides; this is their intersection.

### D-014 A birth starts at loudness 2 in `rules/rulebook.json`, not 4 (2026-12-10)

- **Situation:** Section 6.5 gives "a birth starts at 4" as an example. Section 6.2 admits a model
  when its attention over 7 days reaches 3.
- **Decision:** base loudness 2. A model nobody mentions stays a candidate; one matching text
  signal admits it.
- **Why:** at 4, every catalog entry would pass the threshold of 3 on sight and the threshold would
  do nothing. It is data, so the owner can change it without a code change.

### D-015 Identity categories (2026-12-10)

- **Decision:** nine categories: `same_citizen`, `heir`, `sibling`, `new_line`, `new_house`,
  `ancestor`, `ignored`, `institution`, `unclassified`. The six situations of the table in Section
  6.2 map onto them (`SECTION_6_2_SITUATIONS` in `contracts`). `new_line` and `ancestor` are the two
  cases the table leaves implicit: a first model of a new family in a known house, and an older
  generation seen after a newer one.
- **Evidence:** the saved catalog (474 ids, 64 makers) and the 40 labelled ids of S1.15.

### D-016 Map: 34 house plots of 7 by 5 tiles (2026-12-10)

- **Decision:** `rules/map.json` has 34 plots. Each holds a hall and two homes of four beds.
- **Why:** a founding cast of 35 with at most 6 per house needs at least 6 houses and in practice
  up to about 22; 34 leaves room for new houses up to the population cap of 60.

### D-017 Entity ids (2026-12-10)

- **Decision:** lowercase segments of `[a-z0-9-]` joined by dots: house `anthropic`, line
  `anthropic.claude-opus`, citizen `anthropic.claude-opus.4-8`.
- **Why:** readable in logs and URLs, and the house and line of a citizen can be read off its id.

### D-018 Hashing for event ids lives in `utilities/random` and uses no Node.js module (2026-12-10)

- **Decision:** event and signal ids are a non-cryptographic hash of canonical JSON, written in
  plain TypeScript beside the seeded generator.
- **Why:** R4 lets the Simulating engine import only `contracts` and `utilities/random`, and bans
  every `node:` module there, so `node:crypto` is not available where ids are made. The ids need
  to be stable and well spread, not secret.

### D-019 Hour and date arithmetic is pure code in `contracts/time.ts` (2026-12-10)

- **Decision:** hour ids and date ids are added, subtracted and compared by integer arithmetic on
  the key itself, with no `Date`. `utilities/clock` re-exports these helpers and adds the clock.
- **Why:** the Simulating engine may import only `contracts` and `utilities/random`, and lint bans
  `Date` there (R4), yet it must count hours and days. Property tests check the arithmetic against
  a `Date` oracle.

### D-020 A workspace package declares a dependency when its code first imports it (2026-12-10)

- **Decision:** the placeholder packages list no dependencies yet; each is added in the stage that
  writes the importing code.
- **Why:** `pnpm knip` (S2.20) must report nothing unused, and a declared but unused dependency is
  a false statement about the code. `duplicates` is off in `knip.json` because the id schemas in
  `primitives.ts` are deliberate aliases of one schema.

### D-021 Log redaction: by key name, and by known secret value (2026-12-10)

- **Decision:** a string or object under a key matching `key|token|secret|password|authorization`
  is replaced by `[redacted]`. Numbers, booleans and null under such keys are kept, so counters
  such as `tokensUsed` stay readable. Separately, every known secret value of 6 or more characters
  is scrubbed from every string, whatever its key. An `error` field always goes through
  `describeError`.
- **Why:** key-name redaction alone misses a secret inside a message or URL; value scrubbing alone
  misses secrets the process never loaded.

### D-022 The budget guard reserves the per-request ceiling before a call (2026-12-10)

- **Decision:** admission reserves `tokensPerRequest` in full; `settle` replaces the reservation
  with the real usage. A call that would pass a limit is refused before it is made.
- **Why:** Section 8.5 forbids passing a limit, and the true token count is known only afterwards.
  P17 holds whenever real usage is at most the ceiling; an overrun is reported by `settle`.

### D-023 One shared `resource-access/src/db` folder, outside rule R6 (2026-12-10)

- **Decision:** the connection, error mapping, column readers and migration runner live in
  `packages/resource-access/src/db`. Each resource access folder may import it; R6 still forbids
  them importing each other.
- **Why:** five components talk to one database; five copies of the connection code would drift.

### D-024 Every `catch` must throw (2026-12-10)

- **Decision:** besides `no-empty`, lint rejects any `catch` block without a `throw` statement. A
  catch may convert an error to a typed one or rethrow it; it may not swallow it.
- **Why:** Section 12.1 bans silent failure; an empty-catch rule alone lets `catch { return null }`
  through. `pnpm lint:selftest` plants both forms.

### D-025 Tests use in-memory databases; one test uses a real file (2026-12-10)

- **Decision:** database tests open `file::memory:`, except the S2.17 test and the gate check, which
  use a real fresh file. Temporary folders sit under one root that is purged at the next run, and
  removal tolerates a file that is still locked.
- **Why:** on Windows the native libSQL library releases a closed database file only when the
  handle is garbage-collected, so a test cannot reliably delete the file straight away. Evidence:
  `@libsql/client` 0.18.0 `sqlite3.js` closes its connection correctly; the lock outlives it.

### D-026 Self-tests plant violations in a temporary copy inside the repository (2026-12-10)

- **Decision:** `arch:selftest` and `lint:selftest` copy the source tree to the git-ignored
  `.selftest-tmp/`, plant one violation per rule there, and run the real tool with its real
  configuration. A plant counts as caught only if the tool exits non-zero and names the expected
  rule; an untouched copy must pass first. Planted imports are relative, so they stay in the copy.
- **Why:** the real tree is never dirtied, and a copy inside the repository still finds the
  installed tools.

### D-027 `pnpm db:migrate` is for local files only (2026-12-10)

- **Decision:** `scripts/db-migrate.ts` takes a file path (default `.data/modelora.db`) and never
  reads `TURSO_DATABASE_URL`. Production is migrated by `pnpm job migrate` (Stage 6).
- **Why:** a developer command must not be able to change the live database by accident.

### D-028 Coverage and mutation scopes (2026-12-10)

- **Decision:** coverage counts `packages/*/src` except `packages/testkit` and test files, with 90
  percent lines and branches for the group (Section 11.7). `pnpm mutate` knows all scopes of
  Section 11.6, including `contracts` at 80; the checklist gates utilities (S2.6), simulating
  (S4.21), interpreting and narrating (S4.35), managers (S5.12) and viewer (S7.35).
- **Why:** test helpers are not the code under test. No checklist item runs the `contracts` scope;
  it is configured, and its score is reported in `docs/PROGRESS.md` rather than left out silently.

### D-029 Secret scan with gitleaks (2026-12-10)

- **Decision:** `pnpm secrets:scan` scans every file git would commit (through a throwaway index, so
  git's ignore rules apply and `.env` is never opened); `--staged` is the pre-commit hook in
  `.githooks/`, enabled by the `prepare` script through `core.hooksPath`; `--history` runs in CI.
  Findings are always printed redacted.
- **Why:** Section 15.1. The repository has no commits yet (D-005), so a history-only scan would
  scan nothing today.

### D-030 Tests resolve `@modelora/*` imports inside the tree they run in (2026-12-10)

- **Decision:** `vitest.config.ts` builds an alias for every entry of every package's `exports`
  map, pointing at the source file inside the folder the configuration is in.
- **Why:** found while measuring mutation scores. A package import resolves through
  `node_modules` to the real repository, so tests running in Stryker's sandbox copy were testing
  the original code and could not kill a mutant reached through a package import. The aliases are
  generated from the export maps, so those remain the single definition.
- **Added 2026-12-11:** the self-tests had the same fault. Their copy of the tree now links its own
  packages under its own `node_modules` (`scripts/lib/selftest.ts`). Found at Gate 5: once the
  Simulating engine existed, its imports resolved to the real repository, and R4, the one rule that
  lists what may be imported, failed in the untouched copy before anything was planted.

### D-031 `rulesVersion` is a hash of the exact bytes of `rules/*.json` (2026-12-10)

- **Decision:** the version is a hash over each file name and its exact text, in name order. A
  `.gitattributes` file pins LF line endings so every checkout has the same bytes.
- **Why:** S3.4 requires that changing one byte of any rules file changes the hash. The first
  version hashed the parsed values, which ignored whitespace. This replaces that.

### D-032 The minimum gap between requests to one model is 60 seconds, not 30 (2026-12-10)

- **Decision:** `config/budgets.json` sets `minSecondsBetweenRequests` to 60. This corrects D-006,
  which compared only the per-day limits and the request rate.
- **Why:** the owner's console reports 8,000 tokens per minute per model, so 90 percent is 7,200.
  With a 30-second gap, two requests of up to 6,000 tokens each can fall inside one minute
  (12,000). With a 60-second gap at most one can (6,000). Section 8.5 says to lower a value when a
  real limit is lower; a longer minimum gap is the stricter direction. `tests/access/budgets.test.ts`
  checks all four reported limits mechanically (S3.14).
- **Cost:** a retry after an invalid reply, and each further hour of a catch-up run, waits up to
  60 seconds instead of 30.

### D-033 Contract suites live in the testkit and run in a private, prefixed copy of the schema (2026-12-10)

- **Decision:** one suite per stored component (`eventLogContract`, `registryContract`,
  `publishedContract`) is exported from `packages/testkit`. `contract.test.ts` in each component's
  folder runs it against the fake and against a local database file; `tests/live/db.live.ts` runs
  the same suites against Turso. The SQL components take an optional `tablePrefix`; the suites
  create the whole schema under a unique prefix (`zt_<run>_<n>_` on Turso) and drop it afterwards.
- **Why:** S3.12 runs the suites on the one shared Turso database and must leave no test tables
  behind. The `events` table rejects deletes, so test rows could never be cleaned out of the real
  tables. Production passes no prefix. Local runs use a prefix too, so that path is tested offline.

### D-034 Two additions to the access interfaces (2026-12-10)

- **Decision:** `EventLogAccess.beginTick` marks a tick as started (S3.1 lists "begin and complete a
  tick"); `writeTick` completes it. `FeedBatch.failedQueries` counts searches that failed while
  others succeeded.
- **Why:** a run that dies half way must leave a trace, and a partial feed failure must be visible
  to the caller so it can record a degradation (12.2) instead of being hidden.

### D-035 Feeds: what counts as a failure (2026-12-10)

- **Decision:** (a) A catalog response with one entry that cannot be read fails as a whole
  (`ExternalError`, not retried). (b) Headline searches fail one by one: what worked is kept, and
  the batch fails only when every search failed. (c) The poll interval counts from the last
  attempt, successful or not. (d) The saved RSS fixture has its item summaries blanked.
  (e) The default `User-Agent` in `config/feeds.json` describes the client without naming the
  project; the owner may add a project name or contact address there.
- **Why:** (a) silently dropping a catalog entry would make that model look absent, and 72 absent
  observations is a death (6.2): a failed poll changes nothing instead. (b) one bad search must
  not lose twenty-nine good ones. (c) 6.1: never poll more often than the interval. (d) 6.1: never
  store article bodies. (e) project details are sent to outside services only when the owner says so.

### D-036 Model access: details the specification leaves open (2026-12-10)

- **Decision:** (a) The schema sent to the provider is reduced to the documented strict subset;
  limits are enforced by local validation. (b) A request is counted in `llm_usage` before it is
  sent. Tokens: a reply counts what the provider reports; an invalid reply or a timeout counts the
  estimate; a refused request (429, 5xx, 404, no connection) counts none. (c) Each model failure
  adds one to that model's `fallbacks`. (d) The outcome is `budget` only when no request was made
  at all; otherwise `chain_exhausted`. (e) The retry after an invalid reply waits out the minimum
  gap, like any other request.
- **Confirmed live at S3.15 (2026-12-10):** both models accept the strict JSON-schema format and
  report `usage` in the OpenAI-compatible shape, which closes the open point of V-3.3.

### D-037 The default suite cannot reach the network (2026-12-10)

- **Decision:** `tests/setup/no-network.ts` replaces `net.Socket.prototype.connect` in every test
  worker; a socket to anything but this machine throws before any name is looked up. Live checks
  use `vitest.live.config.ts`, without the guard, through `scripts/test-live.ts`, which replaces
  every secret value and the database host name in the output with `[redacted]`.
- **Why:** S3.10, and rule 0.5: a failure message from a client library must never show a secret.
  In `pnpm gate:N` the live checks are owner-machine checks: without `.env` they are "not applicable".

### D-038 Two approximations, stated (2026-12-10)

- **Decision:** (a) `EventLogAccess.counts` reports rows written in a month as the events, ticks,
  checkpoints and run records of that month; published rows are not included. (b)
  `PublishedAccess.putState` replaces a state that is published again.
- **Why:** (a) the free allowance is millions of row writes a month and the village writes a few
  hundred an hour, so the estimate is far from the 80 percent alert; an exact counter would itself
  be a write per write. (b) a retried run republishes identical content; refusing it would stop
  the village for no gain.

---

### D-039 How catalog ids are read, and what the saved catalog gives (2026-12-10)

- **Decision:** a slug is split on dashes into words, versions, sizes (`27b`) and date stamps.
  Stamps and the noise words of `rules/identity.json` are dropped. Adjacent version numbers are one
  version (`4-0` is 4.0); version numbers in two separate places are ambiguous and the id is
  `unclassified`. Words in the `tiers` list and sizes are the tier; the other words are the
  family. Family plus tier is the line. A letter stuck to a number is its own word (`4o` is version
  4 of the family `gpt-o`; `qwen3.5` is version 3.5 of `qwen`). No version means generation `0`.
- **Why:** it is the smallest set of rules that reads all 40 hand-labelled ids of S1.15 as labelled.
  Ids it reads wrongly can be corrected in `rules/identity.json` `overrides` without a code change.
- **Counts on the saved real catalog (S4.23).** The block below is written by the test
  `packages/engines/src/interpreting/identity.test.ts`; do not edit it by hand.

<!-- S4.23:start -->
Entries: 474, read in order of creation date against a registry that starts empty.

| Category | Entries |
|---|---|
| `same_citizen` | 127 |
| `heir` | 96 |
| `sibling` | 82 |
| `new_line` | 69 |
| `new_house` | 52 |
| `ancestor` | 5 |
| `ignored` | 32 |
| `institution` | 9 |
| `unclassified` | 2 |

Unclassified: 0.4 percent (`amazon/nova-2-lite-v1`, `openai/gpt-5.4-image-2`).
Distinct citizens: 304. Distinct lines: 203. Houses: 52.
<!-- S4.23:end -->

---

### D-040 Contract and rules additions made in Stage 4 (2026-12-10)

- **Decision:** (a) `CitizenTallies.streaks` replaces the single "last verb and spot" tally: one
  entry per verb and spot of the latest acting hour, with its count of hours in a row. (b) The
  `path` of `action.performed` holds the corners of the walk, not every tile. (c) New rules data:
  town-mood thresholds, the measures and weights of ambition progress, standing of newcomers and
  new houses, founder fame, contest luck, courier fallback, gossip spite level, memory strength of
  a first meeting. (d) A rulebook follow-up with a later start needs `opensStoryline`.
- **Why:** (a) Section 7.7 limits repeating "the same verb at the same spot": a citizen who works,
  talks, and works again must still be counted, which one tally cannot do. (b) A walk of 100 tiles
  on every action would dominate the size of the log; corners are enough for the fold and for the
  viewer, and the tile count is still checked against the map (P6). (c) R10: these numbers were in
  the specification's prose but had no place in `rules/`. (d) A delayed event needs something in
  the state to carry its hour.
- **Also fixed in data:** `restore_the_house` could never be chosen (its fit was always below
  every other ambition's); its base is now 0.6, and it stays limited to houses whose standing fell.

### D-041 The order of a tick, where it differs in detail from the table of 7.1 (2026-12-10)

- **Decision:** steps 1 to 4 as written. Step 5 (decay) happens in the fold when the clock moves to
  a new hour, by the `laws` in force. The clock-driven part of step 9 (follow-ups falling due,
  endings, stage changes by time) runs before step 6; tension gained from what citizens did is
  added after step 7. Scene scores (step 11) are computed when each scene is formed.
- **Why:** `action.performed` carries its scene key and score, and an event cannot be changed after
  it is emitted. Running the storyline clock first lets a stage change count toward the scenes of
  the same hour (7.8), which is what the "+8" is for.
- **Events written outside a tick** (`signal.received`, `identity.unclassified`,
  `moderation.redacted`) never move the clock, whatever hour they are stamped with.
- **The long sleep** lets emotions fade over the gap but not needs: nobody went hungry while the
  village was not simulated. Everyone is then taken to be at home.

### D-042 Stabilisers as built (2026-12-10)

- **Decision:** (a) Affinity drifts toward 0 every town day, for every relationship. A change of
  affinity is tempered by how far the relationship already leans that way (a gain of 2 at affinity
  50 adds 1). (b) Fame drifts toward 6 points per point of loudness heard in the last 14 days.
  (c) A verb at a spot may be done 6 hours in a row; `rest` at a bed is excepted as sleep.
- **Why:** (a) "unless reinforced" (7.7) is met by arithmetic rather than by a flag: a day's
  contact adds more than the drift takes when the two are not yet close, and less when they are,
  which also keeps pairs from piling up at 90 or more (11.5). (b), (c) Section 7.7.

### D-043 Admission, the cap, and who witnesses news (2026-12-10)

- **Decision:** (a) A model's attention is the sum of the loudness heard about it in the window; a
  birth signal starts it and later text signals add to it (D-014). (b) Rumors never count toward
  attention, fame, or who is quietest. (c) Above the cap the citizen who leaves is the quietest one
  who is not in an open storyline, is not mayor, and did not arrive in this tick; they walk out
  through the gate (verb `depart`). They return when talked about again. (d) A town event is
  witnessed by the citizens at its place and by its subject; when fewer than two would know,
  couriers carry it in. A funeral tells the whole town of the death.
- **Why:** (b) was found by property P10: a rumor about a known citizen had raised their fame
  through the drift target. (d) News must enter the village somewhere even at night, and Section
  7.6 needs a death to be widely known for the town to mourn.

### D-044 Storylines as built (2026-12-10)

- **Decision:** a storyline advances when its stage has lasted `minHours`, or early at
  `advanceAtTension`; it closes after its last stage, when it cools to `closeAtTension`, or when its
  subjects are gone. A feud reaches `reconciliation` only at its tension threshold or after 21 quiet
  days. Tension gained in an hour is recorded when it is at least `tensionStep`, carries the story
  over its stage threshold, or reaches 100. Rivalry, feud, mentorship and decline are looked for
  once a day, at most four of each; an ambition story opens at progress 30. The types that news
  opens are not limited in number.
- **Why:** Sections 5.9 and 7.7 give the shape; these are the details that make all eleven types
  open, advance and close (S4.13) without flooding the log.

### D-045 The map and walking (2026-12-10)

- **Decision:** water and buildings block; everything else can be walked on. The spots of a
  building stand on the tiles outside its front, row after row. The top rows of every plot are
  closed whether or not anything is built there, so walkability never depends on the state.
  Citizens without a house quarter lodge at the tavern. A building is `open` at stage 4; the
  states `construction4` and `crowded` are not produced by the engine.
- **Why:** the engine and the viewer must agree on paths from the rules alone (5.4).

### D-046 Other choices in the Simulating engine (2026-12-10)

- **Decision:** (a) The most talked-about founder is the first mayor. Election candidates are the
  four most famous citizens who are well. (b) Two citizens who act together each get an event: the
  one who chose (`driver: need`) and the one drawn in (`driver: event`, caused by the first). The
  one visited simply talks. (c) A contest between citizens is won by skill plus seeded luck; the
  winner gains one point of fame. (d) `hoursWorked` counts work actions of half an hour or more.
  (e) A later revision of a signal applies only its extra loudness. (f) The engine throws
  `SimulationError`, its own error class, because it may import only `contracts` and the seeded
  random helper (R4).

### D-047 Speed and mutation testing of the engines (2026-12-10)

- **Decision:** (a) `pnpm bench:simulate` is the benchmark of S4.20: a village of 100 with the cap
  raised, one day, timing only `simulateHour`. (b) `pnpm mutate` runs the engine scopes without the
  property tests (`vitest.mutation.config.ts`). (c) Engine tests do their work inside each test,
  not at module or `describe` level.
- **Why:** (b) each property simulates hundreds of whole hours, and mutation testing repeats the
  covering tests for every mutant; the score reported is therefore a lower bound. (c) Code run
  outside a test cannot be tied to a test, so every mutant in it had to be checked against all
  tests: the first run estimated 8 hours, of which 99 percent was for such mutants.
- **Added 2026-12-11, for the year of S5.11:** (d) the engine remembers, per state it was derived
  from, who lives in which home, the news about each subject, and the non-zero terms of each
  verb's utility; `hourIndex` remembers the hours it has read; an action and its effects copy the
  village once. Every one of these was checked the same way: the hash of the village after a
  seeded run was identical before and after. A year of soak went from about 6 minutes to 4.
  (e) Every mutation scope now names its own tests: `vitest.utilities.config.ts` and
  `vitest.managers.config.ts` joined the two that existed. The job's tests live a month each, and
  everything uses the utilities, so no scope can be given the whole suite. (f) A run that reads a
  score for the record uses `--full`, for the scope or file by file with `--only`: the incremental
  cache does not notice new tests for code that runs when a module loads, and once reported 59 for
  contracts where a full run gave 87.

### D-048 The Interpreting engine as built (2026-12-10)

- **Decision:** (a) The first catalog observation ever is a baseline: everything in it is
  registered, nothing is announced. (b) Several catalog ids can stand for one citizen (tagged
  variants, dated snapshots); the plain id describes it, and the citizen lives while any of them
  is listed. (c) A quarantined diff is stored in a hold and nothing of it is applied; the next
  look at the catalog replaces an open hold. When the owner releases a hold, the next observation
  is applied whatever its size. (d) Subjects offered to the model are the registered models and
  houses a headline mentions, at most 40. (e) The reply is first checked as a whole against a form
  with the same fields but no limits, then each record on its own; a summary that repeats 40
  characters of its headline in a row is rejected as copied. (f) A text signal's id comes from its
  kind, subject and day, so later items about the same thing continue it as a new revision.
- **Why:** (a) otherwise founding would be 300 births. (c) Section 6.3; releasing by "apply the
  next observation" uses fresh data and needs no copy of entities in the hold. (d) The whole
  registry would cost more tokens than a request may use (8.5). (e) One bad record should cost one
  headline, not the batch (8.2), and the provider's strict mode supports no limits anyway.
- **Consequence the owner should know:** real release bursts (more than 3 new models confirmed in
  one run) will trip the quarantine from time to time, by design of Section 6.3. Each needs
  `pnpm job release-hold <id>`. The backtest (S4.24) shows this on a year of real catalog history.

### D-049 The Narrating engine as built (2026-12-10)

- **Decision:** (a) A line is kept when its speaker is in the scene and the output filter accepts
  it; otherwise a template line takes its place. A scene always ends with two to four lines.
  (b) Blocked terms and names are matched as whole words, ignoring case and punctuation. (c) The
  model's episode text is used only when all three parts pass the filter, the title has at most 8
  words and the summary exactly 5 sentences; otherwise the whole episode comes from templates.
- **Why:** (b) was found by property P13: "A.I." glued to the next word passed a pattern that
  looked for word boundaries. (c) A half-and-half episode reads badly, and Appendix B asks for
  exactly five sentences.

### D-050 The managers, the job and the long runs as built (2026-12-11)

- **Decision:** (a) `signal.received` is stamped with the hour the signal applies, not the hour it
  was fetched, and the genesis checkpoint is taken at the hour before Founding Hour, so a replay
  from the first event reproduces every later checkpoint. (b) Founding is two use cases: News
  proposes the founding cast from the catalog, Town founds the village from that cast and a seed.
  Managers still never call each other (R2); the job passes the result along. (c) Every Town run
  reports the hash of the village after its last hour (`TownReport.stateHash`). (d) After a long
  sleep the job lives at most `maxCatchUpHoursPerRun` hours a run, and hours older than the lead
  are narrated from templates. (e) `episode.closed` is written at 00:00 for the day that ended.
  (f) Exit codes and alerts follow 12.2 in one place, `apps/job/src/alerts.ts`.
  (g) The soak is a use case of its own, `packages/managers/src/soak/`: it drives the Simulating
  engine directly with a seeded generator of outside news (`outside.ts`), keeps statistics only,
  and writes no log and no narration. `pnpm job soak --days N --seed S` prints the statistics and
  exits 1 when a band of 11.5 is broken. (h) The fixtures of the thirty days are written by
  `scripts/write-thirty-days.ts` from the table of Appendix A, so the 720 hour files are data,
  never hand-edited. (i) The fake event log keeps frozen copies and hands them out without copying.
- **Why:** (a) is what makes "replaying the full log reproduces the final state hash" exact.
  (g) A year through the whole job would take hours on a laptop; 11.5 asks about the behaviour of
  the village, which is the Simulating engine's alone. (i) The thirty days went from 351 s to 74 s;
  a caller that tried to change what it read would now fail loudly.
- **Cost:** the soak does not exercise the Interpreting or Narrating engines; the thirty-day
  scenario does.

### D-051 Tuning, so that the village is neither always calm nor always in unrest (2026-12-11)

- **Found:** with every number as first written, a year of soak was calm 100 % of the hours, nobody
  argued, and the thirty days never left calm, so the mood assertions of 11.4 and the bands of 11.5
  could not hold. The cause is arithmetic: 7.3 gives a third party `10 x L x |v| x hearing` of an
  emotion, an order of magnitude under the 60 at which an emotion counts toward town mood (7.6).
- **Decision:** the specification names its tuning knobs (Section 7: "All numbers in this section
  are defaults stored in `config/town.json` or `rules/*.json`"; the troubleshooting table: "always
  calm or always in unrest: `rules/appraisal.json` ..., Section 7.6 thresholds ..., soak test"), so
  the numbers were tuned and the checks left exactly as written.
  - Two numbers the specification states were changed: `appraisal.houseBad.fear` 0.2 -> **1.2**
    (bad news about one's own house frightens its members), and `townMood.mourningGrief`
    0.25 -> **0.1** (one house in mourning is enough for the town to mourn). Every other number of
    7.3 and 7.6 is as written, `intensityScale` included.
  - Numbers the specification does not state, in `rules/behavior.json`: `moodBias.anger.argue`
    0.7 -> 1.2, `moodBias.anger.protest` 0.8 -> 1.6, `moodBias.envy.argue` 0.5 -> 0.6,
    `moodBias.envy.compete` 0.6 -> 1, `choice.maxActionsPerHour` 3 -> 2, and talk, trade and
    perform last 15 to 40 minutes instead of 10 to 30.
  - The thresholds of 7.6 live in `rules/behavior.json` under `townMood`, and only there. The
    `mood` block of `config/town.json` repeated them and nothing read it, so it was removed: the
    engine reads rules only, which is what keeps a replay exact. The troubleshooting table points at
    `config/town.json` for these; the place to edit is `rules/behavior.json`.
  - The stabiliser of 7.7 (at most 6 hours of the same action at the same spot) now also binds the
    partner of a shared action. The soak found a citizen talked at for 8 hours.
- **The thirty days:** Appendix A fixes what happens on which day; the fixtures were shaped so
  the structure it asserts can occur. The elder's house founds with 11 of the 35 (the cap on
  founders of one house is raised to 11 for the scenario's rules only), the retirement of day 18 is
  loud (loudness 10), and the hint about the rumored model is heard again on day 16, because a
  rumor nobody repeats fades before day 26.
- **The soak's outside world:** the rates of the generator are mine: chatter, a scheduled newcomer
  each week, and now and then a scare that reaches several houses or a scandal at one. They are
  listed in `packages/managers/src/soak/outside.ts`.
- **Evidence:** `pnpm job soak --days 365 --seed 1`: calm 74.0 %, unrest 11.2 %, tense 9.6 %,
  mourning 4.0 %, festive 1.2 %; at least 13 verbs every week; longest repeated action 6 hours.
  Seeds 2 and 3 hold every band too (calm 82.0 % and 79.6 %).
- **Cost:** two stated defaults differ from the specification, and tests that pin them say so in
  their titles. See P-002.

### D-052 Loudness is added in hundredths (2026-12-11)

- **Found:** property P3 (the order signals arrive in does not change the output) failed once at
  Gate 5, on a seed it had not drawn before. The attention a candidate has gathered was added up
  in the order the news arrived, and in floating point 0.3 + 0.3 + 2.4 is 3 while 2.4 + 0.3 + 0.3
  is 2.9999999999999996. The admission threshold is 3 (6.2), so the same news in another order
  kept a newcomer out.
- **Decision:** loudness is kept to hundredths (6.5), so it is added in whole hundredths
  (`totalLoudness` in the engine's `support.ts`). The total is exact and the same in any order.
  Used for a candidate's attention and for the loudness heard about a subject (returning from the
  outskirts, fame, and who is quietest when the village is full).
- **Evidence:** unit tests with those very numbers in three orders; P3 passed 1,200 further runs.

### D-053 The job, its commands and the workflows as built (2026-12-11)

- **Decision:**
  (a) **Which database.** A command works on the database of `TURSO_DATABASE_URL` when that is set,
  otherwise on the local file `.data/modelora.db`. `--database local` or `--database file:<path>`
  chooses a local file whatever the environment says. A remote address is never accepted on the
  command line, so it cannot land in a shell history. `demo-seed` never uses a remote database.
  (b) **Fixture feeds.** `--feeds fixture:<dir>` plays a folder in the form of
  `scenarios/thirty-days`, with its first hour at Founding Hour (at `--now` while the village is
  not founded), so the same folder serves any date.
  (c) **`found`.** `--dry-run` and `--confirm` both compute the cast of 6.2 and print it; only
  `--confirm` writes. The founding seed is `founding-<Founding Hour>`, so nothing about the
  founding is random outside the log.
  (d) **`daily`.** The checkpoint of a town day is taken by the Town manager inside the tick of
  its last hour (9.3, D-050), memories merge inside the Simulating engine (`memory.merged`), and
  the chronicle of a day is closed into its episode at 00:00 (D-050 e). All three must be events
  or be derived from events, or a replay would not reproduce them. So `daily` takes none of them:
  it **checks** that the checkpoint of the day that ended exists (exit 2 when the village did not
  live that hour, exit 1 when it lived it and the checkpoint is missing), **exports** the log, and
  **reports** the model budget of that day. The keep-alive is the workflow's part (V-14.2).
  (e) **The export.** `daily --backups <dir>` keeps a folder up to date: `genesis.json.gz`
  (founding and genesis checkpoint) and `days/<date>.jsonl.gz` (the ticks, events and checkpoints
  of one town day). It writes every finished day the folder lacks, so a missed night heals itself,
  and rewrites a day whose log grew by a redaction. A file whose content would not change is left
  alone. `pnpm db:restore <folder> <new file>` rebuilds the log in a new local file, where
  `pnpm job replay --verify` proves it whole (S10.1). Only the log is exported: the registry,
  feed items and published tables are rebuilt by the runs that follow a restore.
  (f) **A failed run** is recorded in `runs` with exit code 1 when the database can still be
  written, so the Runs tile of 13.3 can turn red. The first error is the one reported.
  (g) **The summary** goes to `GITHUB_STEP_SUMMARY` on GitHub and to `.data/last-run.md` elsewhere.
  (h) **Workflows.** `daily.yml` and `nightly.yml` read production with the read-only token:
  neither needs to write. Only `tick.yml` holds the write token. `daily.yml` alone has
  `contents: write` (the `backups` branch) and `actions: write` (re-enabling). The workflow
  linter is actionlint 1.7.12; `pnpm lint:workflows` downloads it once into `.tools/` and uses it
  only if its SHA-256 matches the value from the release's checksum file.
  (i) **`doctor`** prints a name and PASS or FAIL for each check, and for a failure the file and
  key of the configuration error. It never prints a value or the text of an error.
- **Why:** (a) the owner's machine has the production address in `.env`; every local check must be
  able to say "not there" in one word. (d) is rule 7.9 and S5.7: state changes only through events.
- **Cost:** `demo-seed` takes about 80 s on the owner's laptop (72 runs on a local file).

### D-054 What a signal does to a candidate depends on the hour, not on arrival order (2026-12-11)

- **Found:** Gate 6 failed on property P3 (the order signals arrive in does not change the output),
  on a seed it had not drawn before. Two causes, both in how the arrival of a signal is folded into
  the state, both there since Stage 4, and both rare (about one run in two thousand):
  1. News about a model nobody knew yet was dropped unless the signal carrying the model's portrait
     had arrived first. With a loudness of 2.995 before the portrait the model stayed out; with the
     portrait first it was admitted.
  2. When two signals for the same hour carried different portraits of one model, the later one won.
- **Decision:**
  (a) A model is registered by any signal that carries its portrait, and everything else heard
  about it **for the same hour** counts toward its attention, whether it arrived before or after.
  News for an earlier hour, heard while the model was not registered, still does not count: 6.2
  speaks of the loudness of a *registered* model.
  (b) A news item records `heard`: how much of its loudness is new since its last revision (6.5).
  Attention is always added from `heard`, so a revision counts the same in any order.
  (c) A death in the hour outweighs everything else in the hour: the model is not registered
  again until a later hour.
  (d) A candidate records `portraitHour`. News for a later hour replaces the portrait; of two
  portraits for the same hour the one whose content hashes higher is kept. From one catalog
  reading the portraits are identical, so this only makes the rule complete.
  (e) A portrait of somebody else never replaces a candidate's portrait.
- **Cost:** two fields in the village state (`news[].heard`, `candidates[].portraitHour`), so the
  state hash of any village changes. No village exists outside tests yet, so nothing is migrated.
- **Evidence:** unit tests in `fold.test.ts` for each rule in both orders, with the numbers of the
  two counterexamples; P3 passed 20,000 further runs and the two failing seeds replayed clean
  (`PROPERTY_SEED`, `PROPERTY_RUNS` in `tests/setup/fast-check.ts`); the thirty-day scenario still
  lives the same 48,485 events.
- **Also at Gate 6:** the secret scan flagged a made-up key in `commands.test.ts`. The value is now
  put together at run time, so no line of the file looks like a key; the scan itself is unchanged.

---

### D-055 The viewer API as built (2026-12-11)

- **Stored text is served as stored.** The Publishing engine validates every body against the
  published contract before it is written (S5.7), and the viewer validates every body it receives
  (S7.7). The API in between hands the stored text on unchanged and does not parse it: one
  validation on each side of it, none repeated for every request.
- **An hour is immutable only under the address that names its current `rev`.** 9.4 gives hours
  "1 year, immutable" and also says a redaction raises `rev` "so caches are bypassed". Both hold
  only if the address a cache keys on changes with the revision. So `GET /hours/{id}?rev=N` is
  immutable when N is the stored revision; without `rev`, or with another number, the same body is
  served with a 60-second life. The viewer always asks with the `rev` the day lists.
- **What is not published yet is remembered for 30 seconds** (404 with `s-maxage=30`): the next
  hour is usually about to exist. Malformed requests and failures are never cached (`no-store`).
- **A failure of the database is a 503** with `Retry-After: 30` and a fixed sentence. The cause
  goes to the log, never to the visitor.
- **The read-only token only.** `environment.ts` reads `TURSO_DATABASE_URL` and
  `TURSO_READONLY_TOKEN` and never looks at `TURSO_AUTH_TOKEN`; a test hands it an environment that
  throws if that name is read. A remote database without the read-only token is refused.
- **One Vercel function.** `api/index.ts` exports the web-standard `{ fetch }` form and
  `vercel.json` rewrites `/api/v1/:path*` to it, passing the path as a parameter, because the
  documentation does not say whether a rewritten function sees the original address. The handler
  reads the path from the address when it is under `/api/v1`, and from the parameter otherwise.
  Verified against the Vercel documentation on 2026-12-11 (docs/VERSIONS.md).

### D-056 `pnpm dev` and `pnpm serve` read a local file only (2026-12-11)

- `.env` on the owner's machine names the production database. A development server that picked
  that up would show, and load, production. So `pnpm dev` and `pnpm serve` hand the viewer API one
  thing, the address of a local file, and refuse any other kind of address.
- `pnpm dev` is Vite's development server for the page with `/api` passed on to the viewer API
  on the next port. `pnpm serve` serves the built page and the API from one address; the
  end-to-end tests run against it.
- The end-to-end tests and the API tests read the demo village (`pnpm job demo-seed`) seeded at a
  fixed instant and kept in `.data/fixtures/`. The local server can be told what time to say it is
  (`--now`), which is how a test holds the village still.

### D-057 The viewer as built (2026-12-11)

- **Art is generated.** Every key of 10.2 resolves to a generator that draws on a canvas when the
  page loads; nothing was downloaded, so there is no `public/art`. A file can replace any key
  through the override table of `art/manifest.ts`.
- **Sounds.** Ambient beds are generated in the browser. Effects and jingles are files from three
  of Kenney's CC0 packs (Interface Sounds, RPG Audio, Music Jingles), taken from his own uploads
  to OpenGameArt. The fourth pack 10.3 names, Impact Sounds, could not be fetched: his site
  refuses automated requests, which is his decision to make, and it was not worked around. The
  sounds it would have given come from the other three. Nobody has listened to the result yet:
  that is for HG-3.
- **The Sound button turns sound on and opens the panel.** No audio context exists before that
  press (S7.27); the panel then has the switch and the three sliders.
- **Speech bubbles, name tags and panels are HTML over the canvas**, not drawn in it: the text is
  real text (selectable, readable by a screen reader, set with `textContent` only), and the
  browser lays it out. A scan test bans `innerHTML` and its kin from the viewer's source.
- **Depth order.** Things are drawn back to front by `x + y` of the tile they stand on; a
  building is ordered by the front corner of its footprint, and whoever stands on a tile in front
  of that corner is drawn after it.
- **Walking speed is capped at 27 tiles a town minute.** A path the script gives less time for
  than that is shown as a walk at the cap and an arrival on time (the last stretch is a jump only
  when the action says `teleport`).
- **A citizen who walks in before any state lists them** is drawn from their profile; their body
  shape comes from a hash of their id, like everyone else's.
- **The recap** shows each highlight for 7.5 seconds, at most 8 of them, so it ends within the
  minute 10.10 allows. It is marked seen for the town day when it starts.
- **The clock** follows the server: the offset is taken from the `Date` header of each manifest
  answer, and a change of under two seconds is ignored so that the picture does not jitter.
- **Storage that throws** (a private window, a full disk) is treated as storage that is empty:
  `storage/safe-storage.ts` is the one file where a `catch` may swallow, by a lint exception
  written for that file only. 10.3 asks for exactly this ("wrapped in try/catch").
- **The paused badge** is parchment text on ink with an ember border: ink on ember is 4.05 to 1,
  under the 4.5 to 1 of 10.12.
- **Snapshots** are of the canvas only, with the clock held still, and are compared with a
  tolerance of 1 percent of pixels. The baselines were made on the owner's Windows machine.
  Fonts and graphics drivers differ between machines, so the first CI run on Linux may need its
  own baselines; CI has never run (D-005).
- **The camera is held to the tiles, not to the box around them.** The map is drawn as a diamond.
  A centre held only to the diamond's bounding box could be dragged to a corner of the box, where
  no tile is in sight: the first end-to-end run did exactly that. `boundView` now brings the
  centre back onto the nearest row and column of the map.
- **While a day's highlights play, the replay controls are hidden.** The highlights are a tour
  with its own Skip; the speed button and the scrubber appear when it ends or is skipped, with
  the day at its beginning (10.10).
- **Scroll areas can be reached with the keyboard.** The Storylines list and the status page's
  main region take focus, because a region that scrolls and cannot be focused cannot be read by
  somebody who uses only keys; the accessibility scan found both.
- **A button is named by the words on it.** The scan also found two kinds of button whose
  `aria-label` did not contain their visible text (a person who speaks to their computer says
  the words they see). "Replay this day" now begins its label with those words, and a Chronicle
  entry's button has no label of its own: its name is its time and title.
- **How the viewer is tested.** Its modules are unit-tested in a document (`happy-dom`, a second
  Vitest project). The stage, the one module that talks to PixiJS, is tested against a stand-in
  that remembers what it was asked to draw. The page as a whole (`tests/viewer/page`) runs the
  real markup and the real page code against the real viewer API reading the demo village, with
  only the stage replaced. The same things are then done in headless Chromium by the end-to-end
  tests, which are also where the pictures themselves are judged. `main.ts` and `status-main.ts`
  only wire the browser's own objects in and are covered by the end-to-end tests alone.

### D-058 The changes the owner asked for at HG-3 (2026-12-11)

The owner answered HG-3 on 2026-12-11: "HG-3 done", with thirteen changes (docs/PROGRESS.md,
H1 to H13). Several change what MODELORA.md says. The owner wrote the specification and HG-3 is
where 16.0 asks for exactly this ("approves or requests changes to look and sound"), so these
are amendments by the owner, not changes made to let a check pass (rule 0.2). Where a check's
wording changes with them, it says so below.

**What the specification said, and what it says now:**

- **15.3, the "fiction" mark** (and S7.25): "A small 'fiction' mark stays visible on the canvas so
  screenshots carry it." Now: no mark on the canvas; in its place a short note on how to move
  about (drag, zoom, click a person, click a building, keys), which the visitor can hide and call
  back with "?". The first sentence of the disclaimer still stands under the title on every page.
  S7.25's end-to-end test checks the disclaimer, the note, and that nothing is written on the
  canvas.
- **15.3, "Data sources are credited in About"**: the owner asked that About list none. They are
  listed in docs/CREDITS.md. None of the sources requires attribution.
- **6.1, the RSS list "empty by default"**: ten feeds added, six from model makers and four from the
  technology press, each checked to answer 200, parse as RSS or Atom, and be open to automated
  readers by its robots.txt (docs/VERSIONS.md). Anthropic publishes no feed.
- **10.3, "All sound is muted until the visitor presses the sound button"** (and S7.27): now on by
  default. Browsers do not let a page make a sound before the visitor's first click or key
  press (Chrome: "If an AudioContext is created before the document receives a user gesture, it
  will be created in the 'suspended' state"; developer.chrome.com/blog/autoplay, read 2026-12-11;
  Firefox the same, MDN Autoplay guide). So the sound starts inside the visitor's first click or
  key press anywhere on the page, unless they turned it off before; the Sound button opens the
  switch and the sliders. S7.27's test checks that no audio context exists before that first
  gesture, that the first click starts it, and that "off" is kept.
- **10.3, "Continuous music is optional and supplied by the human at HG-3"**: the owner asked that
  music be found. Seven pieces by Kevin MacLeod, CC BY 4.0, one for each kind of moment (day,
  night, festival, tense, unrest, mourning, indoors), crossfaded over three seconds, with their
  own slider. The licence asks for credit: the author's credit lines are beside the files, in
  docs/CREDITS.md, and in About.
- **10.3, interface sounds from Kenney's packs**: the owner found them too sharp. A click, a panel
  opening and a panel closing are now soft sine tones made in the browser: under 700 Hz, at most
  a fifth of a second, quiet. The three Kenney files are gone.
- **10.2, characters "a capsule body ... a round head", "4 body variants"**: people with human
  proportions, faces, eight hair styles, six skin tones, skirts and trousers, a walk cycle and a
  pose for every verb, in twelve looks (at least the four of 10.2), and a portrait on each
  citizen's card. Still drawn by code, as 10.2 asks.
- **Names**: a citizen is named after the model's own catalog name with the maker taken off ("GPT-4o
  mini", "Llama 3.3 70B Instruct"), and the card names the house. The name made from the id
  ("Gpt O Mini 4") is kept only for entries the catalog gives no real name. The demo village
  (`pnpm job demo-seed`) is now founded from the saved real catalog, ranked by real Hacker News
  counts (scenarios/demo/story-counts.json, taken 2026-12-11), and invents no news about anyone.

**What was found and fixed along the way:**

- **The grey rectangles** (H12) were buildings under construction: stages 1 to 3 were drawn as flat
  slabs. They are now a pegged plot with lumber, a stone foundation with its joists, and a
  timber frame in its scaffold; stage 4 has walls under rafters.
- **Layering** (H4): people standing on the same spot were drawn on top of each other; now
  everyone who stands still keeps 0.42 tiles from everyone else. Work, seats, stages and beds of
  a building are now indoors (below), so nobody stands half inside a wall.
- **Inside the buildings** (H7): the published map puts every spot of a building in its yard. The
  viewer takes the work, seats, stage and beds indoors: whoever is at one walks in through the
  door and stays at a place inside, at a table, a desk, a bench. Shown, not decided: what happens
  and when is the published script's. A building is seen inside when the director's scene is in
  it, when the visitor follows someone into it, clicks it, or zooms in to 1.4x or closer.
  Otherwise its roof is on and whoever is inside is out of sight.
- **The walk cycle** had two identical frames of four; each verb now has four different pictures.

**Risks the owner should know of:**

- With the mark gone and real model names on the citizens, a screenshot of the canvas alone no
  longer says it is fiction. The disclaimer stays under the title and in About.
- The music adds 13 MB to the repository and is fetched only when the sound is on.
- To bring the music under the size the helper was given, it was re-encoded on this machine with
  an ffmpeg that came with another program installed here (PictoBlox). The licence allows the
  change, and the credits say the files were re-encoded.
- P-004 still stands: short common line names (o3, Phi 4, Step 5) gather stories that are not
  about them, and so rank high in a founding cast, the demo's included.

### D-059 The local rehearsal as built (2026-12-11)

- **`pnpm rehearse`** holds the whole of Stage 8: `drills` (S8.4 to S8.8), `demo` (S8.2), `hours`
  (S8.3) and `clone` (S8.1). Each part prints PASS or FAIL and exits 1 on a failure; Gate 8 runs
  them. `hours --check` judges a finished six-hour run from its record, so the gate does not wait
  six hours.
- **No way to production.** Every job run of the rehearsal is given `--database file:` inside
  `.data/rehearsal/`, and the job is handed an environment with the model key and nothing else: no
  database address, no token. A drill that must change configuration or rules (a feed that cannot
  be reached, a corrupted rules file, a model that does not exist) changes a copy of them.
- **The drills run the job as the command line does.** The turning of a thrown error into exit
  code 1 and a one-line message moved from `apps/job/src/index.ts` into `runJob`
  (`apps/job/src/main.ts`); the command line and the rehearsal both call it.
- **A run told what time it is is also named for when it really started.** Before, a run given
  `--now` was named for that hour alone, so running the same hour again (by hand, or in drill
  S8.6) collided with the first run's record and exited 1. The scheduled runs never give `--now`
  and were never affected.
- **S8.3 is six real hours.** "Six consecutive real hourly ticks": one at seven past each hour, as
  `tick.yml` is scheduled, on a village founded from the live catalog in a local file.
- **S8.1 clones the last commit.** A clone holds only what is committed, so S8.1 is run after the
  Stage 8 work is committed. Committing is the owner's to allow (D-005).

### D-060 HG-4 asks for a fourth Actions secret (2026-12-12)

- **Found while writing HG-4:** the table of 16.0 lists three Actions secrets (`LLM_API_KEY`,
  `TURSO_DATABASE_URL`, `TURSO_AUTH_TOKEN`), but `daily.yml` and `nightly.yml` only read, so
  they were built (Stage 6) to hand the job `secrets.TURSO_READONLY_TOKEN` as its token. Without
  that secret both would run with no token and fail.
- **Decision:** HG-4 asks the owner for `TURSO_READONLY_TOKEN` as a fourth Actions secret. This
  adds to the gate and takes nothing away; the write token stays with `tick.yml` alone, and
  `TURSO_AUTH_TOKEN` still never goes to Vercel (S9.9).

### D-061 The Vercel function is one bundled JavaScript file (2026-12-12)

- **Found at the first deployment** (V-14.3b, unconfirmed point c): every `/api/v1` address
  answered Vercel's own 500 page, `FUNCTION_INVOCATION_FAILED`. The function log said
  `ERR_MODULE_NOT_FOUND: Cannot find module '/var/task/node_modules/@modelora/viewer-api/src/index.ts'
  imported from /var/task/api/index.js`. Vercel compiles a TypeScript file in `api/`, but does not
  carry the workspace packages it imports into the function, and they export TypeScript sources.
  Node would not run TypeScript from under `node_modules` even if they were carried.
- **Decision:** `api/index.js` is generated by `pnpm build:api` (`scripts/build-api.ts`, with
  `rolldown`) from `apps/viewer-api/src/vercel.ts`: the viewer API and everything it uses in one
  file that imports only Node's own modules. Vercel has nothing left to resolve. The database client
  is taken in its web build (fetch and WebSocket). It reads a remote database without the native
  library, which a bundle could not carry. The deployed API never reads a local file: `pnpm dev` and
  `pnpm serve` still run the TypeScript source with the full client.
- **Why committed, not built on Vercel:** Vercel's documentation does not say whether functions
  are built before or after `buildCommand`, so a file made by the build might not exist when the
  function is packed. A committed file works either way. `tests/deploy/vercel-function.test.ts`
  keeps it honest: it fails when the file differs from a fresh build, when it would load anything
  but a Node module, or when, copied alone into an empty folder, it does not load and answer.
- **Alternatives rejected:** (a) compiling the workspace packages to JavaScript and exporting
  that: every package, test and tool reads the TypeScript sources today, a much larger change;
  (b) the Build Output API (`.vercel/output`): it takes routing and caching away from `vercel.json`,
  more surface to get wrong at a first deployment.
- **Verified:** the bundle, alone in an empty folder, answered 503 with `Retry-After: 30` for an
  unreachable database and for a missing token. Run with the read-only token against the
  production database, it connected and was told "no such table". That is right: production is not
  migrated until S9.3.

### D-062 What the first CI run found (2026-12-12)

The first run of `ci.yml` on GitHub (Linux, commit a69e763) failed: "gate:8 FAILED: 59 passed, 5
failed, 11 not applicable". The failures had three causes, none of them in the village:

- **A path test that only passed on Windows (S1, S2, S3.10, S7.4).** `fileFor` in the local
  server resolved `/..%5c..%5csecret.txt` to a file named `..\..\secret.txt` inside the folder.
  On Linux a backslash is an ordinary letter, so nothing left the folder, but the test expects a
  refusal and the answer differed by machine. **Fix:** the code refuses any path holding a
  backslash, on every machine. No served file has one in its name, and the test is unchanged
  except for two added cases (rule 0.2). This server is local only (`pnpm dev`, `pnpm serve`); the
  Vercel function does not include it.
- **Colour codes (S5.10).** On GitHub, Vitest colours its output, and the gate's check for
  "Tests 1 passed" met escape codes between the words. Reproduced here with `FORCE_COLOR=1`.
  **Fix:** the gate strips terminal control codes from every check's output before reading it.
- **A step summary too large for GitHub.** With `GITHUB_ACTIONS` set, Vitest appends a report to
  `GITHUB_STEP_SUMMARY` at every run; the gate runs it dozens of times, and the page reached
  2,213 KiB against GitHub's 1 MiB limit. **Fix:** the gate runs its checks without
  `GITHUB_STEP_SUMMARY`. Its own output in the log is the record.
- **Also added:** `gate.ts <stage> --only <item>` repeats one check, and says it is not the gate.
  Each fix was verified with it under the conditions of the runner (`FORCE_COLOR=1`,
  `GITHUB_ACTIONS=true`, a summary file that stayed empty).

### D-063 The owner's SonarLint report (2026-12-12)

The owner's editor (SonarLint) listed 923 warnings and no errors. 643 were in `api/index.js`, the
generated bundle (D-061), almost all of it third-party code; 2 were JSON schemas the editor could
not download while offline. The other 278, in 92 files, were handled as follows.

- **A real slowdown, fixed.** `realNameOf` stripped a trailing "(tag)" with
  `/\s*\([^()]*\)\s*$/`, which backtracks over a run of spaces: a catalog name with 40,000 spaces
  took 2.9 s, and the time grows with the square of the length. The catalog comes from outside, so
  one odd entry could stall the hourly tick. It is now a plain scan (0.2 ms); the trims of `-`, `.`
  and `/` that used similar patterns are scans too (`trimEdges` in `@modelora/utilities`). Before
  the change, the old and new `slugify`, `parseCatalogId`, `realNameOf` and `priceLevelOf` were
  compared on 100,000 random inputs each and on every entry of the saved catalog: identical. A test
  now holds the time on a 200,000-space name under half a second.
- **Sorting made explicit, not changed.** Every `sort()` of text now passes `compareText`: code-unit
  order, exactly what `sort()` did, as a property test shows. SonarLint's own suggestion,
  `localeCompare`, would have made the order depend on the machine's language and broken replay.
  Typed for strings, `compareText` also proves at compile time that nothing numeric is sorted as
  text. It lives in `utilities/random` beside `canonicalJson`, so the Simulating engine may use it
  (R4); the engine's `support.ts` now re-exports it instead of keeping its own copy. The viewer,
  which may not import utilities (R8), has its own in `apps/viewer/src/order.ts`.
- **Kept on purpose, marked `NOSONAR` with the reason beside it:** `| 0` in the sfc32 generator
  (it wraps to 32 bits; `Math.trunc` does not, and every seeded sequence would change);
  `charCodeAt` in the two hashes (`codePointAt` would change ids and looks made from names with
  emoji); `!(price > floor)` (true for NaN, unlike `<=`); the snapshot of keys in the action
  rounds; the fakes' promise helper (an `async` function fails `require-await`); the viewer's entry
  promise chain (a catch must rethrow, 12.1); one regular expression that reads only our own build.
- **Rules turned off for this repository** in `.vscode/settings.json`, each with its reason there:
  sorting (S2871: after the change it still asks for `localeCompare`, the one thing that must not be
  used), awaits in loops (sequential on purpose), size metrics (cognitive complexity, parameter counts and
  the like: splitting mutation-tested functions to meet a count risks them for nothing), PATH
  lookups in scripts, and
  `tabindex` on the status page's scrolling `<main>` (axe requires it). `tests/review/**`, a tool
  that takes pictures and checks nothing, is not analysed.
- **Everything else fixed as asked:** `String.raw` for escaped backslashes, `\d`, `replaceAll`,
  `toSorted` and `toReversed` instead of sorting in place, `find` for `filter(...)[0]`, merged
  imports and `push` calls, block bodies instead of `void`, helpers moved out of the functions that
  held them, no object literals as parameter defaults, a `for` loop that tests its own counter, a
  tour field renamed from `then` (an object with `then` looks like a promise), the duplicated CSS
  selectors merged, an `<output>` for the status time, and assertions in two tests that had none
  SonarLint could see. knip's schema is read from the installed package, so it works offline.
- **Nested ternaries and template literals, fixed everywhere (S3358, S4624).** SonarLint analyses
  only the files open in the editor, so a checker built on the TypeScript compiler found every
  site in the repository, at least as strictly as SonarLint counts them: 75. Each became named
  steps: a variable, an `if` chain, or a small function, with the same result (`a < b ? -1 : a > b
  ? 1 : 0` became `compareText`). The checker now finds none, and both rules are on.

### D-064 SonarLint's findings fixed in the code, none silenced (2026-12-12)

The owner rejected D-063's silencing: "Fix the warnings ... and don't silence them." **D-063 is
superseded where it kept code as it was:** its `NOSONAR` comments, the nine rules it switched off
in `.vscode/settings.json` and the exclusion of `tests/review/**` are all gone. One of its claims
was wrong: the sorting rule S2871 reports only a `sort()` with *no* compare function, so
`sort(compareText)` never needed it switched off; the evidence came from an export older than the
change.

- **How every finding was found, not only those in the editor.** SonarLint analyses only open
  files, so its export listed 86 warnings in 35 files. The rest were found with checkers that run
  on the whole repository: ESLint's own `no-await-in-loop` (134 sites; it flags every one of
  SonarLint's 41 and more), and a cognitive-complexity checker built on the TypeScript compiler,
  scored against the export's 28 numbers: it equals SonarLint on 9 and is a few points above it on
  the rest, never below, so "15 or less" there means 15 or less in SonarLint (58 functions over).
  A third checker found the sites of the rules that had been switched off (S107, S1479, S2004,
  S2301, S2871: 161).
- **Awaits in loops (S9382): each site classified, not rewritten blindly.** Reads that do not
  depend on each other now run together (`Promise.all`): a day's hours in a backup, the days of the
  thirty-day check, feed status, test fixtures. Work whose order is the point keeps its order,
  written with the tested helpers `eachInOrder`, `mapInOrder`, `foldInOrder` and `firstInOrder`
  (`@modelora/utilities`, 12 tests): hours lived from the hour before, events written in the order a
  replay reads them, migrations, feed queries kept one at a time for their rate limits, the model's
  fallback chain (`firstInOrder` starts no model after the one that answers). Retry and poll loops
  became small named recursive functions.
- **Complexity (S3776): every function at 15 or less**, by extracting named steps, guard clauses,
  and typed handler tables. The Simulating engine's 41-case switch over event types is a table the
  type system checks for every event type (S1479). Selector booleans became named values or two
  functions (S2301); long parameter lists became objects (S107); deep test callbacks became named
  helpers (S2004); every sort has a compare function, which found a test that sorted numbers as
  text (`fold.test.ts`).
- **Behaviour kept, and shown kept.** No expected value in any test changed. Generated art was
  compared call for call over all 3,316 art keys before and after (identical). The two regular
  expressions that could backtrack were replaced by scans, each compared with the old one on
  hundreds of thousands of random inputs and on the real files (identical). The engines are held
  to their mutation scores.
- **Two deliberate changes.** (1) The two text hashes (`hashText` and the viewer's `hashOf`) step
  once per character (code point) instead of once per UTF-16 code unit. They agree on every text
  without characters outside the Basic Multilingual Plane, as tests show against the old
  definition; only text with such characters (emoji) hashes differently. Nothing stored depended on
  it: the production database held no village. (2) sfc32 keeps its four 32-bit words in a
  `DataView` whose `setInt32` wraps them, instead of `| 0`: the same sequence over a million draws
  from 2,000 seeds, and 2.3 times faster.
- **Things that are not what the rule assumes, kept and explained here instead of silenced:**
  `invariant(condition)` is an assertion function (`asserts condition`), not a selector; S2301's
  check would have it split, which would end TypeScript's narrowing at every call.
- **PATH lookups (S4036)** go through `scripts/lib/executable.ts`, which searches only absolute
  PATH entries, never the current folder, and spawns the absolute path it found.
- **`tabindex` on things that are not controls (Web:S6845), each resolved, none left:** the status
  page no longer scrolls inside `<main>`; the document scrolls, so nothing needs to be made
  focusable. The clock, which a keyboard must reach, is now a real button: it shows or hides the
  visitor's own time, which only a mouse could see before (10.5). In the Storylines panel each
  citizen involved is a button that opens their card, as clicking them in the village does, so the
  scrolling list holds controls and needs no `tabindex`. The canvas keeps its own: it takes the
  camera keys, and SonarLint counts a canvas as interactive.
- **The sound setting** is stored and passed as `'on' | 'off'` instead of a boolean flag (S2301).
- **Test isolation:** the stage's test gave the module's shared table of file pictures an entry
  and deleted it again behind an `eslint-disable`; the stage now takes that table as an option,
  and the test passes its own.
- **Checked with SonarSource's own rules (2026-12-13).** At the owner's request every change is now
  run against SonarJS (`eslint-plugin-sonarjs` 4.2.3, its recommended profile, the Sonar way) with
  the project's type information, from a configuration kept outside the repository. Its first run
  over all 357 files found 60 more findings the stand-in checkers had missed. All are fixed; it now
  reports none. Among them: five comparisons of a value that can be `undefined` (through `?.`)
  with one that can be `null`, which worked only because the missing cases happened to fall the
  right way; each now says the missing case outright, with the same outcome. Test assertions of
  computed decimals use `toBeCloseTo(x, 12)` instead of exact equality.
- **The page before the founding.** The broadcast publishes the map before the founding (it comes
  from the rules alone), but the viewer took "no map" as the sign of a village not yet founded, so
  it drew an empty village and asked every minute for a day that does not exist (a 404 in the
  console). It now reads `foundingHour`, the field that means exactly this; a test with the
  manifest as production publishes it fails on the old code and passes on the new.
- `.vscode/settings.json` now switches no rule off. It excludes only `api/index.js`, which is
  generated (D-061) and almost entirely third-party code; its source is analysed where it lives.

### D-065 Stories are counted by each model's name, as one exact phrase (2026-12-13)

Resolves P-004. The owner saw that the dry-run cast missed the models Hacker News had talked about
for two weeks.

- **What was wrong.** A line was searched for by the last part of its id in words
  (`microsoft.phi` as "phi", `stepfun.step` as "step", `openai.gpt` as "gpt"), and Algolia's
  search, which tolerates typos and matches the words anywhere, counted every story holding such a
  word: "Phi 4" 1,576 stories, "GPT-5.5" 1,524. Searched for as their names, they have 0 and 1. The
  same terms were used for the hourly headline search. Those inflated OpenAI lines also filled
  OpenAI's six places, which kept GPT-6.3 Astra out of the cast.
- **The sources were current.** OpenRouter listed every model the owner expected that it carries
  (GPT-6.3 Astra, Nano Banana 3, Qwen4 35B A3B, MiniMax M4, Amazon Ergo); the models only on Hacker
  News (Prelude 9B, Theta, CellGemma) are not in the catalog and so cannot be citizens, as 6.2
  says.
- **Now.** Each model is searched for by its display name as one exact phrase (`exactPhrase` in
  `@modelora/utilities`), with `typoTolerance=false` added to the search of 6.1; a line ranks by the
  most told of its models, as `chooseFoundingCast` already did. Measured on 17 models before the
  change: the names Hacker News discussed rose (Qwen4 35B A3B 24, Amazon Ergo 22, GPT-6.3 Astra 11,
  MiniMax M4 11) and the common words fell to what they are (Phi 4 0, Step 5 4, Sonar 1).
- **Rejected:** titles only (counted the same within a story or two, and misses stories that link
  to the model's page); a fixed list of names to search for (would stop the village following the
  catalog by itself).
- **Fixtures keep their villages.** The thirty-day scenario's counts and the demo's counts of
  2026-12-11 (`scenarios/demo/story-counts.json`) were moved from line words to the new keys one for
  one: every model of a line carries its line's count, so each line ranks as before. The demo is a
  frozen test village; its tests and its reference pictures are built from exactly that village.
  Taking its counts again (a first attempt) changed its founders and failed CI's page tests and
  reference pictures. Re-keyed, the demo database is byte for byte the one built before: all 4,763
  events and every published table. `node scripts/write-demo-counts.ts` now counts the new way;
  running it changes the demo village, its page tests and its reference pictures together.
- **The demo database is named after its inputs** (`tests/setup/demo-db.ts`): a hash of the saved
  catalog, the story counts, the rules and the configuration. Before, it was named only by a
  version raised by hand, so a machine that had built it once kept reading the old village after
  its inputs changed, which hid the failure above from the local run.

### D-066 The weather keeps people indoors; twice the told conversations (2026-12-13)

Asked for by the owner after watching the live village: citizens stood in the square through the
rain, and too little of what they said could be read. "The goal is to make the village ENGAGING.
One should read and see what the models are saying."

- **The weather now counts in every choice.** `behavior.choice.weatherOutdoorCost` is taken off the
  utility of an option in a place open to the sky (`form: ground` in `rules/map.json`: gate, main
  street, square, market, graveyard, fields): clear 0, cloudy 0, fog 0.12, rain 0.55, snow 0.7.
  Places under a roof, homes included, cost nothing. It changes only scores, never the number or
  order of random draws. Measured on the test village over 1,000 hours: activity outdoors was 31 to
  40 % in every weather before; now 35 % on clear days, 37 % cloudy, 24 % fog, 13 % rain, 11 %
  snow. Some still go out in the rain, as a shift at the fields or the market asks. A test runs 480
  hours and holds rain and snow under 0.6 of a clear day's share; with the cost at zero it fails.
- **The model hears the setting.** A scene brief now carries the hour, the weather, and whether the
  place is outdoors, and the narrating instruction asks that they colour what is said. This adds
  three fields to Section 8.4's list; briefs are not stored, so no stored data changes.
- **Twice the told scenes.** `scene.scenesByDay` 4 → 8, `scenesByNight` 1 → 2, with
  `maxCompletionTokens.narrating` 2,000 → 3,000. Still one request an hour. Measured: a request
  with eight scenes estimates at most 1,985 tokens of prompt (median 1,210 over 17 hours), so at most
  about 5,000 with the reply, under the 6,000 cap of D-006; production used about 1,700 tokens a
  request with four. About 60,000 tokens a day against 150,000.
- **Tests that read tuned numbers now set their own.** The tests of how scenes are chosen, and of
  what the mood alone does, gave their verdict from the shipped values; they now fix the values they
  test, and the shipped values have tests of their own.
- **The demo village changes with the rules** (D-065's input hash rebuilds it). The speech test now
  takes the demo hour's earliest spoken scene instead of the one at minute 38; the reference
  pictures still match within their 1 %.

### D-067 Small talk between the told scenes (2026-12-13)

Asked for by the owner ("constant small talk"; "the goal is to make the village ENGAGING"). A told
scene comes a few times an hour; between them the village was silent.

- **What.** An action that is not part of a told scene now carries `says`: one line the citizen
  says when they reach the spot of their action. It is written when the hour is published, from
  `rules/templates.json` `chatter`, chosen by the action's id (a part the caption does not read),
  so the same hour always publishes the same lines. Nothing new is stored and no model is asked:
  the budget of D-006 is untouched.
- **Which line.** Four kinds take turns by the id, each falling back to the verb's own lines when it
  does not fit: the weather (rain, snow or fog; outdoors or under a roof); the partner (a rival or
  an enemy is needled, a friend greeted warmly); gossip about the latest good or bad news the
  citizen has heard of someone else, by name; the verb. In character, as 8.4's narration rules ask:
  villagers, no talk of the real world. Every template, with names filled in, passes the filter
  every model line must pass; a test holds that, and that the filter can fail.
- **Contract.** `PublishedAction.says` is optional, so hours published before stay valid.
- **The viewer.** Small talk is a second, lesser lane of the bubble queue: scenes are placed first,
  small talk only in the room they leave, at most three at once, one bubble a person, never over
  someone speaking in a scene, and never in a scene's place in the queue. A line is offered only
  while its speaker is in sight: lines from people off screen filled the waiting list at busy minutes
  and pushed out the lines of the person being watched (found by the page test). Small-talk bubbles
  are lighter (a dashed edge, softer ink), so the told scenes still stand out.

### D-068 An outside clock starts the hourly Tick (2026-12-13)

- **Found.** GitHub runs scheduled workflows on a "best effort" basis, and on this repository the
  schedule of `tick.yml` (`7 * * * *`) fired once in about sixteen hours, at 05:55 UTC on
  2026-12-13. After the founding (13:23 UTC) no scheduled run came at 14:07 or 15:07; the live
  manifest was last published at 13:27 by the owner's manual run. Nothing in the workflow blocks a
  scheduled run (no condition; its concurrency never cancels). Without runs the village stands
  still, and S9.10 and S11.1 (no gap over 3 hours) cannot pass.
- **Decision.** An outside clock (cron-job.org) calls GitHub's workflow-dispatch API at minute 7 of
  every hour with a fine-grained token that has only "Actions: Read and write" on this repository:
  the same start as the Run workflow button. The schedule in `tick.yml` stays as a second chance,
  and a run that finds its hours already lived does nothing (7.9), so two starts in one hour are
  harmless. Set-up and renewal are in `docs/RUNBOOK.md` ("The hourly trigger").
- **Rejected.** A workflow that keeps a runner waiting through each hour and starts its successor
  (it holds a machine idle all day, a use of Actions this project should not lean on). Vercel Cron
  (the Hobby plan runs a cron at most once a day, and the function there has only the read-only
  token, by design). More entries in the GitHub schedule (no evidence that more tries fire more
  often when the scheduler is silent for hours).
- **S9.10** is read as "three consecutive hourly runs succeed without anyone starting them": the
  outside clock is the schedule now.

### D-069 Reads that stay cheap as the log grows (2026-12-13)

- **Found.** The owner asked for an audit of the database (`docs/DATABASE_AUDIT_REPORT.md`).
  Every hourly run scanned whole tables, and those tables grow with the village's age:
  - the log's counts read every event twice;
  - the latest completed tick scanned and sorted `ticks`;
  - the newest runs scanned and sorted `runs`.

  Turso's free plan counts every scanned row against 500 million reads a month. On a synthetic
  year of rows, these reads pass that allowance during the fifth month.
- **Decision.** Migration `0002_cheap_reads`:
  - a partial index `ticks_by_completed` on `ticks (hour_id) WHERE status = 'completed'`;
  - an index `ticks_by_start` on `ticks (started_at)`;
  - `runs_by_start_id` on `runs (started_at, id)`, replacing `runs_by_start`, which could not
    give the second key of the order;
  - a count of the events of each month of `at`, kept in `kv` under `log.rows.YYYY-MM`, filled
    from the events already stored and kept by the trigger `events_count_insert` in the same
    statement as every insert, so it is exact; a skipped or rolled-back insert counts nothing.

  `counts()` reads those `kv` rows, and the month's ticks, checkpoints and runs through
  `>= 'YYYY-MM-' AND < 'YYYY-MM.'`. For ISO timestamps that range is the same set as
  `LIKE 'YYYY-MM-%'`, and unlike LIKE it can use an index. The counts' meaning is unchanged.
  The tables stay exactly those of 9.3: a first draft added a table `event_counts`, and gate check
  S2.17 failed on it in CI (run 49146422902), rightly, so the count moved into `kv`. The trigger is
  named `<table>_count_...`, and the prefixer of the contract suites knows that form.
- **Rejected.** `MAX(seq)` as the row count: an insert skipped by `ON CONFLICT DO NOTHING` uses up
  a number, measured as seq 1 then 4, so it would overcount. Counting once a day and carrying the
  figure: it is stale and needs state of its own. An index on `events.at`: a month of events is
  still read in full on every run.
- **Rollout.** The job refuses a database whose schema version is not its own. So production is
  migrated (`pnpm job migrate`) after CI passes on the push, and before the next hourly run.
- **Rollback.** A migration `0003` that drops `events_count_insert`, `ticks_by_completed`,
  `ticks_by_start` and `runs_by_start_id`, deletes the `log.rows.` keys of `kv`, and recreates
  `runs_by_start`, together with reverting the code change. No other stored data depends on any
  of them.

### D-070 Ambient sound at 15 percent by default (2026-12-13)

- **Asked by the owner:** "In sound, make ambient 15% by default". The default ambient volume
  goes from 60 % to 15 %. Master, music and effects are unchanged.
- **Who it reaches:** visitors who never moved a slider, because their browser has kept no
  volumes. A visitor who has saved their own volumes keeps them.

### D-071 Production readiness: security headers, an eval-free viewer, search and sharing (2026-12-13)

- **Asked by the owner:** fix the SonarQube HTML findings; add a sitemap, a favicon and SEO; write a
  README; add a picture for shared links (LinkedIn); and implement what applies of
  `PRODUCTION_READINESS.md`. The report is `docs/PRODUCTION_READINESS_REPORT.md`.
- **Headers.** `vercel.json` sends a Content-Security-Policy on every answer (`script-src 'self'`,
  no `unsafe-inline`, no `unsafe-eval`, `frame-ancestors 'none'`), plus `nosniff`,
  `X-Frame-Options`, a referrer policy and a permissions policy. Hashed files are cached a year.
  The local server reads the same file (`scripts/lib/vercel-headers.ts`), so every browser test
  runs under the production policy.
- **No eval in the viewer.**
  - PixiJS 8 throws when `eval` is refused, unless `pixi.js/unsafe-eval` supplies its eval-free
    code paths; `render/stage.ts` imports it.
  - zod probes `new Function` once, which is itself a violation; the viewer sets `jitless` in a
    module each page imports first. That module needs `zod` as a direct dependency of the viewer,
    at the same version as `contracts`. R8 limits imports of the project's own packages only.
  - Rejected: allowing `unsafe-eval`.
- **The canonical link.** It is written in full (`https://modelora-umber.vercel.app/`) because
  search engines need it so. A relative one would make every preview deployment its own canonical.
  The source test of S7.3, "no script, style or font from another site", now lets through exactly
  that one line, which loads nothing. The browser test of real requests (S7.3, e2e) is unchanged.
- **The canvas has no role.** It takes focus, drags and keys, so a non-interactive role on it
  breaks SonarQube Web:S6843. That includes `img`, and `application` too: in ARIA `application` is
  a structure role, not a widget. A first fix used it, and SonarLint flagged it again. No widget
  role describes a picture to look around in. Its name ("The village of Modelora: drag or use the
  arrow keys to look around") and the scene summary it points to remain its text alternative
  (10.12). The e2e check of S7.32 pins: no role, focusable, the name, the description.
- **Pictures from the theme.** The icons and the 1200 × 630 card are made by scripts from the
  colour tokens and the live page (`pnpm viewer:icons`, `pnpm viewer:social-card`), so no colour
  is written outside `tokens.ts` (S7.2). A test fails if the committed icons drift from what the
  script draws.

### D-072 The outside clock also starts the daily and nightly runs (2026-12-14)

- **Found:**
  - On the night of 2026-12-13 to 14, GitHub's schedule did not start `nightly.yml` (02:41 UTC)
    or `daily.yml` (03:23 UTC). Each had run once the day before, hours late: 16:36 and 18:04.
    Meanwhile the hourly runs started by cron-job.org (D-068) all ran on time.
  - So there was no first backup at 03:23. S10.1, S10.2 and S10.10 wait on these runs, and the
    RPO of 24 h (RUNBOOK "Targets") depends on the daily one.
- **Decision.** Two more cron-job.org jobs, with the same token, call the workflow-dispatch API of
  `daily.yml` at 03:23 UTC and of `nightly.yml` at 02:41 UTC. Their GitHub schedules stay as a
  second chance; a second daily run in one day is harmless (the export is rewritten, the
  checkpoint is idempotent). Set-up: RUNBOOK "The hourly trigger", step 3.
- **Also found:** `post-deploy.yml` never ran, because Vercel does not report its deployments to
  the repository (`deployment_status` never fires). It now runs when CI passes on `main`
  (`workflow_run`). Vercel has deployed by then.

### D-073 A contact form, emailed through Resend (2026-12-14)

- **Asked by the owner:** "add a contact form so that users can reach out to me with their issues
  or improvements". The owner set two Vercel environment variables: `RESEND_API_KEY` (the Resend
  key) and `CONTACT_TO` (the address that receives the messages).
- **Design:**
  - The About panel has a "Write to the maintainer" button that opens the form. A visitor
    chooses a kind (something is wrong, an idea, something else), writes 10 to 4,000 characters,
    and may add a name and a reply address.
  - The way in is About, not the control bar. A fourth button in the bar's last group made the
    bar wrap to three rows on a 390 px phone (141 px against the 120 px of the e2e check of 10.4),
    and that check stayed as it is.
  - The HG-3 test of the About panel had checked that the panel never says "contact". It now
    checks what HG-3 decided: no address anywhere (no `mailto:` and no `@`), with the form
    offered only when the page wires it.
  - The panel posts JSON to `POST /api/v1/contact`, served by the same Vercel function as the
    seven read endpoints. The contact route never touches the database, so R9 (only
    `published_*`, read-only token) still holds.
  - The contract is `ContactMessageSchema` in `@modelora/contracts/published`, shared by the page
    and the function.
- **Sending.** The function sends one plain-text email through Resend's API: the kind in the
  subject, the visitor's words only in the body, and the visitor's address as `reply_to`.
  - The sender is `onboarding@resend.dev`, which Resend allows without a verified domain. It
    delivers only to the address the Resend account was opened with, so `CONTACT_TO` must be
    that address until a domain is verified. Then `RESEND_FROM` in
    `apps/viewer-api/src/resend.ts` changes to an address of that domain.
- **Privacy:**
  - Nothing is stored. The page says so.
  - `CONTACT_TO` and the key never reach the page, an answer or a log line: both are cut out of
    every log line, as the database's secrets are.
  - The About panel still shows no address (HG-3).
- **Abuse:**
  - JSON only, at most 16 KB, validated against the schema.
  - A hidden field (`website`): a robot that fills it in is told "sent" and nothing is sent.
  - At most 3 messages per address per 10 minutes, counted in each instance of the function. A
    determined flood needs a Vercel Firewall rule too (PRODUCTION_READINESS S-04).
  - A failure of Resend is a 503 with "please try again later", and its status is logged.
- **Tests:**
  - `apps/viewer-api/src/contact.test.ts`, `resend.test.ts`, and the server forwarding a POST body;
  - `apps/viewer/src/ui/contact.test.ts`;
  - `tests/e2e/contact.spec.ts`, under the production headers, with axe on the panel. The local
    server writes to an outbox file (`--contact-outbox`) instead of emailing, so no test sends
    mail.
- **Contract change.** `ApiErrorSchema` gains the code `rate_limited`. The seven endpoints of 9.4
  are unchanged.

### D-074 What the village is reacting to: the real news beside the story (2026-12-14)

- **Asked by the owner.** The Storylines panel showed rumors as `Puffinadeterministicdeflaterecompressorf`
  (no spaces). Also: "the chronicle should add more context to what the models are talking so that
  one can know what they are reacting to … the Person gets two things, the simulation and also the
  news about what is happening in the AI real world."
- **The spacing.** A rumor about someone not in the village is about a stranger whose id the
  engine makes from the name the news gave them: `stranger.` and the name in lower case, without
  spaces or punctuation, cut at 40 characters. The published state carried only that id, so the
  panel made a name from it. The rumor in the state holds the real name; it was never published.
- **What is published now** (three optional fields, so everything published before stays valid):
  - `PublishedStoryline.stranger` `{ id, name }` and `PublishedStoryline.about`: for a rumor that
    is still going round, the stranger it is about and the news behind it.
  - `PublishedScene.about`: the news the speakers passed each other when they met. The engine
    picks a pair's topic from what they have to tell each other (7.8) and records every piece told
    as `gossip.spread` at the scene's place and minute. The publisher reads those events and takes
    the loudest, then the first by id, as the engine does.
  - `PublishedTickerItem.about`: the news an item follows from. Each news item records the event
    that brought it, and everything that follows from that news names that event as a cause.
  - Each `about` is the interpreter's one-line summary of the news (at most 140 characters),
    checked before it was stored (6.4: short, no URL, no markup, not copied from the headline). The
    notice board has published the same summaries since Stage 7. No headline, link or feed id is
    published.
- **Nothing new is stored.** No event, payload, rule or prompt changes: all of it is read from the
  log at publishing time. So the event schema stays at version 1 (9.1 asks for a new version only
  when a payload changes), replay is untouched, and no model is asked anything more (the budget of
  D-006 holds).
- **The narration rule stays.** 8.4 keeps the villagers speaking as villagers. The news is shown
  beside what they say, as the news, so a visitor sees both the story and what it is about.
- **The viewer.**
  - Under a Chronicle entry, outside its button: "In the news: …" in the soft ink.
  - A rumor in the Storylines panel names its stranger as the news did, with "In the news: …"
    under it.
  - Hours published before this have no `about`, and the panel shows nothing extra for them.
- **Checked on the production log, read-only and in memory.** The three hours to 2026-12-14T20 were
  published again with this code:
  - 15 of 16 told scenes got their news. For example, "They say the chief admits the inner
    workings are still a mystery" is about "Anthropic CEO admits the inner workings of their AI
    models remain unknown". The one without news was a newcomer arriving.
  - Every rumor storyline was named, for example "Show HN: Hubris – Local first, unlimited realtime
    collaboration, paid once".
- **Rolling out.** The page checks every published body against the contract strictly. A tab
  opened before the deploy refuses an hour with the new fields until it is reloaded, as with
  D-067. The push therefore goes out just after an hourly run, so the page is deployed long before
  the next hour is published with them.
- **Seen on the way, not changed here.** Many "strangers" are not models at all: the interpreter
  takes a headline such as a maths paper for the name of an unknown model. That is the
  interpreter's prompt (6.4). Changing it changes what the village hears, so it waits until after
  the seven hands-off days.

### D-075 People go in and out through the door (2026-12-15)

- **Reported by the owner:** "models walking through the wall of the house … they stand inside a
  house and next thing, they appear directly at the other side."
- **What it was not.** I checked six real hours (385 walks) against the map: no path from the
  engine steps on a building, none runs past its hour, none jumps. I then played three real hours
  through the viewer's own frame code, every 3 seconds, with every room shut and then every room
  open. Nobody is drawn inside a building other than the room they are in.
- **What it was: the door was painted on the wrong wall.**
  - The art put every building's door in the middle of its right front wall (`se`).
  - The walk in and out goes through the entrance spot of the map. For 57 of the 61 buildings that
    entrance is beyond the left front wall (`ws`). The school and the infirmary have it beyond the
    left back wall (`wn`), and the workshop row beyond the right back wall (`ne`).
  - So people walked into a wall with no door in it. With the roof on, they vanished into the wall.
    Seen inside, those of the school, the infirmary and the workshop walked out through the whole
    height of a back wall and reappeared behind the building.
- **The fix (viewer only):**
  - `doorwayOf` names the wall a building's entrance is beyond, and how far along it the door is:
    as near the entrance as a whole door can be (13 to 87 % of the wall).
  - The art takes that doorway as an option, part of the picture's cache key:
    - a front door is drawn on the building, as the gap in the stub of an open room, and as the
      light spilling from a crowded place;
    - a back door is a doorway in that wall of the room, with the day showing through it, and is
      not drawn from outside because that wall is out of sight.
  - The walk in goes from the yard to just outside the door, through it, and across the floor
    (`thresholdOf`). The yard spots of every building are on the side of its entrance, so the walk
    up to the door cannot cross the building.
  - Drawn without a doorway, a building keeps the old door, so other pictures are unchanged.
- **Nothing in the published data changes,** and nothing in the engine. The village's script is
  the same; only how it is drawn changes.
- **Tests:**
  - `world/interiors.test.ts`: the wall and share of the door from the entrance, on each side;
    the threshold either side of the wall; and, on each side, that walking in from the yard and
    out again steps onto the floor only between the two points of the threshold.
  - `art/manifest.test.ts`: the door is drawn on the wall given and moves along it; a back door
    is a doorway inside and is not seen outside; the stub keeps the door's gap; a door asked for
    at a corner is drawn whole.
  - With the old door put back, five of these fail.

### D-076 Nobody walks or stands through what stands on the ground (2026-12-15)

- **Asked by the owner:** "models are passing through trees and passing through other obstacles …
  do a full collision audit check".
- **The audit.** A script played real published hours through the viewer's own code (the
  tracks, the frame, the rooms, the townsfolk) every 6 seconds of town time, with every room
  shut and then every room open. It counted each moment someone's feet were inside something,
  by what they were doing and what they were in. It used the ground each thing is drawn on, a
  person being 0.15 of a tile across the middle. It did not count the thing someone came to
  use (a bench, a stall, the stage), set out from, or was left standing at.
- **What it found** in 13 consecutive hours (2026-12-14T10 to T17, and 2026-12-15T06 to T10):
  - The engine walks from tile middle to tile middle over every walkable tile (5.4). The viewer
    stands its props on tile middles, and the engine knows nothing of them. So walks went
    through trees 110 times, stalls 77, benches 57, notice boards 40, and the stage and the well 12.
  - In rooms, 251 times someone stood in a piece of furniture. The places to stand were put
    beside the middle pieces without looking at the pieces along the walls, and the walk from the
    door went straight across the floor.
  - Townsfolk stood in furniture, stalls, trees and benches 68 times. Since the Xiaomi house was
    built, they also stood inside its walls: those of a building always gathered on its front
    row, and the workshop row's front row is now built on.
  - Nobody walked through a building wall or the water: the engine's paths avoid both (D-075).
- **The fix (viewer only; the engine and the published script are unchanged):**
  - `world/obstacles.ts`:
    - Each thing drawn becomes a circle where it meets the ground: its foot, not its canopy.
    - The market's canopy, which people walk under, is its four posts. The gate is walked
      through.
  - A walk that would pass through something steps aside, to the left or to the right, and back
    to its line. It takes the nearer side if that side is clear of walls, the water and anything
    else, and the other side if not. It keeps a little room to spare, and only brushes past where
    there is no room. A corner of a walk that stands in something is moved out of it first.
  - A walk too crowded for that is planned again with A* on a grid a quarter of a tile fine,
    round everything, then straightened into the fewest straight stretches. This happens in the
    market, where the stalls stand a tile apart.
  - A walk keeps its timing: it sets off and arrives when the script says.
  - Whatever a walk sets out from or goes to is left in its way: whoever walks to a bench sits
    on it.
  - Someone standing still who has been put in something they are not using is moved out to its
    edge. Touching it is allowed; being moved through a wall is not. Townsfolk use nothing, so
    they are always moved out.
  - Rooms: no place to stand is on a piece of furniture. Free floor on a half-tile grid makes up
    for places lost, so small rooms keep somewhere to stand. The walk from the door to each place
    goes round the furniture.
  - Townsfolk at a building gather outside the wall its door is in, where its yard is. Each
    stands only on clear ground: someone whose first place is not clear is offered another, and
    someone who finds none is not drawn. Whoever stood clear before stands exactly where they did.
- **After:** the same 13 hours show nothing in anything, with rooms shut and open.
- **Not done:**
  - Walkers still pass through one another. People standing still are kept apart (HG-3), but
    two walkers crossing would need to know where everyone is at every moment, which is a larger
    change.
  - Walks do not step round the square's banners, which come and go with the mood. Someone
    standing still is still kept out of them.
- **Cost:** an hour's walks take 30 to 160 ms more to lay out, once when the hour is loaded,
  never per frame.
- **Correction (2026-12-15, with D-077).** The frame cost was not as stated. Keeping people off
  what they stand by was worked out afresh every frame, every person against every obstacle. It
  took `pnpm bench:viewer` from 1.53 ms a frame to 3.86 ms, under the 4 ms limit but near it. The
  benchmark is not part of `pnpm test`, so this was not seen when D-076 went out. D-077 fixes it.

### D-077 The director goes where things happen, and is never stuck (2026-12-15)

- **Asked by the owner:** "check the camera movement and ensure that it moves to where things are
  happening and it is smart and never stuck."
- **The audit.** A script played real published hours as the page does at 1x on a 1280 by 720
  screen, every 100 ms, with the director in charge. It used the page's own bubble queue, rooms
  and frame code. It counted what the shot was, whether anyone was in it, and which lines of
  the told scenes were shown.
- **What the old director did.** It followed the highest-scoring hint (MODELORA.md 10.7) and
  otherwise panned the main street:
  - 2026-12-15T07 to T10: the street was panned 25 % of the time and nobody was on screen 13 % of
    it, once for 17 minutes. The hours begin before their hints do, and in the morning everyone is
    indoors.
  - 2026-12-14T22 to 2026-12-15T01: the street was panned 83 % of the time and nobody was on screen
    74 % of it, once for 59 minutes.
  - A hint's point is where its action ends, so the camera waited at the destination while its
    people walked there.
  - Told scenes were mostly heard (24 of 25 by day), since the hints are mostly theirs. A scene's
    bubbles are shown only while its speakers are on screen, though, so a scene the camera does
    not go to is never heard.
- **What it does now,** best first:
  1. A told scene being said, watched to its last line; then one waiting to be said. The camera
     goes where its people are, and the room they are in is opened.
  2. The highest-scoring hint above 5, where its people are now.
  3. Where most people are, in the street or inside a building, whose room is then opened.
     After the longest hold the camera moves to another such place.
  4. The pan along the main street, only when nobody is about.
- **Never stuck:** a shot that has shown nobody for 4 seconds gives way at once, whatever its
  hold.
- **Kept from 10.7:** every shot is held at least 8 seconds and at most 40, and eased over 1.2
  seconds. Under reduced motion the camera cuts.
- **The spec.** 10.7 asks for the hints and the street pan only. Going to told scenes and to
  gatherings first is the owner's request; P-005 proposes the change to 10.7.
- **After**, on the same hours, the new code against the old:
  - 2026-12-15T07 to T10: the street was never panned; nobody was on screen 0.2 % of the time, at
    most 0.8 s; 53 of 56 lines were shown (50 before).
  - 2026-12-14T12 to T15, not used while tuning: nobody on screen 0.1 % (2.6 % before), at most
    0.7 s (89 s before); 50 of 50 lines were shown (46 before).
  - The night hours: nobody on screen 8.6 %, at most 5.3 s. Those are the seconds spent moving
    between homes.
- **Speed.** The frame now works out once what it needs of the scenery (the obstacles near each
  point, the buildings, and the scenery's own place in the draw order), for as long as the
  scenery and the open rooms are the same. Only the people are placed each frame:
  - `drawOrderFor` gives exactly the order `inDrawOrder` gives (a property test);
  - obstacles are found through an index by tile;
  - gatherings are found by squares.
  - `pnpm bench:viewer`, now told what the page tells the director, averages 2.1 to 2.2 ms a
    frame with everything of D-076 to D-078. It was 3.86 ms at D-076, 8.8 ms before this, and the
    limit is 4.

### D-078 The village lies in countryside, not on the edge of nothing (2026-12-15)

- **Asked by the owner:** "the town has this edge that appears dark like space … replace that dark
  space with something more natural like a grassland."
- **What it was.** The map is 64 by 64 tiles, and the camera's centre is kept on it. At an edge,
  and more so when zoomed out, the screen showed the renderer's background beyond the map: the
  night colour, at every hour.
- **What is drawn now:**
  - Six tiles of countryside round the map, grass in the season's tint or snow.
  - A river that runs off the map runs on, straight out from the edge. That is a run of water up
    to 4 tiles wide along an edge. A river that runs along an edge has grass for a far bank.
  - Woods: no trees on the tile next to the map, then more and more trees towards the outer
    edge, so the village stands in a clearing.
  - Beyond that, the renderer's background is the colour of distant woodland: the season's leaf,
    snowy under snow, a little darker. It is set with the ground, and the night overlay darkens
    it with everything else.
- **Nobody goes there.** It is only to be seen. The engine, the map and walking are unchanged; the
  countryside's trees are scenery like any other.
- **Cost:** about 1,700 more ground tiles and a few hundred trees. With the scenery keyed once
  (D-077), a frame stays at 2.1 to 2.2 ms.

## Proposed changes

### P-001 `MODELORA.md` is git-ignored, but S0.7 and S8.1 assume it is in the repository

- **Conflict:** S0.7 checks that `MODELORA.md` exists at the repository root, and `pnpm gate:N` runs
  every check from Stage 0 up. S8.1 runs `pnpm gate:7` in a fresh clone, where a git-ignored
  `MODELORA.md` will not exist. Section 4.4 also lists the file as part of the repository layout.
- **Options:** (a) remove `MODELORA.md` from `.gitignore` so the specification is published with the
  code; (b) keep it private and let S0.7 be an owner-machine check that a clone reports as
  "not applicable".
- **Until answered:** the build follows the owner's `.gitignore` (option b is what the tooling will
  assume), and this must be settled before S8.1.

### P-002 The emotions of 7.3 are too faint for the moods of 7.6 (2026-12-11)

- **Conflict:** with the coefficients of 7.3 and `intensityScale` 10, news about someone else
  moves an emotion by a few points, while 7.6 counts an emotion from 60. Only one's own news, a
  death, or house news after D-051 reaches that level. 11.4 and 11.5 need every mood to occur.
- **What was done within the rules:** D-051 (two stated numbers, several unstated ones).
- **Options for the owner:** (a) keep D-051 as it is; (b) raise `intensityScale` so that all
  reactions grow together, and restore `houseBad.fear` to 0.2: this rewrites the 33 engine tests
  that pin the numbers of 7.3; (c) lower `emotionAt` from 60.
- **Until answered:** the build keeps D-051.

### P-003 Text hidden by `redact` stays readable in the public `backups` branch (2026-12-11)

- **Conflict:** 15.4 says `pnpm job redact` "hides a published line without rewriting history", and
  9.3 forbids changing the log. 14.2 commits the log export to the `backups` branch, and the
  repository is public (HG-0). So a line the owner hides from the viewer can still be read by
  anyone who opens the export of that day.
- **Built to the specification:** the export holds the log as it is, redacted lines included, and
  the day's file is written again so that it also holds the `moderation.redacted` event.
- **Options for the owner:** (a) accept it: the log is the record, the viewer is what is shown;
  (b) blank the text of redacted lines in the export only (a restore then replays to the same
  state, because state never depends on the words of a scene); (c) keep the `backups` branch in a
  private repository.
- **Until answered:** the build keeps (a).

### P-004 The founding cast of 6.2 ranks short, common names far too high (2026-12-11)

- **Found:** the dry run on the live feeds (`pnpm job found --dry-run` on a local file) put "O 3"
  first with 16,088 stories, and "Phi 4", "Step 5", "Ember 1", "Sonar", "Command A" and "Particle 1"
  in the first twenty. The story count of 6.2 is a text search, and such names match many stories
  that are not about the model.
- **Built to the specification:** the cast is computed exactly as 6.2 says.
- **For HG-5:** the owner reviews the dry-run cast before founding (Stage 9). If the cast is not
  the one wanted, the remedy is in `rules/admission.json` (`foundingCast`) or in how the search
  term is formed; founding is irreversible, so this must be settled before `found --confirm`.

### P-005 The director of 10.7 should go to told scenes and gatherings first (2026-12-15)

- **Found:** 10.7 has the director follow the hints, and pan the main street when none scores above 5.
  Played on real hours, that left the screen empty for up to an hour at night. A told scene's
  bubbles show only while its speakers are on screen, so the scenes the camera missed were never
  heard (D-077).
- **Built (D-077, the owner's request):** told scenes first, then the hints where their people are,
  then the largest gathering in the street or in a building, then the pan. A shot that shows nobody
  for 4 seconds gives way. The holds and the ease of 10.7 are kept.
- **Proposed:** that 10.7 say so, in place of "Falls back to a slow pan along the main street when
  nothing scores above 5".
