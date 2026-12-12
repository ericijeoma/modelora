// S3.4: rules access returns validated rules and a version that changes with any byte of any file.
import { cpSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { RULES_FILE_NAMES } from '@modelora/contracts';
import { compareText, ConfigError } from '@modelora/utilities';
import { TemporaryFolders, repoPath } from '@modelora/testkit';
import { afterAll, describe, expect, it } from 'vitest';

import { FakeRules } from './fake.ts';
import { FileRules } from './index.ts';

const folders = new TemporaryFolders();
afterAll(() => folders.removeAll());

function copyOfRules(): string {
  const directory = folders.create('rules-');
  cpSync(repoPath('rules'), directory, { recursive: true });
  return directory;
}

describe('FileRules (S3.4)', () => {
  it('returns the shipped rules, validated, with a version hash', async () => {
    const rules = await new FileRules(repoPath('rules')).load();
    expect(Object.keys(rules).sort(compareText)).toEqual(['version', ...RULES_FILE_NAMES.map((name) => name.replace('.json', ''))].sort(compareText));
    expect(rules.admission.populationCap).toBe(60);
    expect(rules.version).toMatch(/^[0-9a-f]{32}$/);
    expect((await new FileRules(copyOfRules()).load()).version).toBe(rules.version);
  });

  it.each(RULES_FILE_NAMES)('changes the version when one byte of %s is replaced, or one byte is added', async (fileName) => {
    const original = (await new FileRules(repoPath('rules')).load()).version;

    const replaced = copyOfRules();
    const text = readFileSync(join(replaced, fileName), 'utf8');
    const firstLineEnd = text.indexOf('\n');
    expect(firstLineEnd).toBeGreaterThan(0);
    // A line end replaced by a space: one byte differs and the file means exactly the same.
    writeFileSync(join(replaced, fileName), `${text.slice(0, firstLineEnd)} ${text.slice(firstLineEnd + 1)}`);
    const afterReplace = (await new FileRules(replaced).load()).version;
    expect(afterReplace).not.toBe(original);

    const added = copyOfRules();
    writeFileSync(join(added, fileName), `${text}\n`);
    const afterAdd = (await new FileRules(added).load()).version;
    expect(afterAdd).not.toBe(original);
    expect(afterAdd).not.toBe(afterReplace);
  });

  it('gives a different version for a change in each file', async () => {
    // Each file is changed in a copy of its own, so the copies are loaded at the same time.
    const versions = await Promise.all(
      RULES_FILE_NAMES.map(async (fileName) => {
        const directory = copyOfRules();
        writeFileSync(join(directory, fileName), `${readFileSync(join(directory, fileName), 'utf8')} `);
        return (await new FileRules(directory).load()).version;
      }),
    );
    expect(new Set(versions).size).toBe(RULES_FILE_NAMES.length);
    // About a second alone: it copies and validates every rules file once per file. On a busy machine,
    // under coverage, that passed the default five seconds once; the time allowed is not what it checks.
  }, 30_000);

  it('rejects with a ConfigError naming the file and key when a rules file is invalid', async () => {
    const directory = copyOfRules();
    const path = join(directory, 'admission.json');
    const data = JSON.parse(readFileSync(path, 'utf8')) as Record<string, unknown>;
    delete data.populationCap;
    writeFileSync(path, JSON.stringify(data));
    const failure = await new FileRules(directory).load().then(
      () => null,
      (error: unknown) => error,
    );
    expect(failure).toBeInstanceOf(ConfigError);
    expect((failure as ConfigError).file).toBe('rules/admission.json');
    expect((failure as ConfigError).key).toBe('populationCap');
  });

  it('reads the files again on every call', async () => {
    const directory = copyOfRules();
    const access = new FileRules(directory);
    const before = await access.load();
    writeFileSync(join(directory, 'jobs.json'), `${readFileSync(join(directory, 'jobs.json'), 'utf8')}\n`);
    expect((await access.load()).version).not.toBe(before.version);
  });
});

describe('FakeRules', () => {
  it('serves the rules it was given, and cannot be changed through what it was given or returns', async () => {
    const shipped = await new FileRules(repoPath('rules')).load();
    const given = structuredClone(shipped);
    const fake = new FakeRules(given);
    given.admission.populationCap = 1;
    const first = await fake.load();
    expect(first).toEqual(shipped);
    first.admission.populationCap = 2;
    expect((await fake.load()).admission.populationCap).toBe(shipped.admission.populationCap);
  });
});
