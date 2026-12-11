// `pnpm dev` (S7.6): the viewer and the viewer API together, on this machine.
//
//   pnpm dev                              reads the local file .data/modelora.db
//   pnpm dev --database file:<path>       reads another local file
//   pnpm dev --port 5173                  the port of the page (the API listens on the next one)
//
// It reads a local file only: the production database is never used for development, whatever
// the environment says. `pnpm job demo-seed --database local` makes a village to look at.
import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { environmentHandler, startServer } from '@modelora/viewer-api';
import { createServer } from 'vite';

const ROOT = resolve(import.meta.dirname, '..');
const DEFAULT_DATABASE = `file:${join(ROOT, '.data', 'modelora.db')}`;
const DEFAULT_PORT = 5173;

export type DevOptions = { database: string; port: number };
export type Dev = { url: string; apiUrl: string; close: () => Promise<void> };

function flag(args: readonly string[], name: string): string | null {
  const index = args.indexOf(name);
  if (index === -1) return null;
  const value = args[index + 1];
  if (value === undefined || value.startsWith('--')) throw new Error(`${name} needs a value`);
  return value;
}

export function devOptions(args: readonly string[]): DevOptions {
  const database = flag(args, '--database') ?? DEFAULT_DATABASE;
  if (!database.startsWith('file:')) throw new Error('pnpm dev reads a local file only: give --database file:<path>');
  const port = Number(flag(args, '--port') ?? DEFAULT_PORT);
  if (!Number.isInteger(port) || port < 0 || port > 65_534) throw new Error('--port must be a port number');
  return { database, port };
}

/** Starts the API and the page. The page's server passes `/api` on to the API, so the browser sees one origin. */
export async function startDev(options: DevOptions): Promise<Dev> {
  // Only the database address is handed over: nothing else of this machine's environment reaches the API.
  const api = await startServer({ handler: environmentHandler({ TURSO_DATABASE_URL: options.database }), port: options.port === 0 ? 0 : options.port + 1 });
  const vite = await createServer({
    root: join(ROOT, 'apps', 'viewer'),
    configFile: join(ROOT, 'apps', 'viewer', 'vite.config.ts'),
    logLevel: 'warn',
    server: { host: '127.0.0.1', port: options.port, strictPort: options.port !== 0, proxy: { '/api': { target: api.url, changeOrigin: false } } },
  });
  await vite.listen();
  const address = vite.httpServer?.address();
  const port = typeof address === 'object' && address !== null ? address.port : options.port;
  return {
    url: `http://127.0.0.1:${String(port)}`,
    apiUrl: api.url,
    close: async () => {
      await vite.close();
      await api.close();
    },
  };
}

if (process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const options = devOptions(process.argv.slice(2));
  const file = options.database.slice('file:'.length);
  if (!existsSync(file)) process.stdout.write(`dev: ${file} does not exist yet. Make a village to look at with: pnpm job demo-seed --database ${options.database}\n`);
  const dev = await startDev(options);
  process.stdout.write(`dev: the village is at ${dev.url} (status page at ${dev.url}/status/), reading ${file}\n`);
}
