/**
 * Loading and validating `config/` and `rules/` (MODELORA.md 12.1, R10).
 *
 * A missing file, malformed JSON or a value that fails its schema stops the job at start-up with a
 * `ConfigError` naming the exact key and file. Nothing is defaulted: a default would hide missing data.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { CONFIG_SCHEMAS, RULES_SCHEMAS } from '@modelora/contracts';
import type { Config, Rules } from '@modelora/contracts';
import type { z } from 'zod';

import { ConfigError } from '../errors/index.ts';
import { hashText } from '../random/index.ts';

/** The dotted path of a schema issue, for example `sources.1.url`. */
function keyOf(issue: z.core.$ZodIssue): string {
  return issue.path.length > 0 ? issue.path.map(String).join('.') : '(root)';
}

/** One line per problem: `file: key.path: message`. */
export function describeIssues(file: string, error: z.ZodError): string[] {
  return error.issues.map((issue) => `${file}: ${keyOf(issue)}: ${issue.message}`);
}

/** The value, validated, or a `ConfigError` naming the first failing key and listing every problem. */
export function validateData<S extends z.ZodType>(file: string, schema: S, data: unknown): z.infer<S> {
  const result = schema.safeParse(data);
  if (result.success) return result.data;
  const [first] = result.error.issues;
  const problems = describeIssues(file, result.error);
  const more = problems.length > 1 ? ` (and ${String(problems.length - 1)} more problems)` : '';
  throw new ConfigError(file, first === undefined ? '(root)' : keyOf(first), `${first?.message ?? 'is invalid'}${more}`, { problems });
}

/** Reads and parses one JSON file. `file` is the name shown in errors, for example `rules/map.json`. */
export function readJsonFile(path: string, file: string): unknown {
  return parseJson(readTextFile(path, file), file);
}

function readTextFile(path: string, file: string): string {
  try {
    return readFileSync(path, 'utf8');
  } catch (cause) {
    throw new ConfigError(file, '(file)', `cannot be read at ${path}`, { cause });
  }
}

function parseJson(text: string, file: string): unknown {
  try {
    return JSON.parse(text) as unknown;
  } catch (cause) {
    throw new ConfigError(file, '(file)', `is not valid JSON: ${cause instanceof Error ? cause.message : String(cause)}`, { cause });
  }
}

type Named<Schemas extends Record<string, z.ZodType>> = {
  [File in keyof Schemas & string as File extends `${infer Name}.json` ? Name : never]: z.infer<Schemas[File]>;
};

/**
 * Loads every file of a schema table from a directory, keyed by file name without `.json`.
 * `fingerprint` is a hash of the exact text of every file, in file-name order.
 */
function loadDirectory<Schemas extends Record<string, z.ZodType>>(
  directory: string,
  label: string,
  schemas: Schemas,
): { data: Named<Schemas>; fingerprint: string } {
  const loaded: Record<string, unknown> = {};
  const texts: string[] = [];
  for (const [fileName, schema] of Object.entries(schemas).sort(([a], [b]) => (a < b ? -1 : 1))) {
    const file = `${label}/${fileName}`;
    const text = readTextFile(join(directory, fileName), file);
    loaded[fileName.replace(/\.json$/, '')] = validateData(file, schema, parseJson(text, file));
    texts.push(`${fileName}\u001f${text}`);
  }
  return { data: loaded as Named<Schemas>, fingerprint: hashText(texts.join('\u001e')) };
}

/** Loads and validates the four files of `config/`. */
export function loadConfig(directory: string): Config {
  return loadDirectory(directory, 'config', CONFIG_SCHEMAS).data;
}

/**
 * Loads and validates the thirteen files of `rules/`. `version` is a hash of the exact text of
 * the files, so changing one byte of any of them changes it (9.1: "hash of the rules directory").
 * Line endings are pinned by `.gitattributes`, so every checkout has the same bytes.
 */
export function loadRules(directory: string): Rules {
  const { data, fingerprint } = loadDirectory(directory, 'rules', RULES_SCHEMAS);
  return { version: fingerprint, ...data };
}
