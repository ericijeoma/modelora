// `pnpm arch:selftest` (S2.3): plants one violation for each of the 10 architecture rules in a
// temporary copy and requires dependency-cruiser to fail each time, naming that rule.
import { plant, report, runTool, withTemporaryCopy } from './lib/selftest.ts';
import type { Verdict } from './lib/selftest.ts';

const EMPTY = 'export {};\n';

/** Rule name to the files that break it. Imports are relative so they stay inside the copy. */
const PLANTS: Record<string, Record<string, string>> = {
  'R1-calls-go-downward': {
    'packages/contracts/src/planted.ts': "import '../../utilities/src/errors/index.ts';\n",
  },
  'R2-managers-are-independent': {
    'packages/managers/src/news/planted.ts': "import '../town/planted-target.ts';\n",
    'packages/managers/src/town/planted-target.ts': EMPTY,
  },
  'R3-engines-are-independent': {
    'packages/engines/src/interpreting/planted.ts': "import '../narrating/planted-target.ts';\n",
    'packages/engines/src/narrating/planted-target.ts': EMPTY,
  },
  'R4-simulating-is-pure': {
    'packages/engines/src/simulating/planted.ts': "import 'node:fs';\n",
  },
  'R5-engines-use-access-interfaces-only': {
    'packages/engines/src/narrating/planted.ts': "import '../../../resource-access/src/planted-target.ts';\n",
    'packages/resource-access/src/planted-target.ts': EMPTY,
  },
  'R6-resource-access-are-independent': {
    'packages/resource-access/src/feeds/planted.ts': "import '../model/planted-target.ts';\n",
    'packages/resource-access/src/model/planted-target.ts': EMPTY,
  },
  'R7-only-composition-constructs': {
    'apps/job/src/planted.ts': "import '../../../packages/resource-access/src/planted-target.ts';\n",
    'packages/resource-access/src/planted-target.ts': EMPTY,
  },
  'R8-viewer-reads-published-only': {
    'apps/viewer/src/planted.ts': "import '../../../packages/managers/src/planted-target.ts';\n",
    'packages/managers/src/planted-target.ts': EMPTY,
  },
  'R11-no-circular-dependencies': {
    'packages/utilities/src/planted-a.ts': "import './planted-b.ts';\n",
    'packages/utilities/src/planted-b.ts': "import './planted-a.ts';\n",
  },
  'R12-testkit-in-tests-only': {
    'packages/managers/src/planted.ts': "import '../../testkit/src/planted-target.ts';\n",
    'packages/testkit/src/planted-target.ts': EMPTY,
  },
};

/**
 * Runs the architecture check in the copy exactly as `pnpm arch` runs it, and returns its exit code
 * and the rules it reported. The default reporter prints one `error <rule>: <from> → <to>` line per
 * violation and exits with the number of errors.
 */
function cruise(copy: string): { status: number | null; rules: string[] } {
  const result = runTool(copy, { package: 'dependency-cruiser', command: 'depcruise' }, [
    'packages',
    'apps',
    'api',
    '--config',
    '.dependency-cruiser.cjs',
  ]);
  return { status: result.status, rules: [...new Set(reportedRules(`${result.stdout}${result.stderr}`))] };
}

/**
 * The rules of the reporter's `error <rule>: <from> → <to>` lines, in order: a line that, after the
 * white space it starts with, begins `error <rule>:`. Read line by line, so no pattern runs across lines.
 */
function reportedRules(output: string): string[] {
  return output.split(/[\n\r\u2028\u2029]/).flatMap((line) => /^error ([A-Za-z0-9-]+):/.exec(line.trimStart())?.[1] ?? []);
}

const exitCode = withTemporaryCopy('arch', (copy) => {
  const baseline = cruise(copy);
  if (baseline.status !== 0 || baseline.rules.length > 0) {
    process.stderr.write(`arch:selftest cannot start: the untouched copy already fails (${baseline.rules.join(', ')})\n`);
    return 1;
  }
  const verdicts: Verdict[] = [];
  for (const [rule, files] of Object.entries(PLANTS)) {
    const remove = plant(copy, files);
    try {
      const result = cruise(copy);
      verdicts.push({
        name: rule,
        caught: result.status !== 0 && result.rules.includes(rule),
        detail: `exit ${String(result.status)}, reported: ${result.rules.join(', ') || 'nothing'}`,
      });
    } finally {
      remove();
    }
  }
  return report('arch:selftest', verdicts);
});
process.exit(exitCode);
