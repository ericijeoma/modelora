// The forms the viewer is given (9.4), built from small hand-made villages so that every rule of
// their making can be seen: what is listed, in what order, and what is left out.
import type { Citizen, Founding, Rules, SimulatingEngine, StoredEvent, VillageState } from '@modelora/contracts';
import type { PublishedCitizenProfile, PublishedPlaceGeometry } from '@modelora/contracts/published';
import { createSimulatingEngine } from '@modelora/engines';
import { SAMPLE_HOUR, overriding, rulesWith, sampleActionEvent, sampleCitizen, sampleHash, sampleHouse, samplePlace, sampleState, sampleStoryline, shippedRules } from '@modelora/testkit';
import { InvariantError } from '@modelora/utilities';
import { describe, expect, it } from 'vitest';

import type { Telling } from '../telling.ts';
import { citizenProfile, publishedHour, publishedScene, publishedState, publishedStoryline, seasonOf } from './publish.ts';

const rules = shippedRules();
const founding: Founding = { hour: '2026-12-10T12', seed: 'publish-test' };

/** Citizens keyed by id, in the order given: never the order of their ids, unless the caller wants that. */
const keyed = <T extends { id: string }>(...items: T[]): Record<string, T> => Object.fromEntries(items.map((item) => [item.id, item]));

type Action = Extract<StoredEvent, { type: 'action.performed' }>;
let stored = 0;
function action(payload: Partial<Action['payload']>, id?: string): Action {
  stored += 1;
  const sample = sampleActionEvent();
  return { ...sample, id: id ?? sampleHash(0x2000 + stored), seq: stored, payload: { ...sample.payload, ...payload } };
}

function scene(sceneKey: string, id: string): Extract<StoredEvent, { type: 'scene.narrated' }> {
  stored += 1;
  return {
    id,
    seq: stored,
    hourId: SAMPLE_HOUR,
    at: `${SAMPLE_HOUR}:10Z`,
    type: 'scene.narrated',
    schemaVersion: 1,
    rulesVersion: rules.version,
    causes: [sampleHash(0x02)],
    payload: { sceneKey, placeId: 'square', atMinute: 10, participantIds: ['oakhouse.ember.2'], lines: [{ speakerId: 'oakhouse.ember.2', text: 'A fine day.' }, { speakerId: 'oakhouse.flint.1', text: 'It is.' }], source: 'template', modelId: null, score: 4, loudness: 0 },
  };
}

function redaction(targetEventId: string, lineIndex: number | null, replacement: string): Extract<StoredEvent, { type: 'moderation.redacted' }> {
  stored += 1;
  return { id: sampleHash(0x3000 + stored), seq: stored, hourId: SAMPLE_HOUR, at: `${SAMPLE_HOUR}:59Z`, type: 'moderation.redacted', schemaVersion: 1, rulesVersion: rules.version, causes: [targetEventId], payload: { targetEventId, lineIndex, reason: 'owner request', replacement } };
}

function gossip(signalId: string, fromId: string | null, toIds: string[], given: { minute?: number; placeId?: string; hourId?: string } = {}): Extract<StoredEvent, { type: 'gossip.spread' }> {
  stored += 1;
  const hourId = given.hourId ?? SAMPLE_HOUR;
  const at = `${hourId}:${String(given.minute ?? 10).padStart(2, '0')}Z`;
  return { id: sampleHash(0x4000 + stored), seq: stored, hourId, at, type: 'gossip.spread', schemaVersion: 1, rulesVersion: rules.version, causes: [sampleHash(0x02)], payload: { signalId, fromId, toIds, placeId: given.placeId ?? 'square' } };
}

/** A piece of news the village holds, brought by the event `eventId`. */
function newsItem(signalId: string, loudness: number, summary: string, eventId = sampleHash(0x5000 + loudness)): VillageState['news'][string] {
  return { signalId, eventId, kind: 'update', subjectId: 'oakhouse.ember.2', houseId: 'oakhouse', valence: 0, loudness, heard: loudness, summary, applyAt: SAMPLE_HOUR };
}

const newsBy = (...items: VillageState['news'][string][]): VillageState['news'] => Object.fromEntries(items.map((item) => [item.signalId, item]));

describe('the season of an hour', () => {
  it('refuses a calendar in which a month belongs to no season', () => {
    const broken = rulesWith((edited) => {
      edited.calendar.seasons.winter = [1, 2];
    });
    expect(seasonOf(broken, '2026-11-30T23')).toBe('autumn');
    const ask = (): unknown => seasonOf(broken, '2026-12-01T00');
    expect(ask).toThrow(InvariantError);
    expect(ask).toThrow('no season holds this month');
    const thrown = ((): InvariantError => {
      try {
        ask();
      } catch (error) {
        if (!(error instanceof InvariantError)) throw error;
        return error;
      }
      throw new Error('expected an InvariantError');
    })();
    expect(thrown.context).toEqual({ month: 12 });
  });
});

