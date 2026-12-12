/**
 * The command line of the job (MODELORA.md 14.1): what was asked for, checked before anything
 * runs. A word that is not understood is a configuration error naming the word (12.1).
 */
import { ConfigError } from '@modelora/utilities';

/** The commands of Section 14.1, in its order. */
export const COMMANDS = ['doctor', 'migrate', 'found', 'tick', 'daily', 'replay', 'scenario', 'soak', 'redact', 'release-hold', 'pause', 'resume', 'demo-seed'] as const;
type CommandName = (typeof COMMANDS)[number];

/** `environment`: the production database when `TURSO_DATABASE_URL` is set, otherwise the local file. */
export type DatabaseChoice = { kind: 'environment' } | { kind: 'local' } | { kind: 'file'; path: string };
export type FeedsOption = { kind: 'live' } | { kind: 'fixture'; directory: string };

export type Command =
  | { name: 'help' }
  | { name: 'doctor'; database: DatabaseChoice }
  | { name: 'migrate'; database: DatabaseChoice }
  | { name: 'found'; confirm: boolean; now: Date | null; feeds: FeedsOption; database: DatabaseChoice }
  | { name: 'tick'; now: Date | null; feeds: FeedsOption; model: 'live' | 'fake'; paused: boolean; database: DatabaseChoice }
  | { name: 'daily'; now: Date | null; backups: string | null; database: DatabaseChoice }
  | { name: 'replay'; database: DatabaseChoice }
  | { name: 'scenario'; scenario: 'thirty-days' }
  | { name: 'soak'; days: number; seed: string }
  | { name: 'redact'; eventId: string; reason: string; line: number | null; now: Date | null; database: DatabaseChoice }
  | { name: 'release-hold'; holdId: string; now: Date | null; database: DatabaseChoice }
  | { name: 'pause' | 'resume'; database: DatabaseChoice }
  | { name: 'demo-seed'; now: Date | null; database: DatabaseChoice };

export const HELP = `pnpm job <command> [options]

Commands
  doctor                         Check environment, configuration, rules data, database and schema
                                 version. Prints names and pass or fail only.
  migrate                        Apply pending migrations.
  found --dry-run | --confirm    Compute the founding cast. With --confirm, write Founding Hour
                                 (it cannot be undone).
        [--now <iso>] [--feeds live|fixture:<dir>]
  tick                           One run: News, Town, Broadcast for every missing hour up to the lead.
        [--now <iso>] [--feeds live|fixture:<dir>] [--model live|fake] [--paused]
  daily                          Check the day's checkpoint, export the log for backup, report budgets.
        [--now <iso>] [--backups <dir>]
  replay --verify                Rebuild the state from the log and compare hashes with checkpoints.
  scenario thirty-days           Run the thirty-day scenario.
  soak --days <n> --seed <s>     Run the soak test.
  redact <eventId> --reason <text> [--line <n>]
                                 Hide a published scene, or one line of it, and republish its hour.
  release-hold <id>              Apply a quarantined diff.
  pause                          Set the paused flag.
  resume                         Clear the paused flag.
  demo-seed                      Local only: found a village in a local file and simulate 72 hours
                                 from fixtures with the fake model.
        [--now <iso>]

Options of every command that uses the database
  --database local               The local file .data/modelora.db.
  --database file:<path>         Another local file.
  (not given)                    The database of TURSO_DATABASE_URL when it is set, otherwise the
                                 local file. demo-seed never uses a remote database.

Exit codes
  0  done, nothing needs attention
  1  a bug or a configuration error; nothing was written for the failing hour
  2  done, but something needs the owner's attention
`;

type OptionKind = 'value' | 'flag';
type Parsed = { positionals: string[]; values: Map<string, string>; flags: Set<string> };

const OPTIONS: Record<CommandName, Record<string, OptionKind>> = {
  doctor: { database: 'value' },
  migrate: { database: 'value' },
  found: { 'dry-run': 'flag', confirm: 'flag', now: 'value', feeds: 'value', database: 'value' },
  tick: { now: 'value', feeds: 'value', model: 'value', paused: 'flag', database: 'value' },
  daily: { now: 'value', backups: 'value', database: 'value' },
  replay: { verify: 'flag', database: 'value' },
  scenario: {},
  soak: { days: 'value', seed: 'value' },
  redact: { reason: 'value', line: 'value', now: 'value', database: 'value' },
  'release-hold': { now: 'value', database: 'value' },
  pause: { database: 'value' },
  resume: { database: 'value' },
  'demo-seed': { now: 'value', database: 'value' },
};

function fail(key: string, problem: string): never {
  throw new ConfigError('command line', key, problem);
}

function isCommand(word: string): word is CommandName {
  return (COMMANDS as readonly string[]).includes(word);
}

function split(command: CommandName, args: readonly string[]): Parsed {
  const allowed = OPTIONS[command];
  const parsed: Parsed = { positionals: [], values: new Map(), flags: new Set() };
  for (let index = 0; index < args.length; index += 1) {
    const word = args[index] ?? '';
    if (!word.startsWith('--')) {
      parsed.positionals.push(word);
      continue;
    }
    const name = word.slice(2);
    const kind = allowed[name];
    if (kind === undefined) {
      const known = Object.keys(allowed).map((option) => `--${option}`);
      const offered = known.length === 0 ? 'it takes no options' : `its options are: ${known.join(', ')}`;
      fail(word, `is not an option of \`${command}\`; ${offered}`);
    }
    if (parsed.values.has(name) || parsed.flags.has(name)) fail(word, 'is given twice');
    if (kind === 'flag') {
      parsed.flags.add(name);
      continue;
    }
    const value = args[index + 1];
    if (value === undefined || value.startsWith('--')) fail(word, 'needs a value');
    parsed.values.set(name, value);
    index += 1;
  }
  return parsed;
}

