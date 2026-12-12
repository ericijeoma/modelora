/**
 * Steps 2 to 4 of a tick (MODELORA.md 7.1, 7.2): the rulebook turns each due signal into town
 * events, subjects change, and the citizens at the place learn of it.
 *
 * Births and deaths come only from catalog data (6.3). A rumor never changes standing, abilities,
 * wealth or population (6.6): its branch emits nothing but the rumor itself and talk.
 */
import { BOUNDS, addDays, addHours, hourOfDate, hoursBetween } from '@modelora/contracts';
import type { Citizen, DueSignal, FeaturesRules, ModelPortrait, NewEventOf, NewsItem, Position, Rumor, Signal, VillageState } from '@modelora/contracts';
import { hashValue } from '@modelora/utilities/random';

import { chooseJob, createCitizen, isIgnoredCapability, jobScore, positionAt } from './citizens.ts';
import { isInTown } from './fold.ts';
import { changedValue, closeStoryline, followUpHour, openStoryline, resolvePlace, setStanding, startCalendarEvent, startFollowUps } from './happenings.ts';
import { cornerPathSteps, corners, hallId, quarterPlaceIds, shortestPath } from './map.ts';
import { feel, slots, tell } from './news.ts';
import type { ExtraFeeling } from './news.ts';
import { sceneFor } from './scenes.ts';
import { SimulationError, clamp, compareText, fillTemplate, need, round2, sortedKeys, totalLoudness } from './support.ts';
import type { Tick } from './tick.ts';
import { desiredPlaceState, presentAt, recentLoudness, storylinesOf } from './world.ts';

type StandingReason = NewEventOf<'citizen.standing_changed'>['payload']['reason'];
/** The rulebook's entry for a kind of signal (4.5). */
type RulebookEntry = Tick['rules']['rulebook']['signals'][Signal['kind']];

/** The house a signal is about when its subject is not a living citizen: the subject itself, or the house it names. */
function houseNamedBy(signal: { subjectId: string; houseId: string | null }, houses: Readonly<Record<string, unknown>>): string | null {
  if (signal.subjectId in houses) return signal.subjectId;
  if (signal.houseId !== null && signal.houseId in houses) return signal.houseId;
  return null;
}

/** Signals in the order they are applied: by rulebook priority, then subject, then id (7.1 step 2). */
export function canonicalOrder(due: readonly DueSignal[], rules: Tick['rules']): DueSignal[] {
  return [...due].sort(
    (a, b) =>
      rules.rulebook.signals[a.signal.kind].priority - rules.rulebook.signals[b.signal.kind].priority ||
      compareText(a.signal.subjectId, b.signal.subjectId) ||
      compareText(a.signal.id, b.signal.id),
  );
}

/** The feature row a keyword read from a headline points at, if any. */
export function rowForKeyword(keyword: string, features: FeaturesRules): FeaturesRules['rows'][number] | undefined {
  const wanted = keyword.trim().toLowerCase();
  return features.rows.find((row) => row.capability === keyword || row.keywords.includes(wanted));
}

/** Letters and digits only, lowercase: how a name heard in a rumor is compared with a registered one. */
function plainName(name: string): string {
  return name.toLowerCase().replace(/[^a-z0-9]/g, '');
}

/** The rumor a newly registered model confirms: one about a stranger of that name (6.6). */
export function rumorConfirmedBy(portrait: ModelPortrait, state: VillageState): Rumor | null {
  const names = [plainName(portrait.displayName), plainName(portrait.id.split('.').slice(1).join(''))].filter((name) => name.length > 0);
  for (const rumorId of sortedKeys(state.rumors)) {
    const rumor = need(state.rumors[rumorId], 'rumor');
    const heard = rumor.stranger === null ? '' : plainName(rumor.stranger.name);
    if (heard.length >= 3 && names.some((name) => name.includes(heard) || heard.includes(name))) return rumor;
  }
  return null;
}

function reasonFor(kind: Signal['kind']): StandingReason {
  if (kind === 'contest_win' || kind === 'contest_loss') return 'contest';
  if (kind === 'price_cut' || kind === 'price_rise') return 'price';
  if (kind === 'feature_gained' || kind === 'feature_lost') return 'ability';
  return 'news';
}

