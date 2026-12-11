// MODELORA.md 13.2: the Markdown summary of a run, and where it is put.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import type { RunRecord } from '@modelora/contracts';
import { TemporaryFolders, repoPath } from '@modelora/testkit';
import { loadConfig } from '@modelora/utilities';
import { afterAll, describe, expect, it } from 'vitest';

import { dailySummary, failureSummary, tickSummary, writeSummary } from './summary.ts';

const folders = new TemporaryFolders();
afterAll(async () => {
  await folders.removeAll();
});

const record: RunRecord = {
  id: 'tick-2026-12-10T12-1',
  startedAt: '2026-12-10T12:07:00.000Z',
  endedAt: '2026-12-10T12:07:09.000Z',
  hoursSimulated: 2,
  feedItems: { openrouter: 474, hackernews: 12 },
  signalsByKind: { release: 2, arrival: 1 },
  itemsRejected: 3,
  holds: 1,
  eventsWritten: 1234,
  modelUsage: { 'openai/gpt-oss-20b': { requests: 3, tokens: 2104 }, 'openai/gpt-oss-120b': { requests: 1, tokens: 900 } },
  degradations: [{ dependency: 'feeds', target: 'hackernews', reason: 'timeout | slow', count: 2 }],
  exitCode: 2,
  gitCommit: 'abc1234',
};

describe('the summary of a tick', () => {
  it('says what the run did, in a table', () => {
    const summary = tickSummary({ record, hours: ['2026-12-10T13', '2026-12-10T14'], alerts: [{ condition: 'hold_waiting', detail: '1 hold waiting for the owner' }], status: 'live', paused: false });
    expect(summary.split('\n')).toEqual([
      '## Modelora tick: exit 2',
      '',
      '| | |',
      '|---|---|',
      '| Run | tick-2026-12-10T12-1 |',
      '| Village status | live |',
      '| Hours simulated | 2 (2026-12-10T13 to 2026-12-10T14) |',
      '| Events written | 1,234 |',
      '| Feed items | hackernews 12, openrouter 474 |',
      '| Signals | arrival 1, release 2 |',
      '| Items rejected | 3 |',
      '| Holds waiting | 1 |',
      '| Model today | openai/gpt-oss-120b: 1 requests, 900 tokens; openai/gpt-oss-20b: 3 requests, 2,104 tokens |',
      // A bar inside a value would end the cell early.
      '| Degradations | feeds hackernews: timeout \\| slow (2) |',
      '| Needs the owner | 1 hold waiting for the owner |',
      '| Commit | abc1234 |',
      '',
    ]);
  });

  it('says so when nothing happened', () => {
    const quiet: RunRecord = { ...record, hoursSimulated: 0, feedItems: {}, signalsByKind: {}, modelUsage: {}, degradations: [], exitCode: 0, gitCommit: null };
    const summary = tickSummary({ record: quiet, hours: [], alerts: [], status: 'paused', paused: true });
    expect(summary).toContain('## Modelora paused tick: exit 0');
    expect(summary).toContain('| Hours simulated | none |');
    expect(summary).toContain('| Feed items | none |');
    expect(summary).toContain('| Model today | no requests |');
    expect(summary).toContain('| Degradations | none |');
    expect(summary).toContain('| Needs the owner | nothing |');
    expect(summary).toContain('| Commit | unknown |');
    expect(tickSummary({ record: quiet, hours: ['2026-12-10T13'], alerts: [], status: 'live', paused: false })).toContain('| Hours simulated | 1 (2026-12-10T13) |');
  });
});

describe('the summary of a failure', () => {
  it('names what stopped the run, on one line', () => {
    expect(failureSummary({ runId: 'tick-1', command: 'tick', error: 'rules/behavior.json: choice: is missing\nsecond line' }).split('\n')).toEqual([
      '## Modelora tick: exit 1',
      '',
      '| | |',
      '|---|---|',
      '| Run | tick-1 |',
      '| Stopped by | rules/behavior.json: choice: is missing second line |',
      '| Written | nothing for the failing hour |',
      '',
    ]);
  });
});

