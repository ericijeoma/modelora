/**
 * The viewer API under a small Node server (MODELORA.md 14.3): the same web-standard handler
 * that runs on Vercel, for development and for the end-to-end tests. It can also serve the built
 * viewer from a folder, so one address gives the page and its data.
 */
import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { extname, join, resolve, sep } from 'node:path';
import { Readable } from 'node:stream';
import type { ReadableStream as WebReadableStream } from 'node:stream/web';

import { API_PREFIX } from '@modelora/contracts/published';
import { firstInOrder } from '@modelora/utilities';

import type { Handler } from './handler.ts';

export type ServerOptions = {
  handler: Handler;
  /** A folder of files to serve beside the API: the built viewer. */
  staticDir?: string;
  host?: string;
  port: number;
  /** The time the server says it is, in the Date header of every API answer. The real time when left out. */
  now?: () => Date;
  /** Headers added to every answer for a path, as the host adds them in production (vercel.json). */
  headersFor?: (pathname: string) => Readonly<Record<string, string>>;
};

const TYPES: Readonly<Record<string, string>> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ogg': 'audio/ogg',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.txt': 'text/plain; charset=utf-8',
  '.xml': 'application/xml; charset=utf-8',
  '.ico': 'image/x-icon',
};

/** A request path with its escapes read. Null when they do not spell text. */
function unescaped(pathname: string): string | null {
  // A percent sign that does not begin an escape cannot be read.
  if (/%(?![0-9A-Fa-f]{2})/.test(pathname)) return null;
  const bytes = pathname
    .split(/(%[0-9A-Fa-f]{2})/)
    .map((piece) => (/^%[0-9A-Fa-f]{2}$/.test(piece) ? Buffer.from([Number.parseInt(piece.slice(1), 16)]) : Buffer.from(piece, 'utf8')));
  const text = Buffer.concat(bytes).toString('utf8');
  // Bytes that are not UTF-8 come out as the replacement character.
  return text.includes('\uFFFD') || text.includes('\0') ? null : text;
}

/** The file a request path names inside a folder. Null when the path is malformed or would leave the folder. */
export function fileFor(staticDir: string, pathname: string): string | null {
  const path = unescaped(pathname);
  // A backslash separates folders on Windows and is an ordinary letter elsewhere, so `..\` would
  // climb out on one machine and not on another. No file the viewer serves has one in its name:
  // a path holding one is refused on every machine, and the answer never depends on where it runs.
  if (path === null || path.includes('\\')) return null;
  const root = resolve(staticDir);
  const file = resolve(root, `.${sep}${path}`);
  return file === root || file.startsWith(root + sep) ? file : null;
}

async function isFile(path: string): Promise<boolean> {
  const [found] = await Promise.allSettled([stat(path)]);
  return found.status === 'fulfilled' && found.value.isFile();
}

async function serveStatic(staticDir: string, pathname: string, response: ServerResponse, extra: Readonly<Record<string, string>>): Promise<void> {
  const asked = fileFor(staticDir, pathname);
  // A folder is served by its index page: `/status` is `status/index.html`.
  const candidates = asked === null ? [] : [asked, join(asked, 'index.html')];
  // Tried in turn: the index page is looked for only when the path itself is not a file.
  const file = await firstInOrder(candidates, async (candidate) => ((await isFile(candidate)) ? candidate : undefined));
  if (file !== undefined) {
    response.writeHead(200, { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream', 'x-content-type-options': 'nosniff', 'cache-control': 'no-cache', ...extra });
    createReadStream(file).pipe(response);
    return;
  }
  response.writeHead(404, { 'content-type': 'text/plain; charset=utf-8', ...extra });
  response.end('not found');
}

async function answer(options: ServerOptions, request: IncomingMessage, response: ServerResponse): Promise<void> {
  const url = new URL(request.url ?? '/', `http://${request.headers.host ?? 'localhost'}`);
  const extra = options.headersFor?.(url.pathname) ?? {};
  if (url.pathname !== API_PREFIX && !url.pathname.startsWith(`${API_PREFIX}/`)) {
    if (options.staticDir === undefined) {
      response.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
      response.end('not found');
      return;
    }
    await serveStatic(options.staticDir, url.pathname, response, extra);
    return;
  }
  const asked = await webRequest(url, request);
  if (asked === null) {
    response.writeHead(413, { 'content-type': 'text/plain; charset=utf-8', ...extra });
    response.end('too large');
    return;
  }
  const answered = await options.handler(asked);
  // The viewer reads the server's time from the Date header (10.5); Node adds one when none is given.
  const headers: Record<string, string> = { ...extra, ...Object.fromEntries(answered.headers) };
  if (options.now !== undefined) headers.date = options.now().toUTCString();
  response.writeHead(answered.status, headers);
  if (answered.body === null) response.end();
  else Readable.fromWeb(answered.body as WebReadableStream).pipe(response);
}

/** The largest request body passed on to the handler: far above any message the contact form accepts. */
export const MAX_BODY_BYTES = 65_536;

/** A request's body, read whole; null when it is larger than `MAX_BODY_BYTES`. */
async function bodyOf(request: IncomingMessage): Promise<Buffer | null> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of request) {
    const piece = Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk));
    size += piece.length;
    if (size > MAX_BODY_BYTES) return null;
    chunks.push(piece);
  }
  return Buffer.concat(chunks);
}

/** The request as the handler takes it: method, the headers it reads, and the body of a POST. */
async function webRequest(url: URL, request: IncomingMessage): Promise<Request | null> {
  const method = request.method ?? 'GET';
  const headers = new Headers();
  for (const name of ['content-type', 'content-length', 'x-forwarded-for']) {
    const value = request.headers[name];
    if (typeof value === 'string') headers.set(name, value);
  }
  // Vercel names the visitor's address in x-forwarded-for; here it is the socket's.
  if (!headers.has('x-forwarded-for') && request.socket.remoteAddress !== undefined) headers.set('x-forwarded-for', request.socket.remoteAddress);
  if (method !== 'POST') return new Request(url, { method, headers });
  const body = await bodyOf(request);
  return body === null ? null : new Request(url, { method, headers, body: new Uint8Array(body) });
}

/** Stops the server taking connections. Resolves once it has closed. */
function closeServer(server: Server): Promise<void> {
  return new Promise((done, failed) => {
    server.close((error) => {
      if (error === undefined) done();
      else failed(error);
    });
  });
}

/** Starts the server. Resolves with it, and the address it listens on, once it is listening. */
export function startServer(options: ServerOptions): Promise<{ server: Server; url: string; close: () => Promise<void> }> {
  const server = createServer((request, response) => {
    void answer(options, request, response).then(undefined, () => {
      // The handler answers its own failures; what is left is a broken connection.
      if (!response.headersSent) response.writeHead(500, { 'content-type': 'text/plain; charset=utf-8' });
      response.end();
    });
  });
  const host = options.host ?? '127.0.0.1';
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(options.port, host, () => {
      const address = server.address();
      const port = typeof address === 'object' && address !== null ? address.port : options.port;
      resolve({
        server,
        url: `http://${host}:${String(port)}`,
        close: () => closeServer(server),
      });
    });
  });
}
