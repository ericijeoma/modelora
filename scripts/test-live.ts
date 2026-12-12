// `pnpm test:live:<db|feeds|model>`: runs one live check (S3.12, S3.13, S3.15).
//
// The test runner's output is passed through a filter that replaces every secret value, and the
// host name inside the database URL, with `[redacted]`. A failure message from a client library
// can therefore never show a secret (MODELORA.md rule 0.5).
import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

import { REDACTED, Secrets, loadEnvironment } from '@modelora/utilities';

const ROOT = resolve(import.meta.dirname, '..');
const CHECKS = ['db', 'feeds', 'model'] as const;

const check = process.argv[2];
if (check === undefined || !(CHECKS as readonly string[]).includes(check)) {
  process.stderr.write(`usage: test-live.ts <${CHECKS.join('|')}>\n`);
  process.exit(1);
}

const secrets = new Secrets(loadEnvironment(ROOT));
const toScrub = new Set(secrets.valuesToScrub().filter((value) => value.length >= 6));
const databaseUrl = secrets.optional('TURSO_DATABASE_URL');
if (databaseUrl !== null && URL.canParse(databaseUrl)) {
  const { host } = new URL(databaseUrl);
  if (host.length >= 6) toScrub.add(host);
}
// Longest first, so a value that contains another is replaced whole.
const ordered = [...toScrub].sort((a, b) => b.length - a.length);

function scrub(text: string): string {
  let clean = text;
  for (const value of ordered) clean = clean.replaceAll(value, REDACTED);
  return clean;
}

const manifest = JSON.parse(readFileSync(join(ROOT, 'node_modules/vitest/package.json'), 'utf8')) as { bin: Record<string, string> };
const vitest = join(ROOT, 'node_modules/vitest', manifest.bin.vitest ?? 'vitest.mjs');
const child = spawn(process.execPath, [vitest, 'run', '--config', 'vitest.live.config.ts', `tests/live/${check}.live.ts`], {
  cwd: ROOT,
  stdio: ['ignore', 'pipe', 'pipe'],
  env: { ...process.env, NO_COLOR: '1' },
});

// Output is held until the run ends, so a secret split across two chunks cannot slip through.
const chunks: { stream: 'out' | 'error'; text: string }[] = [];
child.stdout.setEncoding('utf8').on('data', (text: string) => chunks.push({ stream: 'out', text }));
child.stderr.setEncoding('utf8').on('data', (text: string) => chunks.push({ stream: 'error', text }));
child.on('close', (code) => {
  process.stdout.write(scrub(chunks.filter((chunk) => chunk.stream === 'out').map((chunk) => chunk.text).join('')));
  process.stderr.write(scrub(chunks.filter((chunk) => chunk.stream === 'error').map((chunk) => chunk.text).join('')));
  const verdict = code === 0 ? 'passed' : `FAILED (exit ${String(code)})`;
  process.stdout.write(`test:live:${check} ${verdict}\n`);
  process.exit(code ?? 1);
});
