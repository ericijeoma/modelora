/**
 * What each command of the job does (MODELORA.md 14.1). Every command returns the exit code of
 * 12.3; a bug or a configuration error is thrown and becomes exit code 1 in `index.ts`.
 */
import { rmSync } from 'node:fs';
import { join, resolve } from 'node:path';

import { EMOTIONS, TOWN_MOODS, VERBS, addDays, hourOfDate, hoursBetween } from '@modelora/contracts';
import type { Config, RunContext, RunRecord } from '@modelora/contracts';
import { createSimulatingEngine } from '@modelora/engines';
import { soak, soakFailures } from '@modelora/managers';
import { ConfigError, InvariantError, ManualClock, dateIdOf, foldInOrder, hourIdOf, loadConfig, loadRules, startOfHour } from '@modelora/utilities';
import type { Clock, Logger, Secrets } from '@modelora/utilities';

import { exportBackups } from './backup.ts';
import type { Command, DatabaseChoice, FeedsOption } from './cli.ts';
import { HELP } from './cli.ts';
import { HeldRules, cannedReply, composeStored, fileRules, migrateStore, neededSchemaVersion, openStore, storeVersions } from './composition.ts';
import type { Database, FeedsChoice, ModelChoice, StoreTarget, TownSystem } from './composition.ts';
import { hourlyRun, runIdOf } from './run.ts';
import { DEMO_SEED, demoFeeds, templateNarrator } from './scenario/demo.ts';
import { checkThirtyDays, loadThirtyDays, runThirtyDays, scriptedWorld } from './scenario/thirty-days.ts';
import { dailySummary, tickSummary, writeSummary } from './summary.ts';

const HOUR_MS = 3_600_000;
const DEFAULT_MODEL_URL = 'https://api.groq.com/openai/v1';
/** `demo-seed` runs the job this many times, an hour apart (14.1). */
const DEMO_RUNS = 72;
const HEALTHCHECK_TIMEOUT_MS = 10_000;

/** What a command works with. Everything from outside the process comes through here. */
export type JobWorld = {
  /** The repository: `config/`, `rules/`, `migrations/`, `scenarios/` and `.data/` are found under it. */
  root: string;
  environment: Readonly<Record<string, string | undefined>>;
  secrets: Secrets;
  clock: Clock;
  /** When this process started, by the clock. */
  startedAt: Date;
  runId: string;
  logger: Logger;
  /** Writes one line for a person to read. */
  print: (line: string) => void;
};

type Attempt<T> = { ok: true; value: T } | { ok: false; error: unknown };

/** Runs the work and hands back what it threw, for the few places that must carry on after a failure. */
async function attempt<T>(work: () => Promise<T> | T): Promise<Attempt<T>> {
  const [result] = await Promise.allSettled([Promise.resolve().then(work)]);
  return result.status === 'fulfilled' ? { ok: true, value: result.value } : { ok: false, error: result.reason };
}

function asError(thrown: unknown): Error {
  return thrown instanceof Error ? thrown : new InvariantError('something that is not an error was thrown', { thrown: String(thrown) });
}

// ---- The database ----------------------------------------------------------------------------

function targetOf(choice: DatabaseChoice, world: JobWorld): StoreTarget {
  if (choice.kind === 'file') return { url: `file:${resolve(choice.path)}` };
  if (choice.kind === 'environment' && world.secrets.has('TURSO_DATABASE_URL')) {
    const url = world.secrets.require('TURSO_DATABASE_URL');
    return url.startsWith('file:') ? { url } : { url, authToken: world.secrets.require('TURSO_AUTH_TOKEN') };
  }
  return { url: `file:${join(world.root, '.data', 'modelora.db')}` };
}

/** Which database a choice means, by name only: the address of the production database is a secret. */
function nameOf(choice: DatabaseChoice, world: JobWorld): string {
  if (choice.kind === 'file') return 'the local file given by --database';
  return choice.kind === 'environment' && world.secrets.has('TURSO_DATABASE_URL') ? 'the database of TURSO_DATABASE_URL' : 'the local file .data/modelora.db';
}

