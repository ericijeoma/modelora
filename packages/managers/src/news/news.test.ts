// S5.1 (reflect the world, with fakes), the News side of S5.5 (the founding cast) and of S5.8 (a
// source that fails is a degradation, never a failed run).
import type { CatalogEntry, FeedItem, HeadlineRecord, StoredEvent } from '@modelora/contracts';
import { TownSystem, overriding, sampleCatalog, sampleCatalogEntry, sampleFeedItem } from '@modelora/testkit';
import { compareText, InvariantError } from '@modelora/utilities';
import { describe, expect, it } from 'vitest';

import { hourToApplyAt, lineTerm, newsManager, searchTerms, termsForHour } from './index.ts';

const EMBER = 'oakhouse.ember.1';
const TITLE = 'Ember 1 turns out to be very good at careful refactoring';

const story = (id: string, createdAt: string, overrides: Partial<FeedItem> = {}): FeedItem =>
  sampleFeedItem({ id, title: TITLE, url: `https://example.org/${id}`, createdAt, fetchedAt: createdAt, ...overrides });

const praise = (key: string, overrides: Partial<HeadlineRecord> = {}): HeadlineRecord => ({
  key,
  subjectId: EMBER,
  houseId: 'oakhouse',
  kind: 'praise',
  valence: 0.6,
  featureKeyword: null,
  effectiveDate: null,
  unknownName: null,
  summary: 'People speak well of the work.',
  ...overrides,
});

const signalsIn = (events: readonly StoredEvent[]): Extract<StoredEvent, { type: 'signal.received' }>[] =>
  events.flatMap((event) => (event.type === 'signal.received' ? [event] : []));

/** A founded village that hears one story about Ember in its second hour. */
function withOneStory(): TownSystem {
  return new TownSystem({
    headlines: (now) => (now.toISOString() >= '2026-12-10T13:00' ? [story('hackernews:1', '2026-12-10T12:40:00.000Z')] : []),
    script: { records: (headlines) => headlines.map((headline) => praise(headline.key)) },
  });
}

describe('what the village is searched for (6.1)', () => {
  it('searches a line by its name as people write it', () => {
    expect(lineTerm('anthropic.claude-opus')).toBe('claude opus');
    expect(lineTerm('openai.gpt')).toBe('gpt');
    expect(lineTerm('plain')).toBe('plain');
  });

  it('asks for every house with someone alive and every living line, once each, in order', async () => {
    const system = new TownSystem();
    const founding = await system.found();
    const state = (await system.eventLog.loadCheckpoint(founding.hour))?.state;
    if (state === undefined) throw new Error('no genesis checkpoint');
    const terms = searchTerms(state);
    expect(terms).toEqual([...terms].sort(compareText));
    expect(new Set(terms).size).toBe(terms.length);
    expect(terms).toEqual(expect.arrayContaining(['oakhouse', 'riverhall', 'stoneyard', 'windmere', 'ember', 'willow', 'flint']));

    // The dead are not searched for, and neither is a house with nobody left.
    const citizens = Object.fromEntries(Object.values(state.citizens).map((citizen) => [citizen.id, citizen.houseId === 'oakhouse' ? { ...citizen, status: 'dead' as const } : citizen]));
    const after = searchTerms({ houses: state.houses, citizens });
    expect(after).not.toContain('oakhouse');
    expect(after).not.toContain('ember');
    expect(after).toContain('riverhall');
  });

  it('sends every term when they fit in one run', () => {
    expect(termsForHour(['a', 'b', 'c'], 7, 3)).toEqual(['a', 'b', 'c']);
    expect(termsForHour(['a', 'b', 'c'], 7, 30)).toEqual(['a', 'b', 'c']);
    expect(termsForHour([], 7, 30)).toEqual([]);
  });

  it('moves a window over the terms so that all are covered in ceil(terms / queries) hours', () => {
    const terms = Array.from({ length: 70 }, (_unused, index) => `term-${String(index).padStart(2, '0')}`);
    expect(termsForHour(terms, 0, 30)).toEqual(terms.slice(0, 30));
    expect(termsForHour(terms, 1, 30)).toEqual(terms.slice(30, 60));
    expect(termsForHour(terms, 2, 30)).toEqual([...terms.slice(60), ...terms.slice(0, 20)]);
    for (const start of [0, 1, 5, 493_000, -4]) {
      const covered = new Set([0, 1, 2].flatMap((offset) => termsForHour(terms, start + offset, 30)));
      expect(covered.size).toBe(70);
    }
    expect(termsForHour(terms, 3, 30)).toHaveLength(30);
  });
});

