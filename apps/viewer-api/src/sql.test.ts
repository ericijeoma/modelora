// S7.5, R9: the viewer API touches only the `published_*` tables.
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

import { repoPath } from '@modelora/testkit';
import { compareText } from '@modelora/utilities';
import { describe, expect, it } from 'vitest';

import { SQL } from './sql.ts';

/** Every table a statement names: whatever follows FROM, JOIN, INTO, UPDATE or TABLE. */
function tablesIn(text: string): string[] {
  const plain = text.replaceAll(/\bIF\s+(?:NOT\s+)?EXISTS\b/gi, ' ');
  return [...plain.matchAll(/\b(?:FROM|JOIN|INTO|UPDATE|TABLE)\s+["'`[]?([a-z_]\w*)/gi)].map((match) => match[1] ?? '');
}

/** The TypeScript files of a folder and the folders in it, tests left out. */
function sources(folder: string): string[] {
  return readdirSync(folder, { withFileTypes: true }).flatMap((entry) => {
    const path = join(folder, entry.name);
    if (entry.isDirectory()) return entry.name === 'node_modules' ? [] : sources(path);
    return entry.name.endsWith('.ts') && !entry.name.endsWith('.test.ts') ? [path] : [];
  });
}

/** The published tables that migration 0001 creates. */
function publishedTables(): string[] {
  const folder = repoPath('migrations');
  const sql = readdirSync(folder).filter((name) => name.endsWith('.sql')).map((name) => readFileSync(join(folder, name), 'utf8')).join('\n');
  return [...new Set(tablesIn(sql).filter((table) => table.startsWith('published_')))].toSorted(compareText);
}

describe('the SQL of the viewer API (S7.5, R9)', () => {
  it('only reads: every statement is a single SELECT', () => {
    const statements = Object.values(SQL);
    expect(statements).toHaveLength(7);
    for (const statement of statements) {
      expect(statement).toMatch(/^SELECT\s/);
      expect(statement).not.toMatch(/;|--|\/\*/);
      expect(statement).not.toMatch(/\b(INSERT|UPDATE|DELETE|REPLACE|CREATE|DROP|ALTER|ATTACH|PRAGMA|VACUUM)\b/i);
    }
  });

  it('reads the published tables and no other', () => {
    for (const [name, statement] of Object.entries(SQL)) {
      const tables = tablesIn(statement);
      expect(tables, name).toHaveLength(1);
      for (const table of tables) expect(table, name).toMatch(/^published_[a-z]+$/);
    }
    // Each of the seven published tables is read by exactly one statement, and each of them exists.
    expect(Object.values(SQL).flatMap(tablesIn).toSorted(compareText)).toEqual(publishedTables());
    expect(publishedTables()).toHaveLength(7);
  });

  it('takes every value as a parameter, never spliced into the text', () => {
    for (const statement of Object.values(SQL)) {
      expect(statement).not.toMatch(/['"`$]/);
      expect(statement.match(/\?/g)?.length ?? 0).toBeLessThanOrEqual(1);
    }
  });

  it('has no SQL anywhere else in the viewer API or its adapters', () => {
    const files = [...sources(repoPath('apps/viewer-api/src')), ...sources(repoPath('api'))];
    expect(files.length).toBeGreaterThanOrEqual(4);
    for (const file of files) {
      const text = readFileSync(file, 'utf8');
      // Any table named anywhere in the package, in a statement or in a comment, is a published one.
      for (const table of tablesIn(text).filter((found) => found.includes('_'))) expect(table, file).toMatch(/^published_[a-z]+$/);
      if (file.endsWith('sql.ts')) continue;
      // Outside sql.ts nothing is run that was not taken from it.
      expect(/\b(SELECT|INSERT|DELETE)\s+[\w*]/.test(text), file).toBe(false);
      for (const call of text.matchAll(/\.execute\(([^)]*)\)/g)) expect(call[1], file).toMatch(/^\{\s*sql,\s*args\s*\}$/);
      expect(/\b(batch|executeMultiple|transaction|migrate)\(/.test(text), file).toBe(false);
    }
  });

  it('would catch a statement that reads the event log', () => {
    expect(tablesIn('SELECT body FROM events WHERE id = ?')).toEqual(['events']);
    expect(tablesIn('select * from published_hours h join "event_log" e on 1')).toEqual(['published_hours', 'event_log']);
    expect(tablesIn('INSERT INTO published_hours VALUES (?)')).toEqual(['published_hours']);
    expect(tablesIn('CREATE TABLE IF NOT EXISTS thing (id)')).toEqual(['thing']);
  });
});
