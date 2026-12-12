/**
 * When a run that wrote its ticks must still call for the owner (MODELORA.md 12.2). The village
 * carries on either way; exit code 2 makes the workflow fail so that the owner is told.
 */
import type { Degradation, Dependency } from '@modelora/contracts';
import { compareText } from '@modelora/utilities';

export const ALERT_CONDITIONS = ['dependency_degraded', 'model_retired', 'hold_waiting', 'budget_exhausted_early'] as const;
type AlertCondition = (typeof ALERT_CONDITIONS)[number];
export type Alert = { condition: AlertCondition; detail: string };

/** A dependency degraded in this many runs in a row is an alert. */
const DEGRADED_RUNS_IN_A_ROW = 3;

export type AlertInput = {
  /** The real time of the run. */
  now: Date;
  /** What degraded in this run. */
  degradations: readonly Degradation[];
  /** The degradations of the runs before this one, newest first. */
  earlierRuns: readonly { degradations: readonly Pick<Degradation, 'dependency'>[] }[];
  /** Holds that wait for the owner. */
  holdsOpen: number;
  /** `config/budgets.json`: a budget that runs out before this UTC hour was too small for the day. */
  exhaustedBeforeHourAlerts: number;
};

/** The alert conditions of 12.2 that hold for a run, in the order of `ALERT_CONDITIONS`. */
export function alertsOf(input: AlertInput): Alert[] {
  const alerts: Alert[] = [];
  const before = input.earlierRuns.slice(0, DEGRADED_RUNS_IN_A_ROW - 1);
  const degraded = [...new Set(input.degradations.map((degradation) => degradation.dependency))].sort(compareText);
  const persistent = degraded.filter(
    (dependency: Dependency) => before.length === DEGRADED_RUNS_IN_A_ROW - 1 && before.every((run) => run.degradations.some((degradation) => degradation.dependency === dependency)),
  );
  for (const dependency of persistent) alerts.push({ condition: 'dependency_degraded', detail: `${dependency} has been degraded for ${String(DEGRADED_RUNS_IN_A_ROW)} runs in a row` });

  const ofModel = input.degradations.filter((degradation) => degradation.dependency === 'model');
  const retired = [...new Set(ofModel.filter((degradation) => degradation.reason === 'retired').map((degradation) => degradation.target))].sort(compareText);
  for (const modelId of retired) alerts.push({ condition: 'model_retired', detail: `${modelId} was marked retired` });

  if (input.holdsOpen > 0) alerts.push({ condition: 'hold_waiting', detail: `${String(input.holdsOpen)} hold${input.holdsOpen === 1 ? '' : 's'} waiting for the owner` });

  const exhausted = [...new Set(ofModel.filter((degradation) => degradation.reason.startsWith('budget:')).map((degradation) => degradation.target))].sort(compareText);
  if (exhausted.length > 0 && input.now.getUTCHours() < input.exhaustedBeforeHourAlerts) {
    alerts.push({ condition: 'budget_exhausted_early', detail: `the budget of ${exhausted.join(', ')} ran out before ${String(input.exhaustedBeforeHourAlerts)}:00 UTC` });
  }
  return alerts;
}

/** 12.3: 0 when all ticks are written and nothing needs the owner, 2 when something does. */
export function exitCodeOf(alerts: readonly Alert[]): 0 | 2 {
  return alerts.length === 0 ? 0 : 2;
}
