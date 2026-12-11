/**
 * The job: the command-line client of the Town System (MODELORA.md 14.1).
 *
 * This file is the one place where an error becomes an exit code (12.1, 12.3): whatever a command
 * throws is logged with its full context, said in one line to the person at the terminal, and
 * ends the process with code 1.
 */
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { ConfigError, EXIT_BUG, Secrets, createLogger, installCrashHandlers, loadEnvironment, redact, systemClock } from '@modelora/utilities';

import { parseCommand } from './cli.ts';
import { runCommand } from './commands.ts';
import { runIdOf } from './run.ts';
import { failureSummary, writeSummary } from './summary.ts';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const argv = process.argv.slice(2);
const startedAt = systemClock.now();
const name = /^[a-z-]{1,20}$/.test(argv[0] ?? '') ? (argv[0] ?? 'job') : 'job';
const runId = runIdOf(startedAt, name);

// Secrets come from the environment, completed from `.env` in the folder the job is started in.
const environment = loadEnvironment(process.cwd());
const secrets = new Secrets(environment);
const scrub = secrets.valuesToScrub();
const logger = createLogger({ runId, component: 'job', scrub });
installCrashHandlers(logger);

const world = {
  root: ROOT,
  environment,
  secrets,
  clock: systemClock,
  startedAt,
  runId,
  logger,
  print: (line: string): void => {
    process.stdout.write(`${line}\n`);
  },
};

process.exitCode = await Promise.resolve()
  .then(() => runCommand(parseCommand(argv), world))
  .then(
    (exitCode) => exitCode,
    (error: unknown) => {
      const message = String(redact(error instanceof Error ? error.message : String(error), scrub));
      const problems = error instanceof ConfigError ? error.problems.map((problem) => String(redact(problem, scrub))) : [];
      logger.fatal('job.failed', { command: name, error });
      process.stderr.write(`pnpm job ${name}: ${message}\n${problems.map((problem) => `  ${problem}\n`).join('')}`);
      if (name === 'tick' || name === 'daily') writeSummary(failureSummary({ runId, command: name, error: message }), { stepSummaryPath: environment.GITHUB_STEP_SUMMARY, fallbackPath: join(ROOT, '.data', 'last-run.md') });
      return EXIT_BUG;
    },
  );
