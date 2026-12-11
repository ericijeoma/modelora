import { defineConfig } from 'vitest/config';

import townConfig from './vitest.config.ts';

// Used only by `pnpm mutate` for the engine scopes. It runs the engines' own unit tests and nothing
// else: no property tests (each simulates hundreds of whole hours, and mutation testing runs the
// covering tests once per mutant) and no tests of the layers above (they live whole days per
// test, and a red test there would stop an engine's run). The engines' unit tests alone must kill
// the mutants, so the score reported is a lower bound of what the full suite would give
// (docs/DECISIONS.md).
const [town] = townConfig.test?.projects ?? [];
if (typeof town !== 'object' || !('test' in town)) throw new Error('vitest.config.ts no longer declares the town project');

export default defineConfig({
  ...townConfig,
  test: {
    ...townConfig.test,
    projects: [{ ...town, test: { ...town.test, include: ['packages/engines/src/**/*.test.ts'], exclude: ['**/node_modules/**', '**/*.property.test.ts'] } }],
  },
});
