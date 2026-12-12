import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { inspect } from 'node:util';

import { TemporaryFolders } from '@modelora/testkit';
import { afterAll, describe, expect, it } from 'vitest';

import { ConfigError } from '../errors/index.ts';
import { createMemoryLogger } from '../logging/index.ts';
import { compareText } from '../random/index.ts';
import { SECRET_NAMES, Secrets, loadEnvironment, mergeEnvironment, readEnvFile } from './index.ts';

// Fake values, shaped unlike any real credential, used only to prove they never leak.
const FAKE = {
  LLM_API_KEY: 'fake-llm-value-AAAA1111',
  TURSO_DATABASE_URL: 'libsql://fake-database.example.invalid',
  TURSO_AUTH_TOKEN: 'fake-write-value-BBBB2222',
};

describe('Secrets (S2.13)', () => {
  const secrets = new Secrets({ ...FAKE, TURSO_READONLY_TOKEN: '   ', UNRELATED: 'visible' });

  it('describes every secret as set or unset, and nothing else', () => {
    expect(secrets.describe()).toEqual({
      LLM_API_KEY: 'set',
      TURSO_DATABASE_URL: 'set',
      TURSO_AUTH_TOKEN: 'set',
      TURSO_READONLY_TOKEN: 'unset',
      HEALTHCHECK_URL: 'unset',
    });
    expect(Object.keys(secrets.describe())).toEqual([...SECRET_NAMES]);
  });

  it('shows no value however it is printed', () => {
    const { logger, text } = createMemoryLogger();
    logger.info('doctor.environment', { secrets, nested: { deep: [secrets] } });
    const outputs = [
      JSON.stringify(secrets),
      JSON.stringify({ wrapped: secrets }),
      String(secrets),
      secrets.toString(),
      inspect(secrets),
      inspect({ wrapped: secrets }, { depth: 5 }),
      inspect(secrets, { showHidden: true }),
      JSON.stringify(Object.entries(secrets)),
      JSON.stringify(secrets.describe()),
      text(),
    ];
    for (const output of outputs) {
      for (const value of Object.values(FAKE)) expect(output).not.toContain(value);
    }
    expect(String(secrets)).toBe(
      'LLM_API_KEY: set, TURSO_DATABASE_URL: set, TURSO_AUTH_TOKEN: set, TURSO_READONLY_TOKEN: unset, HEALTHCHECK_URL: unset',
    );
    expect(inspect(secrets)).toBe(`Secrets { ${String(secrets)} }`);
    expect(JSON.parse(JSON.stringify(secrets))).toEqual(secrets.describe());
    // The logger redacts by key name as well, so even the word "set" is hidden under a secret's name.
    expect(text()).toContain('"HEALTHCHECK_URL":"unset"');
    expect(text()).toContain('"LLM_API_KEY":"[redacted]"');
  });

  it('hands a value only to code that asks for it by name', () => {
    expect(secrets.require('LLM_API_KEY')).toBe(FAKE.LLM_API_KEY);
    expect(secrets.optional('TURSO_AUTH_TOKEN')).toBe(FAKE.TURSO_AUTH_TOKEN);
    expect(secrets.optional('HEALTHCHECK_URL')).toBeNull();
    expect(secrets.has('LLM_API_KEY')).toBe(true);
    expect(secrets.has('TURSO_READONLY_TOKEN')).toBe(false);
  });

  it('trims surrounding whitespace and treats blank as unset', () => {
    const padded = new Secrets({ LLM_API_KEY: `  ${FAKE.LLM_API_KEY}\n`, TURSO_AUTH_TOKEN: '' });
    expect(padded.require('LLM_API_KEY')).toBe(FAKE.LLM_API_KEY);
    expect(padded.has('TURSO_AUTH_TOKEN')).toBe(false);
  });

  it('fails with a ConfigError naming the variable when a required one is unset', () => {
    try {
      secrets.require('TURSO_READONLY_TOKEN');
      expect.unreachable();
    } catch (error) {
      if (!(error instanceof ConfigError)) throw error;
      expect(error.message).toBe('environment: TURSO_READONLY_TOKEN: is not set');
      expect(error.file).toBe('environment');
      expect(error.key).toBe('TURSO_READONLY_TOKEN');
    }
  });

  it('lists the values to scrub, for the logger only', () => {
    expect(secrets.valuesToScrub().sort(compareText)).toEqual(Object.values(FAKE).sort(compareText));
    expect(new Secrets({}).valuesToScrub()).toEqual([]);
  });
});

describe('mergeEnvironment', () => {
  it('fills names the process does not define from the file, and lets the process win', () => {
    expect(mergeEnvironment({ A: 'from-process', C: '', D: undefined, E: '  ' }, { A: 'from-file', B: 'from-file', C: 'file-c', D: 'file-d', E: 'file-e' })).toEqual({
      A: 'from-process',
      B: 'from-file',
      C: 'file-c',
      D: 'file-d',
      E: 'file-e',
    });
    expect(mergeEnvironment({ A: 'x' }, {})).toEqual({ A: 'x' });
  });
});

describe('readEnvFile and loadEnvironment', () => {
  const folders = new TemporaryFolders();
  afterAll(() => folders.removeAll());

  it('gives nothing for a folder without a .env file', () => {
    expect(readEnvFile(join(folders.create('env-'), '.env'))).toEqual({});
  });

  it('reads names and values, ignoring comments and blank lines', () => {
    const folder = folders.create('env-');
    writeFileSync(join(folder, '.env'), '# a comment\n\nTURSO_READONLY_TOKEN=read-only-value-1234\nQUOTED="two words"\nEMPTY=\n');
    expect(readEnvFile(join(folder, '.env'))).toEqual({ TURSO_READONLY_TOKEN: 'read-only-value-1234', QUOTED: 'two words', EMPTY: '' });
  });

  it('fails with a ConfigError that shows no content when .env cannot be read', () => {
    const folder = folders.create('env-');
    mkdirSync(join(folder, '.env'));
    const failure = (() => {
      try {
        readEnvFile(join(folder, '.env'));
        return null;
      } catch (error) {
        if (!(error instanceof ConfigError)) throw error;
        return error;
      }
    })();
    expect(failure?.message).toBe('.env: (file): exists but cannot be read');
  });

  it('completes the process environment from .env, and lets the process environment win', () => {
    const folder = folders.create('env-');
    writeFileSync(join(folder, '.env'), 'MODELORA_TEST_ONLY_FROM_FILE=file\nMODELORA_TEST_IN_BOTH=file\n');
    process.env.MODELORA_TEST_IN_BOTH = 'process';
    try {
      const environment = loadEnvironment(folder);
      expect(environment.MODELORA_TEST_ONLY_FROM_FILE).toBe('file');
      expect(environment.MODELORA_TEST_IN_BOTH).toBe('process');
      expect(process.env.MODELORA_TEST_ONLY_FROM_FILE).toBeUndefined();
    } finally {
      delete process.env.MODELORA_TEST_IN_BOTH;
    }
  });
});
