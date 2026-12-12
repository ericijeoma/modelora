/**
 * Model access (MODELORA.md 4.1, 8.1, 8.3, 8.5, 8.6): the single way to reach the language model.
 *
 * One method, `complete(task, messages, form)`, following the reliability procedure of 8.3:
 *   1. ask the Budget guard; a request that would pass a limit is never sent
 *   2. send with a strict JSON-schema response format and low reasoning effort
 *   3. validate the reply locally (strict mode is requested, never relied on)
 *   4. if invalid, retry once with the validation error appended
 *   5. if still invalid, or on 429, 5xx, timeout or network error, move to the next model
 *   6. when the chain is exhausted, say so: the caller uses its non-model fallback
 *   7. record real token usage in `llm_usage`
 *
 * A failure of the model is a value, not an exception. The API key is sent in one header and is
 * never logged, stored or put in an error.
 */
import type { BudgetsConfig, ChatMessage, DateId, Degradation, ModelAccess, ModelForm, ModelOutcome, ModelTask, ModelUsage, ModelUsageRow, ModelsConfig } from '@modelora/contracts';
import { BudgetGuard, compareText, dateIdOf, estimateTokens, ExternalError } from '@modelora/utilities';
import type { Clock, Logger, Reservation } from '@modelora/utilities';
import { z } from 'zod';

import { integerColumn, nullableTextColumn, parseStored, readFlag, tables, textColumn, withDatabase, writeFlag } from '../db/index.ts';
import type { Database, Tables } from '../db/index.ts';

import { strictJsonSchema } from './schema.ts';

export type FetchFunction = typeof globalThis.fetch;

export type HttpModelOptions = {
  models: ModelsConfig;
  budgets: BudgetsConfig;
  /** For example `https://api.groq.com/openai/v1`. */
  baseUrl: string;
  apiKey: string;
  database: Database;
  clock: Clock;
  logger: Logger;
  fetch?: FetchFunction;
  tablePrefix?: string;
};

const RETIRED_MODELS = 'model.retired';
const RetiredSchema = z.array(z.string().min(1));

/** The parts of an OpenAI-compatible chat completion that are read. */
const CompletionSchema = z.object({
  choices: z.array(z.object({ message: z.object({ content: z.string().nullable() }) })).min(1),
  usage: z
    .object({ prompt_tokens: z.number().int().min(0), completion_tokens: z.number().int().min(0), total_tokens: z.number().int().min(0) })
    .optional(),
});

const ErrorBodySchema = z.object({ error: z.object({ message: z.string() }) });

/** An error message that means the model is gone for good (8.6, DECISIONS.md V-3.3). */
const RETIRED_MESSAGE = /not found|does not exist|decommissioned|deprecated/i;

/** What one request to one model came to. */
type Attempt<T> =
  | { kind: 'ok'; value: T; usage: ModelUsage }
  | { kind: 'invalid'; problem: string }
  | { kind: 'retired' }
  | { kind: 'failed'; reason: string };

/** What one model of the chain came to, after its retry. */
type ModelResult<T> =
  | { kind: 'ok'; value: T; usage: ModelUsage }
  | { kind: 'budget'; limit: string }
  | { kind: 'retired' }
  | { kind: 'failed'; reason: string };

/**
 * The tokens to count for a request. A reply reports its own. An invalid reply and a timeout were
 * (or may have been) generated, so the estimate is counted. A refused request used none.
 */
function tokensToCount(attempt: Attempt<unknown>, estimate: number): number {
  if (attempt.kind === 'ok') return attempt.usage.totalTokens;
  if (attempt.kind === 'invalid') return estimate;
  return attempt.kind === 'failed' && attempt.reason === 'timeout' ? estimate : 0;
}

function describeIssues(error: z.ZodError): string {
  return error.issues
    .slice(0, 5)
    .map((issue) => `${issue.path.length > 0 ? issue.path.map(String).join('.') : '(root)'}: ${issue.message}`)
    .join('; ');
}

/** The address without the slashes it may end in, in one pass (a regular expression could backtrack). */
function withoutTrailingSlashes(url: string): string {
  let end = url.length;
  while (end > 0 && url[end - 1] === '/') end -= 1;
  return url.slice(0, end);
}

