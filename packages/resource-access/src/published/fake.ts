/**
 * The fake twin of the published store (MODELORA.md 11.2): the same behaviour, held in memory.
 */
import type { DateId, HourId, PublishedAccess } from '@modelora/contracts';
import type { Health, Manifest, PublishedCitizenProfile, PublishedDay, PublishedHour, PublishedState, Recap } from '@modelora/contracts/published';

import { validated } from '../db/index.ts';

import { SCHEMAS, nextRevision } from './shared.ts';

function copy<T>(value: T): T {
  return structuredClone(value);
}

/** Runs plain code as a promise, so that a thrown error rejects the promise, as it does for the real store. */
function attempt<T>(work: () => T): Promise<T> {
  // NOSONAR below: the work runs now, as it does in the real one, and a throw becomes a rejection.
  // An async function would need an await to pass the lint (require-await), and would add none here.
  return new Promise((resolve) => { // NOSONAR
    resolve(work());
  });
}

export class FakePublished implements PublishedAccess {
  readonly #days = new Map<DateId, PublishedDay>();
  readonly #hours = new Map<HourId, PublishedHour>();
  readonly #states = new Map<HourId, PublishedState>();
  readonly #citizens = new Map<string, PublishedCitizenProfile>();
  #manifest: Manifest | null = null;
  #recap: Recap | null = null;
  #health: Health | null = null;

  putManifest(manifest: Manifest): Promise<void> {
    return attempt(() => {
      this.#manifest = copy(validated('the manifest', SCHEMAS.manifest, manifest));
    });
  }

  putDay(day: PublishedDay): Promise<void> {
    return attempt(() => {
      const checked = validated('a published day', SCHEMAS.day, day);
      this.#days.set(checked.date, copy(checked));
    });
  }

  putHour(hour: PublishedHour): Promise<{ rev: number; changed: boolean }> {
    return attempt(() => {
      const checked = validated('a published hour', SCHEMAS.hour, hour);
      const next = nextRevision(this.#hours.get(checked.hourId) ?? null, checked);
      if (next.changed) this.#hours.set(checked.hourId, copy(next.hour));
      return { rev: next.hour.rev, changed: next.changed };
    });
  }

  putState(state: PublishedState): Promise<void> {
    return attempt(() => {
      const checked = validated('a published state', SCHEMAS.state, state);
      this.#states.set(checked.hourId, copy(checked));
    });
  }

  putCitizen(profile: PublishedCitizenProfile): Promise<void> {
    return attempt(() => {
      const checked = validated('a citizen profile', SCHEMAS.citizen, profile);
      this.#citizens.set(checked.id, copy(checked));
    });
  }

  putRecap(recap: Recap): Promise<void> {
    return attempt(() => {
      this.#recap = copy(validated('the recap', SCHEMAS.recap, recap));
    });
  }

  putHealth(health: Health): Promise<void> {
    return attempt(() => {
      this.#health = copy(validated('the health record', SCHEMAS.health, health));
    });
  }

  getManifest(): Promise<Manifest | null> {
    return attempt(() => copy(this.#manifest));
  }

  getDay(date: DateId): Promise<PublishedDay | null> {
    return attempt(() => copy(this.#days.get(date) ?? null));
  }

  getHour(hourId: HourId): Promise<PublishedHour | null> {
    return attempt(() => copy(this.#hours.get(hourId) ?? null));
  }

  getState(hourId: HourId): Promise<PublishedState | null> {
    return attempt(() => copy(this.#states.get(hourId) ?? null));
  }

  getCitizen(id: string): Promise<PublishedCitizenProfile | null> {
    return attempt(() => copy(this.#citizens.get(id) ?? null));
  }

  getRecap(): Promise<Recap | null> {
    return attempt(() => copy(this.#recap));
  }

  getHealth(): Promise<Health | null> {
    return attempt(() => copy(this.#health));
  }

  countHours(): Promise<number> {
    return attempt(() => this.#hours.size);
  }
}
