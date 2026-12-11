/**
 * What the real published store and its fake twin share: validation, and the rule that decides
 * whether an hour's content changed (MODELORA.md 9.4).
 */
import {
  HealthSchema,
  ManifestSchema,
  PublishedCitizenProfileSchema,
  PublishedDaySchema,
  PublishedHourSchema,
  PublishedStateSchema,
  RecapSchema,
} from '@modelora/contracts/published';
import type { PublishedHour } from '@modelora/contracts/published';
import { canonicalJson } from '@modelora/utilities';

/** One schema per endpoint. Everything is validated with these before it is written and after it is read. */
export const SCHEMAS = {
  manifest: ManifestSchema,
  day: PublishedDaySchema,
  hour: PublishedHourSchema,
  state: PublishedStateSchema,
  citizen: PublishedCitizenProfileSchema,
  recap: RecapSchema,
  health: HealthSchema,
} as const;

/** The content of an hour without its revision number, as text that is equal exactly when the content is. */
function contentOf(hour: PublishedHour): string {
  return canonicalJson({ ...hour, rev: 1 });
}

/**
 * The revision to store for an hour (9.4): 1 the first time, unchanged when the content is the
 * same, one higher when it differs, so cached copies of the old content are bypassed.
 */
export function nextRevision(stored: PublishedHour | null, incoming: PublishedHour): { hour: PublishedHour; changed: boolean } {
  if (stored === null) return { hour: { ...incoming, rev: 1 }, changed: true };
  if (contentOf(stored) === contentOf(incoming)) return { hour: stored, changed: false };
  return { hour: { ...incoming, rev: stored.rev + 1 }, changed: true };
}
