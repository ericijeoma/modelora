// S7.26: the nine tiles of the status page and when each turns red.
import type { Health } from '@modelora/contracts/published';
import { describe, expect, it } from 'vitest';

import { TILE_IDS, durationText, tilesOf, type TileId } from './tiles.ts';

const NOW = Date.parse('2026-12-22T14:30:00Z');

function health(change: (health: Health) => void = () => undefined): Health {
  const fine: Health = {
    publishedAt: '2026-12-22T14:05:00.000Z',
    heartbeat: { lastSuccessfulTickAt: '2026-12-22T14:05:00.000Z', latestSimulatedHour: '2026-12-22T15', leadHours: 1 },
    runs: [{ startedAt: '2026-12-22T14:04:00.000Z', exitCode: 0, durationMs: 41_230, hoursSimulated: 1 }],
    feeds: [{ sourceId: 'openrouter', lastSuccessAt: '2026-12-22T14:04:10.000Z', itemsLast24h: 12 }],
    models: [{ modelId: 'narrator-1', requestsToday: 90, requestBudget: 100, tokensToday: 9000, tokenBudget: 10_000, retired: false, fallbacksToday: 2 }],
    intake: { signalsLast24h: [{ kind: 'birth', count: 2 }, { kind: 'update', count: 5 }], acceptedLast24h: 7, rejectedLast24h: 3, unmappedKeywords: [], unclassifiedIds: [] },
    holds: [],
    village: { population: 58, houses: 6, mood: 'calm', openStorylines: 4, eventsLast24h: 900, eventsLast3h: 120 },
    storage: { eventRows: 48_000, rowsWrittenThisMonth: 800_000, monthlyAllowance: 1_000_000 },
    degradations: [],
    versions: { schemaVersion: 1, rulesVersion: 'abc123', gitCommit: 'def456' },
  };
  change(fine);
  return fine;
}

const redTiles = (report: Health, nowMs = NOW): TileId[] => tilesOf(report, nowMs).filter((tile) => tile.red).map((tile) => tile.id);

