// S3.9: every resource access has a fake twin, exported from the testkit, and used here.
import * as testkit from '@modelora/testkit';
import {
  FakeEventLog,
  FakeFeeds,
  FakeModel,
  FakePublished,
  FakeRegistry,
  FakeRules,
  repoPath,
  sampleActionEvent,
  sampleCatalogEntry,
  sampleManifest,
  sampleRegistryEntity,
} from '@modelora/testkit';
import { FAKE_MODEL_MODES, FileRules } from '@modelora/resource-access';
import { EpisodeReplySchema } from '@modelora/contracts';
import type { EventLogAccess, FeedsAccess, ModelAccess, PublishedAccess, RegistryAccess, RulesAccess } from '@modelora/contracts';
import { ManualClock } from '@modelora/utilities';
import { describe, expect, it } from 'vitest';

const NOW = new Date('2026-12-22T14:07:00.000Z');

describe('the fake twins (S3.9, 11.2)', () => {
  it('exports a fake for each of the six components from the testkit', () => {
    for (const name of ['FakeEventLog', 'FakeFeeds', 'FakeModel', 'FakePublished', 'FakeRegistry', 'FakeRules']) {
      expect(testkit).toHaveProperty(name);
    }
  });

  it('has the four modes of Section 11.2 on the fake model', () => {
    for (const mode of ['invalid-json', 'rate-limited', 'timeout', 'injection']) expect(FAKE_MODEL_MODES).toContain(mode);
  });

  it('lets each fake stand in for its component', async () => {
    const clock = new ManualClock(NOW);

    const log: EventLogAccess = new FakeEventLog(clock);
    const event = sampleActionEvent();
    await log.writeTick({ hourId: event.hourId, seed: 'seed', events: [event] });
    expect((await log.latestCompletedTick())?.eventCount).toBe(1);

    const registry: RegistryAccess = new FakeRegistry();
    await registry.upsertEntities([sampleRegistryEntity()]);
    expect(await registry.listEntities()).toHaveLength(1);

    const published: PublishedAccess = new FakePublished();
    await published.putManifest(sampleManifest());
    expect((await published.getManifest())?.villageName).toBe('Modelora');

    const shipped = await new FileRules(repoPath('rules')).load();
    const rules: RulesAccess = new FakeRules(shipped);
    expect((await rules.load()).version).toBe(shipped.version);

    const feeds: FeedsAccess = new FakeFeeds({
      catalogSourceId: 'openrouter',
      headlineSourceId: 'hackernews',
      catalog: () => [sampleCatalogEntry()],
      headlines: () => [],
      storyCounts: {},
    });
    expect((await feeds.fetchCatalog('openrouter', NOW)).items).toEqual([sampleCatalogEntry()]);

    const reply = { title: 'A quiet day', summary: 'Nothing happened.', cliffhanger: 'Or did it?' };
    const model: ModelAccess = new FakeModel({ clock, reply: () => reply });
    expect(await model.complete('episode', [{ role: 'user', content: 'Tell the day.' }], { name: 'episode', schema: EpisodeReplySchema })).toMatchObject({ ok: true, value: reply });
  });
});