export class HttpModel implements ModelAccess {
  readonly #options: HttpModelOptions;
  readonly #fetch: FetchFunction;
  readonly #logger: Logger;
  readonly #t: Tables;

  constructor(options: HttpModelOptions) {
    this.#options = options;
    this.#fetch = options.fetch ?? globalThis.fetch;
    this.#logger = options.logger.child({ component: 'model' });
    this.#t = tables(options.tablePrefix);
  }

  async complete<T>(task: ModelTask, messages: ChatMessage[], form: ModelForm<T>): Promise<ModelOutcome<T>> {
    const schema = strictJsonSchema(form.schema);
    const alreadyRetired = new Set(await this.retiredModels());
    const degradations: Degradation[] = [];
    const retired: string[] = [];
    let requestsMade = false;

    for (const modelId of this.#options.models.chains[task]) {
      if (alreadyRetired.has(modelId)) continue;
      const result = await this.#askModel(modelId, task, messages, form, schema);
      if (result.kind === 'ok') return { ok: true, value: result.value, modelId, usage: result.usage, degradations, retired };

      if (result.kind === 'budget') {
        degradations.push({ dependency: 'model', target: modelId, reason: `budget:${result.limit}`, count: 1 });
      } else {
        requestsMade = true;
        if (result.kind === 'retired') {
          retired.push(modelId);
          await this.#markRetired(modelId);
        }
        degradations.push({ dependency: 'model', target: modelId, reason: result.kind === 'retired' ? 'retired' : result.reason, count: 1 });
      }
      await this.#countFallback(modelId);
      this.#logger.warn('model.fallback', { task, modelId, reason: degradations.at(-1)?.reason });
    }

    const onlyBudget = !requestsMade && degradations.length > 0;
    return { ok: false, reason: onlyBudget ? 'budget' : 'chain_exhausted', degradations, retired };
  }

