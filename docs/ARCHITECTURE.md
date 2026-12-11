# Architecture

This file restates Section 4 of `MODELORA.md` and says how each part is realised in this repository.
`MODELORA.md` is the specification. If the two ever disagree, `MODELORA.md` wins and this file is the bug.

## 4. Architecture

Modelora is **two systems** joined by one data contract.

```
SYSTEM A: THE TOWN SYSTEM                         SYSTEM B: THE VIEWER
(runs hourly, no user)                            (public, read-only)

Client      Hourly job (CLI)                      Viewer page (PixiJS)
              |                                        |
Managers    News | Town | Broadcast                Viewer API (read-only handlers)
              |                                        |
Engines     Interpreting | Simulating | Narrating      |
              |                                        |
Resource    Feeds | Model | Registry | Event log |     |
access      Rules | Published  ----------------------> published_* tables
              |
Resources   News feeds | Groq | Turso | rules/*.json

Utilities (usable by every layer of System A):
Errors | Logging | Clock and seed | Config and secrets | Budget guard
```

The Town System writes the `published_*` tables. The Viewer reads them and nothing else. The shapes
of those tables are the published contract, `@modelora/contracts/published`. It is the only code the
two systems share.

## 4.1 Layer responsibilities (after Juval Löwy's method)

| Layer | Holds | Encapsulates | Where |
|---|---|---|---|
| Client | The hourly job CLI | How and when the system is triggered | `apps/job` |
| Managers | News, Town, Broadcast | The order of steps in each use case | `packages/managers/src/{news,town,broadcast}` |
| Engines | Interpreting, Simulating, Narrating | How an activity is performed | `packages/engines/src/{interpreting,simulating,narrating}` |
| Resource access | Feeds, Model, Registry, Event log, Rules, Published | How each outside resource is reached | `packages/resource-access/src/{feeds,model,registry,event-log,rules,published}` |
| Resources | Feeds, Groq, Turso, rule files | The things themselves | outside the code, and `rules/*.json` |
| Utilities | Cross-cutting helpers | Plumbing every layer needs | `packages/utilities` |

Each layer hides one kind of change. A new feed touches Feeds access only. A new rule for how
citizens behave touches `rules/*.json` only. A change to the order of an hour's steps touches one
manager only.

The interfaces of every component live in `packages/contracts/src/interfaces/`. Components depend on
those types, never on each other's implementations.

## 4.2 Structural rules (enforced by tooling, Section 4.5)

| # | Rule | Enforced by |
|---|---|---|
| R1 | Calls go downward only: client, then managers, then engines and resource access, then resources. | `dependency-cruiser` rule `R1-calls-go-downward` |
| R2 | A manager never imports another manager. Managers hand off through the event log. | `R2-managers-are-independent` |
| R3 | An engine never imports another engine. | `R3-engines-are-independent` |
| R4 | The Simulating engine is pure. It imports only `contracts` and the seeded random helper. It performs no input or output, reads no clock, and uses no unseeded randomness. | `R4-simulating-is-pure`, plus ESLint restricted globals and imports scoped to `engines/src/simulating` |
| R5 | Interpreting and Narrating may use the Model access. Interpreting may also use Registry access. No other engine-to-resource access is allowed. | `R5-engines-use-access-interfaces-only`, plus the engine constructor signatures in `contracts` |
| R6 | Resource access components never import each other. | `R6-resource-access-are-independent` |
| R7 | Only the composition file of the job (`apps/job/src/composition.ts`) may construct real resource access objects. | `R7-only-composition-constructs` |
| R8 | The viewer imports only the published contracts. The viewer API imports only the published contracts and utilities. Neither imports managers, engines, or resource access. | `R8-viewer-reads-published-only` |
| R9 | The viewer API may query only tables whose names start with `published_`. | A test that scans the SQL in `apps/viewer-api`, and a read-only database token |
| R10 | Behaviour lives in `rules/*.json`. Tuning the village must not need a code change. | The Rules access loader and the schemas in `contracts/src/rules.ts` |
| R11 | No circular dependencies anywhere. | `R11-no-circular-dependencies` |
| R12 | Test helpers (`testkit`) are imported only by test files. | `R12-testkit-in-tests-only` |

`dependency-cruiser` has no primitive for "layer order", so R1 and R8 are each written as several
clauses that share one rule name.

## 4.3 The three core use cases

| Use case | Call chain |
|---|---|
| Reflect the world | Job → News manager → Feeds access → Interpreting engine (→ Model access, Registry access) → Event log access |
| Live an hour | Job → Town manager → Event log access, Rules access → Simulating engine → Narrating engine (→ Model access) → Event log access |
| Broadcast | Job → Broadcast manager → Event log access → Published access |

System B then serves published data: Viewer → Viewer API → `published_*` tables.