describe('the summary of the daily run', () => {
  const { budgets } = loadConfig(repoPath('config'));
  const base = { runId: 'daily-1', exitCode: 0 as const, date: '2026-12-09', checkpoint: 'taken at 2026-12-09T23, state 0123456789ab', budgets };

  it('reports the checkpoint, the backup and the budget of the day', () => {
    const summary = dailySummary({
      ...base,
      backup: { founding: { hour: '2026-12-01T10', seed: 's' }, lastClosedDay: '2026-12-09', written: ['days/2026-12-09.jsonl.gz'], dayFiles: 9 },
      usage: [
        { modelId: 'openai/gpt-oss-20b', date: '2026-12-09', requests: budgets.requestsPerModelPerDay / 2, tokens: 0, fallbacks: 1 },
        { modelId: 'openai/gpt-oss-120b', date: '2026-12-09', requests: 10, tokens: budgets.tokensPerModelPerDay, fallbacks: 0 },
      ],
    });
    expect(summary).toContain('## Modelora daily: exit 0');
    expect(summary).toContain('| Day | 2026-12-09 |');
    expect(summary).toContain('| Checkpoint | taken at 2026-12-09T23, state 0123456789ab |');
    expect(summary).toContain('| Backup | 9 day files; written now: days/2026-12-09.jsonl.gz |');
    expect(summary).toContain('### Model budget on 2026-12-09');
    const rows = summary.split('\n').filter((line) => line.startsWith('| openai/'));
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatch(/^\| openai\/gpt-oss-120b \| 10 of [\d,]+ \(\d+%\) \| [\d,]+ of [\d,]+ \(100%\) \| 0 \|$/);
    expect(rows[1]).toMatch(/^\| openai\/gpt-oss-20b \| [\d,]+ of [\d,]+ \(50%\) \| 0 of [\d,]+ \(0%\) \| 1 \|$/);
  });

  it('says when there is nothing to back up, nothing asked for, or nothing used', () => {
    expect(dailySummary({ ...base, backup: null, usage: [] })).toContain('| Backup | not asked for (no --backups folder) |');
    expect(dailySummary({ ...base, backup: null, usage: [] })).toContain('No requests were made.');
    expect(dailySummary({ ...base, backup: { founding: null, lastClosedDay: null, written: [], dayFiles: 0 }, usage: [] })).toContain('| Backup | nothing to back up: the village is not founded |');
    expect(dailySummary({ ...base, backup: { founding: { hour: '2026-12-01T10', seed: 's' }, lastClosedDay: '2026-12-09', written: [], dayFiles: 9 }, usage: [] })).toContain('| Backup | 9 day files; written now: none, all up to date |');
    expect(dailySummary({ ...base, budgets: { ...budgets, requestsPerModelPerDay: 0 }, backup: null, usage: [{ modelId: 'm', date: '2026-12-09', requests: 0, tokens: 0, fallbacks: 0 }] })).toContain('| m | 0 of 0 (0%) |');
  });
});

describe('where a summary goes', () => {
  it('is added to the step summary of GitHub when there is one', () => {
    const folder = folders.create('summary-');
    const stepSummaryPath = join(folder, 'step.md');
    const place = { stepSummaryPath, fallbackPath: join(folder, 'local', 'last-run.md') };
    expect(writeSummary('first', place)).toBe(stepSummaryPath);
    writeSummary('second', place);
    expect(readFileSync(stepSummaryPath, 'utf8')).toBe('first\nsecond\n');
  });

  it('otherwise replaces the local file of the last run, creating its folder', () => {
    const folder = folders.create('summary-');
    const fallbackPath = join(folder, 'local', 'last-run.md');
    for (const stepSummaryPath of [undefined, '']) {
      expect(writeSummary('first', { stepSummaryPath, fallbackPath })).toBe(fallbackPath);
      writeSummary('second', { stepSummaryPath, fallbackPath });
      expect(readFileSync(fallbackPath, 'utf8')).toBe('second\n');
    }
  });
});
