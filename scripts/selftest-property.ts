// `pnpm test:selftest` (S2.5): runs a deliberately failing property and requires the failure to
// print a seed and a counterexample, so any real failure can be replayed exactly.
import { ROOT, report, runTool } from './lib/selftest.ts';

const result = runTool(ROOT, { package: 'vitest', command: 'vitest' }, ['run', '--config', 'vitest.selftest.config.ts']);
const output = `${result.stdout}${result.stderr}`;
const seed = /seed: (-?\d+)/.exec(output);
const counterexample = /Counterexample: (\[[^\n]*\])/.exec(output);

process.exit(
  report('test:selftest', [
    { name: 'the failing property fails the run', caught: result.status !== 0, detail: `exit ${String(result.status)}` },
    { name: 'the seed is printed', caught: seed !== null, detail: seed === null ? 'no "seed:" in the output' : `seed: ${seed[1] ?? ''}` },
    {
      name: 'the counterexample is printed',
      caught: counterexample !== null,
      detail: counterexample === null ? 'no "Counterexample:" in the output' : `Counterexample: ${counterexample[1] ?? ''}`,
    },
  ]),
);
