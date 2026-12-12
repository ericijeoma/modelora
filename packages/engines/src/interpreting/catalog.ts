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
import { canonicalJson, compareText, hashValue } from '@modelora/utilities';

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

/** What every step of one diff shares: which observation this is, and the rules it is read by. */
type Tick = { seq: number; hourId: string; rules: Rules; baseline: boolean };

type Change = { from: CatalogEntry; to: CatalogEntry };

/** The sightings as this observation leaves them, and the catalog ids whose sighting it changed. */
type SightingLedger = { after: Map<string, Sighting>; changed: Set<string> };

/** The catalog ids that stand for one citizen, with what was read out of them. */
type Group = { parsed: ParsedId; sightings: Sighting[] };

/** What the diff adds to the registry and signals, filled in by the steps after the sightings. */
type Ledger = {
  sightings: SightingLedger;
  entityById: ReadonlyMap<string, RegistryEntity>;
  upserts: Map<string, RegistryEntity>;
  aliases: RegistryAlias[];
  signals: Signal[];
};

function record(ledger: SightingLedger, sighting: Sighting): void {
  ledger.after.set(sighting.catalogId, sighting);
  ledger.changed.add(sighting.catalogId);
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
  const tick: Tick = { seq: (memory.observation?.seq ?? 0) + 1, hourId, rules, baseline };
  const observation: Observation = { seq: tick.seq, hourId, size: entries.length };

  // 1. Sightings: presence and pending field changes.
  const { sightings, confirmedChanges, firstSeen } = observeSightings(memory, entries, tick);
  // 2. Who each catalog id stands for.
  const entityById = new Map(memory.entities.map((entity) => [entity.id, entity]));
  const citizens = groupCitizens([...sightings.after.values()].sort((a, b) => canonicalFirst(a.catalogId, b.catalogId)), firstSeen, entityById, tick);
  const ledger: Ledger = { sightings, entityById, upserts: new Map(), aliases: [], signals: [] };
  for (const { entity, alias } of citizens.institutions.values()) {
    ledger.upserts.set(entity.id, entity);
    ledger.aliases.push(alias);
  }
  // 3. Births, oldest model first, so an heir finds its parent registered.
  const births = admitNewcomers(citizens.groups, ledger, tick);
  // 4. Confirmed changes and removals of registered models.
  const deaths = reviewRegistered(citizens.groups, { confirmedChanges, firstSeen }, ledger, tick);
  // 5. Quarantine (6.3). The owner has released a hold: this observation is applied whatever its size.
  const previousSize = memory.observation?.size ?? 0;
  const sizeChangeFraction = previousSize === 0 ? 0 : Math.abs(entries.length - previousSize) / previousSize;
  const counts = { births, deaths, sizeChangeFraction };
  const breach = baseline || options.released === true ? null : breachOf(counts, previousSize, entries.length, rules.admission.quarantine);

  return {
    observation,
    sightings: [...sightings.changed].sort(compareText).map((catalogId) => sightings.after.get(catalogId)).filter((sighting) => sighting !== undefined),
    entities: [...ledger.upserts.values()].sort((a, b) => (a.id < b.id ? -1 : 1)),
    aliases: firstClaims(ledger.aliases),
    signals: ledger.signals,
    unclassified: citizens.unclassified,
    counts,
    breach,
  };
}

// ---- 1. Sightings -------------------------------------------------------------------------------

/** Updates the remembered sightings with what the catalog lists now, and with what it no longer lists. */
function observeSightings(memory: CatalogMemory, entries: readonly CatalogEntry[], tick: Tick): { sightings: SightingLedger; confirmedChanges: Map<string, Change>; firstSeen: string[] } {
  const before = new Map(memory.sightings.map((sighting) => [sighting.catalogId, sighting]));
  const sightings: SightingLedger = { after: new Map(before), changed: new Set() };
  const confirmedChanges = new Map<string, Change>();
  const firstSeen: string[] = [];
  const listed = new Set<string>();
  for (const entry of [...entries].sort((a, b) => compareText(a.id, b.id))) {
    if (listed.has(entry.id)) continue;
    listed.add(entry.id);
    const known = before.get(entry.id);
    if (known === undefined) firstSeen.push(entry.id);
    const next = nextSighting(known, entry, tick);
    if (next.change !== undefined) confirmedChanges.set(entry.id, next.change);
    if (next.sighting !== undefined) record(sightings, next.sighting);
  }
  for (const known of memory.sightings) {
    if (known.present && !listed.has(known.catalogId)) record(sightings, { ...known, present: false, sinceSeq: tick.seq, pendingEntry: null, pendingSinceSeq: null });
  }
  return { sightings, confirmedChanges, firstSeen };
}

