#!/usr/bin/env node
// Reports whether environment variables are set, never their values.
// Usage: node scripts/env-status.mjs NAME [NAME...]
// Reads the process environment first, then `.env` in the working directory.
// Exits 1 when any named variable is unset or empty.
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { parseEnv } from 'node:util';

const names = process.argv.slice(2);
if (names.length === 0) {
  process.stderr.write('usage: env-status.mjs NAME [NAME...]\n');
  process.exit(1);
}

const envFile = resolve(process.cwd(), '.env');
const fromFile = existsSync(envFile) ? parseEnv(readFileSync(envFile, 'utf8')) : {};

let missing = 0;
for (const name of names) {
  const value = process.env[name] ?? fromFile[name];
  const isSet = typeof value === 'string' && value.trim().length > 0;
  if (!isSet) missing += 1;
  process.stdout.write(`${name}: ${isSet ? 'set' : 'unset'}\n`);
}
process.exit(missing === 0 ? 0 : 1);
