// S6.2: the command line offers exactly the commands of MODELORA.md 14.1, and says which word is
// wrong when it does not understand one.
import { ConfigError } from '@modelora/utilities';
import { describe, expect, it } from 'vitest';

import { COMMANDS, HELP, parseCommand } from './cli.ts';

/** The commands of Section 14.1, as its table lists them. */
const SECTION_14_1 = ['doctor', 'migrate', 'found', 'tick', 'daily', 'replay', 'scenario', 'soak', 'redact', 'release-hold', 'pause', 'resume', 'demo-seed'];

function refusal(...words: string[]): ConfigError {
  try {
    parseCommand(words);
  } catch (error) {
    if (!(error instanceof ConfigError)) throw error;
    return error;
  }
  throw new Error(`expected "${words.join(' ')}" to be refused`);
}

describe('the commands (S6.2)', () => {
  it('are exactly those of Section 14.1', () => {
    expect([...COMMANDS]).toEqual(SECTION_14_1);
  });

  it('are each described in the help, and nothing else is', () => {
    const described = [...HELP.split('\nOptions of every command')[0]?.matchAll(/^ {2}([a-z-]+)/gm) ?? []].map((match) => match[1]);
    expect(described).toEqual(SECTION_14_1);
  });

  it('help is what no words, --help, -h and help ask for', () => {
    for (const words of [[], ['--help'], ['-h'], ['help']]) expect(parseCommand(words)).toEqual({ name: 'help' });
    for (const words of [['--version'], ['-V']]) expect(parseCommand(words)).toEqual({ name: 'version' });
  });

  it('a word that is not a command is refused with the list of those that are', () => {
    const error = refusal('launch');
    expect(error.file).toBe('command line');
    expect(error.key).toBe('launch');
    expect(error.message).toBe(`command line: launch: is not a command; the commands are: ${SECTION_14_1.join(', ')}`);
  });
});

describe('the database a command works on', () => {
  it('is the one of the environment unless said otherwise', () => {
    expect(parseCommand(['doctor'])).toEqual({ name: 'doctor', database: { kind: 'environment' } });
    expect(parseCommand(['migrate', '--database', 'local'])).toEqual({ name: 'migrate', database: { kind: 'local' } });
    expect(parseCommand(['pause', '--database', 'file:.data/x.db'])).toEqual({ name: 'pause', database: { kind: 'file', path: '.data/x.db' } });
    expect(parseCommand(['resume'])).toEqual({ name: 'resume', database: { kind: 'environment' } });
  });

  it('is never a remote address on the command line', () => {
    for (const value of ['libsql://somewhere.example', 'file:', 'production']) {
      expect(refusal('doctor', '--database', value).message).toBe('command line: --database: must be `local` or `file:<path>`; the production database is chosen by TURSO_DATABASE_URL');
    }
  });

  it('demo-seed is local even when the environment names a remote database', () => {
    expect(parseCommand(['demo-seed'])).toEqual({ name: 'demo-seed', now: null, database: { kind: 'local' } });
    expect(parseCommand(['demo-seed', '--database', 'file:a.db', '--now', '2026-12-10T12:00:00Z'])).toEqual({ name: 'demo-seed', now: new Date('2026-12-10T12:00:00Z'), database: { kind: 'file', path: 'a.db' } });
  });
});

describe('tick', () => {
  it('defaults to the live feeds, the live model and the present', () => {
    expect(parseCommand(['tick'])).toEqual({ name: 'tick', now: null, feeds: { kind: 'live' }, model: 'live', paused: false, database: { kind: 'environment' } });
  });

  it('takes --now, --feeds, --model and --paused', () => {
    expect(parseCommand(['tick', '--now', '2026-12-10T12:07:00Z', '--feeds', 'fixture:scenarios/thirty-days', '--model', 'fake', '--paused', '--database', 'local'])).toEqual({
      name: 'tick',
      now: new Date('2026-12-10T12:07:00Z'),
      feeds: { kind: 'fixture', directory: 'scenarios/thirty-days' },
      model: 'fake',
      paused: true,
      database: { kind: 'local' },
    });
  });

  it('refuses what it does not understand, naming the word', () => {
    expect(refusal('tick', '--speed', '2').message).toBe('command line: --speed: is not an option of `tick`; its options are: --now, --feeds, --model, --paused, --database');
    expect(refusal('tick', '--now').message).toBe('command line: --now: needs a value');
    expect(refusal('tick', '--now', '--paused').message).toBe('command line: --now: needs a value');
    expect(refusal('tick', '--now', 'yesterday').message).toBe('command line: --now: must be a time such as 2026-12-10T12:07:00Z');
    expect(refusal('tick', '--now', '2026').message).toBe('command line: --now: must be a time such as 2026-12-10T12:07:00Z');
    expect(refusal('tick', '--feeds', 'fixture:').message).toBe('command line: --feeds: must be `live` or `fixture:<dir>`');
    expect(refusal('tick', '--feeds', 'rss').message).toBe('command line: --feeds: must be `live` or `fixture:<dir>`');
    expect(refusal('tick', '--model', 'best').message).toBe('command line: --model: must be `live` or `fake`');
    expect(refusal('tick', '--paused', '--paused').message).toBe('command line: --paused: is given twice');
    expect(refusal('tick', '--model', 'fake', '--model', 'live').message).toBe('command line: --model: is given twice');
    expect(refusal('tick', 'now').message).toBe('command line: now: is one word too many for `tick`');
  });
});

