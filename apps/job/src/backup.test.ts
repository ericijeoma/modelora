// MODELORA.md 14.1 `daily`, 14.2, S10.1: the log goes into a folder of compressed day files, and
// such a folder, restored into an empty log, replays to the same village.
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { gunzipSync, gzipSync } from 'node:zlib';

import type { NewEvent } from '@modelora/contracts';
import { TemporaryFolders, cannedReply, repoPath, sampleActionEvent, sampleCatalog, sampleHash, shippedRules } from '@modelora/testkit';
import { ConfigError, InvariantError, ManualClock, eachInOrder, loadConfig } from '@modelora/utilities';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { exportBackups, restoreBackups } from './backup.ts';
import { composeFake } from './composition.ts';
import type { FakeAccess, TownSystem } from './composition.ts';
import { hourlyRun } from './run.ts';

const HOUR_MS = 3_600_000;
const SLOW = 120_000;
const config = loadConfig(repoPath('config'));
const folders = new TemporaryFolders();
afterAll(async () => {
  await folders.removeAll();
});

function emptyVillage(start: string): { system: TownSystem<FakeAccess>; clock: ManualClock } {
  const clock = new ManualClock(start);
  const system = composeFake({ clock, config, rules: shippedRules(), feeds: { catalogSourceId: 'openrouter', headlineSourceId: 'hackernews', catalog: () => sampleCatalog(12), headlines: () => [], storyCounts: {} }, reply: cannedReply() });
  return { system, clock };
}

/**
 * A village founded at 20:07 on 10 December that has lived the given number of hourly runs. Events
 * given as `before` are in the log before the founding, as a run before it leaves them.
 */
async function village(runs: number, before: readonly NewEvent[] = []): Promise<{ system: TownSystem<FakeAccess>; clock: ManualClock }> {
  const { system, clock } = emptyVillage('2026-12-10T20:07:00.000Z');
  if (before.length > 0) await system.eventLog.appendOutsideTick([...before]);
  const context = { runId: 'found', now: clock.now() };
  await system.town.found(context, { cast: (await system.news.proposeFoundingCast(context)).cast, seed: 'backup-test' });
  // Run by run, in order: each lives on from the village the run before it left.
  await eachInOrder(
    Array.from({ length: runs }, (_unused, index) => index),
    async (index) => {
      await hourlyRun(system, { runId: `run-${String(index)}`, now: clock.now() });
      clock.advance(HOUR_MS);
    },
  );
  return { system, clock };
}

async function refusal(work: () => Promise<unknown>): Promise<Error> {
  try {
    await work();
  } catch (error) {
    if (!(error instanceof Error)) throw error;
    return error;
  }
  throw new Error('expected a refusal');
}

const linesOf = (path: string): Record<string, unknown>[] =>
  gunzipSync(readFileSync(path))
    .toString('utf8')
    .split('\n')
    .filter((line) => line !== '')
    .map((line) => JSON.parse(line) as Record<string, unknown>);

describe('exporting the log', () => {
  it('writes nothing for a village that is not founded', async () => {
    const directory = join(folders.create('backup-'), 'backups');
    const { system } = emptyVillage('2026-12-10T20:07:00.000Z');
    expect(await exportBackups(system.eventLog, { now: new Date('2026-12-11T03:23:00Z'), directory })).toEqual({ founding: null, lastClosedDay: null, written: [], dayFiles: 0 });
    expect(existsSync(directory)).toBe(false);
  });

  it('writes only the founding while no day has ended', async () => {
    const directory = folders.create('backup-');
    const founded = await village(0);
    expect(await exportBackups(founded.system.eventLog, { now: new Date('2026-12-11T03:23:00Z'), directory })).toMatchObject({ lastClosedDay: null, written: ['genesis.json.gz'], dayFiles: 0 });

    // Two runs later the village has lived 20:00 to 23:00, but the real day is not over.
    const sameDay = await village(2);
    expect(await exportBackups(sameDay.system.eventLog, { now: new Date('2026-12-10T21:30:00Z'), directory: folders.create('backup-') })).toMatchObject({ lastClosedDay: null, dayFiles: 0 });
  }, SLOW);
});

