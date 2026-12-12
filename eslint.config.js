// Lint rules (MODELORA.md 4.6, 12.1). `pnpm lint:selftest` proves each ban below bites.
import js from '@eslint/js';
import { defineConfig, globalIgnores } from 'eslint/config';
import tseslint from 'typescript-eslint';

/** Section 12.1: a catch must rethrow, or convert what it caught into a typed error and throw that. */
const CATCH_MUST_THROW = {
  selector: 'CatchClause:not(:has(ThrowStatement))',
  message:
    'A catch block must rethrow or throw a typed error (MODELORA.md 12.1). To turn an outside failure into a value, test it with isExternalFailure() and rethrow everything else.',
};

/** Section 12.1: no default values that hide missing data. A schema default would do exactly that. */
const NO_SCHEMA_DEFAULTS = {
  selector: "CallExpression[callee.property.name=/^(default|prefault|catch)$/][callee.object.callee.object.name='z']",
  message: 'A schema default or catch hides missing data (MODELORA.md 12.1). Make the field required, or nullable.',
};

/** R4: what the pure Simulating engine may not touch. */
const IMPURE_GLOBALS = [
  'Date',
  'fetch',
  'process',
  'setTimeout',
  'setInterval',
  'setImmediate',
  'queueMicrotask',
  'performance',
  'crypto',
  'navigator',
  'XMLHttpRequest',
  'WebSocket',
].map((name) => ({ name, message: 'The Simulating engine is pure (R4): no clock, no input or output, no process.' }));

export default defineConfig([
  globalIgnores(['**/node_modules/', 'api/index.js', '**/dist/', 'coverage/', 'reports/', '.stryker-tmp/', '.selftest-tmp/', '.data/', '.vercel/']),
  js.configs.recommended,
  tseslint.configs.strictTypeChecked,
  tseslint.configs.stylisticTypeChecked,
  {
    languageOptions: {
      parserOptions: { project: './tsconfig.eslint.json', tsconfigRootDir: import.meta.dirname },
    },
    linterOptions: { reportUnusedDisableDirectives: 'error' },
    rules: {
      // ---- the bans of Section 12.1 ----
      'no-empty': ['error', { allowEmptyCatch: false }],
      'no-console': 'error',
      'no-restricted-syntax': ['error', CATCH_MUST_THROW, NO_SCHEMA_DEFAULTS],
      '@typescript-eslint/no-explicit-any': 'error',
      '@typescript-eslint/no-floating-promises': 'error',
      '@typescript-eslint/no-misused-promises': 'error',
      '@typescript-eslint/switch-exhaustiveness-check': [
        'error',
        { allowDefaultCaseForExhaustiveSwitch: false, requireDefaultForNonUnion: true },
      ],
      '@typescript-eslint/only-throw-error': 'error',
      '@typescript-eslint/no-non-null-assertion': 'error',
      // ---- house style ----
      eqeqeq: ['error', 'always'],
      'no-var': 'error',
      'prefer-const': 'error',
      '@typescript-eslint/consistent-type-imports': ['error', { prefer: 'type-imports', fixStyle: 'separate-type-imports' }],
      '@typescript-eslint/consistent-type-definitions': 'off',
      // Contradicts the ban on non-null assertions above.
      '@typescript-eslint/non-nullable-type-assertion-style': 'off',
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_', varsIgnorePattern: '^_' }],
      '@typescript-eslint/restrict-template-expressions': ['error', { allowNumber: false, allowBoolean: false }],
    },
  },
  {
    // R4: the Simulating engine performs no input or output, reads no clock, and uses no unseeded randomness.
    files: ['packages/engines/src/simulating/**/*.ts'],
    ignores: ['**/*.test.ts'],
    rules: {
      'no-restricted-globals': ['error', ...IMPURE_GLOBALS],
      'no-restricted-properties': [
        'error',
        { object: 'Math', property: 'random', message: 'The Simulating engine uses only the seeded generator (R4).' },
      ],
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            { regex: '^node:', message: 'The Simulating engine imports no Node.js module (R4).' },
            {
              regex: '^(fs|path|os|crypto|child_process|http|https|net|worker_threads|perf_hooks|timers|util|url|stream|events)(/|$)',
              message: 'The Simulating engine imports no Node.js module (R4).',
            },
          ],
        },
      ],
    },
  },
  {
    // Storage that throws (a private window, a full disk) is storage that is empty: 10.3 asks for
    // the volume sliders to be "wrapped in try/catch". This is the one file where a catch may
    // swallow; the ban on schema defaults stays (docs/DECISIONS.md D-057).
    files: ['apps/viewer/src/storage/safe-storage.ts'],
    rules: { 'no-restricted-syntax': ['error', NO_SCHEMA_DEFAULTS] },
  },
  {
    // Tests may assert on thrown values and reach into samples freely.
    files: ['**/*.test.ts', 'tests/**/*.ts', 'packages/testkit/**/*.ts'],
    rules: {
      '@typescript-eslint/no-non-null-assertion': 'off',
      '@typescript-eslint/unbound-method': 'off',
      '@typescript-eslint/no-confusing-void-expression': 'off',
    },
  },
  {
    // Plain JavaScript config files are not part of the TypeScript program.
    files: ['**/*.js', '**/*.cjs', '**/*.mjs'],
    extends: [tseslint.configs.disableTypeChecked],
    languageOptions: {
      globals: { process: 'readonly', module: 'writable', require: 'readonly', console: 'readonly', __dirname: 'readonly' },
    },
  },
]);
