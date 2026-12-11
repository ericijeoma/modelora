import { defineConfig } from 'vitest/config';

import townConfig from './vitest.config.ts';

// Used only by `pnpm mutate --scope utilities`. It runs the utilities' own tests, their property
// tests included, and nothing else: everything above uses the utilities, so given the whole suite
// every mutant would be checked against whole simulated months. The utilities' own tests alone
// must kill the mutants, so the score reported is a lower bound of what the full suite would give
// (docs/DECISIONS.md D-047).
const [town] = townConfig.test?.projects ?? [];
if (typeof town !== 'object' || !('test' in town)) throw new Error('vitest.config.ts no longer declares the town project');

export default defineConfig({
  ...townConfig,
  test: {
    ...townConfig.test,
    projects: [{ ...town, test: { ...town.test, include: ['packages/utilities/src/**/*.test.ts'] } }],
  },
});