describe('the village as an hour begins: states/{hourId}', () => {
  const geometry = (id: string): PublishedPlaceGeometry => ({ id, type: 'house_hall', x: 3, y: 4, width: 5, height: 6, form: 'building', spots: [] });
  const described: string[] = [];
  const simulating: SimulatingEngine = overriding(createSimulatingEngine(), {
    describePlace: (given, place) => {
      expect(given).toBe(rules);
      described.push(place.id);
      return geometry(place.id);
    },
  });
  const publish = (state: VillageState, hourId = SAMPLE_HOUR): ReturnType<typeof publishedState> => publishedState({ hourId, state, founding, rules, simulating });

  it('numbers the day from the founding, and never below 1', () => {
    expect(publish(sampleState()).day).toBe(13);
    expect(publish(sampleState(), '2026-12-10T12').day).toBe(1);
    expect(publish(sampleState(), '2026-12-11T00').day).toBe(2);
    // The genesis state is published for the hour before the founding, which may be the day before.
    expect(publishedState({ hourId: '2026-12-09T23', state: sampleState(), founding: { ...founding, hour: '2026-12-10T00' }, rules, simulating }).day).toBe(1);
  });

  it('carries the weather, the mood and the mayor', () => {
    const state = sampleState({ weather: 'snow', townMood: 'festive', mayorId: 'oakhouse.flint.1' });
    expect(publish(state)).toMatchObject({ hourId: SAMPLE_HOUR, weather: 'snow', mood: 'festive', mayorId: 'oakhouse.flint.1' });
    expect(publish(sampleState()).mayorId).toBeNull();
  });

  it('lists the living in id order, with where they stand only while they live in town', () => {
    const fearful = { joy: 0, pride: 0, envy: 0, fear: 72, sadness: 0, anger: 0, shame: 0, grief: 0 };
    const zed = sampleCitizen({ id: 'oakhouse.zed.1', displayName: 'Zed', shownMood: { dominant: 'fear', emotions: fearful }, position: { placeId: 'square', spotId: 'stand-1', x: 7, y: 8 } });
    const gone = sampleCitizen({ id: 'oakhouse.moss.1', displayName: 'Moss', status: 'dead', diedHour: '2026-12-20T10' });
    const away = sampleCitizen({ id: 'oakhouse.fern.1', displayName: 'Fern', residence: 'outskirts', job: null, position: { placeId: 'gate', spotId: 'stand-1', x: 1, y: 1 } });
    const ill = sampleCitizen({ id: 'oakhouse.amy.1', displayName: 'Amy', status: 'ill', illness: { cause: 'outage', sinceHour: '2026-12-22T09', untilHour: '2026-12-23T00', retirementDate: null }, position: null });
    const { citizens } = publish(sampleState({ citizens: keyed(zed, gone, away, ill) }));
    expect(citizens.map((citizen) => citizen.id)).toEqual(['oakhouse.amy.1', 'oakhouse.fern.1', 'oakhouse.zed.1']);
    expect(citizens[0]).toMatchObject({ name: 'Amy', status: 'ill', residence: 'town', position: null, dominantEmotion: null, emotionStrength: 0 });
    expect(citizens[1]).toMatchObject({ name: 'Fern', residence: 'outskirts', job: null, position: null });
    expect(citizens[2]).toEqual({
      id: 'oakhouse.zed.1',
      name: 'Zed',
      houseId: 'oakhouse',
      job: 'builder',
      status: 'alive',
      residence: 'town',
      bornHour: '2026-12-10T12',
      position: { placeId: 'square', spotId: 'stand-1', x: 7, y: 8 },
      dominantEmotion: 'fear',
      emotionStrength: 72,
      bodyVariant: citizens[2]?.bodyVariant,
    });
    expect([0, 1, 2, 3]).toContain(citizens[2]?.bodyVariant);
  });

  it('lists houses, places and storylines in id order', () => {
    const state = sampleState({
      houses: keyed(sampleHouse({ id: 'windmere', name: 'Windmere', emblem: 'wave', colour: '#0072B2', standing: 61, wealth: 44 }), sampleHouse({ id: 'stoneyard', name: 'Stoneyard' }), sampleHouse()),
      places: keyed(samplePlace({ id: 'tavern', type: 'tavern', state: 'crowded' }), samplePlace({ id: 'oakhouse-hall', type: 'house_hall', houseId: 'oakhouse', plotIndex: 0 }), samplePlace({ id: 'gate', type: 'gate' })),
      storylines: keyed(sampleStoryline({ id: sampleHash(0x59) }), sampleStoryline({ id: sampleHash(0x51), type: 'rivalry', stage: 'spark', tension: 55, subjectIds: ['oakhouse.ember.2', 'oakhouse.flint.1'] }), sampleStoryline({ id: sampleHash(0x55) })),
    });
    described.length = 0;
    const published = publish(state);
    expect(published.houses.map((house) => house.id)).toEqual(['oakhouse', 'stoneyard', 'windmere']);
    expect(published.houses[2]).toEqual({ id: 'windmere', name: 'Windmere', emblem: 'wave', colour: '#0072B2', standing: 61, wealth: 44 });
    expect(published.places.map((place) => place.id)).toEqual(['gate', 'oakhouse-hall', 'tavern']);
    expect(published.storylines.map((storyline) => storyline.id)).toEqual([sampleHash(0x51), sampleHash(0x55), sampleHash(0x59)]);
    expect(published.storylines[0]).toEqual({ id: sampleHash(0x51), type: 'rivalry', stage: 'spark', tension: 55, subjectIds: ['oakhouse.ember.2', 'oakhouse.flint.1'], openedHour: SAMPLE_HOUR });
    expect(publishedStoryline(sampleStoryline(), {})).toEqual({ id: sampleHash(0x51), type: 'newcomer', stage: 'arrival', tension: 40, subjectIds: ['oakhouse.ember.2'], openedHour: SAMPLE_HOUR });
  });

  it("names the stranger a rumor is about and says what news is behind it, while the rumor goes round (D-074)", () => {
    const rumor: VillageState['rumors'][string] = { id: sampleHash(0x61), signalId: sampleHash(0x62), stranger: { id: 'stranger.showhnwren', name: 'Show HN: Wren', houseId: null }, summary: 'A small tool called Wren is shown to the town.', startedHour: SAMPLE_HOUR, fadesAt: '2027-01-05T14' };
    const story = sampleStoryline({ id: sampleHash(0x52), type: 'rumor', stage: 'whispers', subjectIds: ['stranger.showhnwren'], anchorId: rumor.id });
    const plain = { id: sampleHash(0x52), type: 'rumor', stage: 'whispers', tension: 40, subjectIds: ['stranger.showhnwren'], openedHour: SAMPLE_HOUR };
    expect(publishedStoryline(story, { [rumor.id]: rumor })).toEqual({ ...plain, stranger: { id: 'stranger.showhnwren', name: 'Show HN: Wren' }, about: 'A small tool called Wren is shown to the town.' });
    // A rumor that names nobody still says what it is about.
    expect(publishedStoryline(story, { [rumor.id]: { ...rumor, stranger: null } })).toEqual({ ...plain, about: 'A small tool called Wren is shown to the town.' });
    // Once the rumor has faded, nothing is said of it.
    expect(publishedStoryline(story, {})).toEqual(plain);
    // Only a rumor's storyline speaks for its anchor.
    expect(publishedStoryline({ ...story, type: 'decline' }, { [rumor.id]: rumor })).toEqual({ ...plain, type: 'decline' });
    expect(publish(sampleState({ storylines: keyed(story), rumors: { [rumor.id]: rumor } })).storylines).toEqual([{ ...plain, stranger: { id: 'stranger.showhnwren', name: 'Show HN: Wren' }, about: 'A small tool called Wren is shown to the town.' }]);
  });

  it('gives the geometry of a place on a plot, which only the engine knows, and none for the fixed places of the map', () => {
    described.length = 0;
    const state = sampleState({ places: keyed(samplePlace({ id: 'tavern', type: 'tavern', state: 'crowded' }), samplePlace({ id: 'oakhouse-hall', type: 'house_hall', houseId: 'oakhouse', plotIndex: 0 })) });
    const { places } = publish(state);
    expect(places).toEqual([
      { id: 'oakhouse-hall', type: 'house_hall', state: 'open', houseId: 'oakhouse', geometry: geometry('oakhouse-hall') },
      { id: 'tavern', type: 'tavern', state: 'crowded', houseId: null, geometry: null },
    ]);
    expect(described).toEqual(['oakhouse-hall']);
  });

  it('lists the headstones as they stand', () => {
    const stone = { citizenId: 'oakhouse.moss.1', name: 'Moss', houseId: 'oakhouse', bornHour: '2026-12-10T12', diedHour: '2026-12-20T10' };
    const later = { citizenId: 'oakhouse.alder.1', name: 'Alder', houseId: 'oakhouse', bornHour: '2026-12-11T09', diedHour: '2026-12-21T10' };
    expect(publish(sampleState({ graveyard: [stone, later] })).headstones).toEqual([stone, later]);
    expect(publish(sampleState()).headstones).toEqual([]);
  });

  it('posts the rumors, then what the calendar announces, each in id order and cut at 200 characters', () => {
    const rumor = (id: string, summary: string, startedHour: string): VillageState['rumors'][string] => ({ id, signalId: sampleHash(0x62), stranger: null, summary, startedHour, fadesAt: '2027-01-05T14' });
    const happening = (id: string, kind: VillageState['calendarEvents'][string]['kind'], placeId: string | null, startedHour: string): VillageState['calendarEvents'][string] => ({ id, kind, placeId, subjectIds: [], startedHour, endsAt: '2026-12-22T23' });
    const longPlace = `z${'a'.repeat(250)}`;
    const state = sampleState({
      places: { ...sampleState().places, [longPlace]: samplePlace({ id: longPlace }) },
      rumors: keyed(rumor(sampleHash(0x69), 'x'.repeat(300), '2026-12-21T09'), rumor(sampleHash(0x61), 'A stranger is on the road.', '2026-12-20T08')),
      calendarEvents: keyed(happening(sampleHash(0x49), 'founders_festival', 'oakhouse-hall', '2026-12-22T08'), happening(sampleHash(0x45), 'market_day', longPlace, '2026-12-22T09'), happening(sampleHash(0x41), 'rest_day', null, '2026-12-22T00')),
    });
    expect(publish(state).notices).toEqual([
      { kind: 'rumor', text: 'A stranger is on the road.', sinceHour: '2026-12-20T08' },
      { kind: 'rumor', text: 'x'.repeat(200), sinceHour: '2026-12-21T09' },
      { kind: 'announcement', text: 'rest day at the village', sinceHour: '2026-12-22T00' },
      { kind: 'announcement', text: `market day at the z${'a'.repeat(181)}`, sinceHour: '2026-12-22T09' },
      { kind: 'announcement', text: 'founders festival at the hall of Oakhouse', sinceHour: '2026-12-22T08' },
    ]);
    expect(publish(sampleState({ rumors: {}, calendarEvents: {} })).notices).toEqual([]);
  });
});