describe('the hour a signal takes effect in (7.9)', () => {
  it('is the next hour the village has yet to live', () => {
    // Up to date with a lead of two hours: news of 12:07 is felt at 15:00.
    expect(hourToApplyAt({ now: '2026-12-10T12', foundingHour: '2026-12-10T08', lastTick: '2026-12-10T14' })).toBe('2026-12-10T15');
    expect(hourToApplyAt({ now: '2026-12-10T12', foundingHour: '2026-12-10T08', lastTick: '2026-12-10T12' })).toBe('2026-12-10T13');
  });

  it('is the founding hour for a village that has not lived yet', () => {
    expect(hourToApplyAt({ now: '2026-12-10T12', foundingHour: '2026-12-10T12', lastTick: null })).toBe('2026-12-10T12');
    expect(hourToApplyAt({ now: '2026-12-10T12', foundingHour: '2026-12-10T13', lastTick: null })).toBe('2026-12-10T13');
  });

  it('is never an hour already past: a village that fell behind hears the news now', () => {
    expect(hourToApplyAt({ now: '2026-12-10T12', foundingHour: '2026-12-01T00', lastTick: '2026-12-10T08' })).toBe('2026-12-10T12');
    expect(hourToApplyAt({ now: '2026-12-10T12', foundingHour: '2026-12-01T00', lastTick: '2026-12-10T10' })).toBe('2026-12-10T12');
    expect(hourToApplyAt({ now: '2026-12-10T12', foundingHour: '2026-12-01T00', lastTick: '2026-12-10T11' })).toBe('2026-12-10T12');
    expect(hourToApplyAt({ now: '2026-12-10T12', foundingHour: '2026-12-01T00', lastTick: null })).toBe('2026-12-10T12');
  });
});

