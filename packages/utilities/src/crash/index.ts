/**
 * Process-level crash handlers (MODELORA.md 12.1): an unhandled rejection or an uncaught exception
 * is a bug, so it is logged with full context and the process exits with code 1.
 */
import type { Logger } from '../logging/index.ts';

export const EXIT_BUG = 1;

/** Installs both handlers on the given process. Call once, first thing, in every entry point. */
export function installCrashHandlers(logger: Logger, target: Pick<NodeJS.Process, 'on' | 'exit'> = process): void {
  target.on('uncaughtException', (error: unknown) => {
    logger.fatal('process.uncaught_exception', { error });
    target.exit(EXIT_BUG);
  });
  target.on('unhandledRejection', (reason: unknown) => {
    logger.fatal('process.unhandled_rejection', { error: reason });
    target.exit(EXIT_BUG);
  });
}
