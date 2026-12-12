import { cpSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { CONFIG_SCHEMAS } from '@modelora/contracts';
import { TemporaryFolders, repoPath } from '@modelora/testkit';
import { afterEach, describe, expect, it } from 'vitest';
import { z } from 'zod';

import { ConfigError } from '../errors/index.ts';
import { compareText } from '../random/index.ts';
import { describeIssues, loadConfig, loadRules, readJsonFile, validateData } from './index.ts';

const temporary = new TemporaryFolders();

/** A private copy of a data directory that a test may damage. */
function copyOf(directory: 'config' | 'rules'): string {
  const target = temporary.create(`modelora-${directory}-`);
  cpSync(repoPath(directory), target, { recursive: true });
  return target;
}

function edit(directory: string, file: string, change: (data: Record<string, unknown>) => void): void {
  const path = join(directory, file);
  const data = JSON.parse(readFileSync(path, 'utf8')) as Record<string, unknown>;
  change(data);
  writeFileSync(path, JSON.stringify(data));
}

function configErrorOf(attempt: () => unknown): ConfigError {
  try {
    attempt();
  } catch (error) {
    if (!(error instanceof ConfigError)) throw error;
    return error;
  }
  throw new Error('expected a ConfigError');
}

afterEach(() => temporary.removeAll());

describe('loadConfig (S2.12)', () => {
  it('loads the shipped configuration, keyed by file name', () => {
    const config = loadConfig(repoPath('config'));
    expect(Object.keys(config).sort(compareText)).toEqual(['budgets', 'feeds', 'models', 'town']);
    expect(config.town.villageName).toBe('Modelora');
    expect(config.budgets.requestsPerModelPerDay).toBe(90);
    expect(config.models.chains.interpreting.length).toBeGreaterThan(0);
    expect(config.feeds.sources.length).toBeGreaterThan(0);
  });

  it('fails on a missing key, naming the key and the file', () => {
    const directory = copyOf('config');
    edit(directory, 'budgets.json', (data) => {
      delete data.tokensPerRequest;
    });
    const error = configErrorOf(() => loadConfig(directory));
    expect(error.file).toBe('config/budgets.json');
    expect(error.key).toBe('tokensPerRequest');
    expect(error.message).toContain('config/budgets.json: tokensPerRequest:');
    expect(error.problems).toHaveLength(1);
  });

  it('fails on a wrong value deep inside a file, naming its full path', () => {
    const directory = copyOf('config');
    edit(directory, 'town.json', (data) => {
      (data.storage as Record<string, unknown>).monthlyRowWriteAllowance = 'plenty';
    });
    const error = configErrorOf(() => loadConfig(directory));
    expect(error.file).toBe('config/town.json');
    expect(error.key).toBe('storage.monthlyRowWriteAllowance');
  });

  it('fails on a key that is not in the schema', () => {
    const directory = copyOf('config');
    edit(directory, 'models.json', (data) => {
      data.temperature = 0.7;
    });
    const error = configErrorOf(() => loadConfig(directory));
    expect(error.file).toBe('config/models.json');
    expect(error.message).toContain('temperature');
  });

  it('reports every problem of a file, and says how many more there are', () => {
    const directory = copyOf('config');
    edit(directory, 'budgets.json', (data) => {
      delete data.tokensPerRequest;
      data.charsPerToken = 'three';
      data.requestTimeoutSeconds = 0;
    });
    const error = configErrorOf(() => loadConfig(directory));
    expect(error.problems).toHaveLength(3);
    expect(error.message).toContain('(and 2 more problems)');
    expect(error.problems.join('\n')).toContain('config/budgets.json: charsPerToken:');
    expect(error.problems.join('\n')).toContain('config/budgets.json: requestTimeoutSeconds:');
  });

  it('fails on a missing file, naming it', () => {
    const directory = copyOf('config');
    rmSync(join(directory, 'feeds.json'));
    const error = configErrorOf(() => loadConfig(directory));
    expect(error.file).toBe('config/feeds.json');
    expect(error.key).toBe('(file)');
    expect(error.message).toContain('cannot be read at');
    expect(error.cause).toBeInstanceOf(Error);
  });

  it('fails on a file that is not JSON, naming it', () => {
    const directory = copyOf('config');
    writeFileSync(join(directory, 'town.json'), '{ "villageName": ');
    const error = configErrorOf(() => loadConfig(directory));
    expect(error.file).toBe('config/town.json');
    expect(error.key).toBe('(file)');
    expect(error.message).toContain('is not valid JSON');
    expect(error.cause).toBeInstanceOf(SyntaxError);
  });
});

describe('loadRules (S2.12, R10)', () => {
  it('loads the shipped rules with a version hash', () => {
    const rules = loadRules(repoPath('rules'));
    expect(rules.version).toMatch(/^[0-9a-f]{32}$/);
    expect(Object.keys(rules).sort(compareText)).toEqual(
      [
        'admission',
        'appraisal',
        'behavior',
        'calendar',
        'features',
        'identity',
        'jobs',
        'map',
        'rulebook',
        'safety',
        'storylines',
        'temperament',
        'templates',
        'version',
      ].sort(compareText),
    );
    expect(rules.admission.populationCap).toBe(60);
  });

  it('gives the same version for the same bytes, and a new one when a value or one byte changes', () => {
    const original = loadRules(repoPath('rules')).version;
    expect(loadRules(copyOf('rules')).version).toBe(original);

    const spaced = copyOf('rules');
    const path = join(spaced, 'admission.json');
    writeFileSync(path, `${readFileSync(path, 'utf8')} `);
    expect(loadRules(spaced).version).not.toBe(original);

    const retuned = copyOf('rules');
    edit(retuned, 'admission.json', (data) => {
      data.threshold = 4;
    });
    expect(loadRules(retuned).version).not.toBe(original);
  });

  it('fails on a missing key in a rules file, naming the key and the file', () => {
    const directory = copyOf('rules');
    edit(directory, 'calendar.json', (data) => {
      delete data.marketDay;
    });
    const error = configErrorOf(() => loadRules(directory));
    expect(error.file).toBe('rules/calendar.json');
    expect(error.key).toBe('marketDay');
  });
});

describe('validateData and describeIssues', () => {
  const schema = z.strictObject({ name: z.string(), limits: z.strictObject({ max: z.number().int() }) });

  it('returns the parsed value when it is valid', () => {
    expect(validateData('x.json', schema, { name: 'a', limits: { max: 3 } })).toEqual({ name: 'a', limits: { max: 3 } });
  });

  it('names the root when the whole value is wrong', () => {
    const error = configErrorOf(() => validateData('x.json', schema, 'not an object'));
    expect(error.key).toBe('(root)');
    expect(error.message.startsWith('x.json: (root): ')).toBe(true);
    expect(error.message).not.toContain('more problems');
    expect(error.problems).toHaveLength(1);
  });

  it('joins nested paths with dots, including array indexes', () => {
    const list = z.strictObject({ sources: z.array(z.strictObject({ url: z.string() })) });
    const result = list.safeParse({ sources: [{ url: 'ok' }, { url: 5 }] });
    if (result.success) throw new Error('expected a failure');
    expect(describeIssues('feeds.json', result.error)).toEqual([expect.stringMatching(/^feeds\.json: sources\.1\.url: /)]);
  });

  it('validates the shipped budgets against the real schema', () => {
    const data = readJsonFile(repoPath('config/budgets.json'), 'config/budgets.json');
    expect(validateData('config/budgets.json', CONFIG_SCHEMAS['budgets.json'], data).tokensPerRequest).toBe(6000);
  });
});