function instant(parsed: Parsed): Date | null {
  const text = parsed.values.get('now');
  if (text === undefined) return null;
  const time = Date.parse(text);
  if (Number.isNaN(time) || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(text)) fail('--now', 'must be a time such as 2026-12-10T12:07:00Z');
  return new Date(time);
}

function database(parsed: Parsed): DatabaseChoice {
  const text = parsed.values.get('database');
  if (text === undefined) return { kind: 'environment' };
  if (text === 'local') return { kind: 'local' };
  if (text.startsWith('file:') && text.length > 'file:'.length) return { kind: 'file', path: text.slice('file:'.length) };
  // A remote database is named by the environment only, so its address never sits in a shell history.
  return fail('--database', 'must be `local` or `file:<path>`; the production database is chosen by TURSO_DATABASE_URL');
}

function feeds(parsed: Parsed): FeedsOption {
  const text = parsed.values.get('feeds') ?? 'live';
  if (text === 'live') return { kind: 'live' };
  if (text.startsWith('fixture:') && text.length > 'fixture:'.length) return { kind: 'fixture', directory: text.slice('fixture:'.length) };
  return fail('--feeds', 'must be `live` or `fixture:<dir>`');
}

function positionals(command: CommandName, parsed: Parsed, names: readonly string[]): string[] {
  if (parsed.positionals.length > names.length) fail(parsed.positionals[names.length] ?? '', `is one word too many for \`${command}\``);
  return names.map((name, index) => parsed.positionals[index] ?? fail(`<${name}>`, `is missing: \`${command}\` needs it`));
}

function wholeNumber(parsed: Parsed, option: string, least: number): number | null {
  const text = parsed.values.get(option);
  if (text === undefined) return null;
  const value = Number(text);
  if (!/^\d+$/.test(text) || !Number.isSafeInteger(value) || value < least) fail(`--${option}`, `must be a whole number, ${String(least)} or more`);
  return value;
}

/** Reads the words after `pnpm job`. Throws `ConfigError` naming the word that is wrong. */
export function parseCommand(argv: readonly string[]): Command {
  const [word, ...rest] = argv;
  if (word === undefined || word === '--help' || word === '-h' || word === 'help') return { name: 'help' };
  if (!isCommand(word)) return fail(word, `is not a command; the commands are: ${COMMANDS.join(', ')}`);
  const parsed = split(word, rest);

  switch (word) {
    case 'doctor':
    case 'migrate':
    case 'pause':
    case 'resume':
      positionals(word, parsed, []);
      return { name: word, database: database(parsed) };
    case 'found': {
      positionals(word, parsed, []);
      const dryRun = parsed.flags.has('dry-run');
      const confirm = parsed.flags.has('confirm');
      if (dryRun === confirm) fail(dryRun ? '--confirm' : '--dry-run', 'give exactly one of --dry-run and --confirm');
      return { name: word, confirm, now: instant(parsed), feeds: feeds(parsed), database: database(parsed) };
    }
    case 'tick': {
      positionals(word, parsed, []);
      const model = parsed.values.get('model') ?? 'live';
      if (model !== 'live' && model !== 'fake') fail('--model', 'must be `live` or `fake`');
      return { name: word, now: instant(parsed), feeds: feeds(parsed), model, paused: parsed.flags.has('paused'), database: database(parsed) };
    }
    case 'daily':
      positionals(word, parsed, []);
      return { name: word, now: instant(parsed), backups: parsed.values.get('backups') ?? null, database: database(parsed) };
    case 'replay':
      positionals(word, parsed, []);
      if (!parsed.flags.has('verify')) fail('--verify', 'is missing: the only replay is `replay --verify`');
      return { name: word, database: database(parsed) };
    case 'scenario': {
      const [scenario] = positionals(word, parsed, ['name']);
      if (scenario !== 'thirty-days') fail(scenario ?? '', 'is not a scenario; the scenarios are: thirty-days');
      return { name: word, scenario };
    }
    case 'soak':
      positionals(word, parsed, []);
      return { name: word, days: wholeNumber(parsed, 'days', 1) ?? 365, seed: parsed.values.get('seed') ?? '1' };
    case 'redact': {
      const [eventId = ''] = positionals(word, parsed, ['eventId']);
      const reason = parsed.values.get('reason')?.trim() ?? '';
      if (reason === '') fail('--reason', 'is missing: say why the text is hidden');
      return { name: word, eventId, reason, line: wholeNumber(parsed, 'line', 0), now: instant(parsed), database: database(parsed) };
    }
    case 'release-hold': {
      const [holdId = ''] = positionals(word, parsed, ['id']);
      return { name: word, holdId, now: instant(parsed), database: database(parsed) };
    }
    case 'demo-seed': {
      positionals(word, parsed, []);
      const choice = database(parsed);
      return { name: word, now: instant(parsed), database: choice.kind === 'environment' ? { kind: 'local' } : choice };
    }
  }
}