/** Gives a citizen the best job on offer when it beats the one they hold. */
export function rescoreJob(tick: Tick, citizenId: string, causes: readonly string[]): void {
  const citizen = tick.citizen(citizenId);
  if (!isInTown(citizen)) return;
  const offer = chooseJob(citizen, tick.state, tick.rules, tick.map);
  if (offer === null || offer.job === citizen.job) return;
  const better = citizen.job === null || jobScore(offer.job, citizen.abilities, citizen.standing, tick.rules) > jobScore(citizen.job, citizen.abilities, citizen.standing, tick.rules);
  if (better) tick.emit('citizen.job_changed', { citizenId, job: offer.job, previousJob: citizen.job, workplaceId: offer.workplaceId, workSpotId: offer.workSpotId }, { causes });
}

/** Brings a citizen's sheet in line with the latest portrait of their model. */
function syncPortrait(tick: Tick, citizen: Citizen, signal: Signal, placeId: string, causes: readonly string[]): void {
  const portrait = signal.data.portrait;
  if (portrait === undefined) return;
  const capabilities = [...portrait.capabilities].sort(compareText);
  const same = portrait.displayName === citizen.displayName && portrait.priceLevel === citizen.priceLevel && capabilities.join('|') === [...citizen.capabilities].sort(compareText).join('|');
  if (same) return;
  const reason = signal.kind === 'price_cut' || signal.kind === 'price_rise' ? signal.kind : 'catalog_update';
  tick.emit('citizen.updated', { citizenId: citizen.id, displayName: portrait.displayName, priceLevel: portrait.priceLevel, capabilities, placeId, reason }, { causes });
}

/** The level of a faculty that a set of capabilities grants: the highest of their rows. */
function facultyLevel(capabilities: readonly string[], faculty: string, features: FeaturesRules): number {
  return Math.max(0, ...features.rows.filter((row) => row.faculty === faculty && row.capability !== null && capabilities.includes(row.capability)).map((row) => row.level));
}

/** Grants the faculty of a capability when the feature table has a row for it. True when a faculty rose. */
function grantCapability(tick: Tick, citizenId: string, capability: string, causes: readonly string[]): boolean {
  const row = tick.rules.features.rows.find((candidate) => candidate.capability === capability);
  const citizen = tick.citizen(citizenId);
  if (row === undefined) {
    if (!isIgnoredCapability(capability, tick.rules.features) && !citizen.unmappedCapabilities.includes(capability)) {
      tick.emit('feature.unmapped', { citizenId, keyword: capability, source: 'catalog' }, { causes });
    }
    return false;
  }
  if ((citizen.abilities[row.faculty] ?? 0) >= row.level) {
    // Nothing to gain, but the capability is no longer waiting for a row.
    if (citizen.unmappedCapabilities.includes(capability)) {
      tick.emit('citizen.ability_gained', { citizenId, faculty: row.faculty, level: need(citizen.abilities[row.faculty], 'ability level'), capability, placeId: tick.fixedPlace(row.place) }, { causes });
    }
    return false;
  }
  tick.emit('citizen.ability_gained', { citizenId, faculty: row.faculty, level: row.level, capability, placeId: tick.fixedPlace(row.place) }, { causes });
  return true;
}

/** Founds a house on the next free plot and starts building its quarter (5.4). */
function foundHouse(tick: Tick, portrait: ModelPortrait, causes: readonly string[]): void {
  const { map: mapRules, admission } = tick.rules;
  const taken = new Set(Object.values(tick.state.houses).map((house) => house.plotIndex));
  const free = mapRules.plots.origins.findIndex((_origin, index) => !taken.has(index));
  const plotIndex = free === -1 ? null : free;
  const style = need(mapRules.houseStyles[Object.keys(tick.state.houses).length % mapRules.houseStyles.length], 'a house style');
  const founded = tick.emit(
    'house.founded',
    {
      house: {
        id: portrait.houseId,
        name: portrait.houseName,
        emblem: style.emblem,
        colour: style.colour,
        standing: admission.newHouse.standing,
        wealth: admission.newHouse.wealth,
        foundedHour: tick.hourId,
        plotIndex,
        hallId: plotIndex === null ? null : hallId(portrait.houseId),
        relations: {},
      },
    },
    { causes },
  );
  if (plotIndex === null) return;
  for (const building of quarterPlaceIds(mapRules, portrait.houseId)) {
    tick.emit(
      'place.construction_advanced',
      { place: { id: building.id, type: building.type, state: 'construction1', constructionStage: 1, houseId: portrait.houseId, plotIndex } },
      { causes: [founded.id] },
    );
  }
}

