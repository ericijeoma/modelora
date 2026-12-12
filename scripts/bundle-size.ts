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

/** What a built script imports statically. A dynamic `import()` is not loaded at first, and is not followed. */
export function staticImports(code: string): string[] {
  // It reads the viewer's own built files, never text from outside, so backtracking cannot be forced on it.
  const found = [...code.matchAll(/(?:^|[;}\s])import\s*(?:[\w$*{},\s]+?\s*from\s*)?["']([^"']+)["']/g), ...code.matchAll(/(?:^|[;}\s])export\s*(?:\*|\{[^}]*\})\s*from\s*["']([^"']+)["']/g)]; // NOSONAR
  return [...new Set(found.map((match) => match[1] ?? ''))];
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
