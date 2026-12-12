/**
 * The Interpreting engine (MODELORA.md 6, 8.2): turns outside news into signals.
 *
 * Catalog data becomes data signals with no model at all. Headlines become text signals through
 * the model, whose every answer is checked. The engine reaches the outside only through the two
 * access interfaces it is handed: Model and Registry (R5).
 */
import { hoursBetween } from '@modelora/contracts';
import type { CastCandidate, CatalogEntry, HeadlineInterpretation, Identity, InterpretingEngine, ModelAccess, ModelPortrait, RegistryAccess, RegistryHold, Rules } from '@modelora/contracts';
import { InvariantError, eachInOrder, hashValue } from '@modelora/utilities';

import { diffCatalog } from './catalog.ts';
import { HeadlineBatchSchema, batchOf, checkRecords, signalsFrom, subjectsFor } from './headlines.ts';
import { classifyId, compareGenerations, viewOf } from './identity.ts';
import { interpretingMessages } from './prompts.ts';

/**
 * The founding cast (6.2): the lines with the most stories, newest generation of each, at most so
 * many per house. Returned most talked-about first.
 */
export function chooseFoundingCast(candidates: readonly CastCandidate[], rules: Rules): ModelPortrait[] {
  const { size, maxPerHouse } = rules.admission.foundingCast;
  const lines = new Map<string, { portrait: ModelPortrait; stories: number }>();
  for (const { portrait, stories } of candidates) {
    const line = lines.get(portrait.lineId);
    const newest = line === undefined || compareGenerations(portrait.generation, line.portrait.generation) > 0 ? portrait : line.portrait;
    lines.set(portrait.lineId, { portrait: newest, stories: Math.max(line?.stories ?? 0, stories) });
  }
  const ranked = [...lines.values()].sort((a, b) => b.stories - a.stories || (a.portrait.lineId < b.portrait.lineId ? -1 : 1));
  const perHouse = new Map<string, number>();
  const cast: ModelPortrait[] = [];
  for (const { portrait } of ranked) {
    if (cast.length >= size) break;
    const taken = perHouse.get(portrait.houseId) ?? 0;
    if (taken >= maxPerHouse) continue;
    perHouse.set(portrait.houseId, taken + 1);
    // The founders are the first of their lines in the village: nobody is anyone's heir yet.
    cast.push({ ...portrait, parentId: null });
  }
  return cast;
}

export function createInterpretingEngine(access: { model: ModelAccess; registry: RegistryAccess }): InterpretingEngine {
  const { model, registry } = access;

  return {
    async classify(entry: CatalogEntry, rules: Rules): Promise<Identity> {
      return classifyId(entry.id, viewOf(await registry.listEntities(), rules.identity), rules.identity);
    },

    async interpretCatalog({ hourId, entries, rules }) {
      const memory = { observation: await registry.latestObservation(), sightings: await registry.listSightings(), entities: await registry.listEntities() };
      // A hold released since the last applied observation lets this one through (6.3).
      const lastApplied = memory.observation?.hourId ?? null;
      const released = (await registry.listHolds('released')).some((hold) => hold.resolvedHour !== null && (lastApplied === null || hoursBetween(lastApplied, hold.resolvedHour) > 0));
      const diff = diffCatalog(memory, entries, hourId, rules, { released });
      // A newer look at the catalog makes an older held diff obsolete, whether or not this one is held too.
      // Resolved one at a time, in the order listed: registry writes happen in a fixed, repeatable order.
      await eachInOrder(await registry.listHolds('open'), (open) => registry.resolveHold(open.id, 'superseded', hourId));

      if (diff.breach !== null) {
        const hold: RegistryHold = {
          id: hashValue(['hold', hourId, diff.observation.seq]),
          openedHour: hourId,
          reason: diff.breach.slice(0, 300),
          status: 'open',
          resolvedHour: null,
          observation: diff.observation,
          sightings: diff.sightings,
          signals: diff.signals,
          counts: diff.counts,
        };
        // Nothing from a quarantined diff is applied: the registry keeps its last good observation (6.3).
        await registry.openHold(hold);
        return { signals: [], unclassified: [], hold };
      }
      await registry.saveObservation(diff.observation, diff.sightings);
      if (diff.entities.length > 0) await registry.upsertEntities(diff.entities);
      if (diff.aliases.length > 0) await registry.upsertAliases(diff.aliases);
      return { signals: diff.signals, unclassified: diff.unclassified, hold: null };
    },

    async interpretHeadlines({ hourId, items, recentSignals }): Promise<HeadlineInterpretation> {
      if (items.length === 0) return { signals: [], accepted: 0, rejected: [], degradations: [], usedModel: true };
      const entities = await registry.listEntities();
      const batch = batchOf(items);
      const subjects = subjectsFor(entities, [...batch.itemOf.values()]);
      const outcome = await model.complete('interpreting', interpretingMessages(subjects, batch.headlines), { name: 'headline_records', schema: HeadlineBatchSchema });
      // Without a model, text feeds are skipped for this tick; the village runs on data signals alone (8.3 step 6).
      if (!outcome.ok) return { signals: [], accepted: 0, rejected: [], degradations: outcome.degradations, usedModel: false };

      const houseIds = new Set(entities.filter((entity) => entity.kind === 'house').map((entity) => entity.id));
      const { accepted, rejected } = checkRecords(outcome.value.records, batch, subjects, houseIds);
      for (const item of batch.dropped) rejected.push({ key: item.id.slice(0, 20), reason: 'over the limit of headlines for one request' });
      const signals = signalsFrom(accepted, recentSignals, entities, hourId);

      // An announced last day is remembered, so that the catalog can confirm the retirement (D-013).
      const announced = signals.filter((signal) => signal.kind === 'retirement_announced' && signal.data.effectiveDate !== undefined);
      const dated = announced.flatMap((signal) => {
        const entity = entities.find((candidate) => candidate.id === signal.subjectId && candidate.kind === 'model');
        return entity === undefined || signal.data.effectiveDate === undefined ? [] : [{ ...entity, retirementDate: signal.data.effectiveDate }];
      });
      if (dated.length > 0) await registry.upsertEntities(dated);
      return { signals, accepted: accepted.length, rejected, degradations: outcome.degradations, usedModel: true };
    },

    chooseFoundingCast: ({ candidates, rules }) => chooseFoundingCast(candidates, rules),

    async registeredModels(): Promise<ModelPortrait[]> {
      const entities = await registry.listEntities();
      return entities
        .flatMap((entity) => (entity.kind === 'model' && entity.status !== 'retired' && entity.portrait !== null ? [entity.portrait] : []))
        .sort((a, b) => (a.id < b.id ? -1 : 1));
    },

    async releaseHold({ holdId, hourId }): Promise<RegistryHold> {
      const hold = await registry.getHold(holdId);
      if (hold?.status !== 'open') throw new InvariantError('there is no open hold with this id', { holdId, status: hold?.status ?? 'unknown' });
      await registry.resolveHold(holdId, 'released', hourId);
      return { ...hold, status: 'released', resolvedHour: hourId };
    },

    openHolds: () => registry.listHolds('open'),
  };
}

export { classifyId, parseCatalogId, portraitOf, viewOf } from './identity.ts';
export { loudnessOf } from './loudness.ts';
