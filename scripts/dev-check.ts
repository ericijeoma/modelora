// `pnpm dev:check` (S7.6): starts what `pnpm dev` starts, on free ports, against the demo village,
// asks the page's own server for `/api/v1/manifest`, and checks the answer against the contract.
import { ManifestSchema } from '@modelora/contracts/published';

import { demoDatabase } from '../tests/setup/demo-db.ts';
import { startDev } from './dev.ts';

const dev = await startDev({ database: demoDatabase(), port: 0 });
let failure: string | null = null;
try {
  const response = await fetch(`${dev.url}/api/v1/manifest`);
  const parsed = ManifestSchema.safeParse(await response.json());
  if (response.status !== 200) failure = `GET /api/v1/manifest answered ${String(response.status)}`;
  else if (!parsed.success) failure = `the manifest does not match the published contract: ${parsed.error.issues[0]?.message ?? ''}`;
  else process.stdout.write(`dev:check: GET ${dev.url}/api/v1/manifest answered 200 with a valid manifest (latest hour ${parsed.data.latestHour ?? 'none'})\n`);

  const page = await fetch(`${dev.url}/`);
  const html = await page.text();
  if (failure === null && (page.status !== 200 || !html.includes('<canvas id="stage"'))) failure = `GET / answered ${String(page.status)} without the village page`;
  else if (failure === null) process.stdout.write('dev:check: GET / answered 200 with the village page\n');
} finally {
  await dev.close();
}
if (failure !== null) process.stdout.write(`dev:check: FAILED: ${failure}\n`);
process.exit(failure === null ? 0 : 1);
