// S2.16: process-level crash handlers. A real child process, because only a real process can crash.
import { spawnSync } from 'node:child_process';

import { repoPath } from '@modelora/testkit';
import { describe, expect, it } from 'vitest';

function run(fixture: string): { status: number | null; lines: Record<string, unknown>[] } {
  const result = spawnSync(process.execPath, [repoPath(`tests/fixtures/crash/${fixture}`)], {
    cwd: repoPath('.'),
    encoding: 'utf8',
    timeout: 20_000,
  });
  const lines = result.stdout
    .split('\n')
    .filter((line) => line.startsWith('{'))
    .map((line) => JSON.parse(line) as Record<string, unknown>);
  return { status: result.status, lines };
}

describe('crash handlers in a real process (S2.16)', () => {
  it('an unhandled rejection is logged and exits with code 1', () => {
    const { status, lines } = run('unhandled-rejection.ts');
    expect(status).toBe(1);
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatchObject({
      level: 'fatal',
      event: 'process.unhandled_rejection',
      runId: 'crash-fixture',
      error: { name: 'Error', message: 'nobody is listening' },
    });
  });

  it('an uncaught exception is logged and exits with code 1', () => {
    const { status, lines } = run('uncaught-exception.ts');
    expect(status).toBe(1);
    expect(lines[0]).toMatchObject({
      level: 'fatal',
      event: 'process.uncaught_exception',
      error: { name: 'Error', message: 'thrown from a timer' },
    });
  });
});
