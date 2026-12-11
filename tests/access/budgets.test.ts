// S3.14: `config/budgets.json` is at or below 90 percent of every limit the owner reported at HG-2.
// The reported numbers are read from docs/DECISIONS.md (D-006), where they were recorded.
import { BudgetsConfigSchema } from '@modelora/contracts';
import { readRepoJson, readRepoText } from '@modelora/testkit';
import { describe, expect, it } from 'vitest';

function reportedLimits(): { requestsPerMinute: number; requestsPerDay: number; tokensPerMinute: number; tokensPerDay: number } {
  const decisions = readRepoText('docs/DECISIONS.md');
  const start = decisions.indexOf('### D-006');
  expect(start).toBeGreaterThan(0);
  const reported = /\*\*Reported at HG-2\*\*[\s\S]*?:\s*([\d,]+) requests per minute, ([\d,]+) requests per day, ([\d,]+) tokens per minute,\s*([\d,]+) tokens per day/.exec(
    decisions.slice(start),
  );
  if (reported === null) throw new Error('docs/DECISIONS.md D-006 no longer states the limits reported at HG-2');
  const [requestsPerMinute, requestsPerDay, tokensPerMinute, tokensPerDay] = reported.slice(1).map((text) => Number(text.replaceAll(',', '')));
  return { requestsPerMinute: requestsPerMinute ?? 0, requestsPerDay: requestsPerDay ?? 0, tokensPerMinute: tokensPerMinute ?? 0, tokensPerDay: tokensPerDay ?? 0 };
}

describe('config/budgets.json against the limits reported at HG-2 (S3.14)', () => {
  const budgets = BudgetsConfigSchema.parse(readRepoJson('config/budgets.json'));
  const limits = reportedLimits();

  it('reads four real limits from the record', () => {
    expect(limits).toEqual({ requestsPerMinute: 30, requestsPerDay: 1000, tokensPerMinute: 8000, tokensPerDay: 200_000 });
  });

  it('keeps requests and tokens per day at or below 90 percent', () => {
    expect(budgets.requestsPerModelPerDay).toBeLessThanOrEqual(0.9 * limits.requestsPerDay);
    expect(budgets.tokensPerModelPerDay).toBeLessThanOrEqual(0.9 * limits.tokensPerDay);
  });

  it('keeps requests and tokens per minute at or below 90 percent, through the minimum gap', () => {
    expect(budgets.minSecondsBetweenRequests).toBeGreaterThan(0);
    // The most requests one model can get in any 60 seconds, given the minimum gap between them.
    const requestsPerMinute = Math.ceil(60 / budgets.minSecondsBetweenRequests);
    expect(requestsPerMinute).toBeLessThanOrEqual(0.9 * limits.requestsPerMinute);
    expect(requestsPerMinute * budgets.tokensPerRequest).toBeLessThanOrEqual(0.9 * limits.tokensPerMinute);
  });

  it('never goes above the values of Section 8.5', () => {
    expect(budgets.requestsPerModelPerDay).toBeLessThanOrEqual(90);
    expect(budgets.tokensPerModelPerDay).toBeLessThanOrEqual(150_000);
    expect(budgets.tokensPerRequest).toBeLessThanOrEqual(6000);
    expect(budgets.minSecondsBetweenRequests).toBeGreaterThanOrEqual(30);
    expect(budgets.requestTimeoutSeconds).toBeLessThanOrEqual(30);
  });
});
