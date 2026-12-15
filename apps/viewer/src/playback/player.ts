/**
 * The player (MODELORA.md 10.6): keeps the hour that the clock points at loaded. It takes
 * `states/{hourId}` for the starting picture and `hours/{hourId}` for the script, fetches the next
 * hour five minutes before it starts, and, where no published hour covers the time, leaves
 * everybody idle where the last script put them.
 */
import type { DateId, HourId, PublishedDay, PublishedHour, PublishedMap, PublishedState } from '@modelora/contracts/published';

import { HOUR_MS, addHours, dateIdAt, hourIdAt, hourStartMs, minuteOfHour } from '../clock/town-time.ts';
import { DataError } from '../data/client.ts';
import type { Point } from '../iso/projection.ts';
import { placesOf, walkingRound } from '../world/scene.ts';
import { MINUTES_PER_HOUR, buildTracks, endPositions, spotFinder, type Track } from './timeline.ts';

/** The next hour is fetched this many minutes before it starts (10.6). */
export const PREFETCH_MINUTES = 5;
/** A day's list of hours is asked for again after this long, to learn of hours published since. */
export const DAY_FRESH_MS = 30_000;
/** An hour that was not there is looked for again after this long. */
export const RETRY_MS = 60_000;

export type LoadedHour = { hourId: HourId; state: PublishedState; hour: PublishedHour; tracks: Map<string, Track> };

export type PlayerData = {
  day: (date: DateId) => Promise<PublishedDay>;
  hour: (hourId: HourId, rev: number | null) => Promise<PublishedHour>;
  state: (hourId: HourId) => Promise<PublishedState>;
};

export type PlayerView = {
  /** The hour the clock points at. */
  hourId: HourId;
  /** What to draw from. Null until something has loaded. */
  loaded: LoadedHour | null;
  /** Minutes into the loaded hour: 60 when its script is over and everybody idles. */
  minute: number;
  /** No published hour covers the time (10.5). */
  outOfScript: boolean;
  /** A failure that is not simply "not published yet". Null when all is well. */
  failure: DataError | null;
};

type DayEntry = { day: PublishedDay | null; fetchedAt: number };

export class Player {
  readonly #data: PlayerData;
  readonly #map: PublishedMap;
  readonly #now: () => number;
  #loaded: LoadedHour | null = null;
  /** Hours ready to show, by id: the one being played and the one fetched ahead. */
  readonly #ready = new Map<HourId, LoadedHour>();
  /** Hours on their way, each with a promise that settles, never rejects, when it has arrived or failed. */
  readonly #loading = new Map<HourId, Promise<void>>();
  /** Hours found to be unpublished, with the time they were last looked for. */
  readonly #missing = new Map<HourId, number>();
  readonly #days = new Map<DateId, DayEntry>();
  #failure: DataError | null = null;
  /** Shown while nothing else is: the last hour the village published. */
  #fallback: HourId | null;
  /** The first hour the village lived. Nothing before it was ever published, so nothing before it is asked for. */
  readonly #foundingHour: HourId | null;

  constructor(options: { data: PlayerData; map: PublishedMap; latestHour: HourId | null; foundingHour: HourId | null; now: () => number }) {
    this.#data = options.data;
    this.#map = options.map;
    this.#now = options.now;
    this.#fallback = options.latestHour;
    this.#foundingHour = options.foundingHour;
  }

  /** Tells the player of a newer last published hour, from a fresh manifest. */
  setLatestHour(latestHour: HourId | null): void {
    const news = latestHour !== this.#fallback;
    this.#fallback = latestHour;
    if (latestHour === null) return;
    this.#missing.delete(latestHour);
    // The list of its day, as last fetched, cannot name it yet.
    if (news) this.#forgetDay(dateIdAt(hourStartMs(latestHour)));
  }

  /** Drops the list of a day that is still open, so that it is fetched again. */
  #forgetDay(date: DateId): void {
    if (this.#days.get(date)?.day?.closed !== true) this.#days.delete(date);
  }

