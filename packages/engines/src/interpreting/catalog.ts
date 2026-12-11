/**
 * The data path of the news pipeline (MODELORA.md 6.3, 6.4): compares the newest catalog
 * observation with what the registry remembers and emits data signals for the differences that
 * have persisted long enough. It needs no model.
 *
 * `diffCatalog` is pure: it is given the registry's memory and returns what should be stored and
 * what should be signalled. Births and deaths come only from here, never from headlines.
 */
import { dateOfHour, daysBetween } from '@modelora/contracts';
import type { CatalogEntry, DataSignalKind, ModelPortrait, Observation, RegistryAlias, RegistryEntity, Rules, Signal, Sighting } from '@modelora/contracts';
import { canonicalJson, hashValue } from '@modelora/utilities';

import { canonicalFirst, citizenIdOf, classifyId, lineIdOf, parseCatalogId, patternOf, portraitOf, slugify, viewOf } from './identity.ts';
import type { ParsedId } from './identity.ts';

/** What the registry remembers of earlier observations. */
export type CatalogMemory = { observation: Observation | null; sightings: readonly Sighting[]; entities: readonly RegistryEntity[] };

export type CatalogDiff = {
  observation: Observation;
  /** Sightings that are new or changed, to be stored with the observation. */
  sightings: Sighting[];
  /** Houses, models and institutions to add or update. */
  entities: RegistryEntity[];
  aliases: RegistryAlias[];
  signals: Signal[];
  /** Catalog ids seen for the first time that the identity rules cannot parse. */
  unclassified: { catalogId: string; reason: string }[];
  counts: { births: number; deaths: number; sizeChangeFraction: number };
  /** Why the diff must be quarantined. Null when it may be applied. */
  breach: string | null;
};

const SUMMARY: Record<DataSignalKind, (name: string, detail: string) => string> = {
  birth: (name) => `${name} has appeared in the catalog of models.`,
  heir_born: (name, house) => `${name} is the new generation of its line in the house of ${house}.`,
  update: (name) => `${name} has been revised by its maker.`,
  feature_gained: (name, capability) => `${name} can now do something new (${capability}).`,
  feature_lost: (name, capability) => `${name} can no longer do something it could (${capability}).`,
  price_cut: (name) => `${name} now costs less than before.`,
  price_rise: (name) => `${name} now costs more than before.`,
  death: (name) => `${name} is no longer listed in the catalog of models.`,
};

function same(a: CatalogEntry, b: CatalogEntry): boolean {
  return canonicalJson(a) === canonicalJson(b);
}

/** A data signal. Its loudness and valence come from the rulebook (6.5). */
function dataSignal(kind: DataSignalKind, portrait: ModelPortrait, hourId: string, rules: Rules, detail: string, data: Signal['data']): Signal {
  const entry = rules.rulebook.signals[kind];
  return {
    id: hashValue(['signal', kind, portrait.id, dateOfHour(hourId), detail]),
    kind,
    subjectId: portrait.id,
    houseId: portrait.houseId,
    valence: entry.valence ?? 0,
    loudness: entry.baseLoudness ?? 0,
    previousLoudness: 0,
    revision: 0,
    summary: SUMMARY[kind](portrait.displayName, kind === 'heir_born' ? portrait.houseName : detail).slice(0, 140),
    feedItemIds: [],
    evidence: { domains: [], points: 0 },
    observedHour: hourId,
    data: { portrait, ...data },
  };
}

/** How many observations in a row something has been so, counting the latest. */
function streak(sinceSeq: number, seq: number): number {
  return seq - sinceSeq + 1;
}

/**
 * Compares a catalog observation with the registry's memory.
 *
 * - A new entry must be seen in `persistence.birth` consecutive observations before a birth.
 * - A field change must be seen in `persistence.change` before it is believed.
 * - A removal must be seen in `persistence.removal` before a death, unless a retirement date has
 *   been announced and has come (D-013).
 * - The first observation ever is the baseline: everything in it is registered, nothing is signalled.
 * - A diff with too many births or deaths, or too large a change of catalog size, is a breach,
 *   unless the owner has released a hold since the last observation that was applied.
 */