describe('a narrated scene as published', () => {
  const told = scene(sampleHash(0x81), sampleHash(0x82));

  it('carries the scene as it was told', () => {
    expect(publishedScene(told, [told], {})).toEqual({
      id: sampleHash(0x82),
      hourId: SAMPLE_HOUR,
      atMinute: 10,
      placeId: 'square',
      participantIds: ['oakhouse.ember.2'],
      lines: [{ speakerId: 'oakhouse.ember.2', text: 'A fine day.' }, { speakerId: 'oakhouse.flint.1', text: 'It is.' }],
      score: 4,
    });
  });

  it('replaces one line, or all of them, when the owner redacts (15.4)', () => {
    expect(publishedScene(told, [told, redaction(told.id, 1, '[removed]')], {}).lines).toEqual([{ speakerId: 'oakhouse.ember.2', text: 'A fine day.' }, { speakerId: 'oakhouse.flint.1', text: '[removed]' }]);
    expect(publishedScene(told, [told, redaction(told.id, null, '[removed]')], {}).lines).toEqual([{ speakerId: 'oakhouse.ember.2', text: '[removed]' }, { speakerId: 'oakhouse.flint.1', text: '[removed]' }]);
    // A redaction of another scene changes nothing here.
    expect(publishedScene(told, [told, redaction(sampleHash(0x83), null, '[removed]')], {}).lines.map((line) => line.text)).toEqual(['A fine day.', 'It is.']);
    // Redactions add up, the later over the earlier.
    expect(publishedScene(told, [redaction(told.id, 0, '[first]'), redaction(told.id, 0, '[second]'), redaction(told.id, 1, '[other]')], {}).lines.map((line) => line.text)).toEqual(['[second]', '[other]']);
  });

  describe('what the scene is about (D-074)', () => {
    const EMBER = 'oakhouse.ember.2';
    const FLINT = 'oakhouse.flint.1';
    const WREN = 'oakhouse.wren.1';
    const pair = { ...told, payload: { ...told.payload, participantIds: [EMBER, FLINT] } };
    const [quiet, loud, alsoLoud] = [sampleHash(0x91), sampleHash(0x93), sampleHash(0x92)];
    const news = newsBy(newsItem(quiet, 2, 'A quiet piece of news.'), newsItem(loud, 6, 'A loud piece of news.'), newsItem(alsoLoud, 6, 'Another loud piece of news.'));
    const aboutOf = (events: StoredEvent[]): string | undefined => publishedScene(pair, [pair, ...events], news).about;

    it('is the news one speaker told another where and when they met', () => {
      expect(aboutOf([gossip(quiet, EMBER, [FLINT])])).toBe('A quiet piece of news.');
      expect(aboutOf([gossip(quiet, FLINT, [WREN, EMBER])])).toBe('A quiet piece of news.');
    });

    it('is the loudest of what they told each other, then the first by id', () => {
      expect(aboutOf([gossip(quiet, EMBER, [FLINT]), gossip(loud, FLINT, [EMBER])])).toBe('A loud piece of news.');
      expect(aboutOf([gossip(loud, EMBER, [FLINT]), gossip(alsoLoud, FLINT, [EMBER])])).toBe('Another loud piece of news.');
    });

    it('is nothing they did not tell each other there and then, nor news the village no longer holds', () => {
      const elsewhere = [
        gossip(loud, EMBER, [FLINT], { minute: 11 }),
        gossip(loud, EMBER, [FLINT], { placeId: 'market' }),
        gossip(loud, EMBER, [FLINT], { hourId: '2026-12-22T15' }),
        gossip(loud, WREN, [FLINT]),
        gossip(loud, EMBER, [WREN]),
        gossip(loud, null, [FLINT]),
        gossip(sampleHash(0x99), EMBER, [FLINT]),
      ];
      expect(aboutOf(elsewhere)).toBeUndefined();
      expect(publishedScene(pair, [pair, ...elsewhere], news)).not.toHaveProperty('about');
    });
  });
});