  async usage(date: DateId): Promise<ModelUsageRow[]> {
    return withDatabase('reading model usage', async () => {
      const result = await this.#options.database.execute({
        sql: `SELECT model_id, date, requests, tokens, fallbacks FROM ${this.#t.llmUsage} WHERE date = ? ORDER BY model_id`,
        args: [date],
      });
      return result.rows.map((row) => ({
        modelId: textColumn(row, 'model_id'),
        date: textColumn(row, 'date'),
        requests: integerColumn(row, 'requests'),
        tokens: integerColumn(row, 'tokens'),
        fallbacks: integerColumn(row, 'fallbacks'),
      }));
    });
  }

  async retiredModels(): Promise<string[]> {
    return withDatabase('reading retired models', async () => {
      const stored = await readFlag(this.#options.database, this.#t.kv, RETIRED_MODELS);
      return stored === null ? [] : parseStored('the stored list of retired models', RetiredSchema, stored);
    });
  }

  // ---- One model of the chain ---------------------------------------------------------------

  /** Steps 1 to 5 for one model: a first request, and one more if the reply was invalid. */
  async #askModel<T>(modelId: string, task: ModelTask, messages: ChatMessage[], form: ModelForm<T>, schema: unknown): Promise<ModelResult<T>> {
    let conversation = messages;
    for (let tries = 0; ; tries += 1) {
      const admitted = await this.#admit(modelId, task, conversation, schema);
      if (admitted.kind === 'budget') return admitted;

      const attempt = await this.#request(modelId, task, conversation, form, schema, admitted.estimate);
      const actualTokens = tokensToCount(attempt, admitted.estimate);
      const { overrun } = admitted.guard.settle(admitted.reservation, actualTokens);
      await this.#addTokens(modelId, admitted.date, actualTokens);
      if (overrun) this.#logger.error('model.request_over_ceiling', { modelId, task, tokens: actualTokens, ceiling: this.#options.budgets.tokensPerRequest });

      if (attempt.kind !== 'invalid') return attempt;
      this.#logger.warn('model.invalid_reply', { modelId, task, tries: tries + 1, problem: attempt.problem });
      if (tries >= 1) return { kind: 'failed', reason: 'invalid_reply' };
      conversation = [
        ...messages,
        { role: 'user', content: `Your previous reply was rejected: ${attempt.problem}. Reply again with JSON that matches the schema exactly.` },
      ];
    }
  }

  /** Step 1: the Budget guard, loaded from what `llm_usage` says was used today. */
  async #admit(
    modelId: string,
    task: ModelTask,
    messages: ChatMessage[],
    schema: unknown,
  ): Promise<{ kind: 'budget'; limit: string } | { kind: 'admitted'; guard: BudgetGuard; reservation: Reservation; estimate: number; date: DateId }> {
    const { budgets, clock, models } = this.#options;
    const estimate = estimateTokens(JSON.stringify(messages) + JSON.stringify(schema), budgets.charsPerToken) + models.maxCompletionTokens[task];
    const guard = new BudgetGuard(budgets);
    const stored = await this.#storedUsage(modelId, dateIdOf(clock.now()));
    guard.restore(modelId, clock.now().getTime(), { requests: stored.requests, tokens: stored.tokens }, stored.lastRequestMs);

    const verdict = guard.check(modelId, estimate, clock.now().getTime());
    if (!verdict.allowed) return { kind: 'budget', limit: verdict.limit };
    if (verdict.waitMs > 0) {
      await clock.sleep(verdict.waitMs);
      // The wait may have crossed midnight UTC: the request then counts against the new day.
      const after = await this.#storedUsage(modelId, dateIdOf(clock.now()));
      guard.restore(modelId, clock.now().getTime(), { requests: after.requests, tokens: after.tokens }, after.lastRequestMs);
      const again = guard.check(modelId, estimate, clock.now().getTime());
      if (!again.allowed) return { kind: 'budget', limit: again.limit };
    }
    const startedAt = clock.now();
    const reservation = guard.begin(modelId, estimate, startedAt.getTime());
    const date = dateIdOf(startedAt);
    // Counted before it is sent, so a request is never lost from the count if the process dies.
    await withDatabase('counting a model request', () =>
      this.#options.database.execute({
        sql: `INSERT INTO ${this.#t.llmUsage} (model_id, date, requests, tokens, fallbacks, last_request_at) VALUES (?, ?, 1, 0, 0, ?)
              ON CONFLICT (model_id, date) DO UPDATE SET requests = requests + 1, last_request_at = excluded.last_request_at`,
        args: [modelId, date, startedAt.toISOString()],
      }),
    );
    return { kind: 'admitted', guard, reservation, estimate, date };
  }

  /** Steps 2 and 3: one HTTP request, and local validation of the reply. */
  async #request<T>(modelId: string, task: ModelTask, messages: ChatMessage[], form: ModelForm<T>, schema: unknown, estimate: number): Promise<Attempt<T>> {
    let status: number;
    let text: string;
    try {
      ({ status, text } = await this.#send(modelId, task, messages, form.name, schema));
    } catch (error) {
      // Only the outside world failing is absorbed here (12.2). Anything else is a bug and goes on up.
      if (!(error instanceof ExternalError)) throw error;
      return { kind: 'failed', reason: typeof error.context.reason === 'string' ? error.context.reason : 'network_error' };
    }

    if (status < 200 || status >= 300) {
      const error = ErrorBodySchema.safeParse(this.#parseJson(text));
      const message = error.success ? error.data.error.message : '';
      if (status === 404 || RETIRED_MESSAGE.test(message)) return { kind: 'retired' };
      return { kind: 'failed', reason: `http_${String(status)}` };
    }

    const completion = CompletionSchema.safeParse(this.#parseJson(text));
    if (!completion.success) return { kind: 'invalid', problem: 'the response was not a chat completion' };
    const reported = completion.data.usage;
    if (reported === undefined) this.#logger.warn('model.usage_missing', { modelId, task, estimate });
    const usage: ModelUsage =
      reported === undefined
        ? { promptTokens: 0, completionTokens: 0, totalTokens: estimate }
        : { promptTokens: reported.prompt_tokens, completionTokens: reported.completion_tokens, totalTokens: reported.total_tokens };

    const content = completion.data.choices[0]?.message.content ?? '';
    const parsed = this.#parseJson(content);
    if (parsed === undefined) return { kind: 'invalid', problem: 'the reply was not valid JSON' };
    const checked = form.schema.safeParse(parsed);
    if (!checked.success) return { kind: 'invalid', problem: describeIssues(checked.error) };
    return { kind: 'ok', value: checked.data, usage };
  }

  /** The HTTP request itself. A request that does not complete is an `ExternalError`. */
  async #send(modelId: string, task: ModelTask, messages: ChatMessage[], formName: string, schema: unknown): Promise<{ status: number; text: string }> {
    const { apiKey, baseUrl, budgets, models } = this.#options;
    try {
      const response = await this.#fetch(`${withoutTrailingSlashes(baseUrl)}/chat/completions`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${apiKey}` },
        body: JSON.stringify({
          model: modelId,
          messages,
          response_format: { type: 'json_schema', json_schema: { name: formName, strict: true, schema } },
          reasoning_effort: models.reasoningEffort,
          include_reasoning: false,
          max_completion_tokens: models.maxCompletionTokens[task],
        }),
        signal: AbortSignal.timeout(budgets.requestTimeoutSeconds * 1000),
      });
      return { status: response.status, text: await response.text() };
    } catch (cause) {
      const timedOut = cause instanceof Error && (cause.name === 'TimeoutError' || cause.name === 'AbortError');
      const reason = timedOut ? 'timeout' : 'network_error';
      throw new ExternalError('model', `${modelId}: ${reason}`, { retryable: true, context: { modelId, reason }, cause });
    }
  }

  /** JSON text as a value, or `undefined` when it does not parse. Model and provider output is untrusted. */
  #parseJson(text: string): unknown {
    try {
      return JSON.parse(text) as unknown;
    } catch (error) {
      if (error instanceof SyntaxError) return undefined;
      throw error;
    }
  }

  // ---- Stored usage -------------------------------------------------------------------------

  async #storedUsage(modelId: string, date: DateId): Promise<{ requests: number; tokens: number; lastRequestMs: number | null }> {
    return withDatabase('reading model usage', async () => {
      const today = await this.#options.database.execute({
        sql: `SELECT requests, tokens FROM ${this.#t.llmUsage} WHERE model_id = ? AND date = ?`,
        args: [modelId, date],
      });
      const latest = await this.#options.database.execute({
        sql: `SELECT last_request_at FROM ${this.#t.llmUsage} WHERE model_id = ? AND last_request_at IS NOT NULL ORDER BY date DESC LIMIT 1`,
        args: [modelId],
      });
      const [row] = today.rows;
      const [last] = latest.rows;
      const lastAt = last === undefined ? null : nullableTextColumn(last, 'last_request_at');
      return {
        requests: row === undefined ? 0 : integerColumn(row, 'requests'),
        tokens: row === undefined ? 0 : integerColumn(row, 'tokens'),
        lastRequestMs: lastAt === null ? null : Date.parse(lastAt),
      };
    });
  }

  async #addTokens(modelId: string, date: DateId, tokens: number): Promise<void> {
    if (tokens === 0) return;
    await withDatabase('recording model tokens', () =>
      this.#options.database.execute({
        sql: `UPDATE ${this.#t.llmUsage} SET tokens = tokens + ? WHERE model_id = ? AND date = ?`,
        args: [tokens, modelId, date],
      }),
    );
  }

  async #countFallback(modelId: string): Promise<void> {
    const date = dateIdOf(this.#options.clock.now());
    await withDatabase('counting a model fallback', () =>
      this.#options.database.execute({
        sql: `INSERT INTO ${this.#t.llmUsage} (model_id, date, requests, tokens, fallbacks, last_request_at) VALUES (?, ?, 0, 0, 1, NULL)
              ON CONFLICT (model_id, date) DO UPDATE SET fallbacks = fallbacks + 1`,
        args: [modelId, date],
      }),
    );
  }

  async #markRetired(modelId: string): Promise<void> {
    const retired = [...new Set([...(await this.retiredModels()), modelId])].sort(compareText);
    await withDatabase('marking a model retired', () =>
      this.#options.database.execute(writeFlag(this.#t.kv, RETIRED_MODELS, JSON.stringify(retired), this.#options.clock.now())),
    );
    this.#logger.error('model.retired', { modelId });
  }
}
