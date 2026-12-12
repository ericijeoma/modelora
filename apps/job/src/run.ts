/**
 * One run of the job (MODELORA.md 4.3, 14.1 `tick`): reflect the world, live the missing hours,
 * broadcast them, record the run, and say whether the owner must look (12.2, 12.3).
 */
import type { BroadcastReport, Degradation, NewsReport, RunContext, RunFacts, RunRecord, TownReport } from '@modelora/contracts';
import { compareText, dateIdOf, hourIdOf } from '@modelora/utilities';

import { alertsOf, exitCodeOf } from './alerts.ts';
import type { Alert } from './alerts.ts';
import type { TownSystem } from './composition.ts';

export type RunOptions = {
  /** `tick --paused`: simulate nothing and publish the status `paused` (14.2). */
  paused?: boolean;
  /** False tells every hour from templates, whatever the budget. */
  useModel?: boolean;
  gitCommit?: string | null;
};

export type RunOutcome = { exitCode: 0 | 2; alerts: Alert[]; news: NewsReport; town: TownReport; broadcast: BroadcastReport; record: RunRecord };

const NO_NEWS: NewsReport = { feedItems: {}, signalsByKind: {}, itemsRejected: 0, holdsOpened: 0, holdsOpen: 0, eventsWritten: 0, degradations: [] };
const NO_HOURS: TownReport = { hours: [], eventsWritten: 0, timeSkipped: false, behind: false, stateHash: null, degradations: [] };

/** Degradations of the same dependency, target and reason, counted together. */
export function mergeDegradations(lists: readonly (readonly Degradation[])[]): Degradation[] {
  const merged = new Map<string, Degradation>();
  for (const degradation of lists.flat()) {
    const key = JSON.stringify([degradation.dependency, degradation.target, degradation.reason]);
    const known = merged.get(key);
    merged.set(key, known === undefined ? { ...degradation } : { ...known, count: known.count + degradation.count });
  }
  return [...merged.values()];
}

/** What only the run knows and the status page shows (13.3). */
async function factsOf(system: TownSystem, context: RunContext, news: NewsReport, degradations: Degradation[], gitCommit: string | null): Promise<RunFacts> {
  const { budgets } = system.config;
  const usage = await system.model.usage(dateIdOf(context.now));
  const retired = new Set(await system.model.retiredModels());
  const modelIds = [...new Set([...usage.map((row) => row.modelId), ...retired])].sort(compareText);
  return {
    feeds: await system.feeds.status(context.now),
    models: modelIds.map((modelId) => {
      const row = usage.find((candidate) => candidate.modelId === modelId);
      return {
        modelId,
        requestsToday: row?.requests ?? 0,
        requestBudget: budgets.requestsPerModelPerDay,
        tokensToday: row?.tokens ?? 0,
        tokenBudget: budgets.tokensPerModelPerDay,
        retired: retired.has(modelId),
        fallbacksToday: row?.fallbacks ?? 0,
      };
    }),
    holds: (await system.interpreting.openHolds()).map((hold) => ({ id: hold.id, reason: hold.reason, openedHour: hold.openedHour })),
    signalsAccepted: Object.values(news.signalsByKind).reduce((sum, count) => sum + count, 0),
    itemsRejected: news.itemsRejected,
    degradations,
    gitCommit,
  };
}

export async function hourlyRun(system: TownSystem, context: RunContext, options: RunOptions = {}): Promise<RunOutcome> {
  const paused = options.paused === true || (await system.eventLog.isPaused());
  const gitCommit = options.gitCommit ?? null;
  const news = paused ? NO_NEWS : await system.news.reflectTheWorld(context);
  const town = paused ? NO_HOURS : await system.town.liveMissingHours(context, { useModel: options.useModel ?? true });
  const degradations = mergeDegradations([news.degradations, town.degradations]);
  const facts = await factsOf(system, context, news, degradations, gitCommit);

  // The ticks are safely written: now decide whether the owner must be told (12.2).
  const earlierRuns = await system.eventLog.recentRuns(2);
  const alerts = alertsOf({ now: context.now, degradations, earlierRuns, holdsOpen: facts.holds.length, exhaustedBeforeHourAlerts: system.config.budgets.exhaustedBeforeHourAlerts });
  const exitCode = exitCodeOf(alerts);
  const broadcast = await system.broadcast.broadcast(context, { hours: town.hours, paused, facts });

  const record: RunRecord = {
    id: context.runId,
    startedAt: context.now.toISOString(),
    endedAt: new Date(Math.max(system.clock.now().getTime(), context.now.getTime())).toISOString(),
    hoursSimulated: town.hours.length,
    feedItems: news.feedItems,
    signalsByKind: news.signalsByKind,
    itemsRejected: news.itemsRejected,
    holds: facts.holds.length,
    eventsWritten: news.eventsWritten + town.eventsWritten,
    modelUsage: Object.fromEntries(facts.models.map((model) => [model.modelId, { requests: model.requestsToday, tokens: model.tokensToday }])),
    degradations,
    exitCode,
    gitCommit,
  };
  await system.eventLog.recordRun(record);
  return { exitCode, alerts, news, town, broadcast, record };
}

/** The hour a run happens in, for a run id that reads well in logs. */
export function runIdOf(now: Date, label = 'tick'): string {
  return `${label}-${hourIdOf(now)}-${String(now.getTime())}`;
}
