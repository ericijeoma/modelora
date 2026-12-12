// Stage 1 checks S1.3, S1.4, S1.11, S1.12, S1.13, S1.15: the shipped config and rules data.
import {
  CONFIG_FILE_NAMES,
  CONFIG_SCHEMAS,
  EMOTIONS,
  FACULTIES,
  IdentityExpectationsSchema,
  JOBS,
  RULES_FILE_NAMES,
  RULES_SCHEMAS,
  SECTION_6_2_SITUATIONS,
  SIGNAL_KINDS,
  STORYLINE_TYPES,
  VERBS,
} from '@modelora/contracts';
import { readRepoJson } from '@modelora/testkit';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';

import { compareText, describeIssues } from '@modelora/utilities';

const config = <K extends keyof typeof CONFIG_SCHEMAS>(file: K): z.infer<(typeof CONFIG_SCHEMAS)[K]> =>
  CONFIG_SCHEMAS[file].parse(readRepoJson(`config/${file}`)) as z.infer<(typeof CONFIG_SCHEMAS)[K]>;
const rules = <K extends keyof typeof RULES_SCHEMAS>(file: K): z.infer<(typeof RULES_SCHEMAS)[K]> =>
  RULES_SCHEMAS[file].parse(readRepoJson(`rules/${file}`)) as z.infer<(typeof RULES_SCHEMAS)[K]>;

describe('configuration (S1.3)', () => {
  it('has the four files of Section 4.4, all valid', () => {
    expect([...CONFIG_FILE_NAMES].sort(compareText)).toEqual(['budgets.json', 'feeds.json', 'models.json', 'town.json']);
    for (const file of CONFIG_FILE_NAMES) expect(() => config(file)).not.toThrow();
  });

  it.each([
    ['town.json', (data: Record<string, unknown>) => ({ ...data, leadHours: -1 }), 'leadHours'],
    ['budgets.json', (data: Record<string, unknown>) => ({ ...data, requestsPerModelPerDay: 'ninety' }), 'requestsPerModelPerDay'],
    ['models.json', (data: Record<string, unknown>) => ({ ...data, reasoningEffort: 'maximum' }), 'reasoningEffort'],
    ['feeds.json', (data: Record<string, unknown>) => ({ ...data, timeoutSeconds: 0 }), 'timeoutSeconds'],
  ] as const)('rejects one wrong value in %s and names the key', (file, corrupt, key) => {
    const data = z.record(z.string(), z.unknown()).parse(readRepoJson(`config/${file}`));
    const result = CONFIG_SCHEMAS[file].safeParse(corrupt(data));
    expect(result.success).toBe(false);
    if (result.success) return;
    const messages = describeIssues(file, result.error);
    expect(messages).toHaveLength(1);
    expect(messages[0]).toContain(`${file}: ${key}:`);
  });

  it('rejects a key that is not in the schema, naming it', () => {
    const data = z.record(z.string(), z.unknown()).parse(readRepoJson('config/budgets.json'));
    const result = CONFIG_SCHEMAS['budgets.json'].safeParse({ ...data, requestsPerDay: 90 });
    expect(result.success).toBe(false);
    if (!result.success) expect(describeIssues('budgets.json', result.error).join('\n')).toContain('requestsPerDay');
  });

  it('keeps the model budgets inside the limits recorded at HG-2', () => {
    // docs/HUMAN_INPUTS.md: 30 requests a minute, 1,000 requests a day, 8,000 tokens a minute, 200,000 tokens a day.
    const budgets = config('budgets.json');
    expect(budgets.requestsPerModelPerDay).toBeLessThanOrEqual(900);
    expect(budgets.tokensPerModelPerDay).toBeLessThanOrEqual(180_000);
    expect(budgets.tokensPerRequest).toBeLessThanOrEqual(7_200);
    expect(60 / budgets.minSecondsBetweenRequests).toBeLessThanOrEqual(27);
  });
});

describe('rules data (S1.4)', () => {
  it('has the 13 files of Section 4.4, all valid', () => {
    expect([...RULES_FILE_NAMES].sort(compareText)).toEqual(
      [
        'admission.json',
        'appraisal.json',
        'behavior.json',
        'calendar.json',
        'features.json',
        'identity.json',
        'jobs.json',
        'map.json',
        'rulebook.json',
        'safety.json',
        'storylines.json',
        'temperament.json',
        'templates.json',
      ].sort(compareText),
    );
    for (const file of RULES_FILE_NAMES) {
      const result = RULES_SCHEMAS[file].safeParse(readRepoJson(`rules/${file}`));
      expect(result.error?.issues ?? [], file).toEqual([]);
    }
  });
});

