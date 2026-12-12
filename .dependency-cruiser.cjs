/**
 * The structural rules of MODELORA.md Section 4.2 as machine rules.
 *
 * One named rule per rule R1 to R8, R11, R12. (R9 is a SQL scan test in viewer-api; R10 is the
 * rules loader.) dependency-cruiser has no "layer order" primitive, so R1 and R8 are each spelt out
 * as several clauses that share the one rule name. `pnpm arch` runs them; `pnpm arch:selftest` proves each one bites by planting a
 * violation in a temporary copy.
 *
 * Paths are the real paths of resolved modules, so `@modelora/contracts` appears here as
 * `packages/contracts/src/...`.
 */

const TEST_FILE = String.raw`\.test\.ts$`;
const LAYERS = {
  contracts: '^packages/contracts/',
  utilities: '^packages/utilities/',
  resourceAccess: '^packages/resource-access/',
  engines: '^packages/engines/',
  managers: '^packages/managers/',
  testkit: '^packages/testkit/',
  job: '^apps/job/',
  viewer: '^apps/viewer/',
  viewerApi: '^apps/viewer-api/',
  apiAdapters: '^api/',
};

/** @type {import('dependency-cruiser').IConfiguration} */
module.exports = {
  forbidden: [
    {
      name: 'R1-calls-go-downward',
      comment: 'contracts imports nothing internal (only the schema library).',
      severity: 'error',
      from: { path: LAYERS.contracts, pathNot: TEST_FILE },
      to: { path: '^(packages|apps|api)/', pathNot: LAYERS.contracts },
    },
    {
      name: 'R1-calls-go-downward',
      comment: 'utilities may import contracts only.',
      severity: 'error',
      from: { path: LAYERS.utilities, pathNot: TEST_FILE },
      to: { path: '^(packages|apps|api)/', pathNot: [LAYERS.contracts, LAYERS.utilities] },
    },
    {
      name: 'R1-calls-go-downward',
      comment: 'resource-access may import contracts and utilities only.',
      severity: 'error',
      from: { path: LAYERS.resourceAccess, pathNot: TEST_FILE },
      to: { path: '^(packages|apps|api)/', pathNot: [LAYERS.contracts, LAYERS.utilities, LAYERS.resourceAccess] },
    },
    {
      name: 'R1-calls-go-downward',
      comment: 'engines never import managers or apps.',
      severity: 'error',
      from: { path: LAYERS.engines, pathNot: TEST_FILE },
      to: { path: [LAYERS.managers, '^apps/', LAYERS.apiAdapters] },
    },
    {
      name: 'R1-calls-go-downward',
      comment: 'managers never import apps.',
      severity: 'error',
      from: { path: LAYERS.managers, pathNot: TEST_FILE },
      to: { path: ['^apps/', LAYERS.apiAdapters] },
    },
    {
      name: 'R2-managers-are-independent',
      comment: 'A manager never imports another manager. Managers hand off through the event log.',
      severity: 'error',
      from: { path: '^packages/managers/src/(news|town|broadcast)/', pathNot: TEST_FILE },
      to: { path: '^packages/managers/src/(news|town|broadcast)/', pathNot: '^packages/managers/src/$1/' },
    },
    {
      name: 'R3-engines-are-independent',
      comment: 'An engine never imports another engine.',
      severity: 'error',
      from: { path: '^packages/engines/src/(interpreting|simulating|narrating)/', pathNot: TEST_FILE },
      to: {
        path: '^packages/engines/src/(interpreting|simulating|narrating)/',
        pathNot: '^packages/engines/src/$1/',
      },
    },
    {
      name: 'R4-simulating-is-pure',
      comment:
        'The Simulating engine imports only contracts and the seeded random helper: no other package, ' +
        'no npm module, no Node.js built-in.',
      severity: 'error',
      from: { path: '^packages/engines/src/simulating/', pathNot: TEST_FILE },
      to: {
        pathNot: ['^packages/engines/src/simulating/', LAYERS.contracts, '^packages/utilities/src/random/'],
      },
    },
    {
      name: 'R5-engines-use-access-interfaces-only',
      comment:
        'Engines reach resources only through the interfaces in contracts, and only Interpreting (model, ' +
        'registry) and Narrating (model) are handed any. No engine imports a resource access implementation.',
      severity: 'error',
      from: { path: LAYERS.engines, pathNot: TEST_FILE },
      to: { path: LAYERS.resourceAccess },
    },
    {
      name: 'R6-resource-access-are-independent',
      comment: 'Resource access components never import each other.',
      severity: 'error',
      from: {
        path: '^packages/resource-access/src/(feeds|model|registry|event-log|rules|published)/',
        pathNot: TEST_FILE,
      },
      to: {
        path: '^packages/resource-access/src/(feeds|model|registry|event-log|rules|published)/',
        pathNot: '^packages/resource-access/src/$1/',
      },
    },
    {
      name: 'R7-only-composition-constructs',
      comment:
        'Only apps/job/src/composition.ts may import resource access implementations. Managers and the ' +
        'rest of the job receive them by injection.',
      severity: 'error',
      from: {
        path: [LAYERS.managers, LAYERS.job],
        pathNot: [TEST_FILE, String.raw`^apps/job/src/composition\.ts$`],
      },
      to: { path: LAYERS.resourceAccess },
    },
    {
      name: 'R8-viewer-reads-published-only',
      comment:
        'The viewer imports only the published contracts. The viewer API imports only the published ' +
        'contracts and utilities. Neither imports managers, engines, or resource access.',
      severity: 'error',
      from: { path: [LAYERS.viewer, LAYERS.apiAdapters], pathNot: TEST_FILE },
      to: {
        path: '^(packages|apps)/',
        pathNot: ['^packages/contracts/src/published/', LAYERS.viewer, LAYERS.viewerApi],
      },
    },
    {
      name: 'R8-viewer-reads-published-only',
      comment: 'The viewer API imports only the published contracts and utilities.',
      severity: 'error',
      from: { path: LAYERS.viewerApi, pathNot: TEST_FILE },
      to: {
        path: '^(packages|apps)/',
        pathNot: ['^packages/contracts/src/published/', LAYERS.utilities, LAYERS.viewerApi],
      },
    },
    {
      name: 'R8-viewer-reads-published-only',
      comment: 'The Town System never imports the viewer or the viewer API.',
      severity: 'error',
      from: { path: ['^packages/', LAYERS.job], pathNot: [TEST_FILE, LAYERS.testkit] },
      to: { path: [LAYERS.viewer, LAYERS.viewerApi, LAYERS.apiAdapters] },
    },
    {
      name: 'R11-no-circular-dependencies',
      comment: 'No circular dependencies anywhere.',
      severity: 'error',
      from: {},
      to: { circular: true },
    },
    {
      name: 'R12-testkit-in-tests-only',
      comment: 'Test helpers are imported only by test files.',
      severity: 'error',
      from: { pathNot: [TEST_FILE, LAYERS.testkit, '^tests/'] },
      to: { path: LAYERS.testkit },
    },
  ],
  options: {
    doNotFollow: { path: 'node_modules' },
    exclude: { path: ['(^|/)dist/', '(^|/)coverage/', String.raw`\.selftest-tmp`] },
    tsPreCompilationDeps: true,
    tsConfig: { fileName: 'tsconfig.base.json' },
    enhancedResolveOptions: {
      exportsFields: ['exports'],
      conditionNames: ['import', 'types', 'default'],
      extensions: ['.ts', '.tsx', '.js', '.mjs', '.cjs', '.json'],
    },
    reporterOptions: { text: { highlightFocused: true } },
  },
};
