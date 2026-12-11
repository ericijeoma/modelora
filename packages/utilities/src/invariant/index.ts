/** Assertions that fail loudly with context (MODELORA.md 12.1). */
import { InvariantError } from '../errors/index.ts';
import type { ErrorContext } from '../errors/index.ts';

/** Throws `InvariantError` unless the condition holds. */
export function invariant(condition: boolean, message: string, context: ErrorContext = {}): asserts condition {
  if (!condition) throw new InvariantError(message, context);
}

/** The value, or an `InvariantError` when it is missing. Use instead of a default that hides missing data. */
export function must<T>(value: T | null | undefined, message: string, context: ErrorContext = {}): T {
  if (value === null || value === undefined) throw new InvariantError(message, context);
  return value;
}

/** For the default branch of an exhaustive switch: an unknown enum value inside the core is a bug. */
export function unreachable(value: never, what: string): never {
  throw new InvariantError(`unexpected ${what}`, { value });
}

/** Throws `InvariantError` unless the number is finite and inside the range. Returns it for chaining. */
export function inRange(value: number, min: number, max: number, what: string, context: ErrorContext = {}): number {
  if (!Number.isFinite(value) || value < min || value > max) {
    throw new InvariantError(`${what} is outside ${String(min)} to ${String(max)}`, { ...context, value: String(value) });
  }
  return value;
}
