/**
 * The viewer API as one Vercel function (MODELORA.md 14.3, D-061). `pnpm build:api` bundles this
 * file, with everything it imports, into `api/index.js`: one plain JavaScript file that needs no
 * package at run time, because Vercel does not carry this workspace's TypeScript packages into a
 * function. The handler reads its database from the environment (`environment.ts`).
 */
import { environmentHandler } from './environment.ts';

const handler = environmentHandler(process.env);

export default {
  fetch: (request: Request): Promise<Response> => handler(request),
};