/** What a listed entry does to its sighting: the new sighting, if it changed, and a field change now believed. */
type SightingStep = { sighting?: Sighting; change?: Change };

function nextSighting(known: Sighting | undefined, entry: CatalogEntry, tick: Tick): SightingStep {
  if (known === undefined) return { sighting: { catalogId: entry.id, present: true, sinceSeq: tick.seq, entry, pendingEntry: null, pendingSinceSeq: null, announced: tick.baseline } };
  // Back after an absence: what it says now is taken as it is.
  if (!known.present) return { sighting: { ...known, present: true, sinceSeq: tick.seq, entry, pendingEntry: null, pendingSinceSeq: null } };
  if (same(entry, known.entry)) return known.pendingEntry === null ? {} : { sighting: { ...known, pendingEntry: null, pendingSinceSeq: null } };
  return revisedSighting(known, entry, tick);
}

/** An entry that differs from what is remembered: the change is pending until it has persisted long enough. */
function revisedSighting(known: Sighting, entry: CatalogEntry, tick: Tick): SightingStep {
  const pendingSince = isPendingAs(known, entry) && known.pendingSinceSeq !== null ? known.pendingSinceSeq : tick.seq;
  if (streak(pendingSince, tick.seq) >= tick.rules.admission.persistence.change) {
    return { sighting: { ...known, entry, pendingEntry: null, pendingSinceSeq: null }, change: { from: known.entry, to: entry } };
  }
  if (known.pendingSinceSeq !== pendingSince || !isPendingAs(known, entry)) return { sighting: { ...known, pendingEntry: entry, pendingSinceSeq: pendingSince } };
  return {};
}

/** Whether the sighting already holds this entry as its pending change. */
function isPendingAs(known: Sighting, entry: CatalogEntry): boolean {
  return known.pendingEntry !== null && same(known.pendingEntry, entry);
}

// ---- 2. Who each catalog id stands for ----------------------------------------------------------

type Citizens = {
  groups: Map<string, Group>;
  institutions: Map<string, { entity: RegistryEntity; alias: RegistryAlias }>;
  unclassified: CatalogDiff['unclassified'];
};

/** Sorts the sightings into citizens, new institutions, and ids first seen now that cannot be read. */
function groupCitizens(sightings: readonly Sighting[], firstSeen: readonly string[], entityById: ReadonlyMap<string, RegistryEntity>, tick: Tick): Citizens {
  const identity = tick.rules.identity;
  const empty = viewOf([], identity);
  const citizens: Citizens = { groups: new Map(), institutions: new Map(), unclassified: [] };
  for (const sighting of sightings) {
    const kind = classifyId(sighting.catalogId, empty, identity).category;
    if (kind === 'institution') addInstitution(citizens, sighting, entityById, tick);
    else if (kind !== 'ignored') addCitizen(citizens, sighting, firstSeen, identity);
  }
  return citizens;
}

function addInstitution(citizens: Citizens, sighting: Sighting, entityById: ReadonlyMap<string, RegistryEntity>, tick: Tick): void {
  const id = `institution.${slugify(sighting.catalogId) || 'unnamed'}`.slice(0, 120);
  const rule = tick.rules.identity.institutions.find((entry) => patternOf(entry.pattern).test(sighting.catalogId));
  if (entityById.has(id) || citizens.institutions.has(id) || rule === undefined) return;
  const entity: RegistryEntity = { id, kind: 'institution', name: (sighting.entry.name || sighting.catalogId).slice(0, 80), houseId: null, lineId: null, generation: null, institutionKind: rule.kind, portrait: null, status: 'registered', firstSeenHour: tick.hourId, retirementDate: null };
  citizens.institutions.set(id, { entity, alias: { alias: sighting.catalogId, entityId: id, source: 'catalog' } });
}

function addCitizen(citizens: Citizens, sighting: Sighting, firstSeen: readonly string[], identity: Rules['identity']): void {
  const result = parseCatalogId(sighting.catalogId, identity);
  if (!result.ok) {
    if (firstSeen.includes(sighting.catalogId)) citizens.unclassified.push({ catalogId: sighting.catalogId, reason: result.reason });
    return;
  }
  const citizenId = citizenIdOf(result.parsed);
  const group = citizens.groups.get(citizenId) ?? { parsed: result.parsed, sightings: [] };
  group.sightings.push(sighting);
  citizens.groups.set(citizenId, group);
}

