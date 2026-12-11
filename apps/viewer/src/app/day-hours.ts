/**
 * The hours of a day, for the Chronicle (MODELORA.md 10.10): each published hour of the day is
 * fetched once, by its `rev`, and kept.
 */
import type { DateId, HourId, PublishedDay, PublishedHour } from '@modelora/contracts/published';

export type HourSource = (hourId: HourId, rev: number) => Promise<PublishedHour>;

export class DayHours {
  readonly #source: HourSource;
  readonly #hours = new Map<HourId, { rev: number; hour: PublishedHour }>();
  readonly #asked = new Set<string>();
  #version = 0;

  constructor(source: HourSource) {
    this.#source = source;
  }

  /** Goes up whenever another hour has arrived. */
  get version(): number {
    return this.#version;
  }

  /** Asks for whichever hours of a day are not yet held at their current `rev`. */
  want(day: Pick<PublishedDay, 'hours'>): void {
    for (const entry of day.hours) {
      const key = `${entry.hourId}@${String(entry.rev)}`;
      if (this.#asked.has(key)) continue;
      this.#asked.add(key);
      void this.#source(entry.hourId, entry.rev).then(
        (hour) => {
          const held = this.#hours.get(entry.hourId);
          if (held !== undefined && held.rev > entry.rev) return;
          this.#hours.set(entry.hourId, { rev: entry.rev, hour });
          this.#version += 1;
        },
        () => {
          // It may be asked for again the next time the day is looked at.
          this.#asked.delete(key);
        },
      );
    }
  }

  /** The hours of a date that have arrived, in order. */
  hoursOf(date: DateId): PublishedHour[] {
    return [...this.#hours.entries()].filter(([hourId]) => hourId.startsWith(date)).sort(([a], [b]) => (a < b ? -1 : 1)).map(([, held]) => held.hour);
  }

  /** A scene of a date, by its id. Null when no hour that has arrived holds it. */
  sceneOf(date: DateId, sceneId: string): PublishedHour['scenes'][number] | null {
    for (const hour of this.hoursOf(date)) {
      const found = hour.scenes.find((scene) => scene.id === sceneId);
      if (found !== undefined) return found;
    }
    return null;
  }
}