async function withStore<T>(choice: DatabaseChoice, world: JobWorld, work: (database: Database) => Promise<T>): Promise<T> {
  const database = openStore(targetOf(choice, world));
  try {
    return await work(database);
  } finally {
    database.close();
  }
}

/** Stops a command that would run on a schema this code does not know (12.1). */
async function requireCurrentSchema(database: Database, world: JobWorld): Promise<void> {
  const { applied, expected } = await storeVersions(database, join(world.root, 'migrations'));
  if (applied !== expected) throw new ConfigError('database', 'schema version', `is ${String(applied)} but this code needs ${String(expected)}: run \`pnpm job migrate\``);
}

// ---- The Town System a command works with -----------------------------------------------------

type Outside = { feeds: FeedsOption; model: 'live' | 'fake' | 'usage-only' };

/** The real clock, or one stopped at the time given with `--now`. */
function clockAt(now: Date | null, world: JobWorld): { clock: Clock; now: Date } {
  return now === null ? { clock: world.clock, now: world.startedAt } : { clock: new ManualClock(now), now };
}

/**
 * The run's id and its time. A run told what time it is (`--now`) is named for that hour and for
 * when it really started, so that two runs of the same hour (an hour run again by hand, a drill)
 * never share an id: found by the Stage 8 rehearsal, where the second could not record itself.
 */
function contextOf(command: { name: string; now: Date | null }, world: JobWorld): RunContext {
  return command.now === null ? { runId: world.runId, now: world.startedAt } : { runId: `${runIdOf(command.now, command.name)}-at-${String(world.startedAt.getTime())}`, now: command.now };
}

function modelChoice(model: Outside['model'], world: JobWorld, reply = cannedReply()): ModelChoice {
  const given = world.environment.LLM_BASE_URL?.trim() ?? '';
  const live = (): ModelChoice => ({ kind: 'live', apiKey: world.secrets.require('LLM_API_KEY'), baseUrl: given === '' ? DEFAULT_MODEL_URL : given });
  if (model === 'live') return live();
  // A command that only reads what was used needs no key; with one, it reads the stored counts.
  if (model === 'usage-only' && world.secrets.has('LLM_API_KEY')) return live();
  return { kind: 'fake', reply };
}

/**
 * Wires the Town System on the database. Fixture feeds play the script of a scenario folder,
 * with its first hour at Founding Hour, or at `now` while the village is not founded.
 */
async function systemOn(database: Database, outside: Outside, world: JobWorld, clock: Clock, now: Date): Promise<TownSystem> {
  const config: Config = loadConfig(join(world.root, 'config'));
  const base = { database, clock, logger: world.logger, config, rules: fileRules(join(world.root, 'rules')) };
  if (outside.feeds.kind === 'live') return composeStored({ ...base, feeds: { kind: 'live' }, model: modelChoice(outside.model, world) });

  const fixtures = loadThirtyDays(resolve(outside.feeds.directory));
  const probe = composeStored({ ...base, feeds: { kind: 'live' }, model: { kind: 'fake', reply: cannedReply() } });
  const founding = await probe.eventLog.getFounding();
  const scripted = scriptedWorld(fixtures, founding === null ? now : startOfHour(founding.hour));
  const feeds: FeedsChoice = { kind: 'scripted', script: scripted.feeds };
  return composeStored({ ...base, feeds, model: modelChoice(outside.model, world, scripted.reply) });
}

async function withSystem<T>(
  command: { database: DatabaseChoice; now: Date | null },
  outside: Outside,
  world: JobWorld,
  work: (system: TownSystem, now: Date) => Promise<T>,
): Promise<T> {
  return withStore(command.database, world, async (database) => {
    await requireCurrentSchema(database, world);
    const { clock, now } = clockAt(command.now, world);
    return work(await systemOn(database, outside, world, clock, now), now);
  });
}

function summaryPlace(world: JobWorld): { stepSummaryPath: string | undefined; fallbackPath: string } {
  return { stepSummaryPath: world.environment.GITHUB_STEP_SUMMARY, fallbackPath: join(world.root, '.data', 'last-run.md') };
}