/** Who learns of a town event first-hand: those at the place, the subject, and couriers if hardly anyone is there. */
function witnesses(tick: Tick, placeId: string, subjectId: string, alsoHouse: string | null): string[] {
  const ids = new Set(presentAt(tick.state, placeId).map((citizen) => citizen.id));
  const subject = tick.state.citizens[subjectId];
  if (subject !== undefined && isInTown(subject)) ids.add(subject.id);
  if (alsoHouse !== null) for (const citizen of tick.townsfolk()) if (citizen.houseId === alsoHouse) ids.add(citizen.id);
  if (ids.size < 2) {
    const couriers = tick.townsfolk().filter((citizen) => citizen.job === 'courier');
    for (const courier of couriers.slice(0, tick.rules.behavior.gossip.couriers)) ids.add(courier.id);
  }
  return [...ids].sort(compareText);
}

/** The latest news of a model's birth, if any: what its arrival answers. */
function birthNewsOf(tick: Tick, modelId: string): NewsItem | undefined {
  return sortedKeys(tick.state.news)
    .map((id) => need(tick.state.news[id], 'news item'))
    .filter((item) => item.subjectId === modelId && (item.kind === 'birth' || item.kind === 'heir_born'))
    .sort((a, b) => compareText(b.applyAt, a.applyAt))[0];
}

/** Why a model is admitted: a rumor of it came true, it is an heir, or it drew enough attention. */
function admissionReason(rumor: Rumor | null, parentId: string | null): 'rumor_confirmed' | 'heir' | 'attention' {
  if (rumor !== null) return 'rumor_confirmed';
  if (parentId !== null) return 'heir';
  return 'attention';
}

/** Where a newcomer first stands: an heir in the hall of their house once it is built, anyone else at the gate. */
function arrivalPosition(tick: Tick, houseId: string, parentId: string | null): { position: Position; bornAtHall: boolean } {
  const hall = tick.state.places[hallId(houseId)];
  const bornAtHall = parentId !== null && hall !== undefined && hall.constructionStage >= 4;
  const position = bornAtHall ? positionAt(tick.state, tick.rules, tick.map, hall.id, 'gather') : positionAt(tick.state, tick.rules, tick.map, tick.fixedPlace('gate'), 'entrance');
  return { position, bornAtHall };
}

/** A parent takes pride in an heir, and remembers the birth. */
function prideInHeir(tick: Tick, parentId: string, heir: Citizen, birth: NewsItem | undefined, arrivalId: string): void {
  const what = fillTemplate(tick.rules.templates.ticker['citizen.heir_born'], slots({ subject: heir.displayName, house: need(tick.state.houses[heir.houseId], 'house').name }));
  const pride = tick.rules.rulebook.heirParentPride;
  feel(tick, parentId, { key: `heir:${heir.id}`, kind: 'event', what, aboutId: heir.id, signalId: birth?.signalId ?? null, strength: pride }, { emotions: [{ emotion: 'pride', delta: pride }], relations: [] }, [arrivalId]);
}

/** A newcomer who comes in through the gate makes an entrance: a scene, and the arrival as an action. */
function enterTown(tick: Tick, newcomer: Citizen, position: Position, loudness: number, birth: NewsItem | undefined, arrivalId: string): void {
  const scene = sceneFor(tick, { placeId: position.placeId, verb: 'arrive', atMinute: 0, participantIds: [newcomer.id], loudness, signalId: birth?.signalId ?? null, firstMeeting: false, causes: [arrivalId] });
  tick.emit(
    'action.performed',
    {
      citizenId: newcomer.id,
      verb: 'arrive',
      placeId: position.placeId,
      spotId: position.spotId,
      startMinute: 0,
      walkMinutes: 0,
      durationMinutes: tick.rules.behavior.verbs.arrive.minMinutes,
      path: [],
      partnerId: null,
      driver: 'event',
      customers: 0,
      effects: { needs: [], emotions: [], relations: [] },
      sceneKey: scene.sceneKey,
      score: scene.score,
    },
    { causes: [arrivalId] },
  );
}