// ---- 3. Births ----------------------------------------------------------------------------------

type Newcomer = { citizenId: string; group: Group; canonical: Sighting | undefined };

/** Registers the citizens that are not registered yet and have persisted long enough. Gives back how many were born. */
function admitNewcomers(groups: ReadonlyMap<string, Group>, ledger: Ledger, tick: Tick): number {
  let births = 0;
  for (const newcomer of newcomersOf(groups, ledger.entityById)) {
    const birth = admitNewcomer(newcomer, ledger, tick);
    if (birth === null) continue;
    births += 1;
    ledger.signals.push(birth);
  }
  return births;
}

/** The unregistered citizens, oldest model first, each with the sighting that describes it. */
function newcomersOf(groups: ReadonlyMap<string, Group>, entityById: ReadonlyMap<string, RegistryEntity>): Newcomer[] {
  return [...groups.entries()]
    .filter(([citizenId]) => !entityById.has(citizenId))
    .map(([citizenId, group]) => ({ citizenId, group, canonical: group.sightings.find((sighting) => sighting.present) ?? group.sightings[0] }))
    .sort((a, b) => (a.canonical?.entry.createdAt ?? 0) - (b.canonical?.entry.createdAt ?? 0) || (a.citizenId < b.citizenId ? -1 : 1));
}

/** Registers one newcomer if it is due. Gives back its birth signal, or null when it is not due or is not born now. */
function admitNewcomer({ citizenId, group, canonical }: Newcomer, ledger: Ledger, tick: Tick): Signal | null {
  if (canonical === undefined) return null;
  const { rules, hourId, seq, baseline } = tick;
  const alreadyAnnounced = group.sightings.some((sighting) => sighting.announced);
  const confirmed = group.sightings.some((sighting) => sighting.present && streak(sighting.sinceSeq, seq) >= rules.admission.persistence.birth);
  // A model announced earlier but missing from the registry is put back without a second birth.
  if (!baseline && !alreadyAnnounced && !confirmed) return null;
  const portrait = portraitOf(canonical.entry, group.parsed, viewOf(registeredOf(ledger), rules.identity), rules.identity);
  if (!ledger.entityById.has(portrait.houseId) && !ledger.upserts.has(portrait.houseId)) {
    ledger.upserts.set(portrait.houseId, { id: portrait.houseId, kind: 'house', name: portrait.houseName, houseId: null, lineId: null, generation: null, institutionKind: null, portrait: null, status: 'registered', firstSeenHour: hourId, retirementDate: null });
  }
  ledger.upserts.set(citizenId, { id: citizenId, kind: 'model', name: portrait.displayName, houseId: portrait.houseId, lineId: lineIdOf(group.parsed), generation: group.parsed.generation, institutionKind: null, portrait, status: 'registered', firstSeenHour: hourId, retirementDate: canonical.entry.expirationDate });
  claimAliases(group.sightings, citizenId, ledger);
  ledger.aliases.push({ alias: `${portrait.houseName} ${portrait.displayName}`.slice(0, 200), entityId: citizenId, source: 'name' });
  if (baseline || alreadyAnnounced) return null;
  return dataSignal(portrait.parentId === null ? 'birth' : 'heir_born', portrait, hourId, rules, '', {});
}

/** The registry as it stands with this diff's additions. */
function registeredOf(ledger: Ledger): RegistryEntity[] {
  return [...new Map([...ledger.entityById, ...ledger.upserts]).values()];
}

/** Makes the sightings' catalog ids aliases of the citizen, and marks the sightings as announced. */
function claimAliases(sightings: readonly Sighting[], citizenId: string, ledger: Ledger): void {
  for (const sighting of sightings) {
    ledger.aliases.push({ alias: sighting.catalogId, entityId: citizenId, source: 'catalog' });
    if (!sighting.announced) record(ledger.sightings, { ...sighting, announced: true });
  }
}

// ---- 4. Changes and removals --------------------------------------------------------------------

/** What the sightings step found that the review of registered models needs. */
type Findings = { confirmedChanges: ReadonlyMap<string, Change>; firstSeen: readonly string[] };

