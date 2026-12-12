/**
 * The text path of the news pipeline (MODELORA.md 6.4, 6.5, 8.2): headlines go to the model in one
 * batch of at most 20, and every record that comes back is checked before anything is used.
 *
 * The functions here are pure. The reply is untrusted input: a record is accepted only if its key
 * and its ids are ones that were sent, and its summary is short, fresh and free of URLs and markup.
 * A rejected record is counted with a reason and never stops the tick.
 */
import { HeadlineRecordSchema, TEXT_SIGNAL_KINDS, UNKNOWN_SUBJECT, dateOfHour, hoursBetween } from '@modelora/contracts';
import type { FeedItem, HeadlineInput, HeadlineRecord, RegistryEntity, Signal, SubjectInput } from '@modelora/contracts';
import { compareText, hashValue } from '@modelora/utilities';
import { z } from 'zod';

import { loudnessOfEvidence, mergeEvidence } from './loudness.ts';

export const MAX_HEADLINES = 20;
const MAX_SUBJECTS = 40;
const MAX_TITLE_CHARS = 300;
/** Signals about the same subject and kind merge when they are within this many hours (6.5). */
const MERGE_HOURS = 24;
/** A summary that repeats this many characters of its headline in a row was copied, not written. */
const COPIED_RUN = 40;

/**
 * The form the model must fill in, as it is sent and first checked: the same fields and types as
 * `InterpretingReplySchema`, without its limits. The provider's strict mode supports no limits
 * anyway, and checking each record on its own afterwards means one bad record costs one headline,
 * not the whole batch.
 */
export const HeadlineBatchSchema = z.strictObject({
  records: z.array(
    z.strictObject({
      key: z.string(),
      subjectId: z.string(),
      houseId: z.string().nullable(),
      kind: z.enum(TEXT_SIGNAL_KINDS),
      valence: z.number(),
      featureKeyword: z.string().nullable(),
      effectiveDate: z.string().nullable(),
      unknownName: z.string().nullable(),
      summary: z.string(),
    }),
  ),
});

function plain(text: string): string {
  return text.toLowerCase().replace(/[^a-z0-9]+/g, '');
}

/**
 * The subjects worth offering the model for a set of headlines: registered models and houses whose
 * name appears in a title. Offering the whole registry would cost more tokens than a request may use.
 */
export function subjectsFor(entities: readonly RegistryEntity[], items: readonly FeedItem[]): SubjectInput[] {
  const titles = items.map((item) => plain(item.title));
  const mentioned = (name: string): boolean => {
    const wanted = plain(name);
    return wanted.length >= 3 && titles.some((title) => title.includes(wanted));
  };
  const models = entities.filter((entity) => entity.kind === 'model' && entity.status !== 'retired' && entity.portrait !== null);
  const scored = models
    .map((entity) => {
      const line = (entity.lineId ?? '').split('.').slice(1).join(' ');
      let score = 0;
      if (mentioned(entity.name)) score = 2;
      else if (mentioned(line)) score = 1;
      return { entity, line, score };
    })
    .filter((entry) => entry.score > 0)
    .sort((a, b) => b.score - a.score || (b.entity.portrait?.createdAt ?? 0) - (a.entity.portrait?.createdAt ?? 0) || (a.entity.id < b.entity.id ? -1 : 1))
    .slice(0, MAX_SUBJECTS);
  const houseIds = new Set(scored.map((entry) => entry.entity.houseId));
  const houses = entities.filter((entity) => entity.kind === 'house' && (houseIds.has(entity.id) || mentioned(entity.name) || mentioned(entity.id)));
  return [
    ...scored.map(({ entity, line }) => ({ id: entity.id, names: [...new Set([entity.name, line].filter((name) => name.length > 0))] })),
    ...houses.map((house) => ({ id: house.id, names: [...new Set([house.name, house.id])] })),
  ].sort((a, b) => compareText(a.id, b.id));
}

export type Batch = { headlines: HeadlineInput[]; itemOf: Map<string, FeedItem>; dropped: FeedItem[] };

