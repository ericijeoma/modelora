// The Vercel function (MODELORA.md 14.3, D-061): `api/index.js` is the viewer API bundled into one
// file. The first deployment failed because Vercel did not carry the workspace's TypeScript packages
// into the function, so these tests hold the file to what made it work: it matches a fresh build,
// it imports nothing but Node's own modules, and it answers when it stands alone in an empty folder.
import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

import { readRepoText, repoPath } from '@modelora/testkit';
import { compareText } from '@modelora/utilities';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { bundleApi } from '../../scripts/build-api.ts';

const committed = (): string => readRepoText('api/index.js');

/** Every module the bundle loads by name: static imports, dynamic imports and require calls. */
function loadedModules(code: string): string[] {
  const names = [
    ...code.matchAll(/^import\s[^'"]*["']([^"']+)["'];?$/gm),
    ...code.matchAll(/\bimport\(\s*["']([^"']+)["']\s*\)/g),
    ...code.matchAll(/\b(?:require|__require)\(\s*["']([^"']+)["']\s*\)/g),
  ].map((match) => match[1] ?? '');
  return [...new Set(names)].sort(compareText);
}

describe('api/index.js, the Vercel function (D-061)', () => {
  it('is what `pnpm build:api` makes from the source today', async () => {
    expect(committed(), 'api/index.js is out of date: run `pnpm build:api` and commit it').toBe(await bundleApi());
  }, 60_000);

  it("imports nothing but Node's own modules, and the two optional helpers ws tries inside a try", () => {
    const OPTIONAL = new Set(['bufferutil', 'utf-8-validate']);
    const BUILTIN = /^(node:)?(assert|buffer|crypto|events|fs|http|https|module|net|os|path|querystring|stream|tls|url|util|worker_threads|zlib|diagnostics_channel)$/;
    const outside = loadedModules(committed()).filter((name) => !BUILTIN.test(name) && !OPTIONAL.has(name));
    expect(outside).toEqual([]);
  });

  it('holds the web build of the database client, never the native one', () => {
    const code = committed();
    expect(code).toContain('@libsql/client/lib-esm/web.js');
    expect(code).not.toContain('@libsql/client/lib-esm/sqlite3.js');
    expect(loadedModules(code)).not.toContain('libsql');
  });

  it('is plain JavaScript in a module package, and the TypeScript adapter it replaced is gone', () => {
    expect((JSON.parse(readRepoText('package.json')) as { type?: string }).type).toBe('module');
    expect(() => readFileSync(repoPath('api/index.ts'))).toThrow();
  });
});

describe('api/index.js alone in an empty folder, as Vercel runs it', () => {
  let folder = '';
  let caller = '';

  beforeAll(() => {
    folder = mkdtempSync(join(tmpdir(), 'modelora-fn-'));
    copyFileSync(repoPath('api/index.js'), join(folder, 'index.mjs'));
    caller = join(folder, 'call.mjs');
    writeFileSync(
      caller,
      [
        `const fn = (await import(${JSON.stringify(pathToFileURL(join(folder, 'index.mjs')).href)})).default;`,
        "const response = await fn.fetch(new Request('https://modelora.test/api/v1/manifest'));",
        "process.stdout.write(JSON.stringify({ status: response.status, retryAfter: response.headers.get('retry-after'), cache: response.headers.get('cache-control'), body: await response.json() }) + '\\n');",
      ].join('\n'),
    );
  });

  afterAll(() => {
    rmSync(folder, { recursive: true, force: true });
  });

  /** Runs the function in a child process with only the given variables, and returns its answer. */
  function ask(variables: Record<string, string>): { status: number; retryAfter: string | null; cache: string | null; body: { error?: { code?: string } } } {
    const run = spawnSync(process.execPath, [caller], {
      cwd: folder,
      env: { PATH: process.env.PATH ?? '', SYSTEMROOT: process.env.SYSTEMROOT ?? '', ...variables },
      encoding: 'utf8',
      timeout: 30_000,
    });
    expect(run.status, run.stderr).toBe(0);
    const answer = run.stdout.split('\n').find((line) => line.startsWith('{"status"'));
    expect(answer, run.stdout).toBeDefined();
    return JSON.parse(answer ?? '{}') as ReturnType<typeof ask>;
  }

  it('loads with no node_modules beside it and answers 503 when the database cannot be reached', () => {
    const answer = ask({ TURSO_DATABASE_URL: 'http://127.0.0.1:9', TURSO_READONLY_TOKEN: 'not-a-token' });
    expect(answer).toMatchObject({ status: 503, retryAfter: '30', cache: 'no-store', body: { error: { code: 'unavailable' } } });
  });

  it('answers 503, and does not crash, when the read-only token is missing', () => {
    const answer = ask({ TURSO_DATABASE_URL: 'libsql://modelora.invalid' });
    expect(answer).toMatchObject({ status: 503, body: { error: { code: 'unavailable' } } });
  });
});
