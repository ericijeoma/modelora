// S3.1, S3.2: the event log contract, on the fake and on a local database file.
import { ContractError, ManualClock } from '@modelora/utilities';
import { TemporaryFolders, eventLogContract, fileDatabase, memoryDatabase, sampleActionEvent } from '@modelora/testkit';
import { afterAll, describe, expect, it, vi } from 'vitest';

import { textColumn } from '../db/index.ts';
import type { Database } from '../db/index.ts';

import { FakeEventLog } from './fake.ts';
import { SqlEventLog } from './index.ts';

const START = '2026-12-22T14:07:00.000Z';
const folders = new TemporaryFolders();
const opened: Database[] = [];

afterAll(async () => {
  for (const database of opened) database.close();
  await folders.removeAll();
});

eventLogContract('fake', () => {
  const clock = new ManualClock(START);
  return Promise.resolve({ log: new FakeEventLog(clock), clock });
});

eventLogContract('local database file', async () => {
  const { database, tablePrefix } = await fileDatabase(folders);
  opened.push(database);
  const clock = new ManualClock(START);
  return { log: new SqlEventLog(database, clock, { tablePrefix }), clock };
});

describe('SqlEventLog on stored data that is malformed', () => {
  it('refuses a stored event whose payload no longer matches its contract', async () => {
    const { database, tablePrefix } = await memoryDatabase();
    opened.push(database);
    const log = new SqlEventLog(database, new ManualClock(START), { tablePrefix });
    const event = sampleActionEvent();
    await database.execute({
      sql: `INSERT INTO ${tablePrefix}events (id, hour_id, at, type, schema_version, rules_version, causes, payload) VALUES (?, ?, ?, ?, 1, ?, '[]', ?)`,
      args: [event.id, event.hourId, event.at, event.type, event.rulesVersion, '{"citizenId": 7}'],
    });
    await expect(log.readAfter(0, 10)).rejects.toThrow(ContractError);
    await expect(log.getEvent(event.id)).rejects.toThrow('a stored event does not match its contract');
  });

  it('refuses stored JSON that does not parse, and a founding with only one of its two flags', async () => {
    const { database, tablePrefix } = await memoryDatabase();
    opened.push(database);
    const log = new SqlEventLog(database, new ManualClock(START), { tablePrefix });
    await database.execute({
      sql: `INSERT INTO ${tablePrefix}runs (id, started_at, ended_at, exit_code, body) VALUES ('r', ?, ?, 0, '{not json')`,
      args: [START, START],
    });
    await expect(log.recentRuns(5)).rejects.toThrow('column body is not valid JSON');
    await database.execute(`INSERT INTO ${tablePrefix}kv (key, value, updated_at) VALUES ('founding.hour', '2026-12-22T14', '${START}')`);
    await expect(log.getFounding()).rejects.toThrow(ContractError);
  });

  it('works without a prefix on a migrated database', async () => {
    const { migrate, openDatabase } = await import('../db/index.ts');
    const { repoPath } = await import('@modelora/testkit');
    const database = openDatabase({ url: 'file::memory:' });
    opened.push(database);
    await migrate(database, repoPath('migrations'), new Date(START));
    const log = new SqlEventLog(database, new ManualClock(START));
    expect(await log.writeTick({ hourId: '2026-12-22T14', seed: 's', events: [sampleActionEvent()] })).toEqual({ written: true, eventCount: 1 });
    expect(await log.readAfter(0, 10)).toHaveLength(1);
  });
});

describe('SqlEventLog reads that do not grow with the log (D-069)', () => {
  /** The query plan of every statement the work ran, one line per step. */
  async function plansOf(work: (log: SqlEventLog) => Promise<unknown>): Promise<{ plan: string; prefix: string }> {
    const { database, tablePrefix } = await memoryDatabase();
    opened.push(database);
    const execute = vi.spyOn(database, 'execute');
    await work(new SqlEventLog(database, new ManualClock(START), { tablePrefix }));
    const statements = execute.mock.calls.map(([statement]) => (typeof statement === 'string' ? { sql: statement, args: [] } : statement));
    execute.mockRestore();
    const plans = await Promise.all(
      statements.map(async (statement) => {
        const explained = await database.execute({ sql: `EXPLAIN QUERY PLAN ${statement.sql}`, args: statement.args });
        return explained.rows.map((row) => textColumn(row, 'detail')).join('\n');
      }),
    );
    return { plan: plans.join('\n'), prefix: tablePrefix };
  }

  it('reads the latest completed tick from the end of an index, with no sort', async () => {
    const { plan, prefix } = await plansOf((log) => log.latestCompletedTick());
    expect(plan).toContain(`USING INDEX ${prefix}ticks_by_completed`);
    expect(plan).not.toContain('TEMP B-TREE');
  });

  it('reads the newest runs from the end of an index, with no sort', async () => {
    const { plan, prefix } = await plansOf((log) => log.recentRuns(5));
    expect(plan).toContain(`USING INDEX ${prefix}runs_by_start_id`);
    expect(plan).not.toContain('TEMP B-TREE');
  });

  it('counts rows without scanning the events, the ticks or the runs', async () => {
    const { plan, prefix } = await plansOf((log) => log.counts('2026-12'));
    expect(plan).not.toMatch(new RegExp(`SCAN ${prefix}(events|ticks|runs)\\b`));
    expect(plan).not.toContain(`${prefix}events `);
    expect(plan).toContain(`SEARCH ${prefix}kv USING INDEX`);
    expect(plan).toContain(`SEARCH ${prefix}ticks USING COVERING INDEX ${prefix}ticks_by_start`);
    expect(plan).toContain(`SEARCH ${prefix}runs USING COVERING INDEX ${prefix}runs_by_start_id`);
  });
});
