import { defineConfig } from 'vitest/config';

import townConfig from './vitest.config.ts';

// Used only by `pnpm test:live:*` (S3.12, S3.13, S3.15): checks against the real Turso database,
// the real feeds and the real model. They need the network and `.env`, so they are not part of
// `pnpm test`, and the no-network guard is not installed here.
const [town] = townConfig.test?.projects ?? [];
const aliases = typeof town === 'object' && 'resolve' in town ? town.resolve : undefined;

export default defineConfig({
  ...(aliases === undefined ? {} : { resolve: aliases }),
  test: {
    environment: 'node',
    include: ['tests/live/**/*.live.ts'],
    setupFiles: ['tests/setup/fast-check.ts'],
    testTimeout: 120_000,
    hookTimeout: 120_000,
    fileParallelism: false,
  },
});
