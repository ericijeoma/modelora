import { defineConfig } from 'vitest/config';

// Used only by `pnpm test:selftest`: runs the deliberately failing property of S2.5.
export default defineConfig({
  test: {
    environment: 'node',
    include: ['tests/selftest/**/*.selftest.ts'],
    setupFiles: ['tests/setup/fast-check.ts'],
  },
});