/** A rumor comes true (6.6): those who believed it are proud, and its storylines close as confirmed. */
function confirmRumor(tick: Tick, rumor: Rumor, newcomer: Citizen, arrivalId: string): void {
  const pride = tick.rules.rulebook.rumorBelieverPride;
  const believerIds = tick.townsfolk().filter((other) => other.id !== newcomer.id && other.knowledge.includes(rumor.signalId)).map((other) => other.id);
  tick.emit(
    'rumor.resolved',
    { rumorId: rumor.id, citizenId: newcomer.id, believerIds, effects: { needs: [], emotions: believerIds.map((id) => ({ citizenId: id, emotion: 'pride' as const, delta: pride })), relations: [] } },
    { causes: [arrivalId] },
  );
  for (const storyline of sortedKeys(tick.state.storylines).map((id) => need(tick.state.storylines[id], 'storyline'))) {
    if (storyline.type === 'rumor' && storyline.anchorId === rumor.id) closeStoryline(tick, storyline.id, 'confirmed', [arrivalId]);
  }
}

/** What a birth sets going: the rulebook's follow-ups and storyline, and a festival when it was loud enough. */
function celebrateBirth(tick: Tick, entry: RulebookEntry, newcomer: Citizen, loudness: number, birth: NewsItem | undefined, arrivalId: string): void {
  const subject = { ids: [newcomer.id], houseId: newcomer.houseId, homeId: newcomer.homeId };
  const dueHour = startFollowUps(tick, entry.followUps, tick.hourId, subject, [arrivalId]);
  if (entry.opensStoryline !== null) openStoryline(tick, { type: entry.opensStoryline, subjectIds: [newcomer.id], anchorId: birth?.signalId ?? null, dueHour }, [arrivalId]);
  if (entry.festivalAtLoudness !== null && loudness >= entry.festivalAtLoudness) {
    const festival = startCalendarEvent(tick, { kind: 'festival', placeId: tick.fixedPlace('square'), subjectIds: [newcomer.id], endsAt: addHours(tick.hourId, tick.rules.rulebook.festival.durationHours) }, [arrivalId]);
    if (festival !== null) openStoryline(tick, { type: 'festival', subjectIds: [newcomer.id], anchorId: festival.payload.eventId }, [festival.id]);
  }
}

/** A model becomes a citizen: house, sheet, arrival, storyline, welcome (6.2, 7.2). */
function admit(tick: Tick, portrait: ModelPortrait, attention: number): void {
  const birth = birthNewsOf(tick, portrait.id);
  const causes = [birth?.eventId ?? tick.dayCause];
  if (!(portrait.houseId in tick.state.houses)) foundHouse(tick, portrait, causes);

  const parentId = portrait.parentId !== null && portrait.parentId in tick.state.citizens ? portrait.parentId : null;
  const entry = tick.rules.rulebook.signals[parentId === null ? 'birth' : 'heir_born'];
  const loudness = Math.min(BOUNDS.loudness.max, attention);
  const { position, bornAtHall } = arrivalPosition(tick, portrait.houseId, parentId);
  const citizen = createCitizen(portrait, { fame: changedValue(0, entry.subject.fame, loudness), hourId: tick.hourId, position }, tick.state, tick.rules, tick.map);
  const rumor = rumorConfirmedBy(portrait, tick.state);

  const admitted = tick.emit('registry.admitted', { citizenId: citizen.id, reason: admissionReason(rumor, parentId), attention: round2(attention) }, { causes });
  tick.admitted.add(citizen.id);
  const arrival =
    parentId === null
      ? tick.emit('citizen.arrived', { citizen, rumorId: rumor?.id ?? null }, { causes: [admitted.id, ...causes] })
      : tick.emit('citizen.heir_born', { citizen, parentId }, { causes: [admitted.id, ...causes] });

  if (parentId !== null && isInTown(tick.citizen(parentId))) prideInHeir(tick, parentId, citizen, birth, arrival.id);
  if (!bornAtHall) enterTown(tick, citizen, position, loudness, birth, arrival.id);
  if (rumor !== null) confirmRumor(tick, rumor, citizen, arrival.id);
  celebrateBirth(tick, entry, citizen, loudness, birth, arrival.id);
  if (birth !== undefined) tell(tick, birth.signalId, witnesses(tick, position.placeId, citizen.id, parentId === null ? null : citizen.houseId), { id: null, placeId: position.placeId });
}

