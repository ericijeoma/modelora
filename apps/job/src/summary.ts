/**
 * The Markdown summary of a run (MODELORA.md 13.2): what the owner reads on the run page of the
 * workflow. On GitHub it goes to the file named by `GITHUB_STEP_SUMMARY`; anywhere else to a file
 * under `.data/`.
 */
import { appendFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

import type { BudgetsConfig, DateId, ModelUsageRow, RunRecord } from '@modelora/contracts';

import type { Alert } from './alerts.ts';
import type { BackupReport } from './backup.ts';

const number = (value: number): string => value.toLocaleString('en-US');

/** A cell of a Markdown table: one line, and no bar that would end the cell early. */
function cell(text: string): string {
  return text.replace(/\s+/g, ' ').replaceAll('|', String.raw`\|`).trim();
}

function table(rows: readonly (readonly [string, string])[]): string[] {
  return ['| | |', '|---|---|', ...rows.map(([name, value]) => `| ${cell(name)} | ${cell(value)} |`)];
}

function counts(record: Readonly<Record<string, number>>): string {
  const entries = Object.entries(record).sort(([a], [b]) => (a < b ? -1 : 1));
  return entries.length === 0 ? 'none' : entries.map(([name, count]) => `${name} ${number(count)}`).join(', ');
}

export type TickSummary = { record: RunRecord; hours: readonly string[]; alerts: readonly Alert[]; status: string; paused: boolean };

/** The hours a run lived: none, one, or the first to the last. */
function hoursLived(hours: readonly string[]): string {
  if (hours.length === 0) return 'none';
  if (hours.length === 1) return `1 (${hours[0] ?? ''})`;
  return `${String(hours.length)} (${hours[0] ?? ''} to ${hours.at(-1) ?? ''})`;
}

export function tickSummary(input: TickSummary): string {
  const { record, hours } = input;
  const lived = hoursLived(hours);
  const usage = Object.entries(record.modelUsage).sort(([a], [b]) => (a < b ? -1 : 1));
  return [
    `## Modelora ${input.paused ? 'paused tick' : 'tick'}: exit ${String(record.exitCode)}`,
    '',
    ...table([
      ['Run', record.id],
      ['Village status', input.status],
      ['Hours simulated', lived],
      ['Events written', number(record.eventsWritten)],
      ['Feed items', counts(record.feedItems)],
      ['Signals', counts(record.signalsByKind)],
      ['Items rejected', number(record.itemsRejected)],
      ['Holds waiting', number(record.holds)],
      ['Model today', usage.length === 0 ? 'no requests' : usage.map(([modelId, used]) => `${modelId}: ${number(used.requests)} requests, ${number(used.tokens)} tokens`).join('; ')],
      ['Degradations', record.degradations.length === 0 ? 'none' : record.degradations.map((degradation) => `${degradation.dependency} ${degradation.target}: ${degradation.reason} (${number(degradation.count)})`).join('; ')],
      ['Needs the owner', input.alerts.length === 0 ? 'nothing' : input.alerts.map((alert) => alert.detail).join('; ')],
      ['Commit', record.gitCommit ?? 'unknown'],
    ]),
    '',
  ].join('\n');
}

/** The summary of a run that stopped on a bug or a configuration error (12.1). */
export function failureSummary(input: { runId: string; command: string; error: string }): string {
  return [`## Modelora ${input.command}: exit 1`, '', ...table([['Run', input.runId], ['Stopped by', input.error], ['Written', 'nothing for the failing hour']]), ''].join('\n');
}

export type DailySummary = {
  runId: string;
  exitCode: 0 | 2;
  /** The town day the report is about. */
  date: DateId;
  checkpoint: string;
  backup: BackupReport | null;
  usage: readonly ModelUsageRow[];
  budgets: BudgetsConfig;
};

/** What the daily backup did, in one line of the table. */
function backupLine(backup: BackupReport | null): string {
  if (backup === null) return 'not asked for (no --backups folder)';
  if (backup.founding === null) return 'nothing to back up: the village is not founded';
  const written = backup.written.length === 0 ? 'none, all up to date' : backup.written.join(', ');
  return `${String(backup.dayFiles)} day files; written now: ${written}`;
}

export function dailySummary(input: DailySummary): string {
  const { backup, budgets } = input;
  const share = (used: number, budget: number): string => `${number(used)} of ${number(budget)} (${budget === 0 ? '0' : ((used / budget) * 100).toFixed(0)}%)`;
  const usage = [...input.usage].sort((a, b) => (a.modelId < b.modelId ? -1 : 1));
  return [
    `## Modelora daily: exit ${String(input.exitCode)}`,
    '',
    ...table([
      ['Run', input.runId],
      ['Day', input.date],
      ['Checkpoint', input.checkpoint],
      ['Backup', backupLine(backup)],
    ]),
    '',
    `### Model budget on ${input.date}`,
    '',
    ...(usage.length === 0
      ? ['No requests were made.']
      : ['| Model | Requests | Tokens | Fallbacks |', '|---|---|---|---|', ...usage.map((row) => `| ${cell(row.modelId)} | ${share(row.requests, budgets.requestsPerModelPerDay)} | ${share(row.tokens, budgets.tokensPerModelPerDay)} | ${number(row.fallbacks)} |`)]),
    '',
  ].join('\n');
}

/** Where a summary was put. */
export function writeSummary(markdown: string, input: { stepSummaryPath: string | undefined; fallbackPath: string }): string {
  const onGitHub = input.stepSummaryPath !== undefined && input.stepSummaryPath !== '';
  const path = onGitHub ? (input.stepSummaryPath ?? input.fallbackPath) : input.fallbackPath;
  mkdirSync(dirname(path), { recursive: true });
  // GitHub gathers the summaries of every step in one file; the local file holds the last run only.
  if (onGitHub) appendFileSync(path, `${markdown}\n`);
  else writeFileSync(path, `${markdown}\n`);
  return path;
}
