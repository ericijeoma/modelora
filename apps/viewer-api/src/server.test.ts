// S7.6, 14.3: the same handler under a small Node server, with the built viewer beside it.
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, sep } from 'node:path';

import { TemporaryFolders } from '@modelora/testkit';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import type { Handler } from './handler.ts';
import { MAX_BODY_BYTES, fileFor, startServer } from './server.ts';

const folders = new TemporaryFolders();
let site = '';
let url = '';
let close: () => Promise<void> = () => Promise.resolve();
const seen: { method: string; url: string }[] = [];

const handler: Handler = (request) => {
  seen.push({ method: request.method, url: request.url });
  const { pathname } = new URL(request.url);
  if (pathname.endsWith('/boom')) return Promise.reject(new Error('boom'));
  if (request.method === 'HEAD') return Promise.resolve(new Response(null, { status: 200, headers: { 'cache-control': 'public, max-age=0, s-maxage=60' } }));
  return Promise.resolve(new Response(JSON.stringify({ path: pathname }), { status: pathname.endsWith('/missing') ? 404 : 200, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'public, max-age=0, s-maxage=60' } }));
};

beforeAll(async () => {
  site = folders.create('site-');
  mkdirSync(join(site, 'status'));
  mkdirSync(join(site, 'assets'));
  writeFileSync(join(site, 'index.html'), '<!doctype html><title>Modelora</title>');
  writeFileSync(join(site, 'status', 'index.html'), '<!doctype html><title>Modelora status</title>');
  writeFileSync(join(site, 'assets', 'app.js'), 'export {};');
  writeFileSync(join(site, 'assets', 'bell.ogg'), 'OggS');
  writeFileSync(join(site, 'assets', 'data.bin'), 'x');
  const started = await startServer({ handler, staticDir: site, port: 0 });
  url = started.url;
  close = started.close;
});

afterAll(async () => {
  await close();
  await folders.removeAll();
});

describe('a POST passed on to the handler (D-073)', () => {
  it('passes the body, its type and the sender\'s address, and refuses a body that is too large', async () => {
    const received: { method: string; type: string | null; from: string | null; body: string }[] = [];
    const echo: Handler = async (request) => {
      received.push({ method: request.method, type: request.headers.get('content-type'), from: request.headers.get('x-forwarded-for'), body: await request.text() });
      return new Response('{"sent":true}', { status: 200, headers: { 'content-type': 'application/json' } });
    };
    const started = await startServer({ handler: echo, port: 0 });
    try {
      const answer = await fetch(`${started.url}/api/v1/contact`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"message":"hello"}' });
      expect(answer.status).toBe(200);
      const [first] = received;
      expect(first?.from).toMatch(/127\.0\.0\.1/);
      expect(received).toEqual([{ method: 'POST', type: 'application/json', from: first?.from ?? null, body: '{"message":"hello"}' }]);
      const tooLarge = await fetch(`${started.url}/api/v1/contact`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: 'x'.repeat(MAX_BODY_BYTES + 1) });
      expect(tooLarge.status).toBe(413);
      expect(received).toHaveLength(1);
    } finally {
      await started.close();
    }
  });
});

describe('the headers the host adds (vercel.json)', () => {
  it('adds them to pages, files, missing files and API answers, and lets an API answer keep its own', async () => {
    const extra = { 'content-security-policy': "default-src 'self'", 'cache-control': 'from-the-host' };
    const started = await startServer({ handler, staticDir: site, port: 0, headersFor: (pathname) => (pathname.startsWith('/assets/') ? extra : { 'content-security-policy': extra['content-security-policy'] }) });
    try {
      const page = await fetch(`${started.url}/`);
      expect(page.headers.get('content-security-policy')).toBe("default-src 'self'");
      expect(page.headers.get('cache-control')).toBe('no-cache');
      const file = await fetch(`${started.url}/assets/app.js`);
      expect(file.headers.get('cache-control')).toBe('from-the-host');
      const missing = await fetch(`${started.url}/nowhere`);
      expect(missing.status).toBe(404);
      expect(missing.headers.get('content-security-policy')).toBe("default-src 'self'");
      const api = await fetch(`${started.url}/api/v1/manifest`);
      expect(api.headers.get('content-security-policy')).toBe("default-src 'self'");
      expect(api.headers.get('cache-control')).toBe('public, max-age=0, s-maxage=60');
    } finally {
      await started.close();
    }
  });
});

