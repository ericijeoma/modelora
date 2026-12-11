// Validates the JSON files of `config/` or `rules/` against their schemas.
// Usage: node scripts/validate-data.ts config|rules [directory]
// Prints one line per problem, naming the file and the key, and exits 1 if there is any.
import { join, resolve } from 'node:path';

import { CONFIG_SCHEMAS, RULES_SCHEMAS } from '@modelora/contracts';
import { ConfigError, readJsonFile, validateData } from '@modelora/utilities';
import type { z } from 'zod';

const KINDS: Record<'config' | 'rules', Record<string, z.ZodType>> = { config: CONFIG_SCHEMAS, rules: RULES_SCHEMAS };

/** Every problem in a directory, one line each. Empty when all files are valid. */
function problemsIn(directory: string, schemas: Record<string, z.ZodType>): string[] {
  const problems: string[] = [];
  for (const [file, schema] of Object.entries(schemas)) {
    try {
      validateData(file, schema, readJsonFile(join(directory, file), file));
    } catch (error) {
      if (!(error instanceof ConfigError)) throw error;
      problems.push(...(error.problems.length > 0 ? error.problems : [error.message]));
    }
  }
  return problems;
}

function main(argv: string[]): number {
  const [kind, directory] = argv;
  if (kind !== 'config' && kind !== 'rules') {
    process.stderr.write('usage: validate-data.ts config|rules [directory]\n');
    return 1;
  }
  const target = resolve(directory ?? kind);
  const problems = problemsIn(target, KINDS[kind]);
  if (problems.length > 0) {
    process.stderr.write(`${problems.join('\n')}\n${String(problems.length)} problem(s) in ${target}\n`);
    return 1;
  }
  process.stdout.write(`${kind}: ${String(Object.keys(KINDS[kind]).length)} files valid in ${target}\n`);
  return 0;
}

process.exit(main(process.argv.slice(2)));
