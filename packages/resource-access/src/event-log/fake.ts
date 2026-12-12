/**
 * The fake twin of the event log (MODELORA.md 11.2): the same behaviour, held in memory.
 * The contract suite runs against both this and the real one.
 */
import type {
  Checkpoint,
  EventLogAccess,
  EventType,
  Founding,
  HourId,
  NewEvent,
  RunRecord,
  StoredEvent,
  TickRecord,
} from '@modelora/contracts';
import { compareText, ContractError, InvariantError } from '@modelora/utilities';
import type { Clock } from '@modelora/utilities';

import { validated } from '../db/index.ts';

import {
  CheckpointSchema,
  FoundingSchema,
  MonthSchema,
  RunRecordSchema,
  assertDistinctIds,
  assertSameCheckpoint,
  assertSameSeed,
  checkLimit,
  checkLooseEvents,
  checkTickEvents,
} from './shared.ts';

/** A deep copy, so a caller can never change what is stored by changing what it passed or received. */
function copy<T>(value: T): T {
  return structuredClone(value);
}

function freezeDeep(value: unknown): void {
  if (typeof value !== 'object' || value === null || Object.isFrozen(value)) return;
  Object.freeze(value);
  for (const part of Object.values(value)) freezeDeep(part);
}

/**
 * A deep copy that can never be changed, for what is stored large and read often: events and
 * checkpoints. It is handed out as it is, so a read costs nothing, and a caller who tries to
 * change what it received is stopped by the language instead of by a second copy.
 */
function kept<T>(value: T): T {
  const own = structuredClone(value);
  freezeDeep(own);
  return own;
}

/** Runs plain code as a promise, so that a thrown error rejects the promise, as it does for the real log. */
function attempt<T>(work: () => T): Promise<T> {
  // NOSONAR below: the work runs now, as it does in the real one, and a throw becomes a rejection.
  // An async function would need an await to pass the lint (require-await), and would add none here.
  return new Promise((resolve) => { // NOSONAR
    resolve(work());
  });
}

export class FakeEventLog implements EventLogAccess {
  readonly #clock: Clock;
  readonly #events: StoredEvent[] = [];
  /** The same events by hour, each list in the order stored. */
  readonly #byHour = new Map<HourId, StoredEvent[]>();
  readonly #eventIds = new Set<string>();
  readonly #ticks = new Map<HourId, TickRecord>();
  readonly #checkpoints = new Map<HourId, { checkpoint: Checkpoint; createdAt: string }>();
  readonly #runs = new Map<string, RunRecord>();
  #founding: Founding | null = null;
  #paused = false;

  constructor(clock: Clock) {
    this.#clock = clock;
  }

