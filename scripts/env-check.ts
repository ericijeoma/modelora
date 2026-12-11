// `pnpm env:check` (S3.11): says which environment variables are set. It prints names and the
// words `set` or `unset` only, never a value. Exits 1 unless the three Turso variables are set.
import { resolve } from 'node:path';

import { Secrets, loadEnvironment } from '@modelora/utilities';

const REQUIRED_FOR_TURSO = ['TURSO_DATABASE_URL', 'TURSO_AUTH_TOKEN', 'TURSO_READONLY_TOKEN'] as const;

const secrets = new Secrets(loadEnvironment(resolve(import.meta.dirname, '..')));
const status = secrets.describe();
for (const [name, state] of Object.entries(status)) process.stdout.write(`${name}: ${state}\n`);

const missing = REQUIRED_FOR_TURSO.filter((name) => status[name] === 'unset');
if (missing.length > 0) {
  process.stderr.write(`env:check FAILED: not set: ${missing.join(', ')}\n`);
  process.exit(1);
}
process.stdout.write('env:check: the three Turso variables are set\n');
