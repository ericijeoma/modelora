/**
 * The response headers of `vercel.json`, read the way Vercel reads them, so that the local server
 * the end-to-end tests run against sends exactly what production sends: a page that breaks under
 * the Content-Security-Policy breaks in the tests first.
 *
 * Only the source patterns `vercel.json` uses are understood: a literal path, and `(.*)` for
 * "anything" (Vercel's path-to-regexp syntax). Anything else is refused, not guessed at.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

type HeaderRule = { source: string; headers: { key: string; value: string }[] };

/** The `headers` rules of a `vercel.json` text. */
export function headerRules(vercelJson: string): HeaderRule[] {
  const parsed = JSON.parse(vercelJson) as { headers?: HeaderRule[] };
  return parsed.headers ?? [];
}

/** A source pattern as a regular expression over the whole path. */
export function sourcePattern(source: string): RegExp {
  if (!source.startsWith('/')) throw new Error(`a header source must start with "/": ${source}`);
  const pieces = source.split('(.*)');
  // Every other character of the patterns of path-to-regexp (`:name`, `*`, `?`, `+`, braces) is refused.
  if (pieces.some((piece) => /[:*?+(){}[\]]/.test(piece))) throw new Error(`a header source this reader does not understand: ${source}`);
  const escaped = pieces.map((piece) => piece.replaceAll(/[.\\^$|]/g, String.raw`\$&`));
  return new RegExp(`^${escaped.join('.*')}$`);
}

/** The headers Vercel sends for a path: every matching rule, later rules winning a key, keys in lower case. */
export function headersFor(rules: readonly HeaderRule[], pathname: string): Record<string, string> {
  const headers: Record<string, string> = {};
  for (const rule of rules) {
    if (!sourcePattern(rule.source).test(pathname)) continue;
    for (const { key, value } of rule.headers) headers[key.toLowerCase()] = value;
  }
  return headers;
}

/** The header rules of the repository's own `vercel.json`. */
export function repositoryHeaderRules(root: string): HeaderRule[] {
  return headerRules(readFileSync(resolve(root, 'vercel.json'), 'utf8'));
}
