// `pnpm lint:selftest` (S2.2): plants each banned construct in a temporary copy and requires ESLint
// to report it under the expected rule. Two controls prove that clean code passes and that the
// purity bans apply only inside the Simulating engine.
import { resolve } from 'node:path';

import { z } from 'zod';

import { plant, report, runTool, withTemporaryCopy } from './lib/selftest.ts';
import type { Verdict } from './lib/selftest.ts';

const SIMULATING = 'packages/engines/src/simulating';
const ELSEWHERE = 'packages/utilities/src';

type Plant = { name: string; path: string; code: string; rule: string | null };

const PLANTS: Plant[] = [
  {
    name: 'empty catch',
    path: `${ELSEWHERE}/planted-empty-catch.ts`,
    code: "export function planted(): void {\n  try {\n    JSON.parse('{');\n  } catch {}\n}\n",
    rule: 'no-empty',
  },
  {
    name: 'catch that neither rethrows nor converts',
    path: `${ELSEWHERE}/planted-swallow.ts`,
    code: "export function planted(): string {\n  try {\n    return String(JSON.parse('{'));\n  } catch (error) {\n    return String(error);\n  }\n}\n",
    rule: 'no-restricted-syntax',
  },
  {
    name: 'any',
    path: `${ELSEWHERE}/planted-any.ts`,
    code: 'export function planted(value: any): unknown {\n  return value;\n}\n',
    rule: '@typescript-eslint/no-explicit-any',
  },
  {
    name: 'floating promise',
    path: `${ELSEWHERE}/planted-floating.ts`,
    code: 'export function planted(): void {\n  Promise.resolve(1);\n}\n',
    rule: '@typescript-eslint/no-floating-promises',
  },
  {
    name: 'console.log',
    path: `${ELSEWHERE}/planted-console.ts`,
    code: "export function planted(): void {\n  console.log('hello');\n}\n",
    rule: 'no-console',
  },
  {
    name: 'non-exhaustive switch',
    path: `${ELSEWHERE}/planted-switch.ts`,
    code: "type Mood = 'calm' | 'tense' | 'festive';\nexport function planted(mood: Mood): number {\n  switch (mood) {\n    case 'calm':\n      return 0;\n    case 'tense':\n      return 1;\n  }\n  return 2;\n}\n",
    rule: '@typescript-eslint/switch-exhaustiveness-check',
  },
  {
    name: 'Date.now() inside engines/src/simulating',
    path: `${SIMULATING}/planted-date.ts`,
    code: 'export function planted(): number {\n  return Date.now();\n}\n',
    rule: 'no-restricted-globals',
  },
  {
    name: 'Math.random() inside engines/src/simulating',
    path: `${SIMULATING}/planted-random.ts`,
    code: 'export function planted(): number {\n  return Math.random();\n}\n',
    rule: 'no-restricted-properties',
  },
  {
    name: 'a node: import inside engines/src/simulating',
    path: `${SIMULATING}/planted-node.ts`,
    code: "import { readFileSync } from 'node:fs';\n\nexport function planted(): string {\n  return readFileSync('x', 'utf8');\n}\n",
    rule: 'no-restricted-imports',
  },
  {
    name: 'control: Date.now() outside the Simulating engine is allowed',
    path: `${ELSEWHERE}/planted-control-date.ts`,
    code: 'export function planted(): number {\n  return Date.now();\n}\n',
    rule: null,
  },
  {
    name: 'control: clean code inside the Simulating engine passes',
    path: `${SIMULATING}/planted-control-clean.ts`,
    code: 'export function planted(a: number, b: number): number {\n  return Math.max(a, b);\n}\n',
    rule: null,
  },
];

const OutputSchema = z.array(
  z.object({ filePath: z.string(), messages: z.array(z.object({ ruleId: z.string().nullable(), severity: z.number(), message: z.string() })) }),
);

const exitCode = withTemporaryCopy('lint', (copy) => {
  plant(copy, Object.fromEntries(PLANTS.map((planted) => [planted.path, planted.code])));
  const result = runTool(copy, { package: 'eslint', command: 'eslint' }, ['--format', 'json', ...PLANTS.map((planted) => planted.path)]);
  if (!result.stdout.trimStart().startsWith('[')) throw new Error(`ESLint printed no report:\n${result.stderr}`);
  const files = OutputSchema.parse(JSON.parse(result.stdout));

  const verdicts: Verdict[] = PLANTS.map((planted) => {
    const file = files.find((candidate) => resolve(candidate.filePath) === resolve(copy, planted.path));
    const errors = (file?.messages ?? []).filter((message) => message.severity === 2);
    const rules = [...new Set(errors.map((message) => message.ruleId ?? `(${message.message})`))];
    const caught = planted.rule === null ? file !== undefined && errors.length === 0 : rules.includes(planted.rule);
    return {
      name: planted.name,
      caught,
      detail: planted.rule === null ? `expected no error, got: ${rules.join(', ') || 'none'}` : `expected ${planted.rule}, got: ${rules.join(', ') || 'none'}`,
    };
  });
  if (result.status === 0) verdicts.push({ name: 'eslint exit code', caught: false, detail: 'ESLint exited 0 although violations were planted' });
  return report('lint:selftest', verdicts);
});
process.exit(exitCode);