describe('a village of thirty hours', () => {
  const directory = folders.create('backup-');
  const now = new Date('2026-12-12T03:23:00Z');
  let original: TownSystem<FakeAccess>;

  beforeAll(async () => {
    // 30 runs from 20:07: the last hour lived is 01:00 on 12 December.
    original = (await village(30)).system;
  }, SLOW);

  it('exports the founding and one file for each day that has ended', async () => {
    const report = await exportBackups(original.eventLog, { now, directory });
    expect(report).toEqual({ founding: { hour: '2026-12-10T20', seed: 'backup-test' }, lastClosedDay: '2026-12-11', written: ['genesis.json.gz', 'days/2026-12-10.jsonl.gz', 'days/2026-12-11.jsonl.gz'], dayFiles: 2 });

    const [heading, ...rest] = linesOf(join(directory, 'days', '2026-12-11.jsonl.gz'));
    expect(heading).toMatchObject({ kind: 'day', format: 'modelora-log-backup', version: 1, date: '2026-12-11', founding: { hour: '2026-12-10T20' } });
    expect(rest.filter((line) => line.kind === 'tick')).toHaveLength(24);
    expect(rest.filter((line) => line.kind === 'event')).toHaveLength(heading?.events as number);
    expect(rest.at(-1)).toMatchObject({ kind: 'checkpoint', checkpoint: { hourId: '2026-12-11T23' } });
    // The first day began at 20:00.
    expect(linesOf(join(directory, 'days', '2026-12-10.jsonl.gz')).filter((line) => line.kind === 'tick')).toHaveLength(4);
  });

  it('writes nothing when nothing changed', async () => {
    expect((await exportBackups(original.eventLog, { now, directory })).written).toEqual([]);
  });

  it('writes again a day that is missing from the folder', async () => {
    rmSync(join(directory, 'days', '2026-12-10.jsonl.gz'));
    expect((await exportBackups(original.eventLog, { now, directory })).written).toEqual(['days/2026-12-10.jsonl.gz']);
  });

  it('writes again a day whose log grew by a redaction', async () => {
    const [scene] = await original.eventLog.readByType('scene.narrated', '2026-12-10T20', '2026-12-10T23');
    expect(scene).toBeDefined();
    await original.broadcast.redact({ runId: 'redact', now }, { eventId: scene?.id ?? '', reason: 'a test' });
    expect((await exportBackups(original.eventLog, { now, directory })).written).toEqual(['days/2026-12-10.jsonl.gz']);
    expect(linesOf(join(directory, 'days', '2026-12-10.jsonl.gz')).filter((line) => (line.event as { type?: string } | undefined)?.type === 'moderation.redacted')).toHaveLength(1);
  });

  it('counts a day as ended by what the village has lived, however late the export runs', async () => {
    expect(await exportBackups(original.eventLog, { now: new Date('2026-12-20T03:23:00Z'), directory })).toMatchObject({ lastClosedDay: '2026-12-11', written: [], dayFiles: 2 });
  });

  it('restores into an empty log that replays to the same checkpoints', async () => {
    const { system: restored } = emptyVillage('2026-12-12T03:23:00.000Z');
    const report = await restoreBackups(restored.eventLog, directory);
    expect(report).toMatchObject({ founding: { hour: '2026-12-10T20', seed: 'backup-test' }, days: 2, ticks: 28, checkpoints: 2 });

    const replay = await restored.town.verifyReplay();
    expect(replay.mismatches).toEqual([]);
    expect(replay.checkpoints).toBe(3);
    expect(replay.eventsReplayed).toBe(report.events);
    expect(await restored.eventLog.listCheckpoints()).toEqual((await original.eventLog.listCheckpoints()).filter((checkpoint) => checkpoint.hourId <= '2026-12-11T23'));
    expect(await restored.eventLog.readByType('moderation.redacted', '2026-12-10T20', '2026-12-11T23')).toHaveLength(1);
    expect((await restored.eventLog.latestCompletedTick())?.hourId).toBe('2026-12-11T23');

    // The restored village carries on from where the backup ends.
    const next = await hourlyRun(restored, { runId: 'after-restore', now: new Date('2026-12-11T22:07:00Z') });
    expect(next.town.hours).toEqual(['2026-12-12T00']);
  }, SLOW);

  it('restores only into a log that holds no village', async () => {
    const error = await refusal(() => restoreBackups(original.eventLog, directory));
    expect(error).toBeInstanceOf(InvariantError);
    expect(error.message).toContain('a backup is restored into an empty database only');
  });
});

describe('a log that begins before the founding day', () => {
  /** What a run before the founding writes: a catalog id it could not place, the evening before. */
  const early = { ...sampleActionEvent(), id: sampleHash(0x5e1), hourId: '2026-12-09T21', at: '2026-12-09T21:00Z', type: 'identity.unclassified', causes: [], payload: { catalogId: 'someone/odd-model', reason: 'no rule of identity.json matched' } } as unknown as NewEvent;

  it('exports and restores those events too, from the day of the first one', async () => {
    const original = (await village(6, [early])).system;
    const directory = folders.create('backup-');
    const report = await exportBackups(original.eventLog, { now: new Date('2026-12-11T03:23:00Z'), directory });
    expect(report.written).toEqual(['genesis.json.gz', 'days/2026-12-09.jsonl.gz', 'days/2026-12-10.jsonl.gz']);
    expect(JSON.parse(gunzipSync(readFileSync(join(directory, 'genesis.json.gz'))).toString('utf8'))).toMatchObject({ firstDay: '2026-12-09' });

    const { system: restored } = emptyVillage('2026-12-11T03:23:00.000Z');
    const restoredReport = await restoreBackups(restored.eventLog, directory);
    expect(restoredReport.days).toBe(2);
    // Every event of the days the backup holds (the 11th is not over yet), the one before the founding first.
    const upTo = async (system: TownSystem<FakeAccess>): Promise<string[]> => (await system.eventLog.readAfter(0, 10_000)).filter((event) => event.hourId <= '2026-12-10T23').map((event) => event.id);
    const restoredIds = await upTo(restored);
    expect(restoredIds).toEqual(await upTo(original));
    expect(restoredIds[0]).toBe(early.id);
    expect((await restored.town.verifyReplay()).mismatches).toEqual([]);
  }, SLOW);

  it('leaves the founding file of a log that begins on the founding day as it always was, with no first day', async () => {
    const directory = folders.create('backup-');
    await exportBackups((await village(0)).system.eventLog, { now: new Date('2026-12-11T03:23:00Z'), directory });
    expect(JSON.parse(gunzipSync(readFileSync(join(directory, 'genesis.json.gz'))).toString('utf8'))).not.toHaveProperty('firstDay');
  }, SLOW);
});

