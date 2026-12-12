/**
 * The fake twin of the model access (MODELORA.md 11.2): deterministic canned replies, and modes
 * that reproduce each way the real model fails. It never touches the network.
 *
 * Modes:
 *   `ok`            the reply function's value, validated against the form like a real reply
 *   `invalid-json`  every model of the chain answered with something that is not valid: exhausted
 *   `rate-limited`  every model answered 429: exhausted
 *   `timeout`       every model timed out: exhausted
 *   `budget`        the Budget guard refused every model: no request was made
 *   `injection`     the hostile reply function's value: a well-formed reply from a model that
 *                   obeyed instructions hidden in a headline. The caller's own filters must hold.
 */
import type { ChatMessage, DateId, Degradation, ModelAccess, ModelForm, ModelOutcome, ModelTask, ModelUsageRow } from '@modelora/contracts';
import { compareText, dateIdOf, estimateTokens } from '@modelora/utilities';
import type { Clock } from '@modelora/utilities';

export const FAKE_MODEL_MODES = ['ok', 'invalid-json', 'rate-limited', 'timeout', 'budget', 'injection'] as const;
export type FakeModelMode = (typeof FAKE_MODEL_MODES)[number];

export type FakeModelCall = { task: ModelTask; messages: ChatMessage[]; formName: string };

/** Builds the reply for a request. It must be deterministic: the same request, the same reply. */
export type FakeReply = (call: FakeModelCall) => unknown;

export type FakeModelOptions = {
  clock: Clock;
  reply: FakeReply;
  /** Used in `injection` mode. Without it, `injection` falls back to `reply`. */
  hostileReply?: FakeReply;
  mode?: FakeModelMode;
  modelId?: string;
};

const CHARS_PER_TOKEN = 3.5;

const FAILURE_REASON: Record<Exclude<FakeModelMode, 'ok' | 'injection'>, string> = {
  'invalid-json': 'invalid_reply',
  'rate-limited': 'http_429',
  timeout: 'timeout',
  budget: 'budget:requests_per_day',
};

export class FakeModel implements ModelAccess {
  readonly #clock: Clock;
  readonly #reply: FakeReply;
  readonly #hostileReply: FakeReply;
  readonly #modelId: string;
  readonly #usage = new Map<DateId, ModelUsageRow>();
  readonly #retired = new Set<string>();
  #mode: FakeModelMode;

  /** Every call made so far, oldest first. */
  readonly calls: FakeModelCall[] = [];

  constructor(options: FakeModelOptions) {
    this.#clock = options.clock;
    this.#reply = options.reply;
    this.#hostileReply = options.hostileReply ?? options.reply;
    this.#modelId = options.modelId ?? 'fake/model';
    this.#mode = options.mode ?? 'ok';
  }

  setMode(mode: FakeModelMode): void {
    this.#mode = mode;
  }

  /** Marks a model retired, as the real access does after a "not found" answer (8.6). */
  retire(modelId: string): void {
    this.#retired.add(modelId);
  }

  complete<T>(task: ModelTask, messages: ChatMessage[], form: ModelForm<T>): Promise<ModelOutcome<T>> {
    return new Promise((resolve) => {
      const call: FakeModelCall = { task, messages: structuredClone(messages), formName: form.name };
      this.calls.push(call);
      const mode = this.#mode;
      if (mode !== 'ok' && mode !== 'injection') {
        resolve(this.#failed(mode === 'budget' ? 'budget' : 'chain_exhausted', FAILURE_REASON[mode]));
        return;
      }
      const checked = form.schema.safeParse((mode === 'injection' ? this.#hostileReply : this.#reply)(call));
      if (!checked.success) {
        // A canned reply that does not fit the form behaves like a real model that keeps answering wrongly.
        resolve(this.#failed('chain_exhausted', 'invalid_reply'));
        return;
      }
      const promptTokens = estimateTokens(JSON.stringify(messages), CHARS_PER_TOKEN);
      const completionTokens = estimateTokens(JSON.stringify(checked.data), CHARS_PER_TOKEN);
      const totalTokens = promptTokens + completionTokens;
      this.#count(1, totalTokens, 0);
      resolve({ ok: true, value: checked.data, modelId: this.#modelId, usage: { promptTokens, completionTokens, totalTokens }, degradations: [], retired: [] });
    });
  }

  usage(date: DateId): Promise<ModelUsageRow[]> {
    const row = this.#usage.get(date);
    return Promise.resolve(row === undefined ? [] : [{ ...row }]);
  }

  retiredModels(): Promise<string[]> {
    return Promise.resolve([...this.#retired].sort(compareText));
  }

  #failed(reason: 'budget' | 'chain_exhausted', degradation: string): { ok: false; reason: 'budget' | 'chain_exhausted'; degradations: Degradation[]; retired: string[] } {
    // A refusal by the Budget guard sent no request; an exhausted chain sent one.
    this.#count(reason === 'budget' ? 0 : 1, 0, 1);
    return { ok: false, reason, degradations: [{ dependency: 'model', target: this.#modelId, reason: degradation, count: 1 }], retired: [] };
  }

  #count(requests: number, tokens: number, fallbacks: number): void {
    const date = dateIdOf(this.#clock.now());
    const row = this.#usage.get(date) ?? { modelId: this.#modelId, date, requests: 0, tokens: 0, fallbacks: 0 };
    this.#usage.set(date, { ...row, requests: row.requests + requests, tokens: row.tokens + tokens, fallbacks: row.fallbacks + fallbacks });
  }
}