export function diffCatalog(memory: CatalogMemory, entries: readonly CatalogEntry[], hourId: string, rules: Rules, options: { released?: boolean } = {}): CatalogDiff {
  const baseline = memory.observation === null;
  const seq = (memory.observation?.seq ?? 0) + 1;
  const observation: Observation = { seq, hourId, size: entries.length };
  const { persistence, quarantine } = rules.admission;

  const before = new Map(memory.sightings.map((sighting) => [sighting.catalogId, sighting]));
  const after = new Map(before);
  const changed = new Set<string>();
  const confirmedChanges = new Map<string, { from: CatalogEntry; to: CatalogEntry }>();
  const firstSeen: string[] = [];
  const put = (sighting: Sighting): void => {
    after.set(sighting.catalogId, sighting);
    changed.add(sighting.catalogId);
  };

  // ---- 1. Sightings: presence and pending field changes ----------------------------------------
  const listed = new Set<string>();
  for (const entry of [...entries].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))) {
    if (listed.has(entry.id)) continue;
    listed.add(entry.id);
    const known = before.get(entry.id);
    if (known === undefined) {
      firstSeen.push(entry.id);
      put({ catalogId: entry.id, present: true, sinceSeq: seq, entry, pendingEntry: null, pendingSinceSeq: null, announced: baseline });
    } else if (!known.present) {
      // Back after an absence: what it says now is taken as it is.
      put({ ...known, present: true, sinceSeq: seq, entry, pendingEntry: null, pendingSinceSeq: null });
    } else if (same(entry, known.entry)) {
      if (known.pendingEntry !== null) put({ ...known, pendingEntry: null, pendingSinceSeq: null });
    } else {
      const pendingSince = known.pendingEntry !== null && same(known.pendingEntry, entry) && known.pendingSinceSeq !== null ? known.pendingSinceSeq : seq;
      if (streak(pendingSince, seq) >= persistence.change) {
        confirmedChanges.set(entry.id, { from: known.entry, to: entry });
        put({ ...known, entry, pendingEntry: null, pendingSinceSeq: null });
      } else if (known.pendingSinceSeq !== pendingSince || known.pendingEntry === null || !same(known.pendingEntry, entry)) {
        put({ ...known, pendingEntry: entry, pendingSinceSeq: pendingSince });
      }
    }
  }
  for (const known of memory.sightings) {
    if (known.present && !listed.has(known.catalogId)) put({ ...known, present: false, sinceSeq: seq, pendingEntry: null, pendingSinceSeq: null });
  }

  // ---- 2. Who each catalog id stands for -------------------------------------------------------
  const identity = rules.identity;
  const entityById = new Map(memory.entities.map((entity) => [entity.id, entity]));
  const upserts = new Map<string, RegistryEntity>();
  const aliases: RegistryAlias[] = [];
  const signals: Signal[] = [];
  const unclassified: CatalogDiff['unclassified'] = [];
  const groups = new Map<string, { parsed: ParsedId; sightings: Sighting[] }>();
  const empty = viewOf([], identity);

  for (const sighting of [...after.values()].sort((a, b) => canonicalFirst(a.catalogId, b.catalogId))) {
    const kind = classifyId(sighting.catalogId, empty, identity).category;
    if (kind === 'ignored') continue;
    if (kind === 'institution') {
      const id = `institution.${slugify(sighting.catalogId) || 'unnamed'}`.slice(0, 120);
      const rule = identity.institutions.find((entry) => patternOf(entry.pattern).test(sighting.catalogId));
      if (!entityById.has(id) && !upserts.has(id) && rule !== undefined) {
        upserts.set(id, { id, kind: 'institution', name: (sighting.entry.name || sighting.catalogId).slice(0, 80), houseId: null, lineId: null, generation: null, institutionKind: rule.kind, portrait: null, status: 'registered', firstSeenHour: hourId, retirementDate: null });
        aliases.push({ alias: sighting.catalogId, entityId: id, source: 'catalog' });
      }
      continue;
    }
    const result = parseCatalogId(sighting.catalogId, identity);
    if (!result.ok) {
      if (firstSeen.includes(sighting.catalogId)) unclassified.push({ catalogId: sighting.catalogId, reason: result.reason });
      continue;
    }
    const citizenId = citizenIdOf(result.parsed);
    const group = groups.get(citizenId) ?? { parsed: result.parsed, sightings: [] };
    group.sightings.push(sighting);
    groups.set(citizenId, group);
  }

  // ---- 3. Births, oldest model first, so an heir finds its parent registered --------------------
  const registered = (): RegistryEntity[] => [...new Map([...entityById, ...upserts]).values()];
  const newcomers = [...groups.entries()]
    .filter(([citizenId]) => !entityById.has(citizenId))
    .map(([citizenId, group]) => ({ citizenId, group, canonical: group.sightings.find((sighting) => sighting.present) ?? group.sightings[0] }))
    .sort((a, b) => (a.canonical?.entry.createdAt ?? 0) - (b.canonical?.entry.createdAt ?? 0) || (a.citizenId < b.citizenId ? -1 : 1));
  let births = 0;
  for (const { citizenId, group, canonical } of newcomers) {
    if (canonical === undefined) continue;
    const alreadyAnnounced = group.sightings.some((sighting) => sighting.announced);
    const confirmed = group.sightings.some((sighting) => sighting.present && streak(sighting.sinceSeq, seq) >= persistence.birth);
    // A model announced earlier but missing from the registry is put back without a second birth.
    if (!baseline && !alreadyAnnounced && !confirmed) continue;
    const portrait = portraitOf(canonical.entry, group.parsed, viewOf(registered(), identity), identity);
    if (!entityById.has(portrait.houseId) && !upserts.has(portrait.houseId)) {
      upserts.set(portrait.houseId, { id: portrait.houseId, kind: 'house', name: portrait.houseName, houseId: null, lineId: null, generation: null, institutionKind: null, portrait: null, status: 'registered', firstSeenHour: hourId, retirementDate: null });
    }
    upserts.set(citizenId, { id: citizenId, kind: 'model', name: portrait.displayName, houseId: portrait.houseId, lineId: lineIdOf(group.parsed), generation: group.parsed.generation, institutionKind: null, portrait, status: 'registered', firstSeenHour: hourId, retirementDate: canonical.entry.expirationDate });
    for (const sighting of group.sightings) {
      aliases.push({ alias: sighting.catalogId, entityId: citizenId, source: 'catalog' });
      if (!sighting.announced) put({ ...sighting, announced: true });
    }
    aliases.push({ alias: `${portrait.houseName} ${portrait.displayName}`.slice(0, 200), entityId: citizenId, source: 'name' });
    if (baseline || alreadyAnnounced) continue;
    births += 1;
    signals.push(dataSignal(portrait.parentId === null ? 'birth' : 'heir_born', portrait, hourId, rules, '', {}));
  }

  // ---- 4. Confirmed changes and removals of registered models -----------------------------------
  let deaths = 0;
  for (const [citizenId, group] of [...groups.entries()].sort((a, b) => (a[0] < b[0] ? -1 : 1))) {
    const entity = entityById.get(citizenId);
    if (entity?.portrait === null || entity === undefined || entity.status === 'retired') continue;
    const present = group.sightings.filter((sighting) => sighting.present);
    const canonical = present[0];

    if (canonical === undefined) {
      const absentFor = Math.min(...group.sightings.map((sighting) => streak(sighting.sinceSeq, seq)));
      const retired = entity.retirementDate !== null && daysBetween(entity.retirementDate, dateOfHour(hourId)) >= 0;
      if (absentFor >= persistence.removal || retired) {
        deaths += 1;
        signals.push(dataSignal('death', entity.portrait, hourId, rules, '', {}));
        upserts.set(citizenId, { ...entity, status: 'retired' });
      }
      continue;
    }
    const change = confirmedChanges.get(canonical.catalogId);
    const newAlias = group.sightings.filter((sighting) => firstSeen.includes(sighting.catalogId));
    for (const sighting of newAlias) {
      aliases.push({ alias: sighting.catalogId, entityId: citizenId, source: 'catalog' });
      if (!sighting.announced) put({ ...sighting, announced: true });
    }
    if (change === undefined) continue;

    const old = entity.portrait;
    const portrait = { ...portraitOf(change.to, group.parsed, viewOf(registered(), identity), identity), parentId: old.parentId };
    const gained = portrait.capabilities.filter((capability) => !old.capabilities.includes(capability));
    const lost = old.capabilities.filter((capability) => !portrait.capabilities.includes(capability));
    for (const capability of gained) signals.push(dataSignal('feature_gained', portrait, hourId, rules, capability, { featureKeyword: capability }));
    for (const capability of lost) signals.push(dataSignal('feature_lost', portrait, hourId, rules, capability, { featureKeyword: capability }));
    if (portrait.priceLevel !== old.priceLevel) {
      signals.push(dataSignal(portrait.priceLevel < old.priceLevel ? 'price_cut' : 'price_rise', portrait, hourId, rules, '', { previousPriceLevel: old.priceLevel }));
    }
    const otherwise = portrait.displayName !== old.displayName || portrait.contextLength !== old.contextLength;
    if (gained.length === 0 && lost.length === 0 && portrait.priceLevel === old.priceLevel && otherwise) signals.push(dataSignal('update', portrait, hourId, rules, '', {}));
    upserts.set(citizenId, { ...entity, name: portrait.displayName, portrait, retirementDate: change.to.expirationDate ?? entity.retirementDate });
  }

  // ---- 5. Quarantine (6.3) ----------------------------------------------------------------------
  const previousSize = memory.observation?.size ?? 0;
  const sizeChangeFraction = previousSize === 0 ? 0 : Math.abs(entries.length - previousSize) / previousSize;
  let breach: string | null = null;
  // The owner has released a hold: this observation is applied whatever its size (6.3).
  if (!baseline && options.released !== true) {
    if (births > quarantine.maxBirths) breach = `${String(births)} births in one run, more than ${String(quarantine.maxBirths)}`;
    else if (deaths > quarantine.maxDeaths) breach = `${String(deaths)} deaths in one run, more than ${String(quarantine.maxDeaths)}`;
    else if (sizeChangeFraction > quarantine.maxCatalogChangeFraction) {
      breach = `the catalog went from ${String(previousSize)} to ${String(entries.length)} entries, a change of more than ${String(Math.round(quarantine.maxCatalogChangeFraction * 100))} percent`;
    }
  }

  return {
    observation,
    sightings: [...changed].sort().map((catalogId) => after.get(catalogId)).filter((sighting) => sighting !== undefined),
    entities: [...upserts.values()].sort((a, b) => (a.id < b.id ? -1 : 1)),
    // One alias names one entity: the first claim stands.
    aliases: aliases.filter((alias, index) => aliases.findIndex((other) => other.alias === alias.alias) === index),
    signals,
    unclassified,
    counts: { births, deaths, sizeChangeFraction },
    breach,
  };
}