describe('reflect the world (S5.1)', () => {
  it('before the founding only fills the registry: no signal is stored and nothing is searched for', async () => {
    const system = new TownSystem({ headlines: () => [story('hackernews:1', '2026-12-10T11:40:00.000Z')] });
    const report = await system.news.reflectTheWorld(system.context());
    expect(report).toEqual({ feedItems: { openrouter: 12 }, signalsByKind: {}, itemsRejected: 0, holdsOpened: 0, holdsOpen: 0, eventsWritten: 0, degradations: [] });
    expect(await system.eventLog.readAfter(0, 100)).toEqual([]);
    expect(await system.interpreting.registeredModels()).toHaveLength(12);
    expect(system.model.calls).toEqual([]);
  });

  it('appends what the model made of a headline as a signal the village hears in its next hour', async () => {
    const system = withOneStory();
    await system.found();
    await system.run();
    system.wait(1);

    const report = await system.news.reflectTheWorld(system.context());
    expect(report.feedItems).toEqual({ openrouter: 12, hackernews: 1 });
    expect(report.signalsByKind).toEqual({ praise: 1 });
    expect(report.eventsWritten).toBe(1);
    expect(report.itemsRejected).toBe(0);
    expect(report.degradations).toEqual([]);

    // The village has lived up to 14:00, so the news of 13:07 is felt at 15:00.
    const [event, ...others] = signalsIn(await system.eventLog.readByHourRange('2026-12-10T12', '2026-12-10T20'));
    expect(others).toEqual([]);
    expect(event?.hourId).toBe('2026-12-10T15');
    expect(event?.causes).toEqual([]);
    expect(event?.payload.applyAt).toBe('2026-12-10T15');
    expect(event?.payload.signal).toMatchObject({ kind: 'praise', subjectId: EMBER, revision: 0, observedHour: '2026-12-10T13', summary: 'People speak well of the work.' });
    // The model's subject is a registered model, so the signal carries the portrait the rules drew of it.
    expect(event?.payload.signal.data).toMatchObject({ portrait: { id: EMBER, houseId: 'oakhouse' } });
  });

  it('never stores the headline itself or its address (6.1)', async () => {
    const system = withOneStory();
    await system.found();
    await system.runHourly(3);
    const stored = JSON.stringify(await system.eventLog.readAfter(0, 10_000));
    expect(signalsIn(await system.eventLog.readAfter(0, 10_000))).toHaveLength(1);
    expect(stored).not.toContain(TITLE);
    expect(stored).not.toContain('careful refactoring');
    expect(stored).not.toContain('https://example.org');
  });

  it('hands the titles to the model as data and asks only about what the village holds', async () => {
    const system = withOneStory();
    await system.found();
    await system.run();
    system.wait(1);
    await system.news.reflectTheWorld(system.context());
    const call = system.model.calls.find((made) => made.task === 'interpreting');
    expect(call?.formName).toBe('headline_records');
    expect(call?.messages.at(-1)?.content).toContain(TITLE);
  });

  it('asks for a headline once: a second run in the same hour stores nothing new', async () => {
    const system = withOneStory();
    await system.found();
    await system.run();
    system.wait(1);
    await system.news.reflectTheWorld(system.context());
    const again = await system.news.reflectTheWorld(system.context());
    expect(again.feedItems).toEqual({ openrouter: 12, hackernews: 0 });
    expect(again.eventsWritten).toBe(0);
    expect(signalsIn(await system.eventLog.readAfter(0, 10_000))).toHaveLength(1);
  });

  it('reads the most discussed headlines when there are more than one request may hold', async () => {
    const many = Array.from({ length: 26 }, (_unused, index) => story(`hackernews:${String(index)}`, '2026-12-10T12:40:00.000Z', { points: index, title: `Story number ${String(index)} about Ember 1` }));
    const system = new TownSystem({ headlines: (now) => (now.toISOString() >= '2026-12-10T13:00' ? many : []) });
    await system.found();
    await system.run();
    system.wait(1);
    const report = await system.news.reflectTheWorld(system.context());
    expect(report.feedItems.hackernews).toBe(26);
    const asked = system.model.calls.find((made) => made.task === 'interpreting')?.messages.at(-1)?.content ?? '';
    expect(asked).toContain('Story number 25 about');
    expect(asked).toContain('Story number 6 about');
    expect(asked).not.toContain('Story number 5 about');
  });

  it('does nothing at all while the village is paused', async () => {
    const system = withOneStory();
    await system.found();
    await system.eventLog.setPaused(true);
    system.wait(2);
    const report = await system.news.reflectTheWorld(system.context());
    expect(report).toEqual({ feedItems: {}, signalsByKind: {}, itemsRejected: 0, holdsOpened: 0, holdsOpen: 0, eventsWritten: 0, degradations: [] });
    expect(system.model.calls).toEqual([]);
  });

  it('skips a source that is switched off', async () => {
    const system = withOneStory();
    const sources = system.feedsConfig.sources.map((source) => (source.id === 'hackernews' ? { ...source, enabled: false } : source));
    const news = newsManager({ sources, maxHeadlinesPerRun: 20 })({ feeds: system.feeds, interpreting: system.interpreting, eventLog: system.eventLog, rules: system.rules });
    await system.found();
    system.wait(1);
    expect((await news.reflectTheWorld(system.context())).feedItems).toEqual({ openrouter: 12 });
  });

  it('records a catalog id the rules cannot read, once', async () => {
    const odd: CatalogEntry = sampleCatalogEntry({ id: 'nohouse', name: 'nohouse' });
    const system = new TownSystem({ catalog: () => [...sampleCatalog(12), odd] });
    const first = await system.news.reflectTheWorld(system.context());
    expect(first.eventsWritten).toBe(1);
    const [event] = await system.eventLog.readByType('identity.unclassified', '2026-12-10T12', '2026-12-10T12');
    expect(event?.payload.catalogId).toBe('nohouse');
    expect(event?.causes).toEqual([]);
    expect(event?.hourId).toBe('2026-12-10T12');
    system.wait(1);
    expect((await system.news.reflectTheWorld(system.context())).eventsWritten).toBe(0);
  });
});

