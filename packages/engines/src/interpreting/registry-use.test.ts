// What the Interpreting engine tells its manager about the registry: who is registered, and the holds.
import { FakeModel, FakeRegistry, sampleHold, samplePortrait, sampleRegistryEntity } from '@modelora/testkit';
import { InvariantError, ManualClock } from '@modelora/utilities';
import { describe, expect, it } from 'vitest';

import { createInterpretingEngine } from './index.ts';

const engineWith = (registry: FakeRegistry) => createInterpretingEngine({ model: new FakeModel({ clock: new ManualClock('2026-03-01T00:00:00.000Z'), reply: () => ({ records: [] }) }), registry });

describe('the registered models', () => {
  it('are the portraits of models still listed, in id order', async () => {
    const registry = new FakeRegistry();
    const portrait = (id: string) => samplePortrait({ id, lineId: id.split('.').slice(0, 2).join('.'), displayName: id });
    await registry.upsertEntities([
      sampleRegistryEntity({ id: 'oakhouse.wren.1', portrait: portrait('oakhouse.wren.1') }),
      sampleRegistryEntity({ id: 'oakhouse.ember.2', portrait: portrait('oakhouse.ember.2'), status: 'citizen' }),
      sampleRegistryEntity({ id: 'oakhouse.moss.1', portrait: portrait('oakhouse.moss.1'), status: 'retired' }),
      sampleRegistryEntity({ id: 'oakhouse', kind: 'house', name: 'Oakhouse', houseId: null, lineId: null, generation: null, portrait: null }),
      sampleRegistryEntity({ id: 'oakhouse.guild', kind: 'institution', name: 'Guild', lineId: null, generation: null, institutionKind: 'guild', portrait: null }),
      sampleRegistryEntity({ id: 'oakhouse.flint.1', portrait: null }),
    ]);
    const models = await engineWith(registry).registeredModels();
    expect(models.map((model) => model.id)).toEqual(['oakhouse.ember.2', 'oakhouse.wren.1']);
    expect(models[1]).toEqual(portrait('oakhouse.wren.1'));
  });

  it('are none before the catalog has been looked at', async () => {
    expect(await engineWith(new FakeRegistry()).registeredModels()).toEqual([]);
  });
});

describe('holds (6.3)', () => {
  it('lists the holds that wait for the owner', async () => {
    const registry = new FakeRegistry();
    const engine = engineWith(registry);
    expect(await engine.openHolds()).toEqual([]);
    const hold = sampleHold();
    await registry.openHold(hold);
    expect(await engine.openHolds()).toEqual([hold]);
  });

  it('releases an open hold at an hour, and says what was released', async () => {
    const registry = new FakeRegistry();
    const engine = engineWith(registry);
    const hold = sampleHold();
    await registry.openHold(hold);
    const released = await engine.releaseHold({ holdId: hold.id, hourId: '2026-03-01T05' });
    expect(released).toEqual({ ...hold, status: 'released', resolvedHour: '2026-03-01T05' });
    expect(await registry.getHold(hold.id)).toEqual(released);
    expect(await engine.openHolds()).toEqual([]);
  });

  it('refuses to release a hold that is not open, or that does not exist', async () => {
    const registry = new FakeRegistry();
    const engine = engineWith(registry);
    const hold = sampleHold();
    await registry.openHold(hold);
    await engine.releaseHold({ holdId: hold.id, hourId: '2026-03-01T05' });
    await expect(engine.releaseHold({ holdId: hold.id, hourId: '2026-03-01T06' })).rejects.toThrow(InvariantError);
    await expect(engine.releaseHold({ holdId: hold.id, hourId: '2026-03-01T06' })).rejects.toMatchObject({ context: { holdId: hold.id, status: 'released' } });
    await expect(engine.releaseHold({ holdId: 'f'.repeat(32), hourId: '2026-03-01T06' })).rejects.toMatchObject({ context: { status: 'unknown' } });
    // The first release stands.
    expect((await registry.getHold(hold.id))?.resolvedHour).toBe('2026-03-01T05');
  });
});
