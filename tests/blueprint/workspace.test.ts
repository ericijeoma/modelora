// Stage 1 checks S1.2, S1.14, S1.16, S1.17: the structure the rest of the build stands on.
import { createRequire } from 'node:module';

import { readRepoJson, readRepoText, repoFileExists, repoPath } from '@modelora/testkit';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';

describe('TypeScript strictness (S1.2)', () => {
  it('has all five strict flags switched on in tsconfig.base.json', () => {
    const base = z
      .object({ compilerOptions: z.record(z.string(), z.unknown()) })
      .parse(readRepoJson('tsconfig.base.json'));
    for (const flag of [
      'strict',
      'noUncheckedIndexedAccess',
      'exactOptionalPropertyTypes',
      'noImplicitOverride',
      'noFallthroughCasesInSwitch',
    ]) {
      expect(base.compilerOptions[flag], flag).toBe(true);
    }
  });
});

describe('saved real feed responses (S1.14)', () => {
  it('has a real OpenRouter catalog response that parses as JSON', () => {
    const catalog = z
      .object({ data: z.array(z.object({ id: z.string().min(1) })).min(100) })
      .parse(readRepoJson('scenarios/fixtures/openrouter-models.json'));
    expect(catalog.data.length).toBeGreaterThanOrEqual(100);
  });

  it('has a real Hacker News response that parses as JSON', () => {
    const search = z
      .object({ hits: z.array(z.object({ objectID: z.string().min(1) })).min(1) })
      .parse(readRepoJson('scenarios/fixtures/hn-search.json'));
    expect(search.hits.length).toBeGreaterThan(0);
  });
});

describe('architecture rules (S1.16)', () => {
  it('names one rule for each of R1 to R8, R11 and R12', () => {
    const config = z
      .object({ forbidden: z.array(z.object({ name: z.string(), severity: z.literal('error') })) })
      .parse(createRequire(import.meta.url)(repoPath('.dependency-cruiser.cjs')));
    const names = [...new Set(config.forbidden.map((rule) => rule.name))];
    expect(names).toHaveLength(10);
    for (const rule of ['R1', 'R2', 'R3', 'R4', 'R5', 'R6', 'R7', 'R8', 'R11', 'R12']) {
      expect(names.filter((name) => name.startsWith(`${rule}-`)), rule).toHaveLength(1);
    }
  });
});

describe('docs/ARCHITECTURE.md (S1.17)', () => {
  it('has a heading for each of Sections 4.1 to 4.6', () => {
    expect(repoFileExists('docs/ARCHITECTURE.md')).toBe(true);
    const headings = readRepoText('docs/ARCHITECTURE.md')
      .split('\n')
      .filter((line) => line.startsWith('#'));
    for (const section of ['4.1', '4.2', '4.3', '4.4', '4.5', '4.6']) {
      expect(headings.some((heading) => new RegExp(`^#+ ${section.replace('.', '\\.')} `).test(heading)), section).toBe(true);
    }
  });
});
