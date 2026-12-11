/**
 * The job: the command-line client of the Town System (MODELORA.md 14.1).
 *
 * This file starts the process: it reads the environment, makes the logger, and hands the words
 * to `runJob`, which turns whatever a command throws into exit code 1 (12.1, 12.3).
 */
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { Secrets, createLogger, installCrashHandlers, loadEnvironment, systemClock } from '@modelora/utilities';

import { commandName, runJob } from './main.ts';
import { runIdOf } from './run.ts';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const argv = process.argv.slice(2);
const startedAt = systemClock.now();
const runId = runIdOf(startedAt, commandName(argv));

// Secrets come from the environment, completed from `.env` in the folder the job is started in.
const environment = loadEnvironment(process.cwd());
const secrets = new Secrets(environment);
const scrub = secrets.valuesToScrub();
const logger = createLogger({ runId, component: 'job', scrub });
installCrashHandlers(logger);

process.exitCode = await runJob(
  argv,
  {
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
  },
  {
    error: (text) => {
      process.stderr.write(text);
    },
    scrub,
  },
);