  getFounding(): Promise<Founding | null> {
    return attempt(() => {
      return copy(this.#founding);
    });
  }

  found(founding: Founding, genesis: Checkpoint): Promise<void> {
    return attempt(() => {
      const checkedFounding = validated('the founding', FoundingSchema, founding);
      const checkedGenesis = validated('the genesis checkpoint', CheckpointSchema, genesis);
      if (this.#founding !== null) throw new InvariantError('the village is already founded', { attemptedHour: checkedFounding.hour });
      if (this.#checkpoints.has(checkedGenesis.hourId)) {
        throw new ContractError('a checkpoint already exists for the genesis hour', { hourId: checkedGenesis.hourId });
      }
      this.#founding = copy(checkedFounding);
      this.#checkpoints.set(checkedGenesis.hourId, { checkpoint: kept(checkedGenesis), createdAt: this.#clock.now().toISOString() });
    });
  }

  isPaused(): Promise<boolean> {
    return attempt(() => {
      return this.#paused;
    });
  }

  setPaused(paused: boolean): Promise<void> {
    return attempt(() => {
      this.#paused = paused;
    });
  }

  latestCompletedTick(): Promise<TickRecord | null> {
    return attempt(() => {
      const completed = [...this.#ticks.values()].filter((tick) => tick.status === 'completed').sort((a, b) => (a.hourId < b.hourId ? 1 : -1));
      return copy(completed[0] ?? null);
    });
  }

  getTick(hourId: HourId): Promise<TickRecord | null> {
    return attempt(() => {
      return copy(this.#ticks.get(hourId) ?? null);
    });
  }

  beginTick(tick: { hourId: HourId; seed: string }): Promise<TickRecord> {
    return attempt(() => {
      const existing = this.#ticks.get(tick.hourId);
      if (existing !== undefined) {
        assertSameSeed(existing, tick.seed);
        return copy(existing);
      }
      const record: TickRecord = {
        hourId: tick.hourId,
        status: 'started',
        seed: tick.seed,
        eventCount: 0,
        startedAt: this.#clock.now().toISOString(),
        completedAt: null,
      };
      this.#ticks.set(record.hourId, record);
      return copy(record);
    });
  }

  writeTick(tick: { hourId: HourId; seed: string; events: NewEvent[] }): Promise<{ written: boolean; eventCount: number }> {
    return attempt(() => {
      const events = checkTickEvents(tick.hourId, tick.events);
      assertDistinctIds(events);
      const existing = this.#ticks.get(tick.hourId);
      if (existing !== undefined) assertSameSeed(existing, tick.seed);
      if (existing?.status === 'completed') return { written: false, eventCount: existing.eventCount };
      // Like the real log, a tick is stored whole or not at all.
      const clash = events.find((event) => this.#eventIds.has(event.id));
      if (clash !== undefined) throw new ContractError('an event with this id is already stored', { eventId: clash.id });
      const now = this.#clock.now().toISOString();
      this.#ticks.set(tick.hourId, {
        hourId: tick.hourId,
        status: 'completed',
        seed: tick.seed,
        eventCount: events.length,
        startedAt: existing?.startedAt ?? now,
        completedAt: now,
      });
      for (const event of events) this.#store(event);
      return { written: true, eventCount: events.length };
    });
  }

  appendOutsideTick(events: NewEvent[]): Promise<{ appended: number }> {
    return attempt(() => {
      const checked = checkLooseEvents(events);
      assertDistinctIds(checked);
      let appended = 0;
      for (const event of checked) {
        if (this.#eventIds.has(event.id)) continue;
        this.#store(event);
        appended += 1;
      }
      return { appended };
    });
  }

  readByHourRange(from: HourId, to: HourId): Promise<StoredEvent[]> {
    return attempt(() => {
      return this.#between(from, to);
    });
  }

  readAfter(seq: number, limit: number): Promise<StoredEvent[]> {
    return attempt(() => {
      // Events are stored in order of `seq`, which starts at 1: the ones after `seq` start at that index.
      const count = checkLimit(limit);
      const start = Math.max(0, Math.floor(seq));
      return this.#events.slice(start, start + count);
    });
  }

  readByType<T extends EventType>(type: T, from: HourId, to: HourId): Promise<Extract<StoredEvent, { type: T }>[]> {
    return attempt(() => {
      return this.#between(from, to).filter((event): event is Extract<StoredEvent, { type: T }> => event.type === type);
    });
  }

  getEvent(id: string): Promise<StoredEvent | null> {
    return attempt(() => {
      return this.#events.find((event) => event.id === id) ?? null;
    });
  }

  counts(month: string): Promise<{ eventRows: number; rowsWrittenThisMonth: number }> {
    return attempt(() => {
      const prefix = `${validated('a month', MonthSchema, month)}-`;
      const written =
        this.#events.filter((event) => event.at.startsWith(prefix)).length +
        [...this.#ticks.values()].filter((tick) => tick.startedAt.startsWith(prefix)).length +
        [...this.#checkpoints.values()].filter((entry) => entry.createdAt.startsWith(prefix)).length +
        [...this.#runs.values()].filter((run) => run.startedAt.startsWith(prefix)).length;
      return { eventRows: this.#events.length, rowsWrittenThisMonth: written };
    });
  }

  saveCheckpoint(checkpoint: Checkpoint): Promise<void> {
    return attempt(() => {
      const checked = validated('a checkpoint', CheckpointSchema, checkpoint);
      const existing = this.#checkpoints.get(checked.hourId);
      if (existing !== undefined) {
        assertSameCheckpoint(checked.hourId, existing.checkpoint.stateHash, checked.stateHash);
        return;
      }
      this.#checkpoints.set(checked.hourId, { checkpoint: kept(checked), createdAt: this.#clock.now().toISOString() });
    });
  }

  loadCheckpoint(atOrBefore: HourId): Promise<Checkpoint | null> {
    return attempt(() => {
      const hours = [...this.#checkpoints.keys()].filter((hourId) => hourId <= atOrBefore).sort(compareText);
      const newest = hours.at(-1);
      return newest === undefined ? null : (this.#checkpoints.get(newest)?.checkpoint ?? null);
    });
  }

  listCheckpoints(): Promise<{ hourId: HourId; stateHash: string }[]> {
    return attempt(() => {
      return (
        [...this.#checkpoints.values()]
          .map((entry) => ({ hourId: entry.checkpoint.hourId, stateHash: entry.checkpoint.stateHash }))
          .sort((a, b) => (a.hourId < b.hourId ? -1 : 1))
      );
    });
  }

  recordRun(run: RunRecord): Promise<void> {
    return attempt(() => {
      const checked = validated('a run record', RunRecordSchema, run);
      if (this.#runs.has(checked.id)) throw new ContractError('a run with this id is already recorded', { runId: checked.id });
      this.#runs.set(checked.id, copy(checked));
    });
  }

  recentRuns(limit: number): Promise<RunRecord[]> {
    return attempt(() => {
      const newestFirst = [...this.#runs.values()].sort((a, b) => {
        if (a.startedAt !== b.startedAt) return a.startedAt < b.startedAt ? 1 : -1;
        return a.id < b.id ? 1 : -1;
      });
      return copy(newestFirst.slice(0, checkLimit(limit)));
    });
  }

  #store(event: NewEvent): void {
    this.#eventIds.add(event.id);
    const stored: StoredEvent = kept({ ...event, seq: this.#events.length + 1 });
    this.#events.push(stored);
    const hour = this.#byHour.get(stored.hourId);
    if (hour === undefined) this.#byHour.set(stored.hourId, [stored]);
    else hour.push(stored);
  }

  /** The events of the hours from `from` to `to`, in the order stored. */
  #between(from: HourId, to: HourId): StoredEvent[] {
    if (from === to) return [...(this.#byHour.get(from) ?? [])];
    const found: StoredEvent[] = [];
    // Hour ids sort as text in time order.
    for (const [hourId, events] of this.#byHour) if (hourId >= from && hourId <= to) found.push(...events);
    return found.sort((a, b) => a.seq - b.seq);
  }
}
