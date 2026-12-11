/**
 * The viewer API on Vercel (MODELORA.md 14.3): one function, in the web-standard form, that hands
 * every request under `/api/v1` to the handler of `apps/viewer-api`. `vercel.json` rewrites those
 * addresses to this file. Vercel gives this function the read-only database token only.
 */
import { environmentHandler } from '@modelora/viewer-api';

const handler = environmentHandler(process.env);

export default {
  fetch: (request: Request): Promise<Response> => handler(request),
};
