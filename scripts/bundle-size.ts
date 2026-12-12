// `pnpm viewer:size` (S7.33, MODELORA.md 10.12): the JavaScript the village page loads at first is
// at most 500 KB compressed. It reads the built page, follows what it loads up front (its scripts,
// their static imports, and its preloads), and adds up their gzip sizes. Build first:
// `pnpm --filter @modelora/viewer build`.
import { existsSync, readFileSync } from 'node:fs';
import { join, posix, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';

const DIST = resolve(import.meta.dirname, '..', 'apps', 'viewer', 'dist');
export const LIMIT_BYTES = 500 * 1024;

/** The scripts a built page loads up front: its module scripts and its module preloads. */
export function entryScripts(html: string): string[] {
  const found = [...html.matchAll(/<script\b[^>]*\bsrc="([^"]+)"/g), ...html.matchAll(/<link\b[^>]*\brel="modulepreload"[^>]*\bhref="([^"]+)"/g)];
  return [...new Set(found.map((match) => match[1] ?? ''))];
}

/** The white space of a JavaScript pattern's `\s`: the same characters `trim` takes away. */
const isSpace = (character: string): boolean => character !== '' && character.trim() === '';

/** Whether a statement can begin at `at`: at the start of the code, or after `;`, `}` or white space. */
const startsStatement = (code: string, at: number): boolean => at === 0 || code[at - 1] === ';' || code[at - 1] === '}' || isSpace(code[at - 1] ?? '');

/** `import` is followed by its clause: names, braces, commas, stars and white space, all of it. */
const IMPORT_CLAUSE = /[\w$*{},\s]*/y;
/** `export` is followed by `*` or `{ names }`, then `from`. */
const EXPORT_CLAUSE = /\s*(?:\*|\{[^}]*\})\s*from\s*/y;
/** A module specifier in quotes. */
const SPECIFIER = /["']([^"']+)["']/y;

/** The text a sticky pattern matches at `at`, or null. */
function stickyMatch(pattern: RegExp, code: string, at: number): RegExpExecArray | null {
  pattern.lastIndex = at;
  return pattern.exec(code);
}

/**
 * An import clause stands before a specifier when it is only white space (`import "x"`), or when
 * it ends with `from` and white space, with something before the `from` (`import{a}from"x"`).
 */
function clauseLeadsToSpecifier(clause: string): boolean {
  const trimmed = clause.trimEnd();
  return trimmed === '' || (trimmed.length > 'from'.length && trimmed.endsWith('from'));
}

/** Where the specifier of the statement whose keyword ends at `at` starts, or null when it is not a static import or re-export. */
const SPECIFIER_AT: Record<'import' | 'export', (code: string, at: number) => number | null> = {
  import: (code, at) => {
    const clause = stickyMatch(IMPORT_CLAUSE, code, at)?.[0] ?? '';
    return clauseLeadsToSpecifier(clause) ? at + clause.length : null;
  },
  export: (code, at) => {
    const clause = stickyMatch(EXPORT_CLAUSE, code, at);
    return clause === null ? null : at + clause[0].length;
  },
};

/**
 * The specifiers of every `keyword` statement, in order. The code is read from left to right; a
 * statement found is skipped whole, and the next one must begin after it.
 */
function specifiersOf(code: string, keyword: 'import' | 'export'): string[] {
  const found: string[] = [];
  let after = 0;
  let at = code.indexOf(keyword);
  while (at !== -1) {
    // The character before the keyword must not belong to the statement found last.
    const begins = (at === 0 || at > after) && startsStatement(code, at);
    const specifierAt = begins ? SPECIFIER_AT[keyword](code, at + keyword.length) : null;
    const specifier = specifierAt === null ? null : stickyMatch(SPECIFIER, code, specifierAt);
    if (specifier !== null) {
      found.push(specifier[1] ?? '');
      after = specifier.index + specifier[0].length;
    }
    at = code.indexOf(keyword, specifier === null ? at + 1 : after);
  }
  return found;
}

/** What a built script imports statically. A dynamic `import()` is not loaded at first, and is not followed. */
export function staticImports(code: string): string[] {
  return [...new Set([...specifiersOf(code, 'import'), ...specifiersOf(code, 'export')])];
}

/** Every script loaded at first by a page, with its size compressed. */
export function initialScripts(dist: string, page: string): { file: string; gzipBytes: number }[] {
  const seen = new Map<string, number>();
  const visit = (file: string): void => {
    if (seen.has(file)) return;
    const code = readFileSync(join(dist, file));
    seen.set(file, gzipSync(code, { level: 9 }).length);
    for (const imported of staticImports(code.toString('utf8'))) {
      if (/^[a-z]+:/i.test(imported)) throw new Error(`${file} imports ${imported}: the page must load nothing from elsewhere`);
      visit(imported.startsWith('/') ? imported.slice(1) : posix.join(posix.dirname(file), imported));
    }
  };
  for (const script of entryScripts(readFileSync(join(dist, page), 'utf8'))) visit(script.startsWith('/') ? script.slice(1) : posix.join(posix.dirname(page), script));
  return [...seen].map(([file, gzipBytes]) => ({ file, gzipBytes })).sort((a, b) => b.gzipBytes - a.gzipBytes);
}

if (process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (!existsSync(join(DIST, 'index.html'))) {
    process.stdout.write('viewer:size: FAILED: the viewer is not built (pnpm --filter @modelora/viewer build)\n');
    process.exit(1);
  }
  let failed = false;
  for (const page of ['index.html', 'status/index.html']) {
    const scripts = initialScripts(DIST, page);
    const total = scripts.reduce((sum, script) => sum + script.gzipBytes, 0);
    for (const script of scripts) process.stdout.write(`viewer:size:   ${page}  ${script.file}  ${(script.gzipBytes / 1024).toFixed(1)} KB\n`);
    const within = total <= LIMIT_BYTES && scripts.length > 0;
    failed ||= !within;
    process.stdout.write(`viewer:size: ${within ? '' : 'FAILED: '}${page} loads ${(total / 1024).toFixed(1)} KB of JavaScript at first, compressed (limit ${String(LIMIT_BYTES / 1024)} KB)\n`);
  }
  process.exit(failed ? 1 : 0);
}
