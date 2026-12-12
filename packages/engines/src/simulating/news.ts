/**
 * News reaching citizens (MODELORA.md 7.1 steps 4 and 7, 7.3, 7.5): who learns what, what they feel,
 * and what they remember.
 */
import { BOUNDS, EMOTIONS } from '@modelora/contracts';
import type { Effects, Emotion, Memory, NewsItem } from '@modelora/contracts';
import { hashValue } from '@modelora/utilities/random';

import { appraise } from './appraisal.ts';
import type { Hearing } from './appraisal.ts';
import { compareText, fillTemplate, need, round2, truncate } from './support.ts';
import type { Tick } from './tick.ts';
import { newsValence } from './world.ts';

const MEMORY_CHARS = 200;

/** Every slot a template may use, with a neutral word for those a caller has nothing to say about. */
export function slots(values: Partial<Record<'actor' | 'partner' | 'place' | 'subject' | 'house' | 'summary' | 'day' | 'count' | 'name', string>>): Record<string, string> {
  return {
    actor: 'someone',
    partner: 'someone',
    place: 'the village',
    subject: 'someone',
    house: 'a house',
    summary: 'something happened',
    day: '1',
    count: '0',
    name: 'someone',
    ...values,
  };
}

/** The name the village uses for the subject of a piece of news. */
export function subjectName(tick: Tick, subjectId: string): string {
  const { citizens, houses, candidates, rumors } = tick.state;
  const stranger = Object.values(rumors).find((rumor) => rumor.stranger?.id === subjectId)?.stranger;
  return citizens[subjectId]?.displayName ?? houses[subjectId]?.name ?? candidates[subjectId]?.portrait.displayName ?? stranger?.name ?? 'someone';
}

/**
 * Makes room for one more memory: when the citizen holds the most they can, the weakest merge into
 * one summary (5.2). The oldest go first among equally weak ones.
 */
export function makeRoomForMemory(tick: Tick, citizenId: string, cause: string): void {
  const citizen = tick.citizen(citizenId);
  if (citizen.memories.length < BOUNDS.memories) return;
  const weakest = [...citizen.memories]
    .sort((a, b) => a.strength - b.strength || compareText(a.hourId, b.hourId) || compareText(a.id, b.id))
    .slice(0, tick.rules.behavior.memory.mergeCount);
  const counts = new Map<string, number>();
  for (const memory of weakest) if (memory.aboutId !== null) counts.set(memory.aboutId, (counts.get(memory.aboutId) ?? 0) + 1);
  const aboutId = [...counts.entries()].sort((a, b) => b[1] - a[1] || compareText(a[0], b[0]))[0]?.[0] ?? null;
  const removedIds = weakest.map((memory) => memory.id);
  const summary: Memory = {
    id: hashValue(['summary', citizenId, tick.hourId, removedIds]),
    kind: 'summary',
    what: truncate(
      fillTemplate(tick.rules.templates.memories.summary, slots({ count: String(weakest.length), subject: aboutId === null ? 'the village' : subjectName(tick, aboutId) })),
      MEMORY_CHARS,
    ),
    aboutId,
    hourId: weakest.map((memory) => memory.hourId).sort(compareText).at(-1) ?? tick.hourId,
    strength: Math.max(...weakest.map((memory) => memory.strength)),
    signalId: null,
  };
  tick.emit('memory.merged', { citizenId, removedIds, summary }, { causes: [cause] });
}

export type ExtraFeeling = { emotions: { emotion: Emotion; delta: number }[]; relations: Effects['relations'] };

/**
 * One citizen takes in one piece of news: they appraise it and, unless indifferent, remember it.
 * Returns true when a memory formed.
 */
export function remember(
  tick: Tick,
  citizenId: string,
  item: NewsItem,
  hearing: Hearing,
  fromId: string | null,
  causes: readonly string[],
  options: { minute?: number; extra?: ExtraFeeling } = {},
): boolean {
  const observer = tick.citizen(citizenId);
  const appraisal = appraise(observer, item, hearing, tick.state, tick.rules);
  const extra = options.extra ?? { emotions: [], relations: [] };
  if (appraisal.indifferent && extra.emotions.length === 0 && extra.relations.length === 0) return false;

  const felt = new Map<Emotion, number>();
  for (const emotion of EMOTIONS) {
    const change = appraisal.indifferent ? 0 : (appraisal.changes[emotion] ?? 0);
    if (change > 0) felt.set(emotion, change);
  }
  for (const { emotion, delta } of extra.emotions) felt.set(emotion, (felt.get(emotion) ?? 0) + delta);
  const emotions = EMOTIONS.filter((emotion) => round2(felt.get(emotion) ?? 0) !== 0).map((emotion) => ({
    citizenId,
    emotion,
    delta: round2(felt.get(emotion) ?? 0),
  }));

  const relations = [...extra.relations];
  const subject = tick.state.citizens[item.subjectId];
  if (subject !== undefined && subject.id !== citizenId && !(subject.id in observer.relationships) && !relations.some((relation) => relation.toId === subject.id)) {
    // Now they have heard of the subject.
    relations.push({ fromId: citizenId, toId: subject.id, affinity: 0, trust: 0 });
  }

  const cause = need(causes[0], 'a cause for a memory');
  makeRoomForMemory(tick, citizenId, cause);
  const teller = fromId === null ? 'someone' : tick.citizen(fromId).displayName;
  const memory: Memory = {
    id: hashValue(['memory', citizenId, item.signalId, tick.hourId, hearing]),
    kind: 'news',
    what: truncate(fillTemplate(tick.rules.templates.memories[hearing], slots({ summary: item.summary, partner: teller, subject: subjectName(tick, item.subjectId) })), MEMORY_CHARS),
    aboutId: item.subjectId === 'unknown' ? null : item.subjectId,
    hourId: tick.hourId,
    strength: Math.min(BOUNDS.emotion.max, round2(emotions.reduce((sum, entry) => sum + Math.abs(entry.delta), 0))),
    signalId: item.signalId,
  };
  tick.emit('memory.formed', { citizenId, memory, hearing, effects: { needs: [], emotions, relations } }, options.minute === undefined ? { causes } : { causes, minute: options.minute });
  return true;
}

