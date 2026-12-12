/**
 * The status page (MODELORA.md 13.3): the nine tiles and when each turns red. Pure: the page
 * only renders what this returns.
 */
import type { Health } from '@modelora/contracts/published';

export const TILE_IDS = ['heartbeat', 'runs', 'feeds', 'model', 'intake', 'holds', 'village', 'storage', 'versions'] as const;
export type TileId = (typeof TILE_IDS)[number];

export type Tile = { id: TileId; title: string; red: boolean; lines: string[] };

const FEED_SILENCE_MS = 6 * 3_600_000;
const BUDGET_RED_SHARE = 0.9;
const REJECTION_RED_SHARE = 0.3;
const STORAGE_RED_SHARE = 0.8;

const share = (part: number, whole: number): number => (whole <= 0 ? 0 : part / whole);
const percent = (value: number): string => `${String(Math.round(value * 100))} %`;

/** `3 h 05 min`, `12 min`, or `under a minute`. */
export function durationText(ms: number): string {
  const minutes = Math.floor(Math.max(0, ms) / 60_000);
  if (minutes < 1) return 'under a minute';
  if (minutes < 60) return `${String(minutes)} min`;
  return `${String(Math.floor(minutes / 60))} h ${String(minutes % 60).padStart(2, '0')} min`;
}

const since = (iso: string | null, nowMs: number): string => (iso === null ? 'never' : `${durationText(nowMs - Date.parse(iso))} ago`);

/** The nine tiles for a health report, as seen at an instant of server time. */
export function tilesOf(health: Health, nowMs: number): Tile[] {
  const { heartbeat, runs, feeds, models, intake, holds, village, storage, versions } = health;
  const offered = intake.acceptedLast24h + intake.rejectedLast24h;
  const rejection = share(intake.rejectedLast24h, offered);
  const modelLines = models.map((model) => {
    const retired = model.retired ? ' · RETIRED' : '';
    return `${model.modelId}: ${String(model.requestsToday)} of ${String(model.requestBudget)} requests · ${String(model.tokensToday)} of ${String(model.tokenBudget)} tokens · ${String(model.fallbacksToday)} fallbacks${retired}`;
  });
  const signalCounts = intake.signalsLast24h.map((signal) => `${signal.kind} ${String(signal.count)}`).join(', ');
  const used = share(storage.rowsWrittenThisMonth, storage.monthlyAllowance);

  return [
    {
      id: 'heartbeat',
      title: 'Heartbeat',
      red: heartbeat.leadHours < 0,
      lines: [`Last successful tick: ${since(heartbeat.lastSuccessfulTickAt, nowMs)}`, `Latest simulated hour: ${heartbeat.latestSimulatedHour ?? 'none'}`, `Lead: ${String(heartbeat.leadHours)} h`],
    },
    {
      id: 'runs',
      title: 'Runs',
      red: runs.some((run) => run.exitCode === 1),
      lines: runs.length === 0 ? ['No runs yet'] : runs.map((run) => `${run.startedAt.slice(0, 16).replace('T', ' ')} · exit ${String(run.exitCode)} · ${String(Math.round(run.durationMs / 100) / 10)} s · ${String(run.hoursSimulated)} h`),
    },
    {
      id: 'feeds',
      title: 'Feeds',
      red: feeds.some((feed) => feed.lastSuccessAt === null || nowMs - Date.parse(feed.lastSuccessAt) > FEED_SILENCE_MS),
      lines: feeds.length === 0 ? ['No sources'] : feeds.map((feed) => `${feed.sourceId}: last success ${since(feed.lastSuccessAt, nowMs)} · ${String(feed.itemsLast24h)} items in 24 h`),
    },
    {
      id: 'model',
      title: 'Model',
      red: models.some((model) => model.retired || share(model.requestsToday, model.requestBudget) > BUDGET_RED_SHARE || share(model.tokensToday, model.tokenBudget) > BUDGET_RED_SHARE),
      lines: models.length === 0 ? ['No models'] : modelLines,
    },
    {
      id: 'intake',
      title: 'Intake',
      red: rejection > REJECTION_RED_SHARE,
      lines: [
        intake.signalsLast24h.length === 0 ? 'No signals in 24 h' : `Signals in 24 h: ${signalCounts}`,
        `Rejected: ${String(intake.rejectedLast24h)} of ${String(offered)} (${percent(rejection)})`,
        `Unmapped feature keywords: ${intake.unmappedKeywords.length === 0 ? 'none' : intake.unmappedKeywords.join(', ')}`,
        `Unclassified ids: ${intake.unclassifiedIds.length === 0 ? 'none' : intake.unclassifiedIds.join(', ')}`,
      ],
    },
    {
      id: 'holds',
      title: 'Holds',
      red: holds.length > 0,
      lines: holds.length === 0 ? ['No open holds'] : holds.map((hold) => `${hold.id}: ${hold.reason} (since ${hold.openedAt.slice(0, 16).replace('T', ' ')})`),
    },
    {
      id: 'village',
      title: 'Village',
      red: village.eventsLast3h === 0,
      lines: [`Population: ${String(village.population)}`, `Houses: ${String(village.houses)}`, `Town mood: ${village.mood ?? 'none'}`, `Open storylines: ${String(village.openStorylines)}`, `Events in 24 h: ${String(village.eventsLast24h)} (${String(village.eventsLast3h)} in the last 3 h)`],
    },
    {
      id: 'storage',
      title: 'Storage',
      red: used > STORAGE_RED_SHARE,
      lines: [`Rows in the log: ${String(storage.eventRows)}`, `Written this month: ${String(storage.rowsWrittenThisMonth)} of ${String(storage.monthlyAllowance)} (${percent(used)})`],
    },
    {
      id: 'versions',
      title: 'Versions',
      red: false,
      lines: [`Schema: ${String(versions.schemaVersion)}`, `Rules: ${versions.rulesVersion ?? 'unknown'}`, `Commit: ${versions.gitCommit ?? 'unknown'}`],
    },
  ];
}