  /** Forgets what was found missing, so it is looked for again at once. */
  retry(): void {
    this.#missing.clear();
    this.#failure = null;
    for (const date of [...this.#days.keys()]) this.#forgetDay(date);
  }

  /** What to show for an instant of town time. Starts whatever loading that calls for. */
  view(townMs: number): PlayerView {
    const hourId = hourIdAt(townMs);
    const minute = minuteOfHour(townMs);
    const ready = this.#ready.get(hourId);
    if (ready === undefined) this.#want(hourId);
    else this.#play(hourId, ready);
    if (minute >= MINUTES_PER_HOUR - PREFETCH_MINUTES) this.#want(addHours(hourId, 1));

    const loaded = this.#loaded;
    const playing = loaded !== null && loaded.hourId === hourId;
    const outOfScript = !playing && this.#missing.has(hourId);
    // With nothing to show at all, show the village as it last was.
    if (loaded === null && outOfScript) this.#showLastKnown(hourId);
    return { hourId, loaded: this.#loaded, minute: playing ? minute : MINUTES_PER_HOUR, outOfScript, failure: this.#failure };
  }

  /** Starts playing a loaded hour, if it is not already playing. Only it and the hour after it are kept. */
  #play(hourId: HourId, ready: LoadedHour): void {
    if (this.#loaded === ready) return;
    this.#loaded = ready;
    for (const kept of this.#ready.keys()) if (kept !== hourId && kept !== addHours(hourId, 1)) this.#ready.delete(kept);
  }

  /** Shows the last published hour, loading it first if need be, when it is not the hour asked for. */
  #showLastKnown(hourId: HourId): void {
    if (this.#fallback === null || this.#fallback === hourId) return;
    const last = this.#ready.get(this.#fallback);
    if (last === undefined) this.#want(this.#fallback);
    else this.#loaded = last;
  }

  #want(hourId: HourId): void {
    if (this.#ready.has(hourId) || this.#loading.has(hourId)) return;
    // An hour before the founding is known to be unpublished: the API is not asked, so it never answers 404.
    if (this.#foundingHour !== null && hourId < this.#foundingHour) {
      this.#missing.set(hourId, this.#now());
      return;
    }
    const missedAt = this.#missing.get(hourId);
    if (missedAt !== undefined && this.#now() - missedAt < RETRY_MS) return;
    const settled = this.#load(hourId).then(
      (loaded) => {
        this.#loading.delete(hourId);
        if (loaded === null) {
          this.#missing.set(hourId, this.#now());
          return;
        }
        this.#missing.delete(hourId);
        this.#failure = null;
        this.#ready.set(hourId, loaded);
      },
      (error: unknown) => {
        this.#loading.delete(hourId);
        this.#missing.set(hourId, this.#now());
        this.#failure = error instanceof DataError ? error : new DataError('invalid', `/hours/${hourId}`, 'the hour could not be prepared', { cause: error });
      },
    );
    this.#loading.set(hourId, settled);
  }

  /** Loads one hour. Null when it is not published. */
  async #load(hourId: HourId): Promise<LoadedHour | null> {
    const day = await this.#day(dateIdAt(hourStartMs(hourId)));
    const entry = day?.hours.find((candidate) => candidate.hourId === hourId);
    if (entry === undefined) return null;
    const [state, hour] = await Promise.all([this.#data.state(hourId), this.#data.hour(hourId, entry.rev)]);
    // Whoever was on stage in the hour before carries on from where that hour left them. When that
    // hour is itself still on its way (a page opened in the last minutes of an hour asks for both
    // at once), it is waited for, so that nobody jumps at the turn of the hour.
    await this.#loading.get(addHours(hourId, -1));
    const before = this.#ready.get(addHours(hourId, -1)) ?? (this.#loaded?.hourId === addHours(hourId, -1) ? this.#loaded : undefined);
    const carried: ReadonlyMap<string, Point> = before === undefined ? new Map() : endPositions(before.tracks);
    const places = placesOf(this.#map, state).map((place) => place.geometry);
    return { hourId, state, hour, tracks: buildTracks(state, hour, spotFinder(places), carried, walkingRound(this.#map, state)) };
  }

  /** The day's list of hours, asked for again when it is stale. Null when the day is not published. */
  async #day(date: DateId): Promise<PublishedDay | null> {
    const known = this.#days.get(date);
    if (known !== undefined && (known.day?.closed === true || this.#now() - known.fetchedAt < DAY_FRESH_MS)) return known.day;
    const [answer] = await Promise.allSettled([this.#data.day(date)]);
    if (answer.status === 'rejected') {
      const reason: unknown = answer.reason;
      if (!(reason instanceof DataError)) throw new DataError('network', `/days/${date}`, 'the day could not be fetched', { cause: reason });
      if (reason.failure !== 'not_found') throw reason;
      this.#days.set(date, { day: null, fetchedAt: this.#now() });
      return null;
    }
    this.#days.set(date, { day: answer.value, fetchedAt: this.#now() });
    return answer.value;
  }
}

/** How long ago the script ran out, for the badge. Null while an hour is being played. */
export function quietSinceMs(view: Pick<PlayerView, 'loaded' | 'hourId'>): number | null {
  if (view.loaded === null || view.loaded.hourId === view.hourId) return null;
  return hourStartMs(view.loaded.hourId) + HOUR_MS;
}
