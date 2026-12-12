// S7.4: the viewer API serves its 7 endpoints, with the cache headers of Section 9.4 and proper
// 400 and 404 replies, against a `demo-seed` database.
import {
  ApiErrorSchema,
  HealthSchema,
  ManifestSchema,
  PUBLISHED_ENDPOINTS,
  PublishedCitizenProfileSchema,
  PublishedDaySchema,
  PublishedHourSchema,
  PublishedStateSchema,
  RecapSchema,
  type Manifest,
} from '@modelora/contracts/published';
import { createMemoryLogger } from '@modelora/utilities';
import { createHandler, openReader, type Handler } from '@modelora/viewer-api';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { DEMO_NOW, demoDatabase } from '../setup/demo-db.ts';

let handler: Handler;
let close: () => void = () => undefined;
let manifest: Manifest;
const log = createMemoryLogger();

async function get(path: string): Promise<{ status: number; cache: string | null; body: unknown }> {
  const response = await handler(new Request(`https://village.example/api/v1${path}`));
  return { status: response.status, cache: response.headers.get('cache-control'), body: (await response.json()) as unknown };
}

const YEAR = 31_536_000;
const cdn = (seconds: number): string => `public, max-age=0, s-maxage=${String(seconds)}`;
const forever = `public, max-age=${String(YEAR)}, s-maxage=${String(YEAR)}, immutable`;

beforeAll(async () => {
  const opened = openReader({ url: demoDatabase() });
  close = opened.close;
  handler = createHandler({ reader: opened.reader, logger: log.logger });
  manifest = ManifestSchema.parse((await get('/manifest')).body);
}, 600_000);

afterAll(() => {
  close();
});