describe('a backup folder that is not whole', () => {
  const directory = folders.create('backup-');
  const fresh = (): TownSystem<FakeAccess> => emptyVillage('2026-12-12T03:23:00.000Z').system;
  const day = (date: string): string => join(directory, 'days', `${date}.jsonl.gz`);
  let untouched: Buffer;

  beforeAll(async () => {
    const { system } = await village(30);
    await exportBackups(system.eventLog, { now: new Date('2026-12-12T03:23:00Z'), directory });
    untouched = readFileSync(day('2026-12-11'));
  }, SLOW);

  const rewrite = (date: string, change: (lines: string[]) => string[]): void => {
    const lines = gunzipSync(untouched).toString('utf8').split('\n').filter((line) => line !== '');
    writeFileSync(day(date), gzipSync(`${change(lines).join('\n')}\n`));
  };

  it('is refused when a file is cut short', async () => {
    rewrite('2026-12-11', (lines) => lines.slice(0, 40));
    const error = await refusal(() => restoreBackups(fresh().eventLog, directory));
    expect(error).toBeInstanceOf(ConfigError);
    expect(error.message).toMatch(/2026-12-11\.jsonl\.gz: events: the heading counts \d+ events but the file holds \d+: the file is cut short$/);
  });

  it('is refused when a line is not of the backup form, naming the line', async () => {
    rewrite('2026-12-11', (lines) => [lines[0] ?? '', '{"kind":"note"}', ...lines.slice(1)]);
    expect((await refusal(() => restoreBackups(fresh().eventLog, directory))).message).toMatch(/2026-12-11\.jsonl\.gz: line 2: does not have the form of a log backup/);
    rewrite('2026-12-11', (lines) => [lines[0] ?? '', 'not json', ...lines.slice(1)]);
    expect((await refusal(() => restoreBackups(fresh().eventLog, directory))).message).toMatch(/2026-12-11\.jsonl\.gz: line 2: is not JSON$/);
  });

  it('is refused when a file does not start with the heading of its day, or holds two days', async () => {
    rewrite('2026-12-11', (lines) => lines.slice(1));
    expect((await refusal(() => restoreBackups(fresh().eventLog, directory))).message).toMatch(/2026-12-11\.jsonl\.gz: line 1: is not the heading of a day$/);
    rewrite('2026-12-11', (lines) => [...lines, lines[0] ?? '']);
    expect((await refusal(() => restoreBackups(fresh().eventLog, directory))).message).toMatch(/2026-12-11\.jsonl\.gz: file: holds more than one day$/);
  });

  it('is refused when a file belongs to another village', async () => {
    rewrite('2026-12-11', (lines) => [(lines[0] ?? '').replace('"seed":"backup-test"', '"seed":"another"'), ...lines.slice(1)]);
    expect((await refusal(() => restoreBackups(fresh().eventLog, directory))).message).toMatch(/2026-12-11\.jsonl\.gz: founding: belongs to another village than genesis\.json\.gz$/);
  });

  it('is refused when a day is missing', async () => {
    writeFileSync(day('2026-12-11'), untouched);
    rmSync(day('2026-12-10'));
    expect((await refusal(() => restoreBackups(fresh().eventLog, directory))).message).toMatch(/2026-12-11\.jsonl\.gz: date: is 2026-12-11, but the next day to restore is 2026-12-10: a day is missing from the backup$/);
  });

  it('is refused when the founding is missing or unreadable', async () => {
    writeFileSync(join(directory, 'genesis.json.gz'), 'not gzip');
    expect((await refusal(() => restoreBackups(fresh().eventLog, directory))).message).toMatch(/genesis\.json\.gz: file: is not a gzip file that can be read$/);
    rmSync(join(directory, 'genesis.json.gz'));
    expect((await refusal(() => restoreBackups(fresh().eventLog, directory))).message).toMatch(/genesis\.json\.gz: file: is missing: this folder is not a log backup$/);
  });
});