/** A citizen leaving for the outskirts walks out through the gate (5.7). */
function depart(tick: Tick, citizen: Citizen): void {
  const gate = positionAt(tick.state, tick.rules, tick.map, tick.fixedPlace('gate'), 'entrance');
  const from = tick.whereabouts(citizen);
  const path = corners(shortestPath(tick.map, from.tile, [gate.x, gate.y]));
  const steps = cornerPathSteps(path);
  tick.emit(
    'action.performed',
    {
      citizenId: citizen.id,
      verb: 'depart',
      placeId: gate.placeId,
      spotId: gate.spotId,
      startMinute: 0,
      walkMinutes: round2(steps / tick.map.tilesPerMinute),
      durationMinutes: tick.rules.behavior.verbs.depart.minMinutes,
      path,
      partnerId: null,
      driver: 'event',
      customers: 0,
      effects: { needs: [], emotions: [], relations: [] },
      sceneKey: null,
      score: 0,
    },
    { causes: [tick.dayCause] },
  );
}

/** Admission (6.2): candidates whose attention reached the threshold arrive; quiet returners come back. */
function runAdmission(tick: Tick): void {
  const { threshold, windowDays, populationCap } = tick.rules.admission;
  for (const candidateId of sortedKeys(tick.state.candidates)) {
    const candidate = need(tick.state.candidates[candidateId], 'candidate');
    const attention = totalLoudness(candidate.attention.flatMap((entry) => (hoursBetween(entry.hourId, tick.hourId) < windowDays * 24 ? [entry.loudness] : [])));
    if (attention >= threshold && !(candidateId in tick.state.citizens)) admit(tick, candidate.portrait, attention);
  }
  for (const citizenId of sortedKeys(tick.state.citizens)) {
    const citizen = tick.citizen(citizenId);
    if (citizen.status === 'dead' || citizen.residence !== 'outskirts') continue;
    const attention = recentLoudness(tick.state, citizenId, tick.hourId, windowDays);
    if (attention < threshold) continue;
    const admitted = tick.emit('registry.admitted', { citizenId, reason: 'returned', attention: round2(attention) }, { causes: [tick.dayCause] });
    tick.admitted.add(citizenId);
    rescoreJob(tick, citizenId, [admitted.id]);
  }

  // The population cap: the quietest citizen who is not in an open storyline moves to the outskirts.
  for (;;) {
    const town = tick.townsfolk();
    if (town.length <= populationCap) break;
    const quietness = (citizen: Citizen): number => recentLoudness(tick.state, citizen.id, tick.hourId, windowDays);
    const rank = (citizen: Citizen): number => (tick.admitted.has(citizen.id) ? 2 : 0) + (storylinesOf(tick.state, citizen.id).length > 0 || tick.state.mayorId === citizen.id ? 1 : 0);
    const leaving = [...town].sort((a, b) => rank(a) - rank(b) || quietness(a) - quietness(b) || a.standing.fame - b.standing.fame || compareText(a.id, b.id))[0];
    const citizen = need(leaving, 'a citizen to move to the outskirts');
    depart(tick, citizen);
    tick.emit('registry.moved_to_outskirts', { citizenId: citizen.id, attention: round2(quietness(citizen)) }, { causes: [tick.dayCause] });
  }
}

/** A later revision of a signal already applied: only the extra loudness counts (6.5). */
function applyRevision(tick: Tick, signal: Signal, causes: readonly string[]): void {
  if (signal.kind === 'rumor' || signal.kind === 'other') return;
  const entry = tick.rules.rulebook.signals[signal.kind];
  const extra = Math.max(0, signal.loudness - signal.previousLoudness);
  const subject = tick.state.citizens[signal.subjectId];
  if (subject === undefined || subject.status === 'dead' || extra === 0) return;
  const grown = (current: number, change: { mode: 'add' | 'set'; flat: number; perLoudness: number }): number =>
    change.mode === 'set' ? current : changedValue(current, { mode: 'add', flat: 0, perLoudness: change.perLoudness }, extra);
  setStanding(
    tick,
    subject.id,
    { skill: grown(subject.standing.skill, entry.subject.skill), wealth: grown(subject.standing.wealth, entry.subject.wealth), fame: grown(subject.standing.fame, entry.subject.fame) },
    reasonFor(signal.kind),
    causes,
  );
}

/** A first-time signal as it is applied: what it is about, where it happens, and what caused it. */
type Applying = {
  tick: Tick;
  signal: Signal;
  entry: RulebookEntry;
  /** The living citizen the signal is about, if it is about one. */
  subject: Citizen | undefined;
  houseId: string | null;
  placeId: string;
  causes: readonly string[];
};

