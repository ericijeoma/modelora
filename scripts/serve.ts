// `pnpm serve` : the built viewer and the viewer API from one address, on this machine, reading a
// local database file. It is what the end-to-end tests run against, and a way to look at the
// production build before it is deployed.
//
//   pnpm serve                        the demo village (seeded on first use), port 4173
//   pnpm serve --database file:<path> another local file
//   pnpm serve --port 4173
//   pnpm serve --now <instant>        the time the server says it is (for tests)
//   pnpm serve --contact-outbox <file> the contact form writes its messages to this file, one JSON
//                                     line each, instead of emailing them (for tests: D-073)
import { appendFileSync, existsSync, mkdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';

import { environmentHandler, startServer, type Sender } from '@modelora/viewer-api';

import { demoDatabase } from '../tests/setup/demo-db.ts';

import { headersFor, repositoryHeaderRules } from './lib/vercel-headers.ts';

const ROOT = resolve(import.meta.dirname, '..');
const DIST = join(ROOT, 'apps', 'viewer', 'dist');

function flag(name: string): string | null {
  const index = process.argv.indexOf(name);
  return index === -1 ? null : (process.argv[index + 1] ?? null);
}

const database = flag('--database') ?? demoDatabase();
if (!database.startsWith('file:')) throw new Error('pnpm serve reads a local file only: give --database file:<path>');
if (!existsSync(join(DIST, 'index.html'))) throw new Error('the viewer is not built yet: run pnpm --filter @modelora/viewer build');
const port = Number(flag('--port') ?? 4173);

// `--now <instant>`: the server says it is always that instant, so a test can hold the village still.
const stated = flag('--now');
const now = stated === null ? null : new Date(stated);
if (now !== null && Number.isNaN(now.getTime())) throw new Error('--now must be an instant such as 2026-12-10T12:20:00Z');

// The contact form sends nothing from this machine: with an outbox it writes there, without one it is not set up.
const outbox = flag('--contact-outbox');
const contact: { send?: Sender } =
  outbox === null
    ? {}
    : {
        send: (email) => {
          mkdirSync(dirname(resolve(outbox)), { recursive: true });
          appendFileSync(resolve(outbox), `${JSON.stringify(email)}\n`);
          return Promise.resolve({ sent: true });
        },
      };

// The headers of vercel.json, the Content-Security-Policy among them, so the page is tried under them.
const rules = repositoryHeaderRules(ROOT);
const served = await startServer({
  handler: environmentHandler({ TURSO_DATABASE_URL: database }, undefined, contact),
  staticDir: DIST,
  port,
  headersFor: (pathname) => headersFor(rules, pathname),
  ...(now === null ? {} : { now: () => now }),
});
process.stdout.write(`serve: the built village is at ${served.url}, reading ${database.slice('file:'.length)}\n`);
