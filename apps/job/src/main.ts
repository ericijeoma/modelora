/**
 * One run of the job, from its words to its exit code (MODELORA.md 12.1, 12.3): the command is
 * parsed and run, and whatever it throws is logged with its full context, said in one line, and
 * becomes exit code 1. `index.ts` calls this for the command line; the Stage 8 rehearsal calls it
 * too, on a copy of the configuration, so that a drill runs the job exactly as the command line
 * does.
 */
import { join } from 'node:path';

import { ConfigError, EXIT_BUG, redact } from '@modelora/utilities';

import { parseCommand } from './cli.ts';
import { runCommand, type JobWorld } from './commands.ts';
import { failureSummary, writeSummary } from './summary.ts';

export type JobOutput = {
  /** Writes text for the person at the terminal, on the error stream. */
  error: (text: string) => void;
  /** Values never to be shown: they are scrubbed from every message. */
  scrub: readonly string[];
};

/** The name a run is known by in its messages: the command, when it looks like one. */
export function commandName(argv: readonly string[]): string {
  return /^[a-z-]{1,20}$/.test(argv[0] ?? '') ? (argv[0] ?? 'job') : 'job';
}

export async function runJob(argv: readonly string[], world: JobWorld, output: JobOutput): Promise<number> {
  const name = commandName(argv);
  return Promise.resolve()
    .then(() => runCommand(parseCommand([...argv]), world))
    .then(
      (exitCode) => exitCode,
      (error: unknown) => {
        const message = String(redact(error instanceof Error ? error.message : String(error), output.scrub));
        const problems = error instanceof ConfigError ? error.problems.map((problem) => String(redact(problem, output.scrub))) : [];
        world.logger.fatal('job.failed', { command: name, error });
        const listed = problems.map((problem) => `  ${problem}\n`).join('');
        output.error(`pnpm job ${name}: ${message}\n${listed}`);
        if (name === 'tick' || name === 'daily') writeSummary(failureSummary({ runId: world.runId, command: name, error: message }), { stepSummaryPath: world.environment.GITHUB_STEP_SUMMARY, fallbackPath: join(world.root, '.data', 'last-run.md') });
        return EXIT_BUG;
      },
    );
}