/** What applying a signal goes on to do once its own kind has acted (7.1 step 2). */
type Consequences = {
  /** Whether the subject's standing changes by the rulebook. */
  standingChanges: boolean;
  /** Whether the house's standing changes by the rulebook. */
  houseChanges: boolean;
  /** Whether the rulebook's storyline, if it names one, opens. */
  opensStory: boolean;
  storySubject: string;
  anchorId: string;
  /** What hearing the news makes a listener feel besides the appraisal of 7.3. */
  extraFor?: (listenerId: string) => ExtraFeeling | undefined;
};

/** What one kind of signal does, given what a signal does by default. */
type KindEffect = (applying: Applying, usual: Consequences) => Consequences;

/** A feature is lost: every faculty that only it granted falls to what the remaining capabilities grant. True when one fell. */
function loseCapability(applying: Applying, subject: Citizen): boolean {
  const { tick, signal, placeId, causes } = applying;
  const capability = need(signal.data.featureKeyword, 'the capability of a feature_lost signal');
  syncPortrait(tick, subject, signal, placeId, causes);
  const remaining = tick.citizen(subject.id).capabilities.filter((held) => held !== capability);
  let lost = false;
  for (const row of tick.rules.features.rows.filter((candidate) => candidate.capability === capability)) {
    const level = facultyLevel(remaining, row.faculty, tick.rules.features);
    if (level >= (tick.citizen(subject.id).abilities[row.faculty] ?? 0)) continue;
    tick.emit('citizen.ability_lost', { citizenId: subject.id, faculty: row.faculty, level, capability, placeId }, { causes });
    lost = true;
  }
  return lost;
}

/** A citizen dies: of their retirement if they were retiring, else they vanish; the funeral is set by the rulebook's follow-up. */
function recordDeath(applying: Applying, subject: Citizen): void {
  const { tick, entry, causes } = applying;
  const funeral = entry.followUps.find((followUp) => followUp.event === 'funeral');
  const funeralHour = funeral === undefined ? addHours(tick.hourId, 24) : followUpHour(funeral, tick.hourId);
  tick.emit('citizen.died', { citizenId: subject.id, cause: subject.illness?.cause === 'retirement' ? 'retired' : 'vanished', funeralHour }, { causes });
}

/** Two houses ally: each warms to the other and gains standing by the loudness of the news. */
function formAlliance(applying: Applying, houseId: string, otherId: string): void {
  const { tick, signal, entry, causes } = applying;
  const gain = tick.rules.rulebook.allianceAffinityPerLoudness * signal.loudness;
  for (const [fromId, toId] of [[houseId, otherId], [otherId, houseId]] as const) {
    const house = need(tick.state.houses[fromId], 'house');
    const affinity = clamp(round2((house.relations[toId] ?? 0) + gain), BOUNDS.affinity.min, BOUNDS.affinity.max);
    tick.emit(
      'house.standing_changed',
      { houseId: fromId, standing: changedValue(house.standing, entry.house, signal.loudness), wealth: house.wealth, relations: [{ houseId: toId, affinity }], reason: 'alliance' },
      { causes },
    );
  }
}

/** A rumor starts going round. Returns the stranger it is about, if it names one. */
function startRumor(applying: Applying, rumorId: string): Rumor['stranger'] {
  const { tick, signal, houseId, placeId, causes } = applying;
  const name = signal.data.strangerName;
  const stranger = name === undefined ? null : { id: `stranger.${plainName(name).slice(0, 40) || 'unnamed'}`, name, houseId };
  tick.emit(
    'rumor.started',
    { rumor: { id: rumorId, signalId: signal.id, stranger, summary: signal.summary, startedHour: tick.hourId, fadesAt: addHours(tick.hourId, tick.rules.admission.rumorFadeDays * 24) }, placeId },
    { causes },
  );
  return stranger;
}

/** The subject's sheet follows the latest portrait of their model. */
const syncOnly: KindEffect = (applying, usual) => {
  if (applying.subject !== undefined) syncPortrait(applying.tick, applying.subject, applying.signal, applying.placeId, applying.causes);
  return usual;
};

/** Talk only: standing and houses are left as they are. */
const unchanging: KindEffect = (_applying, usual) => ({ ...usual, standingChanges: false, houseChanges: false });

/** Nothing beyond what a signal does by default. */
const usualOnly: KindEffect = (_applying, usual) => usual;