function gitCommitOf(world: JobWorld): string | null {
  const commit = world.environment.GITHUB_SHA?.trim() ?? '';
  return /^[0-9a-f]{7,40}$/.test(commit) ? commit : null;
}

// ---- doctor ----------------------------------------------------------------------------------

/** `pnpm job doctor`: names, and pass or fail. Never a value, and never the text of an error. */
async function doctor(command: Extract<Command, { name: 'doctor' }>, world: JobWorld): Promise<number> {
  const { secrets } = world;
  let failed = 0;
  const check = async (name: string, work: () => Promise<void> | void): Promise<boolean> => {
    const result = await attempt(work);
    if (result.ok) {
      world.print(`PASS  ${name}`);
      return true;
    }
    failed += 1;
    // Where the problem is, by name. The message of an error may quote what it read, so it is not shown.
    let where = 'unknown error';
    if (result.error instanceof ConfigError) where = `${result.error.file}: ${result.error.key}`;
    else if (result.error instanceof Error) where = result.error.name;
    world.print(`FAIL  ${name} (${where})`);
    return false;
  };

  await check('environment: LLM_API_KEY', () => {
    secrets.require('LLM_API_KEY');
  });
  await check('environment: TURSO_DATABASE_URL and TURSO_AUTH_TOKEN', () => {
    if (command.database.kind !== 'environment' || !secrets.has('TURSO_DATABASE_URL')) return;
    if (!secrets.require('TURSO_DATABASE_URL').startsWith('file:')) secrets.require('TURSO_AUTH_TOKEN');
  });
  await check('configuration: config/', () => {
    loadConfig(join(world.root, 'config'));
  });
  await check('rules data: rules/', () => {
    loadRules(join(world.root, 'rules'));
  });

  const store: { versions: { applied: number; expected: number } | null } = { versions: null };
  const reached = await check(`database: ${nameOf(command.database, world)} can be reached`, async () => {
    store.versions = await withStore(command.database, world, (database) => storeVersions(database, join(world.root, 'migrations')));
  });
  await check('database: schema version', () => {
    const found = store.versions;
    if (!reached || found === null) throw new ConfigError('database', 'schema version', 'cannot be read');
    if (found.applied !== found.expected) throw new ConfigError('database', 'schema version', 'is behind: run `pnpm job migrate`');
  });

  const checks = failed === 1 ? 'check' : 'checks';
  world.print(failed === 0 ? 'doctor: everything passes' : `doctor: ${String(failed)} ${checks} failed`);
  return failed === 0 ? 0 : 1;
}

// ---- migrate, pause, resume ---------------------------------------------------------------------

async function migrateCommand(command: Extract<Command, { name: 'migrate' }>, world: JobWorld): Promise<number> {
  const report = await withStore(command.database, world, (database) => migrateStore(database, join(world.root, 'migrations'), world.clock.now()));
  world.print(`migrate: ${nameOf(command.database, world)}`);
  world.print(`applied: ${report.applied.length > 0 ? report.applied.join(', ') : 'nothing pending'}`);
  world.print(`schema version: ${String(report.schemaVersion)}`);
  return 0;
}

async function setPaused(command: Extract<Command, { name: 'pause' | 'resume' }>, world: JobWorld): Promise<number> {
  const paused = command.name === 'pause';
  await withSystem({ ...command, now: null }, { feeds: { kind: 'live' }, model: 'fake' }, world, (system) => system.eventLog.setPaused(paused));
  world.print(paused ? 'pause: the village is paused; ticks simulate nothing until `pnpm job resume`' : 'resume: the village is no longer paused');
  return 0;
}

// ---- found -----------------------------------------------------------------------------------

