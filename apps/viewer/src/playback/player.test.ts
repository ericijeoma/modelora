// 10.5, 10.6: the player keeps the hour the clock points at loaded.
import type { DateId, HourId, PublishedAction, PublishedDay, PublishedHour, PublishedMap, PublishedState } from '@modelora/contracts/published';
import { describe, expect, it } from 'vitest';

import { DataError } from '../data/client.ts';
import { DAY_FRESH_MS, PREFETCH_MINUTES, Player, RETRY_MS, quietSinceMs } from './player.ts';
import { poseAt } from './timeline.ts';

const MAP: PublishedMap = { width: 20, height: 20, tilesPerMinute: 10, rows: Array.from({ length: 20 }, () => 'g'.repeat(20)), places: [{ id: 'square', type: 'square', x: 4, y: 4, width: 4, height: 4, form: 'ground', spots: [{ id: 'gather-1', kind: 'gather', x: 5, y: 5 }] }], mainStreet: [[0, 0], [19, 0]] };

const at = (iso: string): number => Date.parse(iso);

function state(hourId: HourId, x = 5, y = 5): PublishedState {
  return {
    hourId, day: 12, weather: 'clear', mood: 'calm', mayorId: null,
    citizens: [{ id: 'oak.ember.1', name: 'Ember', houseId: 'oak', job: null, status: 'alive', residence: 'town', bornHour: '2026-12-11T00', position: { placeId: 'square', spotId: 'gather-1', x, y }, dominantEmotion: null, emotionStrength: 0, bodyVariant: 0 }],
    houses: [], places: [], storylines: [], headstones: [], notices: [],
  };
}

function hour(hourId: HourId, rev = 1, actions: PublishedAction[] = []): PublishedHour {
  return { hourId, rev, day: 12, actions, scenes: [], ticker: [], ambient: { weather: 'clear', mood: 'calm', phase: 'day', season: 'winter', festival: false, crowds: [] }, hints: [] };
}

function day(date: DateId, hours: [HourId, number][], closed = false): PublishedDay {
  return { date, day: 12, weekday: 'tuesday', season: 'winter', closed, hours: hours.map(([hourId, rev]) => ({ hourId, rev })), moodTimeline: [], weatherTimeline: [], episode: null };
}

type World = { days: Map<DateId, PublishedDay | Error>; hours: Map<HourId, PublishedHour | Error>; states: Map<HourId, PublishedState | Error>; asked: string[]; now: number };

function setup(latestHour: HourId | null = '2026-12-22T14', foundingHour: HourId | null = null): { world: World; player: Player } {
  const world: World = { days: new Map(), hours: new Map(), states: new Map(), asked: [], now: at('2026-12-22T14:10:00Z') };
  const give = <T,>(found: T | Error | undefined, path: string): Promise<T> => {
    if (found === undefined) return Promise.reject(new DataError('not_found', path, `${path} is not published`));
    return found instanceof Error ? Promise.reject(found) : Promise.resolve(found);
  };
  const player = new Player({
    map: MAP,
    latestHour,
    foundingHour,
    now: () => world.now,
    data: {
      day: (date) => { world.asked.push(`day ${date}`); return give(world.days.get(date), `/days/${date}`); },
      hour: (hourId, rev) => { world.asked.push(`hour ${hourId}@${String(rev)}`); return give(world.hours.get(hourId), `/hours/${hourId}`); },
      state: (hourId) => { world.asked.push(`state ${hourId}`); return give(world.states.get(hourId), `/states/${hourId}`); },
    },
  });
  return { world, player };
}

function publish(world: World, hourId: HourId, rev = 1, actions: PublishedAction[] = [], x = 5, y = 5): void {
  const date = hourId.slice(0, 10);
  const known = world.days.get(date);
  const hours: [HourId, number][] = known instanceof Error || known === undefined ? [] : known.hours.map((entry) => [entry.hourId, entry.rev]);
  world.days.set(date, day(date, [...hours.filter(([id]) => id !== hourId), [hourId, rev]]));
  world.hours.set(hourId, hour(hourId, rev, actions));
  world.states.set(hourId, state(hourId, x, y));
}

/** Lets every promise that is ready run: `turns` turns of the event loop, each after the one before. */
async function settle(turns = 6): Promise<void> {
  if (turns === 0) return;
  await new Promise((resolve) => setTimeout(resolve, 0));
  await settle(turns - 1);
}

