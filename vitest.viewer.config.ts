import { defineConfig } from 'vitest/config';

import townConfig from './vitest.config.ts';

// Used only by `pnpm mutate --scope viewer`. It runs the viewer's own unit tests of playback,
// camera and clock, and nothing else: mutation testing runs the covering tests once per mutant,
// and the rest of the suite does not touch that code (docs/DECISIONS.md D-047).
const viewer = (townConfig.test?.projects ?? []).find((project) => typeof project === 'object' && 'test' in project && project.test.name === 'viewer');
if (typeof viewer !== 'object' || !('test' in viewer)) throw new Error('vitest.config.ts no longer declares the viewer project');

export default defineConfig({
  ...townConfig,
  test: {
    ...townConfig.test,
    projects: [{ ...viewer, test: { ...viewer.test, include: ['apps/viewer/src/playback/**/*.test.ts', 'apps/viewer/src/camera/**/*.test.ts', 'apps/viewer/src/clock/**/*.test.ts'] } }],
  },
});