async function found(command: Extract<Command, { name: 'found' }>, world: JobWorld): Promise<number> {
  return withSystem(command, { feeds: command.feeds, model: 'fake' }, world, async (system, now) => {
    const context = contextOf(command, world);
    const already = await system.eventLog.getFounding();
    if (already !== null && command.confirm) throw new InvariantError('the village is already founded, and founding cannot be done twice', { foundingHour: already.hour });

    const proposal = await system.news.proposeFoundingCast(context);
    world.print(`found: ${String(proposal.cast.length)} founders, from ${String(proposal.linesConsidered)} lines weighed, in ${nameOf(command.database, world)}`);
    proposal.cast.forEach((portrait, index) => {
      world.print(`${String(index + 1).padStart(3)}. ${portrait.displayName} of ${portrait.houseName} (${portrait.id}; ${String(proposal.stories[index] ?? 0)} stories)`);
    });
    if (!command.confirm) {
      world.print(already === null ? 'found: dry run, nothing was founded. `pnpm job found --confirm` founds the village, once and for ever.' : `found: dry run. The village was founded at ${already.hour}.`);
      return 0;
    }
    if (proposal.cast.length === 0) throw new InvariantError('the founding cast is empty: a village cannot be founded with nobody in it', {});
    const founding = await system.town.found(context, { cast: proposal.cast, seed: `founding-${hourIdOf(now)}` });
    world.print(`found: the village is founded. Founding Hour is ${founding.hour}.`);
    world.logger.info('village.founded', { foundingHour: founding.hour, founders: proposal.cast.length });
    return 0;
  });
}

// ---- tick ------------------------------------------------------------------------------------

function failedRun(context: RunContext, endedAt: Date, gitCommit: string | null): RunRecord {
  return {
    id: context.runId,
    startedAt: context.now.toISOString(),
    endedAt: new Date(Math.max(endedAt.getTime(), context.now.getTime())).toISOString(),
    hoursSimulated: 0,
    feedItems: {},
    signalsByKind: {},
    itemsRejected: 0,
    holds: 0,
    eventsWritten: 0,
    modelUsage: {},
    degradations: [],
    exitCode: 1,
    gitCommit,
  };
}

/** The dead-man switch (13.4): a ping after a run that wrote its ticks. A failed ping is only logged; the switch itself notices silence. */
async function pingHealthcheck(world: JobWorld): Promise<void> {
  const url = world.secrets.optional('HEALTHCHECK_URL');
  if (url === null) return;
  const ping = await attempt(async () => {
    const response = await fetch(url, { method: 'GET', signal: AbortSignal.timeout(HEALTHCHECK_TIMEOUT_MS) });
    if (!response.ok) throw new InvariantError('the healthcheck service refused the ping', { status: response.status });
  });
  if (ping.ok) world.logger.info('healthcheck.pinged');
  else world.logger.warn('healthcheck.failed', { error: ping.error });
}

async function tick(command: Extract<Command, { name: 'tick' }>, world: JobWorld): Promise<number> {
  const context = contextOf(command, world);
  const gitCommit = gitCommitOf(world);
  // A paused run asks no model, and tick.yml gives it no model key (15.4): it must not need one.
  const model = command.paused ? 'usage-only' : command.model;
  const exitCode = await withSystem(command, { feeds: command.feeds, model }, world, async (system) => {
    const started = Date.now();
    const run = await attempt(() => hourlyRun(system, context, { paused: command.paused, gitCommit }));
    if (!run.ok) {
      // The run page must show the failure (13.3). If even that cannot be written, the first error is still the one reported.
      const recorded = await attempt(() => system.eventLog.recordRun(failedRun(context, system.clock.now(), gitCommit)));
      if (!recorded.ok) world.logger.error('run.record_failed', { error: recorded.error });
      throw asError(run.error);
    }
    const outcome = run.value;
    const paused = outcome.broadcast.status === 'paused';
    writeSummary(tickSummary({ record: outcome.record, hours: outcome.town.hours, alerts: outcome.alerts, status: outcome.broadcast.status, paused }), summaryPlace(world));
    world.logger.info('run.completed', {
      command: 'tick',
      exitCode: outcome.exitCode,
      status: outcome.broadcast.status,
      hours: outcome.town.hours,
      eventsWritten: outcome.record.eventsWritten,
      degradations: outcome.record.degradations,
      alerts: outcome.alerts.map((alert) => alert.condition),
      durationMs: Date.now() - started,
    });
    for (const alert of outcome.alerts) world.print(`tick: needs the owner: ${alert.detail}`);
    world.print(`tick: ${outcome.broadcast.status}; ${String(outcome.town.hours.length)} hour(s) simulated, ${String(outcome.record.eventsWritten)} events written; exit ${String(outcome.exitCode)}`);
    return outcome.exitCode;
  });
  await pingHealthcheck(world);
  return exitCode;
}

