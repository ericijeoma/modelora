// S3.15: both models answer a schema-constrained request. Exactly two real requests are made, one
// per model, and their usage is recorded. Also confirms what DECISIONS.md V-3.3 left open: that
// the provider reports token usage in the OpenAI-compatible shape.
import { HttpModel } from '@modelora/resource-access';
import type { ModelsConfig } from '@modelora/contracts';
import { memoryDatabase, repoPath } from '@modelora/testkit';
import { compareText, createMemoryLogger, dateIdOf, loadConfig, systemClock } from '@modelora/utilities';
import { expect, it } from 'vitest';
import { z } from 'zod';

import { liveEnvironment, liveSecrets } from './environment.ts';

const DEFAULT_BASE_URL = 'https://api.groq.com/openai/v1';

const AnswerSchema = z.strictObject({
  colour: z.enum(['red', 'green', 'blue']),
  reason: z.string().min(1).max(200),
});

it('both models answer a schema-constrained request, in exactly 2 requests, with usage recorded (S3.15)', async () => {
  const config = loadConfig(repoPath('config'));
  const modelIds = [...new Set(Object.values(config.models.chains).flat())].sort(compareText);
  expect(modelIds).toHaveLength(2);
  const [first, second] = modelIds;
  if (first === undefined || second === undefined) throw new Error('expected two models');

  // One model per task, so each call can reach only its own model: no fallback can hide a failure.
  const models: ModelsConfig = { ...config.models, chains: { interpreting: [first], narrating: [second], episode: [first] } };

  let requests = 0;
  const countingFetch: typeof fetch = (input, init) => {
    requests += 1;
    return fetch(input, init);
  };
  const apiKey = liveSecrets.require('LLM_API_KEY');
  const memory = createMemoryLogger({ scrub: [apiKey] });
  const { database, tablePrefix } = await memoryDatabase();
  try {
    const model = new HttpModel({
      models,
      budgets: config.budgets,
      baseUrl: liveEnvironment.LLM_BASE_URL ?? DEFAULT_BASE_URL,
      apiKey,
      database,
      clock: systemClock,
      logger: memory.logger,
      fetch: countingFetch,
      tablePrefix,
    });
    const messages = [
      { role: 'system' as const, content: 'You answer with one JSON object and nothing else.' },
      { role: 'user' as const, content: 'Which colour is a clear daytime sky: red, green or blue? Give the colour and a reason of at most ten words.' },
    ];
    const form = { name: 'colour_answer', schema: AnswerSchema };

    const small = await model.complete('interpreting', messages, form);
    const large = await model.complete('narrating', messages, form);

    // Reasons are compared first, so a failure says why without printing anything else.
    expect([small, large].map((outcome) => (outcome.ok ? 'ok' : outcome.degradations.map((entry) => entry.reason).join(',')))).toEqual(['ok', 'ok']);
    expect(requests).toBe(2);
    if (!small.ok || !large.ok) throw new Error('unreachable: both outcomes were ok');
    expect([small.modelId, large.modelId]).toEqual([first, second]);
    expect([small.value.colour, large.value.colour]).toEqual(['blue', 'blue']);

    const usage = await model.usage(dateIdOf(new Date()));
    expect(usage.map((row) => [row.modelId, row.requests, row.fallbacks])).toEqual([
      [first, 1, 0],
      [second, 1, 0],
    ]);
    for (const outcome of [small, large]) {
      expect(outcome.usage.promptTokens).toBeGreaterThan(0);
      expect(outcome.usage.completionTokens).toBeGreaterThan(0);
      expect(outcome.usage.totalTokens).toBe(outcome.usage.promptTokens + outcome.usage.completionTokens);
      expect(outcome.usage.totalTokens).toBeLessThanOrEqual(config.budgets.tokensPerRequest);
    }
    expect(usage.map((row) => row.tokens)).toEqual([small.usage.totalTokens, large.usage.totalTokens]);
    expect(memory.text()).not.toContain('model.usage_missing');
    expect(memory.text()).not.toContain(apiKey);
  } finally {
    database.close();
  }
});