/**
 * Something happens to a citizen directly: they feel it and remember it. Used for what the rules
 * make happen to someone, as opposed to news they appraise.
 */
export function feel(
  tick: Tick,
  citizenId: string,
  happening: { key: string; kind: 'event' | 'encounter'; what: string; aboutId: string | null; signalId: string | null; strength: number },
  feeling: ExtraFeeling,
  causes: readonly string[],
  minute = 0,
): void {
  makeRoomForMemory(tick, citizenId, need(causes[0], 'a cause for a memory'));
  const memory: Memory = {
    id: hashValue(['memory', citizenId, happening.key, tick.hourId]),
    kind: happening.kind,
    what: truncate(happening.what, MEMORY_CHARS),
    aboutId: happening.aboutId,
    hourId: tick.hourId,
    strength: Math.min(BOUNDS.emotion.max, round2(happening.strength)),
    signalId: happening.signalId,
  };
  const emotions = feeling.emotions.filter((entry) => round2(entry.delta) !== 0).map((entry) => ({ citizenId, emotion: entry.emotion, delta: round2(entry.delta) }));
  tick.emit('memory.formed', { citizenId, memory, hearing: 'lived', effects: { needs: [], emotions, relations: feeling.relations } }, { causes, minute });
}

/**
 * A piece of news reaches citizens who have not heard it: they are recorded as knowing it
 * (`gossip.spread`), and each appraises it. `fromId` is null when they learn it first-hand.
 */
export function tell(
  tick: Tick,
  signalId: string,
  listenerIds: readonly string[],
  from: { id: string | null; placeId: string },
  options: { minute?: number; extraFor?: (listenerId: string) => ExtraFeeling | undefined } = {},
): string[] {
  const item = need(tick.state.news[signalId], `news item "${signalId}"`);
  const toIds = [...new Set(listenerIds)].filter((id) => !tick.citizen(id).knowledge.includes(signalId)).sort(compareText);
  if (toIds.length === 0) return [];
  const timing = options.minute === undefined ? {} : { minute: options.minute };
  const spread = tick.emit('gossip.spread', { signalId, fromId: from.id, toIds, placeId: from.placeId }, { causes: [item.eventId], ...timing });
  for (const listenerId of toIds) {
    let hearing: Hearing = 'witnessed';
    if (from.id !== null) hearing = 'heard';
    else if (item.subjectId === listenerId) hearing = 'lived';
    const extra = options.extraFor?.(listenerId);
    remember(tick, listenerId, item, hearing, from.id, [spread.id, item.eventId], { ...timing, ...(extra === undefined ? {} : { extra }) });
  }
  return toIds;
}

/**
 * What a speaker would pass on to a listener (7.5): things the listener has not heard, bad news
 * about someone the speaker resents first, then the loudest, then the newest.
 */
export function gossipToShare(tick: Tick, speakerId: string, listenerId: string): NewsItem[] {
  const speaker = tick.citizen(speakerId);
  const listener = tick.citizen(listenerId);
  const { spiteAt, itemsPerTalk } = tick.rules.behavior.gossip;
  const spiteful = speaker.emotions.anger >= spiteAt || speaker.emotions.envy >= spiteAt;
  const resents = (item: NewsItem): boolean =>
    spiteful && newsValence(item, tick.rules) < 0 && (speaker.relationships[item.subjectId]?.affinity ?? 0) < 0 && item.subjectId !== speakerId;
  // The order below is total, so it does not matter in what order the speaker's knowledge is walked.
  const heard = new Set(listener.knowledge);
  return speaker.knowledge
    .flatMap((id) => {
      const item = heard.has(id) ? undefined : tick.state.news[id];
      return item === undefined ? [] : [item];
    })
    .sort((a, b) => Number(resents(b)) - Number(resents(a)) || b.loudness - a.loudness || compareText(b.applyAt, a.applyAt) || compareText(a.signalId, b.signalId))
    .slice(0, itemsPerTalk);
}