describe('the script of an hour: hours/{hourId}', () => {
  const EMBER = 'oakhouse.ember.2';
  const FLINT = 'oakhouse.flint.1';
  /** Ember stands at (9, 50) in the workshop row and Flint at (38, 20) in the school. */
  const before = sampleState();
  const script = (events: StoredEvent[], given: { before?: VillageState; after?: VillageState; rules?: Rules; hourId?: string } = {}): ReturnType<typeof publishedHour> =>
    publishedHour({ hourId: given.hourId ?? SAMPLE_HOUR, founding, before: given.before ?? before, after: given.after ?? given.before ?? before, events, rules: given.rules ?? rules });

  it('numbers the day from the founding, never below 1, and starts at revision 1', () => {
    expect(script([])).toMatchObject({ hourId: SAMPLE_HOUR, rev: 1, day: 13, actions: [], scenes: [], ticker: [], hints: [] });
    expect(publishedHour({ hourId: '2026-12-09T23', founding: { ...founding, hour: '2026-12-10T00' }, before, after: before, events: [], rules }).day).toBe(1);
  });

  it('carries each action as it was performed', () => {
    const performed = action({ citizenId: EMBER, verb: 'talk', placeId: 'square', spotId: 'stand-2', startMinute: 12, walkMinutes: 1.5, durationMinutes: 20, path: [[9, 50], [9, 40], [20, 40]], partnerId: FLINT });
    const [published] = script([performed]).actions;
    expect(script([performed]).actions).toEqual([
      { id: performed.id, citizenId: EMBER, verb: 'talk', placeId: 'square', spotId: 'stand-2', startMinute: 12, walkMinutes: 1.5, durationMinutes: 20, path: [[9, 50], [9, 40], [20, 40]], partnerId: FLINT, teleport: false, caption: published?.caption, says: published?.says },
    ]);
    // Not part of a told scene, so the citizen has small talk to say (D-067).
    expect(published?.says).toMatch(/\S/);
  });

  it('gives no small talk to an action that is part of a told scene, and some to one that is not (D-067)', () => {
    const inScene = action({ citizenId: EMBER, verb: 'talk', sceneKey: sampleHash(0x5c), partnerId: FLINT });
    const alone = action({ citizenId: FLINT, verb: 'work', sceneKey: null, partnerId: null });
    const told = scene(sampleHash(0x5c), sampleHash(0x5d));
    const { actions } = script([inScene, alone, told]);
    expect(actions.map((published) => published.says === undefined)).toEqual([true, false]);
    // An action whose scene was not told speaks all the same.
    expect(script([inScene]).actions[0]?.says).toMatch(/\S/);
  });

  it('marks a walk that begins anywhere but where the citizen was last seen (10.6)', () => {
    const teleports = (events: StoredEvent[], given?: Parameters<typeof script>[1]): boolean[] => script(events, given).actions.map((entry) => entry.teleport);
    // From where Ember stands: no jump. One tile off in either direction: a jump.
    expect(teleports([action({ citizenId: EMBER, path: [[9, 50], [9, 40]] })])).toEqual([false]);
    expect(teleports([action({ citizenId: EMBER, path: [[8, 50], [8, 40]] })])).toEqual([true]);
    expect(teleports([action({ citizenId: EMBER, path: [[9, 49], [9, 40]] })])).toEqual([true]);
    // Staying on the spot is no walk, and no jump.
    expect(teleports([action({ citizenId: EMBER, path: [] })])).toEqual([false]);
    // The next walk begins where the last one ended, and after a stay where the citizen still is.
    expect(teleports([action({ citizenId: EMBER, path: [[9, 50], [9, 40]] }), action({ citizenId: EMBER, path: [[9, 40], [3, 40]] }), action({ citizenId: EMBER, path: [] }), action({ citizenId: EMBER, path: [[3, 40], [3, 30]] }), action({ citizenId: EMBER, path: [[9, 40], [9, 50]] })])).toEqual([false, false, false, false, true]);
  });

  it('puts in place someone the viewer has not seen in town: a newcomer, or a citizen back from the outskirts', () => {
    const away = sampleCitizen({ id: 'oakhouse.fern.1', displayName: 'Fern', residence: 'outskirts', position: { placeId: 'gate', spotId: 'stand-1', x: 1, y: 1 } });
    const state = sampleState({ citizens: { ...before.citizens, [away.id]: away } });
    const hour = script([action({ citizenId: away.id, path: [[1, 1], [1, 9]] }), action({ citizenId: 'oakhouse.wren.1', path: [[0, 5], [4, 5]] })], { before: state });
    expect(hour.actions.map((entry) => entry.teleport)).toEqual([true, true]);
  });

  it('captions an action with one of the captions of its verb, chosen by the event id', () => {
    const captioned = rulesWith((edited) => {
      edited.templates.captions.work = ['first: {actor}', 'second: {actor}'];
    });
    // The first eight hex digits decide: 1 is odd, whatever follows.
    const odd = action({ citizenId: EMBER }, `00000001${'0'.repeat(24)}`);
    const even = action({ citizenId: EMBER }, `00000002${'f'.repeat(24)}`);
    expect(script([odd, even], { rules: captioned }).actions.map((entry) => entry.caption)).toEqual(['second: Ember 2', 'first: Ember 2']);
  });

  it('fills a caption with the names of the actor, the partner and the place, and reads well whatever slot it uses', () => {
    const captioned = rulesWith((edited) => {
      edited.templates.captions.talk = ['{actor}|{partner}|{place}|{subject}|{house}|{summary}|{day}|{count}|{name}'];
      edited.templates.captions.work = [`${'w'.repeat(190)} {actor} at {place}`];
      edited.templates.captions.rest = [];
    });
    const hour = script([action({ citizenId: EMBER, verb: 'talk', placeId: 'oakhouse-hall', partnerId: FLINT }), action({ citizenId: FLINT, verb: 'talk', placeId: 'square', partnerId: null }), action({ citizenId: EMBER, verb: 'work' }), action({ citizenId: EMBER, verb: 'rest' })], { rules: captioned });
    expect(hour.actions.map((entry) => entry.caption)).toEqual([
      'Ember 2|Flint|the hall of Oakhouse|Ember 2|a house|something happened|1|1|Ember 2',
      'Flint|someone|the square|Flint|a house|something happened|1|1|Flint',
      `${'w'.repeat(190)} Ember 2 a`,
      '',
    ]);
  });

  it('hints at a scene where its action ends, from its start to its end, capped at the hour', () => {
    const key = sampleHash(0x81);
    const hint = (payload: Partial<Action['payload']>, events: StoredEvent[] = []): ReturnType<typeof publishedHour>['hints'] => script([action({ citizenId: EMBER, placeId: 'square', sceneKey: key, score: 3, ...payload }), ...events]).hints;
    expect(hint({ startMinute: 5, walkMinutes: 2.4, durationMinutes: 20, path: [[9, 50], [9, 40], [20, 40]] })).toEqual([{ fromMinute: 5, toMinute: 28, placeId: 'square', x: 20, y: 40, score: 3, citizenIds: [EMBER], sceneId: null }]);
    expect(hint({ startMinute: 50, walkMinutes: 0.3, durationMinutes: 30, path: [] })).toEqual([{ fromMinute: 50, toMinute: 60, placeId: 'square', x: 9, y: 50, score: 3, citizenIds: [EMBER], sceneId: null }]);
    // Once the scene is narrated the hint names it.
    expect(hint({ startMinute: 5, walkMinutes: 0, durationMinutes: 20, path: [] }, [scene(key, sampleHash(0x82)), scene(sampleHash(0x8a), sampleHash(0x8b))])).toMatchObject([{ toMinute: 25, sceneId: sampleHash(0x82) }]);
  });

  it('gives no hint for an action that is no scene, or for one by someone who is nowhere', () => {
    expect(script([action({ citizenId: EMBER, sceneKey: null })]).hints).toEqual([]);
    expect(script([action({ citizenId: 'oakhouse.wren.1', sceneKey: sampleHash(0x81), path: [] })]).hints).toEqual([]);
  });

  it('gathers the actions of one scene into one hint: the earliest start, the latest end, the highest score, each citizen once', () => {
    const key = sampleHash(0x81);
    const hour = script([
      action({ citizenId: EMBER, placeId: 'square', sceneKey: key, startMinute: 20, walkMinutes: 0, durationMinutes: 20, score: 3, path: [[9, 50], [20, 40]] }),
      action({ citizenId: FLINT, placeId: 'square', sceneKey: key, startMinute: 10, walkMinutes: 0, durationMinutes: 25, score: 5, path: [[38, 20], [21, 40]] }),
      action({ citizenId: EMBER, placeId: 'square', sceneKey: key, startMinute: 15, walkMinutes: 0, durationMinutes: 10, score: 1, path: [] }),
    ]);
    expect(hour.hints).toEqual([{ fromMinute: 10, toMinute: 40, placeId: 'square', x: 20, y: 40, score: 5, citizenIds: [EMBER, FLINT], sceneId: null }]);
  });

  it('orders the hints by when they begin, then the higher score, then the place', () => {
    const at = (sceneKey: string, placeId: string, startMinute: number, score: number): Action => action({ citizenId: EMBER, placeId, sceneKey, startMinute, score, walkMinutes: 0, durationMinutes: 10, path: [] });
    const hour = script([at(sampleHash(0xa1), 'gate', 10, 1), at(sampleHash(0xa2), 'tavern', 10, 5), at(sampleHash(0xa3), 'market', 10, 5), at(sampleHash(0xa4), 'square', 5, 0), at(sampleHash(0xa5), 'bakery', 10, 5), at(sampleHash(0xa6), 'well', 10, 9)]);
    expect(hour.hints.map((hint) => `${String(hint.fromMinute)} ${String(hint.score)} ${hint.placeId}`)).toEqual(['5 0 square', '10 9 well', '10 5 bakery', '10 5 market', '10 5 tavern', '10 1 gate']);
  });

  it('counts who is where as the hour ends: the living, in town, somewhere', () => {
    const at = (id: string, placeId: string | null, overrides: Partial<Citizen> = {}): Citizen => sampleCitizen({ id, position: placeId === null ? null : { placeId, spotId: 'stand-1', x: 1, y: 1 }, ...overrides });
    const after = sampleState({
      weather: 'fog',
      townMood: 'tense',
      citizens: keyed(at('oakhouse.a.1', 'square'), at('oakhouse.b.1', 'gate'), at('oakhouse.c.1', 'square'), at('oakhouse.d.1', 'square', { status: 'dead' }), at('oakhouse.e.1', 'square', { residence: 'outskirts' }), at('oakhouse.f.1', null), at('oakhouse.g.1', 'tavern', { status: 'ill' })),
      calendarEvents: {},
    });
    expect(script([], { after }).ambient).toEqual({ weather: 'fog', mood: 'tense', phase: 'day', season: 'winter', festival: false, crowds: [{ placeId: 'gate', count: 1 }, { placeId: 'square', count: 2 }, { placeId: 'tavern', count: 1 }] });
    expect(script([], { after: sampleState({ citizens: {} }) }).ambient.crowds).toEqual([]);
  });

  it('knows a festival: a festival, the founders festival or a feast, and nothing else', () => {
    type Kind = VillageState['calendarEvents'][string]['kind'];
    const during = (kind: Kind | null): boolean =>
      script([], { after: sampleState({ calendarEvents: kind === null ? {} : { [sampleHash(0x41)]: { id: sampleHash(0x41), kind, placeId: 'square', subjectIds: [], startedHour: SAMPLE_HOUR, endsAt: '2026-12-22T23' } } }) }).ambient.festival;
    const festive: Kind[] = ['festival', 'founders_festival', 'feast'];
    const plain: (Kind | null)[] = ['market_day', 'rest_day', 'funeral', 'election', 'vigil', 'contest', 'birthday', 'introductions', null];
    expect(festive.map(during)).toEqual([true, true, true]);
    expect(plain.filter(during)).toEqual([]);
  });

  it('tells the ticker with the names known as the hour began, and learns the rest on the way', () => {
    const newcomer = sampleCitizen({ id: 'oakhouse.wren.1', displayName: 'Wren 1' });
    stored += 1;
    const arrived: StoredEvent = { id: sampleHash(0xb1), seq: stored, hourId: SAMPLE_HOUR, at: `${SAMPLE_HOUR}:07Z`, type: 'citizen.arrived', schemaVersion: 1, rulesVersion: rules.version, causes: [sampleHash(0x02)], payload: { citizen: newcomer, rumorId: null } };
    const hour = script([arrived, action({ citizenId: newcomer.id, verb: 'arrive', path: [[0, 5], [4, 5]] })]);
    expect(hour.ticker).toEqual([{ id: sampleHash(0xb1), atMinute: 7, kind: 'citizen.arrived', text: 'Wren 1 arrived at the gate.', placeId: null, citizenIds: [newcomer.id] }]);
  });

  it('says what news a ticker item follows from, and what news a told scene is about (D-074)', () => {
    const fresh = newsItem(sampleHash(0x95), 5, 'A tool for the town is shown.', sampleHash(0xc0));
    const after = sampleState({ news: { ...before.news, [fresh.signalId]: fresh } });
    const rumor = { id: sampleHash(0xc2), signalId: fresh.signalId, stranger: null, summary: fresh.summary, startedHour: SAMPLE_HOUR, fadesAt: '2027-01-05T14' };
    stored += 1;
    const started: StoredEvent = { id: sampleHash(0xc1), seq: stored, hourId: SAMPLE_HOUR, at: `${SAMPLE_HOUR}:03Z`, type: 'rumor.started', schemaVersion: 1, rulesVersion: rules.version, causes: [sampleHash(0x02), fresh.eventId], payload: { rumor, placeId: 'square' } };
    stored += 1;
    const faded: StoredEvent = { id: sampleHash(0xc3), seq: stored, hourId: SAMPLE_HOUR, at: `${SAMPLE_HOUR}:04Z`, type: 'rumor.faded', schemaVersion: 1, rulesVersion: rules.version, causes: [sampleHash(0x02)], payload: { rumorId: sampleHash(0x61) } };
    const base = scene(sampleHash(0xc4), sampleHash(0xc5));
    const told = { ...base, payload: { ...base.payload, participantIds: [EMBER, FLINT] } };
    // The news held as the hour began counts too: the sample village has heard Ember praised (signal 0x71).
    const hour = script([started, faded, gossip(sampleHash(0x71), EMBER, [FLINT]), told], { after });
    expect(hour.ticker.map((item) => [item.kind, item.about])).toEqual([
      ['rumor.started', 'A tool for the town is shown.'],
      ['rumor.faded', undefined],
    ]);
    expect(hour.ticker[1]).not.toHaveProperty('about');
    expect(hour.scenes[0]?.about).toBe('Ember 2 is being praised for careful, patient work.');
  });
});