const walk = (startMinute: number, to: [number, number]): PublishedAction => ({ id: 'a'.repeat(16), citizenId: 'oak.ember.1', verb: 'walk', placeId: 'square', spotId: 'gather-1', startMinute, walkMinutes: 1, durationMinutes: 10, path: [[5, 5], to], partnerId: null, teleport: false, caption: 'Ember walks.' });

describe('the player (10.6)', () => {
  it('loads the state for a starting picture and the hour by its rev, then plays it against the clock', async () => {
    const { world, player } = setup();
    publish(world, '2026-12-22T14', 3);
    const first = player.view(at('2026-12-22T14:10:30Z'));
    expect(first).toEqual({ hourId: '2026-12-22T14', loaded: null, minute: 60, outOfScript: false, failure: null });
    await settle();
    expect(world.asked).toEqual(['day 2026-12-22', 'state 2026-12-22T14', 'hour 2026-12-22T14@3']);
    const view = player.view(at('2026-12-22T14:10:30Z'));
    expect(view).toMatchObject({ hourId: '2026-12-22T14', minute: 10.5, outOfScript: false, failure: null });
    expect(view.loaded?.hourId).toBe('2026-12-22T14');
    expect(view.loaded?.hour.rev).toBe(3);
    expect([...(view.loaded?.tracks.keys() ?? [])]).toEqual(['oak.ember.1']);
    expect(quietSinceMs(view)).toBeNull();
    // Looking again asks for nothing more.
    player.view(at('2026-12-22T14:20:00Z'));
    await settle();
    expect(world.asked).toHaveLength(3);
  });

  it(`fetches the next hour ${String(PREFETCH_MINUTES)} minutes before it starts, and not sooner`, async () => {
    const { world, player } = setup();
    publish(world, '2026-12-22T14');
    publish(world, '2026-12-22T15');
    player.view(at('2026-12-22T14:54:59Z'));
    await settle();
    player.view(at('2026-12-22T14:54:59Z'));
    await settle();
    expect(world.asked.filter((asked) => asked.includes('T15'))).toEqual([]);
    player.view(at('2026-12-22T14:55:00Z'));
    await settle();
    expect(world.asked.filter((asked) => asked.includes('T15'))).toEqual(['state 2026-12-22T15', 'hour 2026-12-22T15@1']);
    // At the turn of the hour it is there at once.
    expect(player.view(at('2026-12-22T15:00:00Z'))).toMatchObject({ hourId: '2026-12-22T15', minute: 0, outOfScript: false, loaded: { hourId: '2026-12-22T15' } });
  });

  it('carries everybody over the turn of the hour from where the last script left them', async () => {
    const { world, player } = setup();
    // In hour 14 Ember walks to (9, 5); the state of hour 15 says (9, 5) too, as the Town System would.
    publish(world, '2026-12-22T14', 1, [walk(10, [9, 5])]);
    // A state that disagrees must not make anybody jump: the last script wins.
    publish(world, '2026-12-22T15', 1, [], 2, 2);
    player.view(at('2026-12-22T14:56:00Z'));
    await settle();
    player.view(at('2026-12-22T14:56:00Z'));
    await settle();
    const next = player.view(at('2026-12-22T15:00:00Z'));
    const track = next.loaded?.tracks.get('oak.ember.1');
    expect(track === undefined ? null : poseAt(track, 0)).toMatchObject({ x: 9, y: 5 });
  });

  it('starts from the state when the hour before was never on stage', async () => {
    const { world, player } = setup();
    publish(world, '2026-12-22T15', 1, [], 2, 2);
    player.view(at('2026-12-22T15:10:00Z'));
    await settle();
    const track = player.view(at('2026-12-22T15:10:00Z')).loaded?.tracks.get('oak.ember.1');
    expect(track === undefined ? null : poseAt(track, 10)).toMatchObject({ x: 2, y: 2 });
  });

  it('leaves everybody idle where the last script put them when no published hour covers the time', async () => {
    const { world, player } = setup();
    publish(world, '2026-12-22T14', 1, [walk(10, [9, 5])]);
    player.view(at('2026-12-22T14:30:00Z'));
    await settle();
    player.view(at('2026-12-22T14:56:00Z'));
    await settle();
    // Hour 15 is not published: the day does not list it.
    const quiet = player.view(at('2026-12-22T15:20:00Z'));
    expect(quiet).toMatchObject({ hourId: '2026-12-22T15', minute: 60, outOfScript: true, failure: null, loaded: { hourId: '2026-12-22T14' } });
    expect(quietSinceMs(quiet)).toBe(at('2026-12-22T15:00:00Z'));
    const track = quiet.loaded?.tracks.get('oak.ember.1');
    expect(track === undefined ? null : poseAt(track, quiet.minute)).toMatchObject({ x: 9, y: 5, moving: false });
  });

  it('shows the village as it last was when a visitor arrives during a quiet spell', async () => {
    const { world, player } = setup('2026-12-22T14');
    publish(world, '2026-12-22T14');
    world.now = at('2026-12-22T17:10:00Z');
    expect(player.view(at('2026-12-22T17:10:00Z'))).toMatchObject({ loaded: null, outOfScript: false });
    await settle();
    // Now it knows hour 17 is not published, and asks for the last hour that is.
    expect(player.view(at('2026-12-22T17:10:00Z'))).toMatchObject({ loaded: null, outOfScript: true });
    await settle();
    const view = player.view(at('2026-12-22T17:10:00Z'));
    expect(view).toMatchObject({ hourId: '2026-12-22T17', minute: 60, outOfScript: true, loaded: { hourId: '2026-12-22T14' } });
    expect(quietSinceMs(view)).toBe(at('2026-12-22T15:00:00Z'));
  });

  it('has nothing to show when nothing was ever published', async () => {
    const { player } = setup(null);
    player.view(at('2026-12-22T14:10:00Z'));
    await settle();
    const view = player.view(at('2026-12-22T14:10:00Z'));
    expect(view).toEqual({ hourId: '2026-12-22T14', loaded: null, minute: 60, outOfScript: true, failure: null });
    expect(quietSinceMs(view)).toBeNull();
  });

  it(`looks again for a missing hour after ${String(RETRY_MS / 1000)} seconds, at once when told to, and at once when a manifest names it`, async () => {
    const { world, player } = setup(null);
    const count = (): number => world.asked.filter((asked) => asked === 'day 2026-12-22').length;
    world.days.set('2026-12-22', day('2026-12-22', []));
    player.view(at('2026-12-22T14:10:00Z'));
    await settle();
    expect(count()).toBe(1);
    world.now += RETRY_MS - 1;
    player.view(at('2026-12-22T14:10:00Z'));
    await settle();
    expect(count()).toBe(1);
    world.now += 1;
    player.view(at('2026-12-22T14:10:00Z'));
    await settle();
    expect(count()).toBe(2);
    // Told to retry: at once.
    player.retry();
    player.view(at('2026-12-22T14:10:00Z'));
    await settle();
    expect(count()).toBe(3);
    // A fresh manifest names the hour as published: at once, and this time it is there.
    publish(world, '2026-12-22T14');
    player.setLatestHour('2026-12-22T14');
    world.now += DAY_FRESH_MS;
    player.view(at('2026-12-22T14:10:00Z'));
    await settle();
    expect(player.view(at('2026-12-22T14:10:00Z'))).toMatchObject({ outOfScript: false, loaded: { hourId: '2026-12-22T14' } });
  });

  it('asks again for the list of an open day once it is stale, and never again for a closed day', async () => {
    const { world, player } = setup();
    const days = (date: string): number => world.asked.filter((asked) => asked === `day ${date}`).length;
    publish(world, '2026-12-22T14');
    player.view(at('2026-12-22T14:10:00Z'));
    await settle();
    // Within the freshness window the next hour is looked up in the list already held.
    world.now += DAY_FRESH_MS - 1;
    player.view(at('2026-12-22T14:56:00Z'));
    await settle();
    expect(days('2026-12-22')).toBe(1);
    world.now += RETRY_MS;
    player.view(at('2026-12-22T14:57:00Z'));
    await settle();
    expect(days('2026-12-22')).toBe(2);

    // A closed day is asked for once, however long ago.
    const closed = setup();
    closed.world.days.set('2026-12-21', day('2026-12-21', [['2026-12-21T10', 1], ['2026-12-21T11', 1]], true));
    closed.world.hours.set('2026-12-21T10', hour('2026-12-21T10'));
    closed.world.states.set('2026-12-21T10', state('2026-12-21T10'));
    closed.world.hours.set('2026-12-21T11', hour('2026-12-21T11'));
    closed.world.states.set('2026-12-21T11', state('2026-12-21T11'));
    closed.player.view(at('2026-12-21T10:10:00Z'));
    await settle();
    closed.world.now += 10 * DAY_FRESH_MS;
    closed.player.view(at('2026-12-21T10:58:00Z'));
    await settle();
    expect(closed.world.asked.filter((asked) => asked === 'day 2026-12-21')).toHaveLength(1);
    expect(closed.world.asked).toContain('hour 2026-12-21T11@1');
  });

  it('keeps only the hour being played and the next', async () => {
    const { world, player } = setup();
    for (const hourId of ['2026-12-22T14', '2026-12-22T15', '2026-12-22T16']) publish(world, hourId);
    player.view(at('2026-12-22T14:56:00Z'));
    await settle();
    player.view(at('2026-12-22T14:56:00Z'));
    await settle();
    world.now += RETRY_MS;
    player.view(at('2026-12-22T15:56:00Z'));
    await settle();
    player.view(at('2026-12-22T16:10:00Z'));
    await settle();
    const before = world.asked.length;
    // Going back to hour 14 means fetching it again: it was let go.
    world.now += RETRY_MS;
    player.view(at('2026-12-22T14:10:00Z'));
    await settle();
    expect(world.asked.slice(before)).toContain('state 2026-12-22T14');
  });

  it('reports a failure that is not simply "not published", and forgets it when things work again', async () => {
    const { world, player } = setup();
    world.days.set('2026-12-22', new DataError('unavailable', '/days/2026-12-22', 'the records cannot be read'));
    player.view(at('2026-12-22T14:10:00Z'));
    await settle();
    const failed = player.view(at('2026-12-22T14:10:00Z'));
    expect(failed.failure).toMatchObject({ failure: 'unavailable', path: '/days/2026-12-22' });
    expect(failed).toMatchObject({ loaded: null, outOfScript: true });

    publish(world, '2026-12-22T14');
    player.retry();
    expect(player.view(at('2026-12-22T14:10:00Z')).failure).toBeNull();
    await settle();
    expect(player.view(at('2026-12-22T14:10:00Z'))).toMatchObject({ failure: null, outOfScript: false, loaded: { hourId: '2026-12-22T14' } });
  });

  it('reports an invalid hour as a failure', async () => {
    const { world, player } = setup();
    publish(world, '2026-12-22T14');
    world.hours.set('2026-12-22T14', new DataError('invalid', '/hours/2026-12-22T14', 'does not match the published contract'));
    player.view(at('2026-12-22T14:10:00Z'));
    await settle();
    expect(player.view(at('2026-12-22T14:10:00Z')).failure).toMatchObject({ failure: 'invalid', path: '/hours/2026-12-22T14' });
  });

  it('wraps a failure it does not know in one it does, keeping the cause', async () => {
    const dayFails = setup();
    const boom = new Error('boom');
    dayFails.world.days.set('2026-12-22', boom);
    dayFails.player.view(at('2026-12-22T14:10:00Z'));
    await settle();
    const fromDay = dayFails.player.view(at('2026-12-22T14:10:00Z')).failure;
    expect(fromDay).toMatchObject({ failure: 'network', path: '/days/2026-12-22' });
    expect(fromDay?.cause).toBe(boom);

    const stateFails = setup();
    publish(stateFails.world, '2026-12-22T14');
    stateFails.world.states.set('2026-12-22T14', boom);
    stateFails.player.view(at('2026-12-22T14:10:00Z'));
    await settle();
    const fromState = stateFails.player.view(at('2026-12-22T14:10:00Z')).failure;
    expect(fromState).toMatchObject({ failure: 'invalid', path: '/hours/2026-12-22T14', message: 'the hour could not be prepared' });
    expect(fromState?.cause).toBe(boom);
  });

  it('asks nothing for an hour before the founding: it was never published (no 404 in the console)', async () => {
    const { world, player } = setup('2026-12-13T13', '2026-12-13T13');
    publish(world, '2026-12-13T13');
    // An hour of the day before the founding, and one of the founding day before its hour.
    for (const instant of ['2026-12-12T23:30:00Z', '2026-12-13T05:00:00Z']) {
      player.view(at(instant));
      await settle();
    }
    // Nothing was asked of the day before the founding, nor of an hour before it. (The village is
    // shown as it last was meanwhile: the founding hour, which is asked for as usual.)
    expect(world.asked.filter((asked) => asked.includes('2026-12-12') || asked.includes('T05'))).toEqual([]);
    expect(world.asked).toContain('hour 2026-12-13T13@1');
    expect(player.view(at('2026-12-13T05:00:00Z')).outOfScript).toBe(true);
  });

  it('takes a day that is not published at all for a day with no hours', async () => {
    const { player } = setup(null);
    player.view(at('2026-12-25T09:00:00Z'));
    await settle();
    expect(player.view(at('2026-12-25T09:00:00Z'))).toMatchObject({ outOfScript: true, failure: null, loaded: null });
  });
});
