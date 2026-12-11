// 3.4, 15.1: the viewer API reads with the read-only token, and never with the write token.
import { ApiErrorSchema } from '@modelora/contracts/published';
import { ConfigError } from '@modelora/utilities';
import { describe, expect, it } from 'vitest';

import { LOCAL_DATABASE, environmentHandler, lazyReader, readerOptions } from './environment.ts';
import type { PublishedReader } from './reader.ts';

/** An environment that fails the test if anything so much as looks at the write token. */
function guarded(values: Record<string, string>): Record<string, string | undefined> {
  return new Proxy(values, {
    get: (target, key) => {
      if (key === 'TURSO_AUTH_TOKEN') throw new Error('the viewer API looked at the write token');
      return typeof key === 'string' ? target[key] : undefined;
    },
  });
}

describe('the environment of the viewer API (3.4, 15.1)', () => {
  it('reads the local file when no database is named', () => {
    expect(readerOptions({})).toEqual({ url: LOCAL_DATABASE });
    expect(readerOptions({ TURSO_DATABASE_URL: '' })).toEqual({ url: 'file:./.data/modelora.db' });
    expect(readerOptions({ TURSO_DATABASE_URL: '   ' })).toEqual({ url: LOCAL_DATABASE });
  });

  it('reads a named local file without any token', () => {
    expect(readerOptions({ TURSO_DATABASE_URL: 'file:somewhere/village.db' })).toEqual({ url: 'file:somewhere/village.db' });
  });

  it('reads a remote database with the read-only token, and never looks at the write token', () => {
    const environment = guarded({ TURSO_DATABASE_URL: 'libsql://village.example', TURSO_READONLY_TOKEN: 'read-only-value', TURSO_AUTH_TOKEN: 'write-value' });
    expect(readerOptions(environment)).toEqual({ url: 'libsql://village.example', authToken: 'read-only-value' });
  });

  it('refuses a remote database without the read-only token, even when the write token is there', () => {
    for (const environment of [{ TURSO_DATABASE_URL: 'libsql://village.example' }, { TURSO_DATABASE_URL: 'libsql://village.example', TURSO_READONLY_TOKEN: '' }, guarded({ TURSO_DATABASE_URL: 'libsql://village.example', TURSO_AUTH_TOKEN: 'write-value' })]) {
      expect(() => readerOptions(environment)).toThrow(ConfigError);
      expect(() => readerOptions(environment)).toThrow('environment: TURSO_READONLY_TOKEN: is not set');
    }
  });

  it('opens the database at the first question, once', async () => {
    let opened = 0;
    const inner = { manifest: () => Promise.resolve({ body: 'm' }), recap: () => Promise.resolve(null) } as unknown as PublishedReader;
    const reader = lazyReader(() => {
      opened += 1;
      return inner;
    });
    expect(opened).toBe(0);
    expect(await reader.manifest()).toEqual({ body: 'm' });
    expect(await reader.recap()).toBeNull();
    expect(opened).toBe(1);
  });

  it('passes every question on to the reader it opened', async () => {
    const asked: string[] = [];
    const note = (what: string) => (...args: string[]): Promise<null> => {
      asked.push([what, ...args].join(' '));
      return Promise.resolve(null);
    };
    const reader = lazyReader(() => ({ manifest: note('manifest'), day: note('day'), hour: note('hour'), state: note('state'), citizen: note('citizen'), recap: note('recap'), health: note('health') }));
    await Promise.all([reader.manifest(), reader.day('2026-12-22'), reader.hour('2026-12-22T14'), reader.state('2026-12-22T15'), reader.citizen('oak.ember.1'), reader.recap(), reader.health()]);
    expect(asked).toEqual(['manifest', 'day 2026-12-22', 'hour 2026-12-22T14', 'state 2026-12-22T15', 'citizen oak.ember.1', 'recap', 'health']);
  });

  it('turns a failure to open into a failed question, not a crash at start-up', async () => {
    const reader = lazyReader(() => {
      throw new ConfigError('environment', 'TURSO_READONLY_TOKEN', 'is not set');
    });
    await expect(reader.manifest()).rejects.toThrow(ConfigError);
  });

  it('answers 503 when its environment is broken, and logs why without the values', async () => {
    const lines: string[] = [];
    const handler = environmentHandler(guarded({ TURSO_DATABASE_URL: 'libsql://village-secret-name.example', TURSO_AUTH_TOKEN: 'write-value' }), { write: (line) => void lines.push(line) });
    const response = await handler(new Request('https://village.example/api/v1/manifest'));
    expect(response.status).toBe(503);
    expect(ApiErrorSchema.parse(await response.json()).error.code).toBe('unavailable');
    const logged = lines.join('');
    expect(logged).toContain('viewer-api.failed');
    expect(logged).toContain('TURSO_READONLY_TOKEN');
    expect(logged).not.toContain('village-secret-name');
    expect(logged).not.toContain('write-value');
  });

  it('answers what is not an endpoint without opening anything', async () => {
    const handler = environmentHandler({ TURSO_DATABASE_URL: 'libsql://village.example' }, { write: () => undefined });
    expect((await handler(new Request('https://village.example/api/v1/nothing'))).status).toBe(404);
  });
});