describe('a source that fails (S5.8, 12.2)', () => {
  it('is a degradation, and the rest of the run goes on', async () => {
    const system = withOneStory();
    await system.found();
    await system.run();
    system.wait(1);
    system.feeds.fail('openrouter');
    const report = await system.news.reflectTheWorld(system.context());
    expect(report.degradations).toEqual([{ dependency: 'feeds', target: 'openrouter', reason: expect.any(String) as string, count: 1 }]);
    expect(report.feedItems).toEqual({ hackernews: 1 });
    expect(report.signalsByKind).toEqual({ praise: 1 });
  });

  it('counts each failed source by itself', async () => {
    const system = withOneStory();
    await system.found();
    system.wait(1);
    system.feeds.fail('openrouter');
    system.feeds.fail('hackernews');
    const report = await system.news.reflectTheWorld(system.context());
    expect(report.degradations.map(({ dependency, target }) => `${dependency}/${target}`)).toEqual(['feeds/openrouter', 'feeds/hackernews']);
    expect(report.feedItems).toEqual({});
    expect(report.eventsWritten).toBe(0);
  });

  it('passes on the degradation of a model that cannot be reached, and stores no signal from the headlines', async () => {
    const system = withOneStory();
    await system.found();
    await system.run();
    system.wait(1);
    system.model.setMode('rate-limited');
    const report = await system.news.reflectTheWorld(system.context());
    expect(report.degradations.some((degradation) => degradation.dependency === 'model')).toBe(true);
    expect(report.signalsByKind).toEqual({});
    expect(report.eventsWritten).toBe(0);
  });

  it('lets a failure that is not the outside world through as the bug it is', async () => {
    const system = withOneStory();
    await system.found();
    system.wait(1);
    const broken = overriding(system.feeds, { fetchCatalog: () => Promise.reject(new TypeError('a bug')) });
    const news = newsManager(system.feedsConfig)({ feeds: broken, interpreting: system.interpreting, eventLog: system.eventLog, rules: system.rules });
    await expect(news.reflectTheWorld(system.context())).rejects.toThrow(TypeError);
  });
});

describe('the founding cast (S5.5, 6.2)', () => {
  it('ranks the registered lines by the stories told of them', async () => {
    const system = new TownSystem({ storyCounts: { flint: 40, willow: 12, heron: 3 } });
    const proposal = await system.news.proposeFoundingCast(system.context());
    expect(proposal.linesConsidered).toBe(12);
    expect(proposal.cast).toHaveLength(12);
    expect(proposal.cast.slice(0, 3).map((portrait) => portrait.id)).toEqual(['stoneyard.flint.1', 'riverhall.willow.1', 'windmere.heron.1']);
    expect(proposal.stories.slice(0, 4)).toEqual([40, 12, 3, 0]);
    // The first look at the catalog is the baseline: the models are registered and nobody is announced.
    expect(await system.eventLog.readAfter(0, 100)).toEqual([]);
  });

  it('cannot rank without a headline search to count stories with', async () => {
    const system = new TownSystem();
    const sources = system.feedsConfig.sources.filter((source) => source.kind === 'data');
    const news = newsManager({ sources, maxHeadlinesPerRun: 20 })({ feeds: system.feeds, interpreting: system.interpreting, eventLog: system.eventLog, rules: system.rules });
    await expect(news.proposeFoundingCast(system.context())).rejects.toThrow(InvariantError);
  });

  it('does not hide a source that is down at the founding: the owner must see it', async () => {
    const system = new TownSystem();
    system.feeds.fail('openrouter');
    await expect(system.news.proposeFoundingCast(system.context())).rejects.toThrow(/openrouter/);
  });
});

describe('holds (6.4)', () => {
  it('counts the holds that wait for the owner and releases one by id', async () => {
    // Half of the catalog vanishing at once is a glitch until the owner says otherwise.
    const system = new TownSystem({ catalog: (now) => (now.toISOString() >= '2026-12-10T14:00' ? sampleCatalog(40).slice(0, 12) : sampleCatalog(40)) });
    await system.found();
    await system.runHourly(2);
    const report = await system.news.reflectTheWorld(system.context());
    expect(report.holdsOpened).toBe(1);
    expect(report.holdsOpen).toBe(1);
    const [hold] = await system.interpreting.openHolds();
    if (hold === undefined) throw new Error('no hold was opened');
    const released = await system.news.releaseHold(system.context(), hold.id);
    expect(released).toMatchObject({ id: hold.id, status: 'released', resolvedHour: '2026-12-10T14' });
    expect(await system.interpreting.openHolds()).toEqual([]);
    await expect(system.news.releaseHold(system.context(), hold.id)).rejects.toThrow(InvariantError);
  });
});
