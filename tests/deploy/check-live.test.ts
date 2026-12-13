import { describe, expect, it } from 'vitest';

import { browserCacheControl, cachingProblem, headerProblems } from '../../scripts/check-live.ts';

const headers = (fields: Record<string, string>): Headers => new Headers(fields);
const MINUTE = { seconds: 60, immutable: false };
const YEAR = { seconds: 31_536_000, immutable: true };

describe('the Cache-Control a browser receives through the CDN (S9.8)', () => {
  it('keeps the year of an immutable answer, and gives the browser no lifetime for the others', () => {
    expect(browserCacheControl(31_536_000, true)).toBe('public, max-age=31536000, immutable');
    expect(browserCacheControl(60, false)).toBe('public, max-age=0');
    expect(browserCacheControl(300, false)).toBe('public, max-age=0');
  });
});

describe('judging how an answer is cached', () => {
  it('passes an answer the CDN keeps within its lifetime', () => {
    expect(cachingProblem(MINUTE, headers({ 'cache-control': 'public, max-age=0', 'x-vercel-cache': 'HIT', age: '12' }))).toBeNull();
    expect(cachingProblem(MINUTE, headers({ 'cache-control': 'public, max-age=0', 'x-vercel-cache': 'STALE', age: '60' }))).toBeNull();
    expect(cachingProblem(YEAR, headers({ 'cache-control': 'public, max-age=31536000, immutable', 'x-vercel-cache': 'HIT', age: '475' }))).toBeNull();
  });

  it('names a wrong or missing Cache-Control', () => {
    expect(cachingProblem(YEAR, headers({ 'cache-control': 'public, max-age=0', 'x-vercel-cache': 'HIT' }))).toBe('Cache-Control is "public, max-age=0", not "public, max-age=31536000, immutable"');
    expect(cachingProblem(MINUTE, headers({ 'x-vercel-cache': 'HIT' }))).toBe('Cache-Control is "(none)", not "public, max-age=0"');
  });

  it('names an answer the CDN did not keep', () => {
    expect(cachingProblem(MINUTE, headers({ 'cache-control': 'public, max-age=0', 'x-vercel-cache': 'MISS' }))).toBe('the CDN did not keep it (X-Vercel-Cache: MISS)');
    expect(cachingProblem(MINUTE, headers({ 'cache-control': 'public, max-age=0' }))).toBe('the CDN did not keep it (X-Vercel-Cache: (none))');
  });

  it('names an answer kept longer than its lifetime, or with an Age that is not a number', () => {
    expect(cachingProblem(MINUTE, headers({ 'cache-control': 'public, max-age=0', 'x-vercel-cache': 'HIT', age: '61' }))).toBe('the CDN kept it 61 s, longer than its 60 s');
    expect(cachingProblem(MINUTE, headers({ 'cache-control': 'public, max-age=0', 'x-vercel-cache': 'HIT', age: 'soon' }))).toBe('the CDN kept it NaN s, longer than its 60 s');
  });
});

describe('the headers of vercel.json on the live site (F-06, F-12)', () => {
  it('names every header that is missing or different, and nothing else', () => {
    const expected = { 'x-frame-options': 'DENY', 'content-security-policy': "default-src 'self'" };
    expect(headerProblems(expected, new Headers({ 'x-frame-options': 'DENY', 'content-security-policy': "default-src 'self'", 'x-extra': '1' }))).toEqual([]);
    expect(headerProblems(expected, new Headers({ 'x-frame-options': 'SAMEORIGIN' }))).toEqual([
      'x-frame-options is "SAMEORIGIN", not "DENY"',
      `content-security-policy is "(none)", not "default-src 'self'"`,
    ]);
  });
});