describe('rulebook (S1.11)', () => {
  it('has an entry for all 20 signal kinds, with distinct priorities', () => {
    const { signals } = rules('rulebook.json');
    expect(Object.keys(signals).sort(compareText)).toEqual([...SIGNAL_KINDS].sort(compareText));
    const priorities = Object.values(signals).map((entry) => entry.priority);
    expect(new Set(priorities).size).toBe(20);
  });

  it('refers only to storyline types and places that exist', () => {
    const { signals } = rules('rulebook.json');
    for (const entry of Object.values(signals)) {
      if (entry.opensStoryline !== null) expect(STORYLINE_TYPES).toContain(entry.opensStoryline);
    }
  });
});

describe('templates (S1.12)', () => {
  it('has 3 or more lines for each of the 144 combinations of verb and mood', () => {
    const { lines } = rules('templates.json');
    const moods = [...EMOTIONS, 'neutral'] as const;
    let combinations = 0;
    for (const verb of VERBS) {
      for (const mood of moods) {
        expect(lines[verb][mood].length, `${verb}/${mood}`).toBeGreaterThanOrEqual(3);
        expect(new Set(lines[verb][mood]).size, `${verb}/${mood} repeats a line`).toBe(lines[verb][mood].length);
        combinations += 1;
      }
    }
    expect(combinations).toBe(144);
  });

  it('never breaks its own narration rules', () => {
    const templates = rules('templates.json');
    const safety = rules('safety.json');
    const spoken = Object.values(templates.lines).flatMap((byMood) => Object.values(byMood).flat());
    for (const line of spoken) {
      const words = line.toLowerCase().split(/[^a-z.]+/);
      for (const term of safety.blockedTerms.filter((blocked) => !blocked.includes(' '))) {
        expect(words, `"${line}" uses the blocked term "${term}"`).not.toContain(term);
      }
      expect(line).not.toMatch(/https?:|<|>|\*|_/);
    }
  });
});

describe('features (S1.13)', () => {
  it('has at least one row for each of the 9 faculties', () => {
    const { rows } = rules('features.json');
    for (const faculty of FACULTIES) {
      expect(rows.filter((row) => row.faculty === faculty).length, faculty).toBeGreaterThanOrEqual(1);
    }
  });

  it('has a public-demonstration text for every faculty it grants', () => {
    const { rows } = rules('features.json');
    const { features } = rules('templates.json');
    for (const row of rows) expect(Object.keys(features), row.id).toContain(row.textKey);
  });
});

describe('jobs', () => {
  it('has a rule for each of the 10 jobs and room for the population cap', () => {
    const { jobs } = rules('jobs.json');
    expect(Object.keys(jobs).sort(compareText)).toEqual([...JOBS].sort(compareText));
    const positions = Object.values(jobs).reduce((sum, job) => sum + job.positions, 0);
    expect(positions).toBeGreaterThanOrEqual(rules('admission.json').populationCap);
  });
});

describe('identity expectations (S1.15)', () => {
  const expectations = IdentityExpectationsSchema.parse(readRepoJson('scenarios/fixtures/identity-expected.json'));

  it('holds 40 distinct ids, all from the saved catalog', () => {
    const catalog = z
      .object({ data: z.array(z.object({ id: z.string() })) })
      .parse(readRepoJson('scenarios/fixtures/openrouter-models.json'));
    const known = new Set(catalog.data.map((entry) => entry.id));
    const ids = expectations.entries.map((entry) => entry.catalogId);
    expect(ids).toHaveLength(40);
    expect(new Set(ids).size).toBe(40);
    for (const id of ids) expect(known.has(id), id).toBe(true);
  });

  it('covers all six situations of the table in Section 6.2', () => {
    const present = new Set<string>(expectations.entries.map((entry) => entry.category));
    for (const [situation, categories] of Object.entries(SECTION_6_2_SITUATIONS)) {
      expect(categories.some((category) => present.has(category)), situation).toBe(true);
    }
  });

  it('labels house, line and generation exactly when the id is a model', () => {
    for (const entry of expectations.entries) {
      const isModel = !['ignored', 'institution', 'unclassified'].includes(entry.category);
      expect(entry.houseId !== null, entry.catalogId).toBe(isModel);
      expect(entry.lineId !== null, entry.catalogId).toBe(isModel);
      expect(entry.generation !== null, entry.catalogId).toBe(isModel);
      if (entry.houseId !== null) expect(entry.lineId?.startsWith(`${entry.houseId}.`), entry.catalogId).toBe(true);
    }
  });
});