describe('the local server (S7.6, 14.3)', () => {
  it('listens on this machine only, on the port it is given or a free one', () => {
    expect(url).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/);
    expect(url).not.toBe('http://127.0.0.1:0');
  });

  it('passes API requests to the handler and its answer back, headers and all', async () => {
    const response = await fetch(`${url}/api/v1/manifest?rev=2`);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ path: '/api/v1/manifest' });
    expect(response.headers.get('cache-control')).toBe('public, max-age=0, s-maxage=60');
    expect(response.headers.get('content-type')).toBe('application/json; charset=utf-8');
    // The viewer reads the server's time from this header (10.5).
    expect(Number.isNaN(Date.parse(response.headers.get('date') ?? ''))).toBe(false);
    expect(seen.at(-1)).toEqual({ method: 'GET', url: `${url}/api/v1/manifest?rev=2` });
  });

  it('passes on the status of the handler, and the method of the request', async () => {
    expect((await fetch(`${url}/api/v1/missing`)).status).toBe(404);
    const head = await fetch(`${url}/api/v1/manifest`, { method: 'HEAD' });
    expect([head.status, await head.text()]).toEqual([200, '']);
    expect(seen.at(-1)?.method).toBe('HEAD');
    await fetch(`${url}/api/v1`);
    expect(seen.at(-1)?.url).toBe(`${url}/api/v1`);
  });

  it('answers 500 when the handler itself breaks', async () => {
    const response = await fetch(`${url}/api/v1/boom`);
    expect([response.status, await response.text()]).toEqual([500, '']);
  });

  it('serves the built viewer beside the API, each file with its type', async () => {
    const page = await fetch(`${url}/`);
    expect([page.status, page.headers.get('content-type'), await page.text()]).toEqual([200, 'text/html; charset=utf-8', '<!doctype html><title>Modelora</title>']);
    expect(page.headers.get('x-content-type-options')).toBe('nosniff');
    expect((await fetch(`${url}/assets/app.js`)).headers.get('content-type')).toBe('text/javascript; charset=utf-8');
    expect((await fetch(`${url}/assets/bell.ogg`)).headers.get('content-type')).toBe('audio/ogg');
    expect((await fetch(`${url}/assets/data.bin`)).headers.get('content-type')).toBe('application/octet-stream');
  });

  it('serves a folder by its index page, so /status is the status page', async () => {
    expect(await (await fetch(`${url}/status`)).text()).toContain('Modelora status');
    expect(await (await fetch(`${url}/status/`)).text()).toContain('Modelora status');
    expect(await (await fetch(`${url}/status/index.html`)).text()).toContain('Modelora status');
  });

  it('answers 404 for a file that is not there, and never leaves its folder', async () => {
    expect((await fetch(`${url}/nothing.html`)).status).toBe(404);
    expect((await fetch(`${url}/assets`)).status).toBe(404);
    expect((await fetch(`${url}/..%2f..%2fpackage.json`)).status).toBe(404);
    expect((await fetch(`${url}/%E0%A4%A`)).status).toBe(404);
    expect((await fetch(`${url}/%E0%A4`)).status).toBe(404);
    // An address that only looks like the API is a file, and is not there.
    expect((await fetch(`${url}/api/v1x`)).status).toBe(404);
    // Static requests never reach the handler.
    expect(seen.some((request) => !new URL(request.url).pathname.startsWith('/api/v1'))).toBe(false);
  });

  it('keeps a path inside the folder it serves', () => {
    const root = join(site);
    expect(fileFor(root, '/index.html')).toBe(join(root, 'index.html'));
    expect(fileFor(root, '/status/')).toBe(join(root, 'status'));
    expect(fileFor(root, '/a%20b.txt')).toBe(join(root, 'a b.txt'));
    expect(fileFor(root, '/')).toBe(root);
    expect(fileFor(`${root}${sep}`, '/index.html')).toBe(join(root, 'index.html'));
    expect(fileFor(root, '/../secret.txt')).toBeNull();
    expect(fileFor(root, '/%2e%2e/secret.txt')).toBeNull();
    expect(fileFor(root, '/..%5c..%5csecret.txt')).toBeNull();
    // A backslash is refused on every machine, even where it would not climb out of the folder.
    expect(fileFor(root, '/a%5cb.txt')).toBeNull();
    expect(fileFor(root, '/a\\b.txt')).toBeNull();
    expect(fileFor(root, '/a%00b')).toBeNull();
    // Escapes that are not UTF-8.
    expect(fileFor(root, '/%E0%A4')).toBeNull();
    expect(fileFor(root, '/%FF.txt')).toBeNull();
    expect(fileFor(root, '/caf%C3%A9.txt')).toBe(join(root, 'café.txt'));
    expect(fileFor(root, '/100%')).toBeNull();
    expect(fileFor(`${root}-other`, `/../${root.split(/[\\/]/).at(-1) ?? ''}/index.html`)).toBeNull();
  });

  it('serves no files when it has no folder to serve', async () => {
    const bare = await startServer({ handler, port: 0 });
    expect((await fetch(`${bare.url}/`)).status).toBe(404);
    expect((await fetch(`${bare.url}/api/v1/manifest`)).status).toBe(200);
    await bare.close();
  });
});
