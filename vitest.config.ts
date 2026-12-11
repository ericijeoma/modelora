import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { defineConfig } from 'vitest/config';

const ROOT = import.meta.dirname;

/**
 * Maps every `@modelora/<package>` import to the source file its package.json exports, inside THIS
 * folder. Without it, a package import resolves through node_modules to the real repository, so a
 * copy of the tree (the mutation-testing sandbox) would test the original code, not its own
 * (docs/DECISIONS.md D-030). The export maps stay the single definition.
 *
 * A text alias also matches longer specifiers, so the longest specifier comes first.
 */
function workspaceAliases(): { find: string; replacement: string }[] {
  const aliases: { find: string; replacement: string }[] = [];
  for (const folder of readdirSync(join(ROOT, 'packages'))) {
    const manifest = JSON.parse(readFileSync(join(ROOT, 'packages', folder, 'package.json'), 'utf8')) as {
      name: string;
      exports: Record<string, string>;
    };
    for (const [subpath, target] of Object.entries(manifest.exports)) {
      aliases.push({
        find: `${manifest.name}${subpath.slice(1)}`,
        replacement: join(ROOT, 'packages', folder, target).replaceAll('\\', '/'),
      });
    }
  }
  return aliases.sort((a, b) => b.find.length - a.find.length);
}

// Vitest 5 has no workspace file: projects are declared here (docs/DECISIONS.md D-009).
export default defineConfig({
  test: {
    projects: [
      {
        resolve: { alias: workspaceAliases() },
        test: {
          name: 'town',
          environment: 'node',
          setupFiles: ['tests/setup/fast-check.ts', 'tests/setup/no-network.ts'],
          globalSetup: ['tests/setup/global.ts'],
          include: [
            'packages/*/src/**/*.test.ts',
            'apps/job/src/**/*.test.ts',
            'apps/viewer-api/src/**/*.test.ts',
            'tests/**/*.test.ts',
          ],
          // These belong to the viewer project below.
          exclude: ['**/node_modules/**', 'tests/viewer/page/**'],
        },
      },
      {
        // The viewer runs in a browser, so its tests get a document to work on (11.1).
        resolve: { alias: workspaceAliases() },
        test: {
          name: 'viewer',
          environment: 'happy-dom',
          setupFiles: ['tests/setup/fast-check.ts', 'tests/setup/no-network.ts'],
          // tests/viewer/page holds the tests of the page as a whole, which need a document too.
          include: ['apps/viewer/src/**/*.test.ts', 'tests/viewer/page/**/*.test.ts'],
        },
      },
    ],
    coverage: {
      provider: 'v8',
      reportsDirectory: 'coverage',
      reporter: ['text-summary', 'json-summary', 'html'],
      include: ['packages/*/src/**/*.ts', 'apps/viewer/src/**/*.ts'],
      // Test helpers and tests themselves are not the code under test. The art generators are
      // left out by 11.7: what they draw is judged by eye and by the visual snapshots. So is the
      // art sheet, a development page for looking at them (`pnpm viewer:art`).
      exclude: ['packages/testkit/**', '**/*.test.ts', 'apps/viewer/src/art/generators/**', 'apps/viewer/src/dev/**'],
      // MODELORA.md 11.7: line and branch coverage of at least 90 percent for packages/*, and of
      // at least 80 percent for apps/viewer/src.
      thresholds: {
        'packages/**': { lines: 90, branches: 90 },
        'apps/viewer/src/**': { lines: 80, branches: 80 },
      },
    },
  },
});