describe('status tiles (S7.26, 13.3)', () => {
  it('shows the nine tiles, in order, none red when all is well', () => {
    const tiles = tilesOf(health(), NOW);
    expect(tiles.map((tile) => tile.id)).toEqual(['heartbeat', 'runs', 'feeds', 'model', 'intake', 'holds', 'village', 'storage', 'versions']);
    expect(tiles.map((tile) => tile.id)).toEqual([...TILE_IDS]);
    expect(tiles.filter((tile) => tile.red)).toEqual([]);
    expect(tiles.every((tile) => tile.lines.length > 0 && tile.title.length > 0)).toBe(true);
  });

  it.each<[string, TileId, (report: Health) => void, boolean]>([
    ['lead below zero', 'heartbeat', (report) => { report.heartbeat.leadHours = -1; }, true],
    ['lead of exactly zero', 'heartbeat', (report) => { report.heartbeat.leadHours = 0; }, false],
    ['a run that exited 1', 'runs', (report) => { report.runs.push({ startedAt: '2026-12-22T13:04:00.000Z', exitCode: 1, durationMs: 900, hoursSimulated: 0 }); }, true],
    ['a run that exited 2', 'runs', (report) => { report.runs.push({ startedAt: '2026-12-22T13:04:00.000Z', exitCode: 2, durationMs: 900, hoursSimulated: 0 }); }, false],
    ['a feed silent for more than 6 hours', 'feeds', (report) => { report.feeds.push({ sourceId: 'hackernews', lastSuccessAt: '2026-12-22T08:29:59.000Z', itemsLast24h: 0 }); }, true],
    ['a feed silent for exactly 6 hours', 'feeds', (report) => { report.feeds.push({ sourceId: 'hackernews', lastSuccessAt: '2026-12-22T08:30:00.000Z', itemsLast24h: 0 }); }, false],
    ['a feed that never succeeded', 'feeds', (report) => { report.feeds.push({ sourceId: 'hackernews', lastSuccessAt: null, itemsLast24h: 0 }); }, true],
    ['request budget above 90 percent', 'model', (report) => { const [model] = report.models; if (model !== undefined) model.requestsToday = 91; }, true],
    ['request budget at exactly 90 percent', 'model', () => undefined, false],
    ['token budget above 90 percent', 'model', (report) => { const [model] = report.models; if (model !== undefined) model.tokensToday = 9001; }, true],
    ['a retired model', 'model', (report) => { const [model] = report.models; if (model !== undefined) model.retired = true; }, true],
    ['rejection above 30 percent', 'intake', (report) => { report.intake.rejectedLast24h = 4; }, true],
    ['rejection at exactly 30 percent', 'intake', () => undefined, false],
    ['nothing offered at all', 'intake', (report) => { report.intake.acceptedLast24h = 0; report.intake.rejectedLast24h = 0; }, false],
    ['an open hold', 'holds', (report) => { report.holds.push({ id: 'hold-1', reason: 'a quarantined signal', openedAt: '2026-12-22T10:00:00.000Z' }); }, true],
    ['no events in 3 hours', 'village', (report) => { report.village.eventsLast3h = 0; }, true],
    ['one event in 3 hours', 'village', (report) => { report.village.eventsLast3h = 1; }, false],
    ['storage above 80 percent', 'storage', (report) => { report.storage.rowsWrittenThisMonth = 800_001; }, true],
    ['storage at exactly 80 percent', 'storage', () => undefined, false],
    ['no allowance known', 'storage', (report) => { report.storage.monthlyAllowance = 0; }, false],
  ])('%s: the %s tile', (_name, id, change, red) => {
    expect(redTiles(health(change)).includes(id)).toBe(red);
    // Nothing else turns red with it.
    expect(redTiles(health(change)).filter((found) => found !== id)).toEqual([]);
  });

  it('never turns the versions tile red', () => {
    expect(redTiles(health((report) => { report.versions = { schemaVersion: 9, rulesVersion: null, gitCommit: null }; }))).toEqual([]);
  });

  it('says what each tile knows', () => {
    const lines = Object.fromEntries(tilesOf(health((report) => {
      report.holds.push({ id: 'hold-1', reason: 'a quarantined signal', openedAt: '2026-12-22T10:00:00.000Z' });
      report.intake.unmappedKeywords = ['telepathy'];
      report.intake.unclassifiedIds = ['acme/mystery-1'];
    }), NOW).map((tile) => [tile.id, tile.lines]));
    expect(lines.heartbeat).toEqual(['Last successful tick: 25 min ago', 'Latest simulated hour: 2026-12-22T15', 'Lead: 1 h']);
    expect(lines.runs).toEqual(['2026-12-22 14:04 · exit 0 · 41.2 s · 1 h']);
    expect(lines.feeds).toEqual(['openrouter: last success 25 min ago · 12 items in 24 h']);
    expect(lines.model).toEqual(['narrator-1: 90 of 100 requests · 9000 of 10000 tokens · 2 fallbacks']);
    expect(lines.intake).toEqual(['Signals in 24 h: birth 2, update 5', 'Rejected: 3 of 10 (30 %)', 'Unmapped feature keywords: telepathy', 'Unclassified ids: acme/mystery-1']);
    expect(lines.holds).toEqual(['hold-1: a quarantined signal (since 2026-12-22 10:00)']);
    expect(lines.village).toEqual(['Population: 58', 'Houses: 6', 'Town mood: calm', 'Open storylines: 4', 'Events in 24 h: 900 (120 in the last 3 h)']);
    expect(lines.storage).toEqual(['Rows in the log: 48000', 'Written this month: 800000 of 1000000 (80 %)']);
    expect(lines.versions).toEqual(['Schema: 1', 'Rules: abc123', 'Commit: def456']);
  });

  it('says so when there is nothing to list', () => {
    const lines = Object.fromEntries(tilesOf(health((report) => {
      report.heartbeat = { lastSuccessfulTickAt: null, latestSimulatedHour: null, leadHours: 0 };
      report.runs = [];
      report.feeds = [];
      report.models = [];
      report.intake = { signalsLast24h: [], acceptedLast24h: 0, rejectedLast24h: 0, unmappedKeywords: [], unclassifiedIds: [] };
      report.village.mood = null;
      report.versions = { schemaVersion: 1, rulesVersion: null, gitCommit: null };
    }), NOW).map((tile) => [tile.id, tile.lines]));
    expect(lines.heartbeat).toEqual(['Last successful tick: never', 'Latest simulated hour: none', 'Lead: 0 h']);
    expect(lines.runs).toEqual(['No runs yet']);
    expect(lines.feeds).toEqual(['No sources']);
    expect(lines.model).toEqual(['No models']);
    expect(lines.intake?.[0]).toBe('No signals in 24 h');
    expect(lines.intake?.[2]).toBe('Unmapped feature keywords: none');
    expect(lines.intake?.[3]).toBe('Unclassified ids: none');
    expect(lines.holds).toEqual(['No open holds']);
    expect(lines.village?.[2]).toBe('Town mood: none');
    expect(lines.versions).toEqual(['Schema: 1', 'Rules: unknown', 'Commit: unknown']);
  });

  it('marks a retired model in words', () => {
    const [, , , model] = tilesOf(health((report) => { const [first] = report.models; if (first !== undefined) first.retired = true; }), NOW);
    expect(model?.lines[0]?.endsWith(' · RETIRED')).toBe(true);
  });

  it('says how long ago in hours and minutes', () => {
    expect(durationText(0)).toBe('under a minute');
    expect(durationText(59_999)).toBe('under a minute');
    expect(durationText(60_000)).toBe('1 min');
    expect(durationText(59 * 60_000)).toBe('59 min');
    expect(durationText(60 * 60_000)).toBe('1 h 00 min');
    expect(durationText(185 * 60_000)).toBe('3 h 05 min');
    expect(durationText(-5000)).toBe('under a minute');
  });
});
