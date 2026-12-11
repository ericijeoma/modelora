// `pnpm job:live` (S6.8): one live local run. It founds a village in a throwaway local file from
// the live feeds, then runs `pnpm job tick --feeds live --model live` once. The run must exit 0
// or 2, publish at least one hour, and leave `llm_usage` within the budget.
//
// The database is always the local file: `--database file:` is given to every command, so the
// production database of TURSO_DATABASE_URL is never touched. No secret value is printed.
import { spawnSync } from 'node:child_process';
import { mkdirSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';

import { SqlPublished, integerColumn, openDatabase, tables, textColumn } from '@modelora/resource-access';
import { loadConfig, systemClock } from '@modelora/utilities';

const ROOT = resolve(import.meta.dirname, '..');
const FOLDER = join(ROOT, '.data', 'live-tick');
const DATABASE = `file:${join(FOLDER, 'village.db')}`;

/** Starts the job from the repository, where `.env` holds the model key, and returns its exit code. */
function job(...words: string[]): number {
  const result = spawnSync(process.execPath, [join(ROOT, 'apps', 'job', 'src', 'index.ts'), ...words, '--database', DATABASE], { cwd: ROOT, encoding: 'utf8' });
  if (result.error !== undefined) throw result.error;
  // What a person reads, without the log lines.
  for (const line of result.stdout.split(/\r?\n/)) if (line !== '' && !line.startsWith('{')) process.stdout.write(`  ${line}\n`);
  if (result.status !== 0) process.stderr.write(result.stderr);
  return result.status ?? 1;
}

function fail(message: string): never {
  process.stdout.write(`job:live: FAILED: ${message}\n`);
  process.exit(1);
}

rmSync(FOLDER, { recursive: true, force: true });
mkdirSync(FOLDER, { recursive: true });
if (job('migrate') !== 0) fail('migrate did not exit 0');
if (job('found', '--confirm', '--feeds', 'live') !== 0) fail('found --confirm did not exit 0');
const exitCode = job('tick', '--feeds', 'live', '--model', 'live');
if (exitCode !== 0 && exitCode !== 2) fail(`the live tick exited ${String(exitCode)}`);

const { budgets } = loadConfig(join(ROOT, 'config'));
const database = openDatabase({ url: DATABASE });
try {
  const hours = await new SqlPublished(database, systemClock).countHours();
  if (hours < 1) fail('no hour was published');
  const usage = await database.execute(`SELECT model_id, requests, tokens FROM ${tables().llmUsage}`);
  for (const row of usage.rows) {
    const modelId = textColumn(row, 'model_id');
    const requests = integerColumn(row, 'requests');
    const tokens = integerColumn(row, 'tokens');
    process.stdout.write(`  usage: ${modelId}: ${String(requests)} of ${String(budgets.requestsPerModelPerDay)} requests, ${String(tokens)} of ${String(budgets.tokensPerModelPerDay)} tokens\n`);
    if (requests > budgets.requestsPerModelPerDay || tokens > budgets.tokensPerModelPerDay) fail(`${modelId} is over its budget`);
  }
  process.stdout.write(`job:live: the live tick exited ${String(exitCode)}, published ${String(hours)} hour(s), and usage is within budget\n`);
} finally {
  database.close();
}
