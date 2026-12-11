/**
 * What the three managers share: reading the village out of the event log.
 *
 * The state of the village is never stored on its own. It is the newest checkpoint with every
 * later event folded into it (MODELORA.md 9.3, D-010).
 */
import { hoursBetween, nextHour, previousHour } from '@modelora/contracts';
import type { EventLogAccess, EventType, Founding, HourId, NewEventOf, PayloadOf, Rules, SimulatingEngine, VillageState } from '@modelora/contracts';
import { EVENT_SCHEMA_VERSION, townTime } from '@modelora/contracts';
import { InvariantError, hashValue } from '@modelora/utilities';

export type Village = {
  founding: Founding;
  /** The state after the last completed tick, or after the hour asked for. */
  state: VillageState;
  /** The last completed tick. Null when the village has been founded but has not lived an hour. */
  lastHour: HourId | null;
};

/**
 * The hour the genesis checkpoint is stored under: the hour before the first tick, so that
 * "the state after every event up to and including this hour" holds for it as for every other.
 */
export function genesisHour(founding: Founding): HourId {
  return previousHour(founding.hour);
}

/** The seed of one hour: the founding seed and the hour, and nothing that varies between runs (7). */
export function seedOfHour(founding: Founding, hourId: HourId): string {
  return hashValue([founding.seed, hourId]);
}

/**
 * The village as of the end of an hour, by default the last completed tick. Null before founding.
 * Intake already stored for later hours is not part of it.
 */
export async function loadVillage(eventLog: EventLogAccess, simulating: SimulatingEngine, upTo?: HourId): Promise<Village | null> {
  const founding = await eventLog.getFounding();
  if (founding === null) return null;
  const lastHour = (await eventLog.latestCompletedTick())?.hourId ?? null;
  const first = genesisHour(founding);
  const wanted = upTo ?? lastHour ?? first;
  const target = hoursBetween(first, wanted) < 0 ? first : wanted;
  const checkpoint = await eventLog.loadCheckpoint(target);
  if (checkpoint === null) throw new InvariantError('the village is founded but has no checkpoint at or before this hour', { hourId: target });
  const later = hoursBetween(checkpoint.hourId, target) > 0 ? await eventLog.readByHourRange(nextHour(checkpoint.hourId), target) : [];
  return { founding, state: simulating.fold(checkpoint.state, later), lastHour };
}

/**
 * An event a manager writes itself. Its id is the hash of its hour, type, payload and a salt that
 * tells apart two events of one hour with the same payload: for an event of a tick, its place in
 * the tick; for intake, what it is about.
 */
export function managerEvent<T extends EventType>(
  type: T,
  payload: PayloadOf<T>,
  at: { hourId: HourId; minute?: number; salt: string | number; causes: readonly string[]; rules: Pick<Rules, 'version'> },
): NewEventOf<T> {
  return {
    id: hashValue([at.hourId, type, payload, at.salt]),
    hourId: at.hourId,
    at: townTime(at.hourId, at.minute ?? 0),
    type,
    schemaVersion: EVENT_SCHEMA_VERSION,
    rulesVersion: at.rules.version,
    causes: [...new Set(at.causes)],
    payload,
  };
}