/** The batch of one request: the 20 headlines with the most points, each under a short local key. */
export function batchOf(items: readonly FeedItem[]): Batch {
  const ranked = [...items].sort((a, b) => b.points - a.points || compareText(a.id, b.id));
  const chosen = ranked.slice(0, MAX_HEADLINES);
  const itemOf = new Map<string, FeedItem>();
  const headlines = chosen.map((item, index) => {
    const key = `h${String(index + 1)}`;
    itemOf.set(key, item);
    return { key, title: item.title.slice(0, MAX_TITLE_CHARS), domain: item.domain };
  });
  return { headlines, itemOf, dropped: ranked.slice(MAX_HEADLINES) };
}

/** The longest run of characters two texts share, in characters. */
function longestSharedRun(a: string, b: string): number {
  let best = 0;
  let previous = new Array<number>(b.length + 1).fill(0);
  for (let i = 1; i <= a.length; i += 1) {
    const row = new Array<number>(b.length + 1).fill(0);
    for (let j = 1; j <= b.length; j += 1) {
      if (a[i - 1] === b[j - 1]) {
        row[j] = (previous[j - 1] ?? 0) + 1;
        best = Math.max(best, row[j] ?? 0);
      }
    }
    previous = row;
  }
  return best;
}

export type Accepted = { record: HeadlineRecord; item: FeedItem };
export type Rejection = { key: string; reason: string };

/**
 * Checks every record of a reply against what was sent (8.2). Every headline sent ends up either
 * accepted once or rejected with a reason.
 */
export function checkRecords(records: readonly unknown[], batch: Batch, subjects: readonly SubjectInput[], houseIds: ReadonlySet<string>): { accepted: Accepted[]; rejected: Rejection[] } {
  const sent = new Set(subjects.map((subject) => subject.id));
  const accepted: Accepted[] = [];
  const rejected: Rejection[] = [];
  const answered = new Set<string>();

  for (const raw of records) {
    const claimed = typeof raw === 'object' && raw !== null && 'key' in raw && typeof raw.key === 'string' ? raw.key.slice(0, 20) : '(no key)';
    const item = batch.itemOf.get(claimed);
    if (item === undefined) {
      rejected.push({ key: claimed, reason: 'the key is not one that was sent' });
      continue;
    }
    if (answered.has(claimed)) {
      rejected.push({ key: claimed, reason: 'a second record for the same key' });
      continue;
    }
    answered.add(claimed);
    const parsed = HeadlineRecordSchema.safeParse(raw);
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      rejected.push({ key: claimed, reason: `invalid ${issue?.path.join('.') ?? 'record'}: ${issue?.message ?? 'does not fit the form'}`.slice(0, 200) });
      continue;
    }
    const record = parsed.data;
    if (record.subjectId !== UNKNOWN_SUBJECT && !sent.has(record.subjectId)) {
      rejected.push({ key: claimed, reason: 'the subject id is not one that was sent' });
      continue;
    }
    if (record.houseId !== null && record.houseId !== UNKNOWN_SUBJECT && !houseIds.has(record.houseId)) {
      rejected.push({ key: claimed, reason: 'the house id is not a known house' });
      continue;
    }
    if (/[<>]/.test(record.summary)) {
      rejected.push({ key: claimed, reason: 'the summary contains markup' });
      continue;
    }
    if (longestSharedRun(record.summary.toLowerCase(), item.title.toLowerCase()) >= Math.min(COPIED_RUN, Math.max(12, item.title.length))) {
      rejected.push({ key: claimed, reason: 'the summary copies the headline instead of being written fresh' });
      continue;
    }
    accepted.push({ record, item });
  }
  for (const key of batch.itemOf.keys()) if (!answered.has(key)) rejected.push({ key, reason: 'no record came back for this headline' });
  return { accepted, rejected };
}

type Draft = { kind: Signal['kind']; subjectId: string; houseId: string | null; strangerName: string | null; entries: Accepted[] };

/**
 * Turns accepted records into text signals (6.4, 6.5).
 *
 * - A record whose subject is not in the registry becomes a rumor.
 * - Records about the same subject and kind become one signal, and a signal about the same subject
 *   and kind from the last 24 hours is continued as a new revision of it.
 * - Loudness is computed from the feed items, never taken from the model.
 */