describe('the viewer API on the demo village (S7.4, 9.4)', () => {
  it('lists the cache lifetimes of Section 9.4', () => {
    expect(PUBLISHED_ENDPOINTS.manifest.cacheSeconds).toBe(60);
    expect([PUBLISHED_ENDPOINTS.day.cacheSeconds, PUBLISHED_ENDPOINTS.day.closedCacheSeconds]).toEqual([60, 86_400]);
    expect([PUBLISHED_ENDPOINTS.hour.cacheSeconds, PUBLISHED_ENDPOINTS.state.cacheSeconds]).toEqual([YEAR, YEAR]);
    expect([PUBLISHED_ENDPOINTS.citizen.cacheSeconds, PUBLISHED_ENDPOINTS.recap.cacheSeconds, PUBLISHED_ENDPOINTS.health.cacheSeconds]).toEqual([300, 300, 60]);
  });

  it('GET /manifest', async () => {
    const answer = await get('/manifest');
    expect([answer.status, answer.cache]).toEqual([200, cdn(60)]);
    // The job runs ahead of the clock, so the last published hour is the seeded one or a later one.
    expect((manifest.latestHour ?? '') >= DEMO_NOW.slice(0, 13)).toBe(true);
    expect(manifest.map?.rows).toHaveLength(manifest.map?.height ?? -1);
    expect(manifest.foundingHour).not.toBeNull();
  });

  it('GET /days/{date}: an open day for 60 seconds, a closed day for a day', async () => {
    const today = await get(`/days/${DEMO_NOW.slice(0, 10)}`);
    const open = PublishedDaySchema.parse(today.body);
    expect([today.status, today.cache, open.closed]).toEqual([200, cdn(60), false]);
    expect(open.hours.map((entry) => entry.hourId)).toContain(DEMO_NOW.slice(0, 13));

    const yesterday = await get('/days/2026-12-09');
    const closed = PublishedDaySchema.parse(yesterday.body);
    expect([yesterday.status, yesterday.cache, closed.closed]).toEqual([200, cdn(86_400), true]);
    expect(closed.hours).toHaveLength(24);
    expect(closed.episode).not.toBeNull();
  });

  it('GET /hours/{hourId}: immutable under its rev, every hour of the village', async () => {
    const day = PublishedDaySchema.parse((await get('/days/2026-12-09')).body);
    // The API only reads, so the hours are asked for at the same time.
    const answers = await Promise.all(day.hours.map((entry) => get(`/hours/${entry.hourId}?rev=${String(entry.rev)}`)));
    for (const [index, answer] of answers.entries()) {
      const entry = day.hours[index];
      expect([answer.status, answer.cache]).toEqual([200, forever]);
      const hour = PublishedHourSchema.parse(answer.body);
      expect([hour.hourId, hour.rev]).toEqual([entry?.hourId, entry?.rev]);
    }
    expect((await get(`/hours/${manifest.latestHour ?? ''}`)).cache).toBe(cdn(60));
  });

  it('GET /states/{hourId}: immutable', async () => {
    const answer = await get(`/states/${manifest.latestHour ?? ''}`);
    expect([answer.status, answer.cache]).toEqual([200, forever]);
    const state = PublishedStateSchema.parse(answer.body);
    expect(state.hourId).toBe(manifest.latestHour);
    expect(state.citizens.length).toBeGreaterThan(0);
  });

  it('GET /citizens/{id}: every citizen of the latest state', async () => {
    const state = PublishedStateSchema.parse((await get(`/states/${manifest.latestHour ?? ''}`)).body);
    const answers = await Promise.all(state.citizens.map((citizen) => get(`/citizens/${encodeURIComponent(citizen.id)}`)));
    for (const [index, answer] of answers.entries()) {
      const id = state.citizens[index]?.id;
      expect([answer.status, answer.cache], id).toEqual([200, cdn(300)]);
      expect(PublishedCitizenProfileSchema.parse(answer.body).id).toBe(id);
    }
  });

  it('GET /recap and GET /health', async () => {
    const recap = await get('/recap');
    expect([recap.status, recap.cache]).toEqual([200, cdn(300)]);
    expect(RecapSchema.parse(recap.body).episode?.date).toBe('2026-12-09');
    const health = await get('/health');
    expect([health.status, health.cache]).toEqual([200, cdn(60)]);
    expect(HealthSchema.parse(health.body).heartbeat.latestSimulatedHour).not.toBeNull();
  });

  it('answers 404 for what is not published, and 400 for what is not well formed', async () => {
    const missing = ['/hours/2026-12-14T00', '/states/2031-01-01T00', '/days/2026-11-01', '/citizens/nobody.at.all', '/nothing'];
    const malformed = ['/hours/2026-12-10', '/hours/2026-12-10T12?rev=x', '/states/today', '/days/10-12-2026', '/citizens/NOT%20AN%20ID'];
    const [notFound, bad] = await Promise.all([Promise.all(missing.map((path) => get(path))), Promise.all(malformed.map((path) => get(path)))]);
    for (const [index, answer] of notFound.entries()) {
      expect(answer.status, missing[index]).toBe(404);
      expect(ApiErrorSchema.parse(answer.body).error.code).toBe('not_found');
    }
    for (const [index, answer] of bad.entries()) {
      expect(answer.status, malformed[index]).toBe(400);
      expect(ApiErrorSchema.parse(answer.body).error.code).toBe('bad_request');
      expect(answer.cache).toBe('no-store');
    }
  });

  it('logged no failure along the way', () => {
    expect(log.lines().filter((line) => line.level === 'error')).toEqual([]);
  });

  it('publishes nothing that looks like a secret or a raw feed item', async () => {
    const texts = await Promise.all(['/manifest', '/recap', '/health', `/states/${manifest.latestHour ?? ''}`, `/hours/${manifest.latestHour ?? ''}`].map(async (path) => JSON.stringify((await get(path)).body)));
    for (const text of texts) {
      expect(text).not.toMatch(/authToken|apiKey|TURSO_|LLM_API_KEY|Bearer /);
      expect(text).not.toMatch(/"(feedItemId|headline|rawTitle|url)"\s*:/);
    }
  });
});
