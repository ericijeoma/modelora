/**
 * The six typed errors of MODELORA.md 12.1.
 *
 * Bugs crash, the outside world degrades. `InvariantError`, `ContractError` and `ConfigError` mean
 * something inside our code or data is wrong: they abort the tick and exit with code 1.
 * `ExternalError`, `BudgetError` and `HeldError` describe the outside world or a deliberate stop:
 * the caller uses the documented fallback and records a degradation.
 */
import type { Dependency } from '@modelora/contracts';

/** Facts that explain an error. Logged with it, so it must never hold a secret value. */
export type ErrorContext = Readonly<Record<string, unknown>>;

interface ErrorOptions {
  /** The error this one was converted from. */
  cause?: unknown;
}

export abstract class ModeloraError extends Error {
  readonly context: ErrorContext;

  constructor(message: string, context: ErrorContext = {}, options: ErrorOptions = {}) {
    super(message, 'cause' in options ? { cause: options.cause } : undefined);
    this.name = new.target.name;
    this.context = context;
  }
}

/** Something that must always be true was false. A bug. */
export class InvariantError extends ModeloraError {}

/** Our own data did not match its schema: a stored event, a published row, an engine's output. A bug. */
export class ContractError extends ModeloraError {}

/** Configuration, rules data, or a required environment variable is missing or malformed. */
export class ConfigError extends ModeloraError {
  /** The file or source the problem is in, for example `config/budgets.json` or `environment`. */
  readonly file: string;
  /** The exact key, for example `tokensPerRequest` or `LLM_API_KEY`. */
  readonly key: string;
  /** Every problem found in the file, one `file: key: message` line each. Empty when there is only the one in `message`. */
  readonly problems: readonly string[];

  constructor(file: string, key: string, problem: string, options: ErrorOptions & { problems?: readonly string[] } = {}) {
    super(`${file}: ${key}: ${problem}`, { file, key }, options);
    this.file = file;
    this.key = key;
    this.problems = options.problems ?? [];
  }
}

/** A feed, the model, or the database failed or answered badly. Never a bug of ours. */
export class ExternalError extends ModeloraError {
  readonly dependency: Dependency;
  /** True when trying again later could succeed (a timeout, a 429, a 5xx). */
  readonly retryable: boolean;

  constructor(
    dependency: Dependency,
    message: string,
    details: { retryable: boolean; context?: ErrorContext; cause?: unknown },
  ) {
    super(
      message,
      { ...details.context, dependency, retryable: details.retryable },
      'cause' in details ? { cause: details.cause } : {},
    );
    this.dependency = dependency;
    this.retryable = details.retryable;
  }
}

/** A model call was refused because it would break a limit of Section 8.5. */
export class BudgetError extends ModeloraError {
  readonly modelId: string;
  readonly limit: string;

  constructor(modelId: string, limit: string, context: ErrorContext = {}) {
    super(`budget for ${modelId} would be exceeded: ${limit}`, { ...context, modelId, limit });
    this.modelId = modelId;
    this.limit = limit;
  }
}

/** A catalog change was quarantined and waits for the owner (6.3). */
export class HeldError extends ModeloraError {
  readonly holdId: string;

  constructor(holdId: string, reason: string, context: ErrorContext = {}) {
    super(`hold ${holdId}: ${reason}`, { ...context, holdId });
    this.holdId = holdId;
  }
}

/** A plain, loggable description of anything that was thrown, including its causes. */
export type ErrorDescription = {
  name: string;
  message: string;
  context?: ErrorContext;
  stack?: string;
  cause?: ErrorDescription;
};

const MAX_CAUSE_DEPTH = 5;

export function describeError(error: unknown, depth = 0): ErrorDescription {
  if (!(error instanceof Error)) {
    // JSON.stringify returns undefined for values JSON cannot hold, whatever its type says.
    const json = typeof error === 'string' ? error : (JSON.stringify(error) as string | undefined);
    return { name: 'NonError', message: json ?? String(error) };
  }
  const description: ErrorDescription = { name: error.name, message: error.message };
  if (error instanceof ModeloraError && Object.keys(error.context).length > 0) description.context = error.context;
  if (error.stack !== undefined) description.stack = error.stack;
  if (error.cause !== undefined && depth < MAX_CAUSE_DEPTH) description.cause = describeError(error.cause, depth + 1);
  return description;
}

/**
 * True for errors that mean the outside world, not our code, went wrong. Only these may be turned
 * into a degradation. Everything else must be rethrown.
 */
export function isExternalFailure(error: unknown): error is ExternalError | BudgetError | HeldError {
  return error instanceof ExternalError || error instanceof BudgetError || error instanceof HeldError;
}