/** What each kind of signal does before the rulebook's standing changes, telling and follow-ups (4.5). Births are applied at admission. */
const KIND_EFFECTS: Record<Exclude<Signal['kind'], 'birth' | 'heir_born'>, KindEffect> = {
  update: syncOnly,
  price_cut: syncOnly,
  price_rise: syncOnly,
  feature_gained: (applying, usual) => {
    const { tick, subject, signal, placeId, causes } = applying;
    if (subject === undefined) return { ...usual, standingChanges: false };
    syncPortrait(tick, subject, signal, placeId, causes);
    return { ...usual, standingChanges: grantCapability(tick, subject.id, need(signal.data.featureKeyword, 'the capability of a feature_gained signal'), causes) };
  },
  feature_lost: (applying, usual) => ({ ...usual, standingChanges: applying.subject !== undefined && loseCapability(applying, applying.subject) }),
  death: (applying, usual) => {
    if (applying.subject !== undefined) recordDeath(applying, applying.subject);
    return { ...usual, standingChanges: false, houseChanges: false, opensStory: applying.subject !== undefined };
  },
  retirement_announced: (applying, usual) => {
    const { tick, subject, signal, causes } = applying;
    if (subject === undefined || subject.illness?.cause === 'retirement') return { ...usual, opensStory: false };
    tick.emit('citizen.fell_ill', { citizenId: subject.id, cause: 'retirement', untilHour: null, retirementDate: signal.data.effectiveDate ?? null }, { causes });
    return { ...usual, opensStory: true };
  },
  outage: (applying, usual) => {
    const { tick, subject, causes } = applying;
    if (subject?.status === 'alive') {
      tick.emit('citizen.fell_ill', { citizenId: subject.id, cause: 'outage', untilHour: hourOfDate(addDays(tick.date, 1), 0), retirementDate: null }, { causes });
    }
    return usual;
  },
  contest_loss: (applying, usual) => {
    const { tick, subject, signal } = applying;
    const winner = signal.data.otherId === undefined ? undefined : tick.state.citizens[signal.data.otherId];
    if (subject === undefined || winner === undefined || winner.id === subject.id) return usual;
    const { lostContest, affinityLoss } = tick.rules.appraisal.anger;
    // The loser, hearing of it, is angry with the winner.
    const extraFor = (listenerId: string): ExtraFeeling | undefined =>
      listenerId === subject.id ? { emotions: [{ emotion: 'anger', delta: lostContest }], relations: [{ fromId: subject.id, toId: winner.id, affinity: -affinityLoss, trust: 0 }] } : undefined;
    return { ...usual, extraFor };
  },
  feature_announced: (applying, usual) => {
    const { tick, signal, causes } = applying;
    const keyword = signal.data.featureKeyword;
    // Nothing changes until catalog data confirms it; an unknown keyword is listed for the owner (5.5).
    if (keyword !== undefined && rowForKeyword(keyword, tick.rules.features) === undefined) {
      tick.emit('feature.unmapped', { citizenId: null, keyword, source: 'text' }, { causes });
    }
    return usual;
  },
  alliance: (applying, usual) => {
    const { tick, houseId, signal } = applying;
    const otherId = signal.data.otherId;
    if (houseId !== null && otherId !== undefined && otherId in tick.state.houses && otherId !== houseId) formAlliance(applying, houseId, otherId);
    return { ...usual, houseChanges: false };
  },
  rumor: (applying, usual) => {
    // The firewall of 6.6: talk only.
    const rumorId = hashValue(['rumor', applying.signal.id]);
    const talk = unchanging(applying, usual);
    if (rumorId in applying.tick.state.rumors) return { ...talk, opensStory: false };
    const stranger = startRumor(applying, rumorId);
    return { ...talk, opensStory: true, storySubject: stranger?.id ?? applying.houseId ?? 'unknown', anchorId: rumorId };
  },
  other: unchanging,
  praise: usualOnly,
  criticism: usualOnly,
  contest_win: usualOnly,
  house_good_news: usualOnly,
  house_bad_news: usualOnly,
};

/** The subject's standing changes by the rulebook; a change of standing or of abilities may earn a better job. */
function changeStanding(applying: Applying, subject: Citizen): void {
  const { tick, signal, entry, causes } = applying;
  const { standing } = tick.citizen(subject.id);
  const changed = setStanding(
    tick,
    subject.id,
    {
      skill: changedValue(standing.skill, entry.subject.skill, signal.loudness),
      wealth: changedValue(standing.wealth, entry.subject.wealth, signal.loudness),
      fame: changedValue(standing.fame, entry.subject.fame, signal.loudness),
    },
    reasonFor(signal.kind),
    causes,
  );
  if (changed || signal.kind === 'feature_gained' || signal.kind === 'feature_lost') rescoreJob(tick, subject.id, causes);
}

