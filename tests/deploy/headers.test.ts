// F-06 and F-12 of PRODUCTION_READINESS.md: the headers of vercel.json, and the reader that gives the
// local server (and so the end-to-end tests) the same headers as production.
import { describe, expect, it } from 'vitest';

import { headerRules, headersFor, repositoryHeaderRules, sourcePattern } from '../../scripts/lib/vercel-headers.ts';
import { repoPath } from '@modelora/testkit';

const RULES = repositoryHeaderRules(repoPath('.'));

/** The directives of a Content-Security-Policy, by name. */
function directives(policy: string): Map<string, string[]> {
  return new Map(policy.split(';').map((part) => part.trim().split(/\s+/)).filter((words) => words[0] !== '').map(([name = '', ...values]) => [name, values]));
}

describe('the security headers of every answer (F-06)', () => {
  const page = headersFor(RULES, '/');
  const policy = directives(page['content-security-policy'] ?? '');

  it("runs only the site's own scripts: no inline script, no eval", () => {
    expect(policy.get('script-src')).toEqual(["'self'"]);
    expect(policy.get('default-src')).toEqual(["'self'"]);
    expect(policy.get('object-src')).toEqual(["'none'"]);
    for (const [name, values] of policy) {
      expect(values, name).not.toContain("'unsafe-eval'");
      expect(values, name).not.toContain("'unsafe-inline'");
    }
  });

  it('cannot be framed, sniffed or followed by a full referrer', () => {
    expect(policy.get('frame-ancestors')).toEqual(["'none'"]);
    expect(page['x-frame-options']).toBe('DENY');
    expect(page['x-content-type-options']).toBe('nosniff');
    expect(page['referrer-policy']).toBe('strict-origin-when-cross-origin');
    expect(page['permissions-policy']).toContain('camera=()');
  });

  it('sends them on the status page and the API too', () => {
    for (const path of ['/status/', '/api/v1/manifest', '/social-card.png']) expect(headersFor(RULES, path)['content-security-policy'], path).toBe(page['content-security-policy']);
  });
});

describe('caching of the built files (F-12)', () => {
  it('keeps the hashed files a year, and the pages not at all', () => {
    expect(headersFor(RULES, '/assets/main-DaRc6o3z.js')['cache-control']).toBe('public, max-age=31536000, immutable');
    expect(headersFor(RULES, '/')['cache-control']).toBeUndefined();
    expect(headersFor(RULES, '/status/')['cache-control']).toBeUndefined();
    expect(headersFor(RULES, '/social-card.png')['cache-control']).toBeUndefined();
  });
});

describe('reading vercel.json as Vercel does', () => {
  it('matches a literal path and (.*), and later rules win a key', () => {
    const rules = headerRules(JSON.stringify({ headers: [
      { source: '/(.*)', headers: [{ key: 'X-A', value: 'all' }, { key: 'X-B', value: 'all' }] },
      { source: '/assets/(.*)', headers: [{ key: 'X-B', value: 'assets' }] },
      { source: '/robots.txt', headers: [{ key: 'X-C', value: 'robots' }] },
    ] }));
    expect(headersFor(rules, '/assets/a.js')).toEqual({ 'x-a': 'all', 'x-b': 'assets' });
    expect(headersFor(rules, '/robots.txt')).toEqual({ 'x-a': 'all', 'x-b': 'all', 'x-c': 'robots' });
    expect(headersFor(rules, '/robotsXtxt')).toEqual({ 'x-a': 'all', 'x-b': 'all' });
    expect(headerRules('{}')).toEqual([]);
  });

  it('refuses a pattern it does not understand, rather than guessing', () => {
    expect(() => sourcePattern('/api/:path*')).toThrow('does not understand');
    expect(() => sourcePattern('assets')).toThrow('must start with "/"');
    expect(sourcePattern('/a.b').test('/aXb')).toBe(false);
  });
});