describe('found', () => {
  it('needs exactly one of --dry-run and --confirm', () => {
    expect(parseCommand(['found', '--dry-run'])).toEqual({ name: 'found', confirm: false, now: null, feeds: { kind: 'live' }, database: { kind: 'environment' } });
    expect(parseCommand(['found', '--confirm', '--feeds', 'fixture:x'])).toMatchObject({ confirm: true, feeds: { kind: 'fixture', directory: 'x' } });
    expect(refusal('found').message).toBe('command line: --dry-run: give exactly one of --dry-run and --confirm');
    expect(refusal('found', '--dry-run', '--confirm').message).toBe('command line: --confirm: give exactly one of --dry-run and --confirm');
  });
});

describe('the other commands', () => {
  it('daily takes a time and a folder for the backups', () => {
    expect(parseCommand(['daily'])).toEqual({ name: 'daily', now: null, backups: null, database: { kind: 'environment' } });
    expect(parseCommand(['daily', '--backups', 'out'])).toMatchObject({ backups: 'out' });
  });

  it('the only replay is replay --verify', () => {
    expect(parseCommand(['replay', '--verify'])).toEqual({ name: 'replay', database: { kind: 'environment' } });
    expect(refusal('replay').message).toBe('command line: --verify: is missing: the only replay is `replay --verify`');
  });

  it('the only scenario is thirty-days', () => {
    expect(parseCommand(['scenario', 'thirty-days'])).toEqual({ name: 'scenario', scenario: 'thirty-days' });
    expect(refusal('scenario').message).toBe('command line: <name>: is missing: `scenario` needs it');
    expect(refusal('scenario', 'forty-days').message).toBe('command line: forty-days: is not a scenario; the scenarios are: thirty-days');
    expect(refusal('scenario', 'thirty-days', '--fast').message).toBe('command line: --fast: is not an option of `scenario`; it takes no options');
  });

  it('soak runs a year with seed 1 unless told otherwise', () => {
    expect(parseCommand(['soak'])).toEqual({ name: 'soak', days: 365, seed: '1' });
    expect(parseCommand(['soak', '--days', '30', '--seed', 'abc'])).toEqual({ name: 'soak', days: 30, seed: 'abc' });
    for (const days of ['0', '-3', '1.5', 'many']) expect(refusal('soak', '--days', days).message).toBe('command line: --days: must be a whole number, 1 or more');
  });

  it('redact needs an event and a reason, and may name one line', () => {
    expect(parseCommand(['redact', 'abc123', '--reason', 'a private name'])).toEqual({ name: 'redact', eventId: 'abc123', reason: 'a private name', line: null, now: null, database: { kind: 'environment' } });
    expect(parseCommand(['redact', 'abc123', '--reason', 'x', '--line', '0'])).toMatchObject({ line: 0 });
    expect(refusal('redact', '--reason', 'x').message).toBe('command line: <eventId>: is missing: `redact` needs it');
    expect(refusal('redact', 'abc123').message).toBe('command line: --reason: is missing: say why the text is hidden');
    expect(refusal('redact', 'abc123', '--reason', '  ').message).toBe('command line: --reason: is missing: say why the text is hidden');
    expect(refusal('redact', 'abc123', '--reason', 'x', '--line', 'two').message).toBe('command line: --line: must be a whole number, 0 or more');
  });

  it('release-hold needs the id of the hold', () => {
    expect(parseCommand(['release-hold', 'f00d'])).toEqual({ name: 'release-hold', holdId: 'f00d', now: null, database: { kind: 'environment' } });
    expect(refusal('release-hold').message).toBe('command line: <id>: is missing: `release-hold` needs it');
  });
});