/** Reviews every living registered model in the catalog: a death, new aliases, a believed change. Gives back how many died. */
function reviewRegistered(groups: ReadonlyMap<string, Group>, findings: Findings, ledger: Ledger, tick: Tick): number {
  let deaths = 0;
  for (const [citizenId, group] of [...groups.entries()].sort((a, b) => (a[0] < b[0] ? -1 : 1))) {
    const entity = ledger.entityById.get(citizenId);
    if (entity?.portrait === null || entity === undefined || entity.status === 'retired') continue;
    const canonical = group.sightings.find((sighting) => sighting.present);
    if (canonical === undefined) {
      if (!isDeathDue(entity, group, tick)) continue;
      deaths += 1;
      ledger.signals.push(dataSignal('death', entity.portrait, tick.hourId, tick.rules, '', {}));
      ledger.upserts.set(citizenId, { ...entity, status: 'retired' });
      continue;
    }
    const change = findings.confirmedChanges.get(canonical.catalogId);
    claimAliases(
      group.sightings.filter((sighting) => findings.firstSeen.includes(sighting.catalogId)),
      citizenId,
      ledger,
    );
    if (change !== undefined) applyChange(entity, entity.portrait, group.parsed, change, ledger, tick);
  }
  return deaths;
}

/** A model missing from the catalog dies once it has been missing long enough, or when its announced last day has come (D-013). */
function isDeathDue(entity: RegistryEntity, group: Group, tick: Tick): boolean {
  const absentFor = Math.min(...group.sightings.map((sighting) => streak(sighting.sinceSeq, tick.seq)));
  const retired = entity.retirementDate !== null && daysBetween(entity.retirementDate, dateOfHour(tick.hourId)) >= 0;
  return absentFor >= tick.rules.admission.persistence.removal || retired;
}

/** Takes a believed change into the model's portrait and signals what it changed. */
function applyChange(entity: RegistryEntity, old: ModelPortrait, parsed: ParsedId, change: Change, ledger: Ledger, tick: Tick): void {
  const identity = tick.rules.identity;
  const portrait = { ...portraitOf(change.to, parsed, viewOf(registeredOf(ledger), identity), identity), parentId: old.parentId };
  ledger.signals.push(...changeSignals(old, portrait, tick));
  ledger.upserts.set(entity.id, { ...entity, name: portrait.displayName, portrait, retirementDate: change.to.expirationDate ?? entity.retirementDate });
}

/** The signals of a changed portrait: capabilities gained and lost, a price move, else an update if name or context changed. */
function changeSignals(old: ModelPortrait, portrait: ModelPortrait, tick: Tick): Signal[] {
  const { hourId, rules } = tick;
  const gained = portrait.capabilities.filter((capability) => !old.capabilities.includes(capability));
  const lost = old.capabilities.filter((capability) => !portrait.capabilities.includes(capability));
  const signals = [
    ...gained.map((capability) => dataSignal('feature_gained', portrait, hourId, rules, capability, { featureKeyword: capability })),
    ...lost.map((capability) => dataSignal('feature_lost', portrait, hourId, rules, capability, { featureKeyword: capability })),
  ];
  if (portrait.priceLevel !== old.priceLevel) {
    signals.push(dataSignal(portrait.priceLevel < old.priceLevel ? 'price_cut' : 'price_rise', portrait, hourId, rules, '', { previousPriceLevel: old.priceLevel }));
  }
  const otherwise = portrait.displayName !== old.displayName || portrait.contextLength !== old.contextLength;
  if (gained.length === 0 && lost.length === 0 && portrait.priceLevel === old.priceLevel && otherwise) signals.push(dataSignal('update', portrait, hourId, rules, '', {}));
  return signals;
}

// ---- 5. Quarantine and the result ---------------------------------------------------------------

/** Why a diff of these counts must be held (6.3), or null when it may be applied. */
function breachOf(counts: CatalogDiff['counts'], previousSize: number, size: number, quarantine: Rules['admission']['quarantine']): string | null {
  const { births, deaths, sizeChangeFraction } = counts;
  if (births > quarantine.maxBirths) return `${String(births)} births in one run, more than ${String(quarantine.maxBirths)}`;
  if (deaths > quarantine.maxDeaths) return `${String(deaths)} deaths in one run, more than ${String(quarantine.maxDeaths)}`;
  if (sizeChangeFraction > quarantine.maxCatalogChangeFraction) {
    return `the catalog went from ${String(previousSize)} to ${String(size)} entries, a change of more than ${String(Math.round(quarantine.maxCatalogChangeFraction * 100))} percent`;
  }
  return null;
}

/** One alias names one entity: the first claim stands. */
function firstClaims(aliases: readonly RegistryAlias[]): RegistryAlias[] {
  return aliases.filter((alias, index) => aliases.findIndex((other) => other.alias === alias.alias) === index);
}