`packages/contracts/src/trace.ts` writes these three chains as types (`ReflectTheWorldChain`,
`LiveAnHourChain`, `BroadcastChain`). If an interface changes so that a chain can no longer be
wired, the type check fails.

The managers never call each other. The News manager appends `signal.received` events. The Town
manager reads them from the log. The Broadcast manager reads what the Town manager wrote. The event
log is the only hand-off.

## 4.4 Repository layout

```
modelora/
  MODELORA.md                    the specification
  package.json  pnpm-workspace.yaml  tsconfig.base.json  tsconfig.json  tsconfig.test.json
  eslint.config.js  .dependency-cruiser.cjs  stryker.config.json
  vitest.config.ts  vercel.json  .env.example  .gitignore
  docs/
    ARCHITECTURE.md  DECISIONS.md  PROGRESS.md  RUNBOOK.md
    WHERE_TO_FIX.md  VERSIONS.md  CREDITS.md  HUMAN_INPUTS.md
  config/
    town.json  budgets.json  models.json  feeds.json
  rules/
    rulebook.json  features.json  appraisal.json  behavior.json
    admission.json  identity.json  calendar.json  jobs.json
    temperament.json  storylines.json  templates.json  map.json
    safety.json
  migrations/                    numbered .sql files
  scenarios/
    fixtures/                    saved real feed responses and hand-labelled expectations
    thirty-days/                 fixture feeds, one file per hour
  scripts/                       build and check scripts (gates, validators, self-tests)
  tests/                         tests of the repository as a whole (data, structure, documents)
  packages/
    contracts/                   schemas and types only
    utilities/
    resource-access/
      src/feeds/  model/  registry/  event-log/  rules/  published/
    engines/
      src/interpreting/  simulating/  narrating/
    managers/
      src/news/  town/  broadcast/
    testkit/
  apps/
    job/                         the hourly job CLI
    viewer/                      the web page
    viewer-api/                  read-only handlers
  api/                           thin Vercel adapters that re-export viewer-api handlers
  .github/workflows/
    ci.yml  tick.yml  daily.yml  nightly.yml
```

Package names: `@modelora/contracts`, `@modelora/utilities`, `@modelora/resource-access`,
`@modelora/engines`, `@modelora/managers`, `@modelora/testkit`, `@modelora/job`, `@modelora/viewer`,
`@modelora/viewer-api`.

Two differences from the layout in `MODELORA.md`, both recorded in `docs/DECISIONS.md`:

- `vitest.config.ts` replaces `vitest.workspace.ts`. Vitest 5 declares projects in its config file.
- `tests/` and `scripts/` are added. Tests of one package stay beside its code as `*.test.ts`.

## 4.5 Allowed imports

| Package | May import |
|---|---|
| contracts | nothing internal (only the schema library) |
| utilities | contracts |
| resource-access | contracts, utilities |
| engines/simulating | contracts, `utilities/random` only |
| engines/interpreting | contracts, utilities, `resource-access/model` and `resource-access/registry` **interfaces** |
| engines/narrating | contracts, utilities, `resource-access/model` **interface** |
| managers | contracts, utilities, engines, resource-access **interfaces** |
| job | contracts, utilities, managers; `composition.ts` alone may also import resource-access implementations |
| viewer-api | `contracts/published`, utilities |
| viewer | `contracts/published` |
| testkit | anything |

"Interface" means the TypeScript type that describes the component. The interfaces live in
`contracts`, so an engine or a manager that needs a resource access component imports a type from
`contracts` and is handed the implementation by `apps/job/src/composition.ts`.

Each package's `package.json` declares only the workspace packages this table allows, and each
`tsconfig.json` references only those. An import outside the table fails three times: pnpm cannot
resolve it, TypeScript cannot see it, and `pnpm arch` reports it.

## 4.6 Tools that enforce the architecture

| Tool | Enforces |
|---|---|
| TypeScript project references and strict mode | A package can only see packages it declares |
| pnpm strict dependency resolution | No use of packages that are not declared |
| `dependency-cruiser` | R1 to R8, R11, R12 as machine rules in `.dependency-cruiser.cjs` (`pnpm arch`) |
| ESLint with `typescript-eslint` strict type-checked rules | No `any`, no floating promises, exhaustive switches, no empty catch |
| ESLint restricted globals and imports, scoped to `engines/src/simulating` | R4: bans `Date`, `Math.random`, `fetch`, `process`, `setTimeout`, and all `node:` modules |
| A test that scans SQL in `viewer-api` | R9 |
| `pnpm arch:selftest` | Proves the checks bite: it plants one violation per rule in a temporary copy and requires the checker to fail each time |
| `knip` | No unused files, exports, or dependencies |

Tool versions, and the date each was checked for maintenance, are in `docs/VERSIONS.md`.