export function signalsFrom(accepted: readonly Accepted[], recentSignals: readonly Signal[], entities: readonly RegistryEntity[], hourId: string): Signal[] {
  const entityById = new Map(entities.map((entity) => [entity.id, entity]));
  const drafts = new Map<string, Draft>();
  for (const entry of accepted) {
    const { record } = entry;
    const entity = record.subjectId === UNKNOWN_SUBJECT ? undefined : entityById.get(record.subjectId);
    const claimedHouse = record.houseId !== null && entityById.get(record.houseId)?.kind === 'house' ? record.houseId : null;
    let houseId = claimedHouse;
    if (entity !== undefined) houseId = entity.kind === 'house' ? entity.id : entity.houseId;
    const kind = entity === undefined ? 'rumor' : record.kind;
    const subjectId = entity === undefined ? UNKNOWN_SUBJECT : entity.id;
    const strangerName = entity === undefined ? record.unknownName : null;
    const key = hashValue([kind, subjectId, houseId, strangerName?.toLowerCase() ?? null]);
    const draft = drafts.get(key) ?? { kind, subjectId, houseId, strangerName, entries: [] };
    draft.entries.push(entry);
    drafts.set(key, draft);
  }

  const signals: Signal[] = [];
  for (const draft of [...drafts.values()].sort((a, b) => (a.subjectId + a.kind < b.subjectId + b.kind ? -1 : 1))) {
    const items = draft.entries.map((entry) => entry.item);
    const fresh = { domains: [...new Set(items.map((item) => item.domain).filter((domain) => domain.length > 0))].sort(compareText), points: items.reduce((sum, item) => sum + item.points, 0) };
    const first = draft.entries[0];
    if (first === undefined) continue;
    const earlier = recentSignals
      .filter((signal) => signal.kind === draft.kind && signal.subjectId === draft.subjectId && signal.houseId === draft.houseId && (signal.data.strangerName ?? null) === draft.strangerName)
      .filter((signal) => Math.abs(hoursBetween(signal.observedHour, hourId)) <= MERGE_HOURS)
      .sort((a, b) => b.revision - a.revision || (a.observedHour < b.observedHour ? 1 : -1))[0];
    const evidence = earlier === undefined ? fresh : mergeEvidence(earlier.evidence, fresh);
    const feedItemIds = [...new Set([...(earlier?.feedItemIds ?? []), ...items.map((item) => item.id)])].sort(compareText);
    const weightBefore = earlier === undefined ? 0 : earlier.feedItemIds.length;
    const valence = ((earlier?.valence ?? 0) * weightBefore + draft.entries.reduce((sum, entry) => sum + entry.record.valence, 0)) / (weightBefore + draft.entries.length);
    const keyword = draft.entries.map((entry) => entry.record.featureKeyword).find((value) => value !== null) ?? earlier?.data.featureKeyword;
    const effectiveDate = draft.entries.map((entry) => entry.record.effectiveDate).find((value) => value !== null) ?? earlier?.data.effectiveDate;
    // The portrait of a registered model travels with what is said of it, so that the village can come to know it (6.2).
    const portrait = entityById.get(draft.subjectId)?.portrait ?? null;
    signals.push({
      id: earlier?.id ?? hashValue(['signal', draft.kind, draft.subjectId, draft.houseId, draft.strangerName?.toLowerCase() ?? null, dateOfHour(hourId)]),
      kind: draft.kind,
      subjectId: draft.subjectId,
      houseId: draft.houseId,
      valence: Math.min(1, Math.max(-1, Math.round(valence * 100) / 100)),
      loudness: loudnessOfEvidence(evidence),
      previousLoudness: earlier?.loudness ?? 0,
      revision: earlier === undefined ? 0 : earlier.revision + 1,
      summary: first.record.summary,
      feedItemIds,
      evidence,
      observedHour: hourId,
      data: {
        ...(keyword === undefined ? {} : { featureKeyword: keyword }),
        ...(effectiveDate === undefined ? {} : { effectiveDate }),
        ...(draft.strangerName === null ? {} : { strangerName: draft.strangerName }),
        ...(portrait === null ? {} : { portrait }),
      },
    });
  }
  return signals;
}