// ---- daily -----------------------------------------------------------------------------------

async function daily(command: Extract<Command, { name: 'daily' }>, world: JobWorld): Promise<number> {
  return withSystem(command, { feeds: { kind: 'live' }, model: 'usage-only' }, world, async (system, now) => {
    const context = contextOf(command, world);
    // The report is about the town day that ended before this one.
    const date = addDays(dateIdOf(now), -1);
    const lastHour = hourOfDate(date, 23);
    const founding = await system.eventLog.getFounding();

    let checkpoint: string;
    let exitCode: 0 | 2 = 0;
    if (founding === null) checkpoint = 'none: the village is not founded';
    else if (hoursBetween(founding.hour, lastHour) < 0) checkpoint = 'none: the village was founded after this day';
    else {
      const taken = await system.eventLog.loadCheckpoint(lastHour);
      if (taken?.hourId === lastHour) checkpoint = `taken at ${lastHour}, state ${taken.stateHash.slice(0, 12)}`;
      else if ((await system.eventLog.getTick(lastHour))?.status === 'completed') {
        throw new InvariantError('the last hour of the day was lived, but its checkpoint is missing', { hourId: lastHour });
      } else if (await system.eventLog.isPaused()) checkpoint = 'none: the village is paused';
      else {
        checkpoint = `missing: the village did not live ${lastHour}`;
        exitCode = 2;
      }
    }

    const backup = command.backups === null ? null : await exportBackups(system.eventLog, { now, directory: resolve(command.backups) });
    const usage = await system.model.usage(date);
    writeSummary(dailySummary({ runId: context.runId, exitCode, date, checkpoint, backup, usage, budgets: system.config.budgets }), summaryPlace(world));

    world.print(`daily: ${date}`);
    world.print(`checkpoint: ${checkpoint}`);
    if (backup !== null) {
      const done = backup.founding === null ? 'nothing to back up' : `${String(backup.dayFiles)} day files, ${String(backup.written.length)} written now`;
      world.print(`backup: ${done}`);
    }
    for (const row of usage) world.print(`budget: ${row.modelId}: ${String(row.requests)} of ${String(system.config.budgets.requestsPerModelPerDay)} requests, ${String(row.tokens)} of ${String(system.config.budgets.tokensPerModelPerDay)} tokens`);
    world.logger.info('run.completed', { command: 'daily', exitCode, date, checkpoint, backupsWritten: backup?.written ?? [] });
    return exitCode;
  });
}

// ---- replay, redact, release-hold ---------------------------------------------------------------

async function replay(command: Extract<Command, { name: 'replay' }>, world: JobWorld): Promise<number> {
  return withSystem({ ...command, now: null }, { feeds: { kind: 'live' }, model: 'fake' }, world, async (system) => {
    const report = await system.town.verifyReplay();
    if (report.stateHash === null) {
      world.print('replay: the village is not founded; there is nothing to verify');
      return 0;
    }
    world.print(`replay: ${String(report.eventsReplayed)} events replayed, ${String(report.checkpoints)} checkpoints compared, state ${report.stateHash.slice(0, 12)}`);
    for (const hourId of report.mismatches) world.print(`FAIL  the checkpoint of ${hourId} does not match the state rebuilt from the log`);
    world.print(report.mismatches.length === 0 ? 'replay: every checkpoint matches' : `replay: ${String(report.mismatches.length)} checkpoint(s) do NOT match`);
    return report.mismatches.length === 0 ? 0 : 1;
  });
}

async function redactCommand(command: Extract<Command, { name: 'redact' }>, world: JobWorld): Promise<number> {
  return withSystem(command, { feeds: { kind: 'live' }, model: 'fake' }, world, async (system) => {
    const result = await system.broadcast.redact(contextOf(command, world), { eventId: command.eventId, reason: command.reason, ...(command.line === null ? {} : { lineIndex: command.line }) });
    world.print(`redact: hidden; hour ${result.hourId} is republished as rev ${String(result.rev)}`);
    world.logger.info('moderation.redacted', { eventId: command.eventId, hourId: result.hourId, rev: result.rev });
    return 0;
  });
}

