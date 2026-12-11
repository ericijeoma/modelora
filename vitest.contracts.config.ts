import { defineConfig } from 'vitest/config';

import townConfig from './vitest.config.ts';

// Used only by `pnpm mutate --scope contracts`. Nearly everything in `contracts` is a schema built
// when the module loads, so mutation testing cannot tell which tests cover which mutant and must
// run every test it is given for each one. Given the whole suite that takes hours; given the tests
// that are about the contracts themselves it takes minutes, and the score is a lower bound.
const [town] = townConfig.test?.projects ?? [];
if (typeof town !== 'object' || !('test' in town)) throw new Error('vitest.config.ts no longer declares the town project');

export default defineConfig({
  ...townConfig,
  test: {
    ...townConfig.test,
    projects: [{ ...town, test: { ...town.test, include: ['packages/contracts/src/**/*.test.ts', 'tests/blueprint/**/*.test.ts'] } }],
  },
});
