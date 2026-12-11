// S5.9 (the thirty-day scenario holds every assertion of 11.4) and S5.10 (the same thirty days
// with the model rate-limited throughout still complete, every scene from a template).
import { cpSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { TemporaryFolders, repoPath, shippedRules } from '@modelora/testkit';
import { ConfigError, loadConfig } from '@modelora/utilities';
import { afterEach, describe, expect, it } from 'vitest';

import { checkThirtyDays, loadThirtyDays, runThirtyDays } from './thirty-days.ts';

const FIXTURES = repoPath('scenarios/thirty-days');
const config = loadConfig(repoPath('config'));
/** The 721 fixture files, read once, and only by a test that needs them. */
let loaded: ReturnType<typeof loadThirtyDays> | undefined;
const thirtyDays = (): ReturnType<typeof loadThirtyDays> => (loaded ??= loadThirtyDays(FIXTURES));

/** A whole month of the job, hour by hour: slow, and worth it. */
const A_MONTH = 600_000;

describe('the fixtures of the thirty days (Appendix A)', () => {
  const folders = new TemporaryFolders();
  afterEach(() => folders.removeAll());

  const errorOf = (work: () => unknown): ConfigError => {
    try {
      work();
    } catch (error) {
      if (!(error instanceof ConfigError)) throw error;
      return error;
    }
    throw new Error('expected a ConfigError');
  };

  it('are 720 hours of feeds and a starting catalog of 35 models of four makers', () => {
    const fixtures = thirtyDays();
    expect(fixtures.hours).toHaveLength(720);
    expect(fixtures.start.days).toBe(30);
    expect(fixtures.start.catalog).toHaveLength(35);
    expect(new Set(fixtures.start.catalog.map((entry) => entry.id.split('/')[0])).size).toBe(4);
    // The eight days with no news (11.4), and day 30, when nothing comes from outside but the election falls.
    const silent = Array.from({ length: 30 }, (_unused, index) => index + 1).filter((day) => fixtures.hours.slice((day - 1) * 24, day * 24).every((hour) => hour.catalog === undefined && (hour.headlines ?? []).length === 0));
    expect(silent).toEqual([2, 3, 7, 14, 21, 23, 27, 28, 30]);
    expect(fixtures.start.roles.quietDays).toEqual([2, 3, 7, 14, 21, 23, 27, 28]);
  });

  it('say which file is missing', () => {
    const error = errorOf(() => loadThirtyDays(join(folders.create('scenario-'), 'nowhere')));
    expect(error.file).toContain('start.json');
    expect(error.message).toContain('cannot be read as JSON');
  });

  it('say which key of which file has the wrong form', () => {
    const copy = folders.create('scenario-');
    cpSync(FIXTURES, copy, { recursive: true });
    const file = join(copy, 'hours', 'day-17-hour-09.json');
    writeFileSync(file, JSON.stringify({ headlines: [{ id: 'h1', minute: 61 }] }));
    const error = errorOf(() => loadThirtyDays(copy));
    expect(error.file).toBe(file);
    expect(error.key).toBe('headlines.0.minute');
    expect(error.message).toContain('does not match the form of a scenario fixture');
  });
});

describe('the thirty days (S5.9)', () => {
  it(
    'hold every assertion of 11.4',
    async () => {
      const run = await runThirtyDays({ fixtures: thirtyDays(), config, rules: shippedRules() });
      const verdict = await checkThirtyDays(run);
      expect(verdict.checks.filter((check) => !check.passed)).toEqual([]);
      expect(verdict.passed).toBe(true);
      expect(verdict.checks).toHaveLength(22);
      // One line of digest for each day lived, the lead hours of day 31 included.
      expect(verdict.digest).toHaveLength(31);
      // The village lived every hour of the month and the two hours of lead (3.5).
      expect(run.hours).toHaveLength(722);
      expect(new Set(run.hours).size).toBe(722);
      // The glitch and the busy model limits never ask for the owner on their own: no run fails outright.
      expect(run.exitCodes).toHaveLength(720);
      expect(run.exitCodes.filter((code) => code !== 0 && code !== 2)).toEqual([]);
      // With the model answering, scenes are in its words.
      const scenes = (await run.system.eventLog.readByType('scene.narrated', run.hours[0] ?? '', run.hours.at(-1) ?? ''));
      expect(scenes.filter((scene) => scene.payload.source === 'model').length).toBeGreaterThan(scenes.length / 2);
    },
    A_MONTH,
  );
});

describe('the thirty days with the model rate-limited throughout (S5.10)', () => {
  it(
    'still complete, with every scene from a template',
    async () => {
      const run = await runThirtyDays({ fixtures: thirtyDays(), config, rules: shippedRules(), modelMode: 'rate-limited' });
      expect(run.hours).toHaveLength(722);
      expect(run.exitCodes).toHaveLength(720);
      // Degraded, never broken: the owner is called (exit 2), and no run fails (exit 1).
      expect(new Set(run.exitCodes)).toEqual(new Set([0, 2]));

      const first = run.hours[0] ?? '';
      const last = run.hours.at(-1) ?? '';
      const scenes = (await run.system.eventLog.readByType('scene.narrated', first, last));
      expect(scenes.length).toBeGreaterThan(720);
      expect(scenes.filter((scene) => scene.payload.source !== 'template')).toEqual([]);
      const episodes = (await run.system.eventLog.readByType('episode.closed', first, last));
      expect(episodes).toHaveLength(30);
      expect(episodes.filter((episode) => episode.payload.source !== 'template')).toEqual([]);

      // What the catalog alone tells still happens; what only headlines tell does not.
      const verdict = await checkThirtyDays(run);
      const passed = (name: string): boolean | undefined => verdict.checks.find((check) => check.name.startsWith(name))?.passed;
      expect(passed('exactly 1 citizen.died')).toBe(true);
      expect(passed('the glitch produces a hold and zero deaths')).toBe(true);
      expect(passed('thirty episode.closed events exist')).toBe(true);
      expect(passed('replaying the full log reproduces the final state hash')).toBe(true);
      expect(passed('the rumor resolves on the arrival day')).toBe(false);
      expect(verdict.passed).toBe(false);
    },
    A_MONTH,
  );
});