async function releaseHold(command: Extract<Command, { name: 'release-hold' }>, world: JobWorld): Promise<number> {
  return withSystem(command, { feeds: { kind: 'live' }, model: 'fake' }, world, async (system) => {
    const hold = await system.news.releaseHold(contextOf(command, world), command.holdId);
    world.print(`release-hold: released ${hold.id} (${hold.reason}); ${String(hold.signals.length)} signal(s) will reach the village`);
    world.logger.info('hold.released', { holdId: hold.id });
    return 0;
  });
}

// ---- demo-seed ---------------------------------------------------------------------------------

/**
 * `pnpm job demo-seed`: a village to look at, in a local file. It is built anew each time: the
 * first three days of the thirty-day script, timed so that the last hour is the present one.
 */
async function demoSeed(command: Extract<Command, { name: 'demo-seed' }>, world: JobWorld): Promise<number> {
  if (command.database.kind === 'environment') throw new ConfigError('command line', '--database', 'demo-seed works on a local file only');
  const target = targetOf(command.database, world);
  const path = target.url.slice('file:'.length);
  for (const suffix of ['', '-wal', '-shm', '-journal']) rmSync(`${path}${suffix}`, { force: true });

  const started = Date.now();
  const end = command.now ?? world.startedAt;
  const clock = new ManualClock(new Date(startOfHour(hourIdOf(end)).getTime() - (DEMO_RUNS - 1) * HOUR_MS + 7 * 60_000));
  return withStore(command.database, world, async (database) => {
    await migrateStore(database, join(world.root, 'migrations'), clock.now());
    const system = composeStored({
      database,
      clock,
      logger: world.logger,
      config: loadConfig(join(world.root, 'config')),
      rules: new HeldRules(loadRules(join(world.root, 'rules'))),
      feeds: { kind: 'scripted', script: demoFeeds(world.root) },
      model: { kind: 'fake', reply: templateNarrator },
    });
    const context = { runId: 'demo-seed-founding', now: clock.now() };
    const { cast } = await system.news.proposeFoundingCast(context);
    const founding = await system.town.found(context, { cast, seed: DEMO_SEED });
    // Run by run, in order: each run lives on from the village the run before it left.
    const events = await foldInOrder(Array.from({ length: DEMO_RUNS }, (_unused, index) => index), 0, async (written, index) => {
      const outcome = await hourlyRun(system, { runId: `demo-seed-${String(index).padStart(2, '0')}`, now: clock.now() });
      clock.advance(HOUR_MS);
      return written + outcome.record.eventsWritten;
    });
    const hours = await system.published.countHours();
    if (hours < DEMO_RUNS) throw new InvariantError('demo-seed published fewer hours than it ran', { hours, runs: DEMO_RUNS });
    world.print(`demo-seed: a village founded at ${founding.hour} in ${nameOf(command.database, world)}`);
    world.print(`demo-seed: ${String(hours)} published hours, ${String(events)} events, in ${((Date.now() - started) / 1000).toFixed(1)} s`);
    return 0;
  });
}

// ---- scenario, soak ----------------------------------------------------------------------------

/** `pnpm job scenario thirty-days` (11.4): exits 0 when every assertion holds. */
async function scenario(world: JobWorld): Promise<number> {
  const started = Date.now();
  const fixtures = loadThirtyDays(join(world.root, 'scenarios', 'thirty-days'));
  const run = await runThirtyDays({ fixtures, config: loadConfig(join(world.root, 'config')), rules: loadRules(join(world.root, 'rules')) });
  const verdict = await checkThirtyDays(run);
  for (const line of verdict.digest) world.print(line);
  world.print('');
  for (const check of verdict.checks) world.print(`${check.passed ? 'PASS' : 'FAIL'}  ${check.name} (${check.detail})`);
  const failed = verdict.checks.filter((check) => !check.passed).length;
  world.print('');
  const outcome = failed === 0 ? 'every assertion holds' : `${String(failed)} of ${String(verdict.checks.length)} assertions FAILED`;
  world.print(`scenario thirty-days: ${String(run.hours.length)} hours lived in ${((Date.now() - started) / 1000).toFixed(1)} s; ${outcome}`);
  return failed === 0 ? 0 : 1;
}