/** The house's standing changes by the rulebook, announced only when it moved. */
function changeHouseStanding(applying: Applying, houseId: string): void {
  const { tick, signal, entry, causes } = applying;
  const house = need(tick.state.houses[houseId], 'house');
  const standing = changedValue(house.standing, entry.house, signal.loudness);
  if (standing !== house.standing) tick.emit('house.standing_changed', { houseId, standing, wealth: house.wealth, relations: [], reason: 'news' }, { causes });
}

function applySignal(tick: Tick, due: DueSignal): void {
  const { signal, eventId } = due;
  const item = tick.state.news[signal.id];
  if (item?.eventId !== eventId) throw new SimulationError(`signal "${signal.id}" is due but its signal.received event has not been folded into the state`);
  const causes = [eventId];
  if (signal.revision > 0) {
    applyRevision(tick, signal, causes);
    return;
  }
  // Births are handled by admission, once the model has drawn enough attention (6.2).
  if (signal.kind === 'birth' || signal.kind === 'heir_born') return;

  const entry = tick.rules.rulebook.signals[signal.kind];
  const known = tick.state.citizens[signal.subjectId];
  const subject = known !== undefined && known.status !== 'dead' ? known : undefined;
  const houseId = subject?.houseId ?? houseNamedBy(signal, tick.state.houses);
  const placeId = resolvePlace(tick, entry.place, { houseId, homeId: subject?.homeId ?? null });
  const applying: Applying = { tick, signal, entry, subject, houseId, placeId, causes };
  const usual: Consequences = {
    standingChanges: subject !== undefined,
    houseChanges: houseId !== null,
    opensStory: entry.opensStoryline !== null,
    storySubject: subject?.id ?? houseId ?? 'unknown',
    anchorId: signal.id,
  };
  const { standingChanges, houseChanges, opensStory, storySubject, anchorId, extraFor } = KIND_EFFECTS[signal.kind](applying, usual);

  if (standingChanges && subject !== undefined) changeStanding(applying, subject);
  if (houseChanges && houseId !== null) changeHouseStanding(applying, houseId);

  const present = witnesses(tick, placeId, signal.subjectId, signal.kind === 'death' ? houseId : null);
  tell(tick, signal.id, present, { id: null, placeId }, extraFor === undefined ? {} : { extraFor });

  const about = { ids: storySubject === 'unknown' ? [] : [storySubject], houseId, homeId: known?.homeId ?? null };
  const dueHour = startFollowUps(tick, entry.followUps, tick.hourId, about, causes);
  if (opensStory && entry.opensStoryline !== null) openStoryline(tick, { type: entry.opensStoryline, subjectIds: [storySubject], anchorId, dueHour }, causes);
}

/** Capabilities waiting for a row in the feature table are looked up again on every tick (5.5). */
function recheckUnmapped(tick: Tick): void {
  for (const citizen of tick.townsfolk()) {
    for (const capability of citizen.unmappedCapabilities) {
      if (!tick.rules.features.rows.some((row) => row.capability === capability)) continue;
      if (grantCapability(tick, citizen.id, capability, [tick.dayCause])) {
        const { skill } = tick.citizen(citizen.id).standing;
        setStanding(tick, citizen.id, { skill: changedValue(skill, tick.rules.rulebook.signals.feature_gained.subject.skill, 0) }, 'ability', [tick.dayCause]);
        rescoreJob(tick, citizen.id, [tick.dayCause]);
      }
    }
  }
}

/** Places open, close, shutter and are decorated as the hour, the mood and the calendar require (7.1 step 3). */
export function updatePlaceStates(tick: Tick): void {
  for (const placeId of sortedKeys(tick.state.places)) {
    const place = need(tick.state.places[placeId], 'place');
    const desired = desiredPlaceState(place, tick.state, tick.rules, tick.hour);
    if (desired === null || desired.state === place.state) continue;
    tick.emit('place.state_changed', { placeId, state: desired.state, previous: place.state, reason: desired.reason }, { causes: [tick.dayCause] });
  }
}

export function runSignals(tick: Tick, due: readonly DueSignal[]): void {
  for (const entry of canonicalOrder(due, tick.rules)) applySignal(tick, entry);
  recheckUnmapped(tick);
  runAdmission(tick);
  updatePlaceStates(tick);
}
