import { defineConfig } from 'vitest/config';

import townConfig from './vitest.config.ts';

// Used only by `pnpm mutate --scope managers`. It runs the managers' own tests and nothing else:
// no property tests and no tests of the job above them (the thirty-day scenario lives a month per
// test, and mutation testing runs the covering tests once per mutant). The managers' own tests
// alone must kill the mutants, so the score reported is a lower bound of what the full suite
// would give (docs/DECISIONS.md D-047).
const [town] = townConfig.test?.projects ?? [];
if (typeof town !== 'object' || !('test' in town)) throw new Error('vitest.config.ts no longer declares the town project');

export default defineConfig({
  ...townConfig,
  test: {
    ...townConfig.test,
    projects: [{ ...town, test: { ...town.test, include: ['packages/managers/src/**/*.test.ts'], exclude: ['**/node_modules/**', '**/*.property.test.ts'] } }],
  },
});