/** `pnpm job soak --days 365 --seed 1` (11.5): a year on rules alone; exits 0 when every band holds. */
function soakCommand(command: Extract<Command, { name: 'soak' }>, world: JobWorld): number {
  const { print } = world;
  const started = Date.now();
  const report = soak({ simulating: createSimulatingEngine(), rules: loadRules(join(world.root, 'rules')) }, { days: command.days, seed: command.seed });
  const share = (count: number): string => `${((count / Math.max(1, report.hours)) * 100).toFixed(1)}%`;
  print(`soak: ${String(report.days)} days, seed "${report.seed}", ${String(report.events)} events, state ${report.stateHash.slice(0, 12)}`);
  const moodShares = TOWN_MOODS.map((mood) => `${mood} ${share(report.moodHours[mood])}`).join(', ');
  print(`town mood: ${moodShares}`);
  print(`relationships: ${String(report.pairs.extreme)} of ${String(report.pairs.total)} pairs at an affinity of 90 or more (${(report.pairs.share * 100).toFixed(1)}%) in the worst month`);
  const streak = report.longestStreak;
  const longest = streak === null ? 'none' : `${streak.verb} at ${streak.placeId}/${streak.spotId} for ${String(streak.hours)} waking hours`;
  print(`longest repeated action: ${longest}`);
  print(`busiest day: ${String(report.maxEventsPerDay)} events; fewest verbs in a week: ${String(Math.min(...report.verbsPerWeek))}`);
  const verbCounts = VERBS.map((verb) => `${verb} ${String(report.verbs[verb])}`).join(', ');
  print(`verbs: ${verbCounts}`);
  const peaks = EMOTIONS.map((emotion) => `${emotion} ${(report.peakShare[emotion] * 100).toFixed(0)}%`).join(', ');
  print(`most at once feeling strongly: ${peaks}`);
  print(`verbs used per week: ${report.verbsPerWeek.join(' ')}`);
  print(`population in town: ${String(report.population.least)} to ${String(report.population.most)}, ${String(report.population.atEnd)} at the end; ${String(report.population.arrivals)} arrivals, ${String(report.population.deaths)} deaths`);
  const failures = soakFailures(report);
  for (const failure of failures) print(`FAIL  ${failure}`);
  const bands = failures.length === 0 ? 'every band holds' : `${String(failures.length)} assertion(s) FAILED`;
  print(`soak: ${((Date.now() - started) / 1000).toFixed(1)} s; ${bands}`);
  return failures.length === 0 ? 0 : 1;
}

/** Runs one command and gives its exit code (12.3). */
export async function runCommand(command: Command, world: JobWorld): Promise<number> {
  switch (command.name) {
    case 'help':
      world.print(HELP.trimEnd());
      return 0;
    case 'version': {
      // What a run would record as its commit (13.2), and the schema it would refuse to run without.
      const schema = neededSchemaVersion(join(world.root, 'migrations'));
      world.print(`modelora job: commit ${gitCommitOf(world) ?? 'not recorded (GITHUB_SHA is not set)'}, schema version ${String(schema)}`);
      return 0;
    }
    case 'doctor':
      return doctor(command, world);
    case 'migrate':
      return migrateCommand(command, world);
    case 'found':
      return found(command, world);
    case 'tick':
      return tick(command, world);
    case 'daily':
      return daily(command, world);
    case 'replay':
      return replay(command, world);
    case 'scenario':
      return scenario(world);
    case 'soak':
      return soakCommand(command, world);
    case 'redact':
      return redactCommand(command, world);
    case 'release-hold':
      return releaseHold(command, world);
    case 'pause':
    case 'resume':
      return setPaused(command, world);
    case 'demo-seed':
      return demoSeed(command, world);
  }
}
