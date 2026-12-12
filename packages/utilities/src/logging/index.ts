/**
 * Structured logs: one JSON object per line (MODELORA.md 13.1).
 *
 * Every line carries `time`, `level`, `runId`, `component` and `event`, plus `hourId` inside a tick
 * and `durationMs` where relevant. Secrets cannot reach the output two ways over:
 *   1. by key name: a string or object stored under a key containing KEY, TOKEN, SECRET, PASSWORD
 *      or AUTHORIZATION is replaced;
 *   2. by value: any secret value handed to the logger is cut out of every string, wherever it
 *      appears, for example inside an error message or a URL.
 */
import { pino } from 'pino';

import { describeError } from '../errors/index.ts';

export const LOG_LEVELS = ['debug', 'info', 'warn', 'error', 'fatal'] as const;
export type LogLevel = (typeof LOG_LEVELS)[number];

export type LogFields = Readonly<Record<string, unknown>>;

export interface Logger {
  debug(event: string, fields?: LogFields): void;
  info(event: string, fields?: LogFields): void;
  warn(event: string, fields?: LogFields): void;
  /** Pass the thrown value as `error`; it is written with its name, message, context, stack and causes. */
  error(event: string, fields?: LogFields): void;
  fatal(event: string, fields?: LogFields): void;
  /** A logger that adds the given fields to every line, for example `{ component, hourId }`. */
  child(bindings: LogFields): Logger;
}

/** Where lines go. Each call receives exactly one line ending in a newline. */
export interface LogSink {
  write(line: string): void;
}

export const REDACTED = '[redacted]';

function hasToJson(value: object): value is { toJSON: () => unknown } {
  return 'toJSON' in value && typeof value.toJSON === 'function';
}

const SECRET_KEY_PATTERN = /key|token|secret|password|authorization/i;
const MAX_DEPTH = 8;
/** Shorter values would cut ordinary words out of the logs, and are too short to be credentials. */
const MIN_SCRUB_LENGTH = 6;

/** A value that cannot hold a credential, so it is kept even under a secret-looking key. */
function isHarmless(value: unknown): boolean {
  return typeof value === 'number' || typeof value === 'boolean' || value === null || value === undefined;
}

/**
 * A copy of a value that is safe to log. Numbers and booleans are kept even under a secret-looking
 * key, because a count such as `tokens: 1200` is not a credential.
 */
export function redact(value: unknown, scrub: readonly string[] = []): unknown {
  const needles = scrub.filter((needle) => needle.length >= MIN_SCRUB_LENGTH);
  const seen = new WeakSet<object>();

  const scrubText = (text: string): string => {
    let result = text;
    for (const needle of needles) result = result.split(needle).join(REDACTED);
    return result;
  };

  const visit = (item: unknown, depth: number): unknown => (typeof item === 'object' && item !== null ? visitObject(item, depth) : visitPrimitive(item));

  const visitPrimitive = (item: unknown): unknown => {
    if (typeof item === 'string') return scrubText(item);
    if (typeof item === 'bigint') return item.toString();
    if (typeof item === 'function' || typeof item === 'symbol') return `[${typeof item}]`;
    return item;
  };

  const visitObject = (item: object, depth: number): unknown => {
    if (item instanceof Date) return Number.isNaN(item.getTime()) ? 'Invalid Date' : item.toISOString();
    if (item instanceof Error) return visit(describeError(item), depth);
    if (seen.has(item)) return '[circular]';
    if (depth >= MAX_DEPTH) return '[too deep]';
    seen.add(item);
    if (Array.isArray(item)) return item.map((entry) => visit(entry, depth + 1));
    const source = hasToJson(item) ? item.toJSON() : item;
    if (typeof source !== 'object' || source === null) return visit(source, depth + 1);
    return visitEntries(source, depth);
  };

  /** The entries of a plain object, each visited, and replaced where its key looks like a secret's. */
  const visitEntries = (source: object, depth: number): Record<string, unknown> => {
    const copy: Record<string, unknown> = {};
    for (const [key, entry] of Object.entries(source)) {
      copy[key] = SECRET_KEY_PATTERN.test(key) && !isHarmless(entry) ? REDACTED : visit(entry, depth + 1);
    }
    return copy;
  };

  return visit(value, 0);
}

export interface LoggerOptions {
  runId: string;
  component: string;
  level?: LogLevel;
  /** Defaults to standard output, written synchronously so a crashing process loses no line. */
  sink?: LogSink;
  /** Secret values to cut out of every string (`Secrets.valuesToScrub()`). */
  scrub?: readonly string[];
}

/** Keys the logger sets itself. A caller's field of the same name is written under `field_<name>`. */
const RESERVED = new Set(['time', 'level', 'event']);

class PinoLogger implements Logger {
  readonly #pino: pino.Logger;
  readonly #scrub: readonly string[];

  constructor(instance: pino.Logger, scrub: readonly string[]) {
    this.#pino = instance;
    this.#scrub = scrub;
  }

  #fields(fields: LogFields): Record<string, unknown> {
    // Whatever was thrown is written in one shape, so a rejected string reads like an error.
    const described = 'error' in fields ? { ...fields, error: describeError(fields.error) } : fields;
    const safe = redact(described, this.#scrub) as Record<string, unknown>;
    const result: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(safe)) result[RESERVED.has(key) ? `field_${key}` : key] = value;
    return result;
  }

  #write(level: LogLevel, event: string, fields: LogFields): void {
    this.#pino[level](this.#fields(fields), redact(event, this.#scrub) as string);
  }

  debug(event: string, fields: LogFields = {}): void {
    this.#write('debug', event, fields);
  }

  info(event: string, fields: LogFields = {}): void {
    this.#write('info', event, fields);
  }

  warn(event: string, fields: LogFields = {}): void {
    this.#write('warn', event, fields);
  }

  error(event: string, fields: LogFields = {}): void {
    this.#write('error', event, fields);
  }

  fatal(event: string, fields: LogFields = {}): void {
    this.#write('fatal', event, fields);
  }

  child(bindings: LogFields): Logger {
    return new PinoLogger(this.#pino.child(this.#fields(bindings)), this.#scrub);
  }
}

export function createLogger(options: LoggerOptions): Logger {
  const scrub = options.scrub ?? [];
  const instance = pino(
    {
      level: options.level ?? 'info',
      base: null,
      messageKey: 'event',
      timestamp: pino.stdTimeFunctions.isoTime,
      formatters: { level: (label) => ({ level: label }) },
    },
    options.sink ?? pino.destination({ dest: 1, sync: true }),
  );
  return new PinoLogger(instance, scrub).child({ runId: options.runId, component: options.component });
}

/** A logger that keeps its lines in memory, parsed. For tests, and for commands that print a report. */
export function createMemoryLogger(options: Partial<LoggerOptions> = {}): { logger: Logger; lines: () => Record<string, unknown>[]; text: () => string } {
  const written: string[] = [];
  const logger = createLogger({
    runId: options.runId ?? 'test-run',
    component: options.component ?? 'test',
    level: options.level ?? 'debug',
    sink: {
      write: (line) => {
        written.push(line);
      },
    },
    ...(options.scrub === undefined ? {} : { scrub: options.scrub }),
  });
  return {
    logger,
    lines: () => written.map((line) => JSON.parse(line) as Record<string, unknown>),
    text: () => written.join(''),
  };
}