describe("a citizen's page: citizens/{id}", () => {
  const page = (citizen: Citizen, given: { state?: VillageState; hourId?: string; rules?: Rules; earlier?: PublishedCitizenProfile['events']; tellings?: Telling[] } = {}): PublishedCitizenProfile =>
    citizenProfile({ citizen, state: given.state ?? sampleState(), founding, hourId: given.hourId ?? SAMPLE_HOUR, rules: given.rules ?? rules, earlier: given.earlier ?? [], tellings: given.tellings ?? [] });
  const relation = (affinity: number, label: Citizen['relationships'][string]['label'] = 'friend', met = true): Citizen['relationships'][string] => ({ affinity, trust: 50, label, met });

  it('says who they are, of what house, and how they stand', () => {
    const ember = sampleCitizen({ standing: { skill: 71, wealth: 22, fame: 35 } });
    expect(page(ember)).toMatchObject({ id: 'oakhouse.ember.2', name: 'Ember 2', houseId: 'oakhouse', houseName: 'Oakhouse', job: 'builder', status: 'alive', residence: 'town', bornHour: '2026-12-10T12', diedHour: null, standing: { skill: 71, wealth: 22, fame: 35 }, dominantEmotion: null, emotionStrength: 0 });
    expect(page(sampleCitizen({ houseId: 'farhold' })).houseName).toBe('a house');
    const proud = { joy: 0, pride: 64, envy: 0, fear: 0, sadness: 0, anger: 0, shame: 0, grief: 0 };
    expect(page(sampleCitizen({ shownMood: { dominant: 'pride', emotions: proud } }))).toMatchObject({ dominantEmotion: 'pride', emotionStrength: 64 });
  });

  it('counts their age in days: to today while they live, to the day they died after', () => {
    expect(page(sampleCitizen()).ageDays).toBe(12);
    expect(page(sampleCitizen({ bornHour: '2026-12-22T01' })).ageDays).toBe(0);
    expect(page(sampleCitizen({ status: 'dead', diedHour: '2026-12-15T09' }))).toMatchObject({ ageDays: 5, diedHour: '2026-12-15T09' });
    // A page asked for before the day of birth says 0, never less.
    expect(page(sampleCitizen({ bornHour: '2026-12-25T01' })).ageDays).toBe(0);
  });

  it('lists the faculties by name, and the ambition when there is one', () => {
    expect(page(sampleCitizen({ abilities: { seeing: 1, acting: 2, knowing: 3 } })).faculties).toEqual([{ faculty: 'acting', level: 2 }, { faculty: 'knowing', level: 3 }, { faculty: 'seeing', level: 1 }]);
    expect(page(sampleCitizen({ abilities: {} })).faculties).toEqual([]);
    expect(page(sampleCitizen({ ambition: { kind: 'outdo_a_rival', progress: 35, targetId: 'oakhouse.flint.1' } })).ambition).toEqual({ kind: 'outdo_a_rival', progress: 35 });
    expect(page(sampleCitizen({ ambition: null })).ambition).toBeNull();
  });

  it('lists the family: the parent, the heirs, and the lines of the same house that share a first word', () => {
    const ember = sampleCitizen({ id: 'oakhouse.ember.2', lineId: 'oakhouse.ember', parentId: 'oakhouse.ember.1' });
    const others = [
      sampleCitizen({ id: 'oakhouse.ember.4', lineId: 'oakhouse.ember', parentId: 'oakhouse.ember.2' }),
      sampleCitizen({ id: 'oakhouse.ember.3', lineId: 'oakhouse.ember', parentId: 'oakhouse.ember.2' }),
      sampleCitizen({ id: 'oakhouse.ember-swift.1', lineId: 'oakhouse.ember-swift' }),
      sampleCitizen({ id: 'oakhouse.ember-mini.1', lineId: 'oakhouse.ember-mini', parentId: 'oakhouse.elm.1' }),
      // Not family: another first word (though it begins and ends alike), another house, the line itself.
      sampleCitizen({ id: 'oakhouse.elder.1', lineId: 'oakhouse.elder' }),
      sampleCitizen({ id: 'oakhouse.amber.1', lineId: 'oakhouse.amber' }),
      sampleCitizen({ id: 'stoneyard.ember-pro.1', lineId: 'stoneyard.ember-pro', houseId: 'stoneyard' }),
      sampleCitizen({ id: 'oakhouse.ember.1', lineId: 'oakhouse.ember' }),
    ];
    const state = sampleState({ citizens: keyed(...others, ember) });
    expect(page(ember, { state }).family).toEqual({ parentId: 'oakhouse.ember.1', heirIds: ['oakhouse.ember.3', 'oakhouse.ember.4'], siblingIds: ['oakhouse.ember-mini.1', 'oakhouse.ember-swift.1'] });
    expect(page(sampleCitizen({ id: 'oakhouse.elder.1', lineId: 'oakhouse.elder' }), { state }).family).toEqual({ parentId: null, heirIds: [], siblingIds: [] });
    // A longer name is of the family of its first word.
    expect(page(sampleCitizen({ id: 'oakhouse.ember-swift.1', lineId: 'oakhouse.ember-swift' }), { state }).family.siblingIds).toEqual(['oakhouse.ember-mini.1', 'oakhouse.ember.1', 'oakhouse.ember.2', 'oakhouse.ember.3', 'oakhouse.ember.4']);
  });

  it('names the three they feel most strongly about, for or against, among those they have met', () => {
    const state = sampleState({ citizens: keyed(sampleCitizen({ id: 'oakhouse.zed.1', displayName: 'Zed' }), sampleCitizen({ id: 'oakhouse.amy.1', displayName: 'Amy' }), sampleCitizen({ id: 'oakhouse.flint.1', displayName: 'Flint' })) });
    const ember = sampleCitizen({
      relationships: {
        'oakhouse.zed.1': relation(40),
        'oakhouse.unmet.1': relation(95, 'stranger', false),
        'oakhouse.flint.1': relation(-70, 'rival'),
        'oakhouse.mild.1': relation(10, 'acquaintance'),
        'oakhouse.amy.1': relation(-40, 'enemy'),
        'oakhouse.gone.1': relation(40),
      },
    });
    expect(page(ember, { state }).relationships).toEqual([
      { citizenId: 'oakhouse.flint.1', name: 'Flint', label: 'rival', affinity: -70 },
      { citizenId: 'oakhouse.amy.1', name: 'Amy', label: 'enemy', affinity: -40 },
      { citizenId: 'oakhouse.gone.1', name: 'someone', label: 'friend', affinity: 40 },
    ]);
    expect(page(sampleCitizen({ relationships: { 'oakhouse.unmet.1': relation(95, 'stranger', false) } })).relationships).toEqual([]);
  });

  it('writes the life in sentences: how they came, their work, their ambition, and the one they feel most about', () => {
    const told = rulesWith((edited) => {
      edited.templates.biography.arrived = 'Came: {name}|{house}|{day}|{place}|{actor}|{partner}|{summary}|{count}|{subject}.';
      edited.templates.biography.heir = 'Heir: {name} of {house} on day {day}, after {subject}.';
      edited.templates.biography.job = 'Works at {place} as {subject}.';
      edited.templates.biography.ambition.outdo_a_rival = 'Would outdo {subject}.';
      edited.templates.biography.ambition.be_loved = 'Would be loved by {subject}.';
      edited.templates.biography.relationship.rival = 'Rival of {subject}.';
      edited.templates.biography.relationship.friend = 'Friend of {subject}.';
    });
    const state = sampleState();
    const plain = sampleCitizen({ workplaceId: null, ambition: null, relationships: {} });
    expect(page(plain, { state, rules: told }).biography).toBe('Came: Ember 2|Oakhouse|1|the village|Ember 2|someone|something happened|1|someone.');

    const full = sampleCitizen({
      id: 'oakhouse.ember.3',
      displayName: 'Ember 3',
      parentId: 'oakhouse.ember.2',
      bornHour: '2026-12-14T09',
      workplaceId: 'square',
      ambition: { kind: 'outdo_a_rival', progress: 10, targetId: 'oakhouse.flint.1' },
      relationships: { 'oakhouse.zed.1': relation(60), 'oakhouse.unmet.1': relation(99, 'stranger', false), 'oakhouse.flint.1': relation(-60, 'rival'), 'oakhouse.ember.2': relation(20, 'kin') },
    });
    expect(page(full, { state, rules: told }).biography).toBe('Heir: Ember 3 of Oakhouse on day 5, after Ember 2. Works at the square as Ember 3. Would outdo Flint. Rival of Flint.');
    // An ambition with no one in mind, and a first friend who was never a rival.
    const loved = sampleCitizen({ workplaceId: null, ambition: { kind: 'be_loved', progress: 0, targetId: null }, relationships: { 'oakhouse.flint.1': relation(15) } });
    expect(page(loved, { state, rules: told }).biography).toBe('Came: Ember 2|Oakhouse|1|the village|Ember 2|someone|something happened|1|someone. Would be loved by someone. Friend of Flint.');
    // Born before the founding day is still day 1.
    expect(page(sampleCitizen({ bornHour: '2026-12-09T23', workplaceId: null, ambition: null }), { state, rules: told }).biography).toContain('|Oakhouse|1|');
  });

  it('cuts a life at 900 characters', () => {
    const long = rulesWith((edited) => {
      edited.templates.biography.arrived = 'a'.repeat(600);
      edited.templates.biography.job = 'b'.repeat(600);
    });
    expect(page(sampleCitizen({ ambition: null }), { rules: long }).biography).toBe(`${'a'.repeat(600)} ${'b'.repeat(299)}`);
  });

  it('keeps what was told of them, the newest first, each event once, and no more than fifty', () => {
    const telling = (seed: number, citizenIds: string[], text = `told ${String(seed)}`): Telling => ({ id: sampleHash(seed), hourId: SAMPLE_HOUR, atMinute: 0, kind: 'citizen.recovered', text, placeId: null, citizenIds });
    const entry = (seed: number, text = `told ${String(seed)}`): PublishedCitizenProfile['events'][number] => ({ id: sampleHash(seed), hourId: SAMPLE_HOUR, kind: 'citizen.recovered', text });
    const ember = sampleCitizen();
    const tellings = [telling(1, [ember.id]), telling(2, ['oakhouse.flint.1']), telling(3, ['oakhouse.flint.1', ember.id]), telling(4, [])];
    expect(page(ember, { tellings, earlier: [entry(9), entry(1, 'told before'), entry(8)] }).events).toEqual([entry(3), entry(1), entry(9), entry(8)]);
    // Told again in a later run: the event is on the page once.
    expect(page(ember, { tellings: [telling(1, [ember.id]), telling(1, [ember.id])] }).events).toEqual([entry(1)]);
    const many = Array.from({ length: 48 }, (_unused, index) => entry(100 + index));
    const kept = page(ember, { tellings: [telling(1, [ember.id]), telling(3, [ember.id]), telling(5, [ember.id])], earlier: many }).events;
    expect(kept).toHaveLength(50);
    expect(kept.slice(0, 3)).toEqual([entry(5), entry(3), entry(1)]);
    expect(kept.at(-1)).toEqual(entry(146));
  });
});
