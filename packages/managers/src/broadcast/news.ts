/**
 * What the village is reacting to (D-074): the real news behind a scene, a ticker item or a rumor's
 * storyline, as the one-line summary the interpreter wrote for it. Those summaries were checked
 * before they were stored (MODELORA.md 6.4: short, no URL, no markup, not copied from the headline)
 * and the notice board has always shown them. No headline, link or feed id is published.
 *
 * Nothing new is stored: everything here is read from events and the state already in the log.
 */
import type { StoredEvent, VillageState } from '@modelora/contracts';
import { compareText } from '@modelora/utilities';

import { minuteOf } from '../telling.ts';

type News = VillageState['news'];
type NewsItem = News[string];
type SceneEvent = Extract<StoredEvent, { type: 'scene.narrated' }>;

/** The news known at either end of an hour: what was held as it began, and what came during it. */
export function newsOf(...states: readonly VillageState[]): News {
  return Object.assign({}, ...states.map((state) => state.news)) as News;
}

/**
 * The news the speakers of a scene passed each other where and when they met: every `gossip.spread`
 * at the scene's place and minute from one of them to another. When there were several, the
 * loudest, then the first by id, as the engine picks a pair's topic (7.8).
 */
export function sceneNews(scene: SceneEvent, events: readonly StoredEvent[], news: News): string | undefined {
  const { placeId, atMinute, participantIds } = scene.payload;
  const present = new Set<string>(participantIds);
  const among = (id: string | null): boolean => id !== null && present.has(id);
  const told = events.flatMap((event) => {
    if (event.type !== 'gossip.spread' || event.hourId !== scene.hourId || minuteOf(event) !== atMinute) return [];
    const { payload } = event;
    if (payload.placeId !== placeId || !among(payload.fromId) || !payload.toIds.some(among)) return [];
    const item = news[payload.signalId];
    return item === undefined ? [] : [item];
  });
  return loudest(told)?.summary;
}

function loudest(items: readonly NewsItem[]): NewsItem | undefined {
  return items.toSorted((a, b) => b.loudness - a.loudness || compareText(a.signalId, b.signalId))[0];
}

/**
 * Finds the news an event follows from: a news item is cited, by the id of the event that brought
 * it, as a cause of everything that follows from it.
 */
export function causedBy(news: News): (event: Pick<StoredEvent, 'causes'>) => string | undefined {
  const byEvent = new Map(Object.values(news).map((item) => [item.eventId, item] as const));
  return (event) => loudest(event.causes.flatMap((causeId) => byEvent.get(causeId) ?? []))?.summary;
}
