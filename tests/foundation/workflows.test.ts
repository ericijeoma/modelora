// S2.21 and MODELORA.md 14.2: the CI workflow exists, runs the gate of the highest finished stage,
// pins its actions to commit hashes, and asks for the least permission.
import { readRepoText, repoFileExists } from '@modelora/testkit';
import { describe, expect, it } from 'vitest';

describe('.github/workflows/ci.yml (S2.21)', () => {
  it('exists', () => {
    expect(repoFileExists('.github/workflows/ci.yml')).toBe(true);
  });

  it('runs a gate that is not behind the highest gate recorded as passed', () => {
    const gates = [...readRepoText('.github/workflows/ci.yml').matchAll(/pnpm gate:(\d+)/g)].map((match) => Number(match[1]));
    expect(gates).toHaveLength(1);
    const passed = [...readRepoText('docs/PROGRESS.md').matchAll(/^\*\*Gate (\d+):\*\* passed/gm)].map((match) => Number(match[1]));
    expect(passed.length).toBeGreaterThan(0);
    expect(gates[0]).toBeGreaterThanOrEqual(Math.max(...passed));
  });

  it('runs on push and pull request with read-only permissions', () => {
    const workflow = readRepoText('.github/workflows/ci.yml');
    expect(workflow).toMatch(/^on:\n {2}push:\n {2}pull_request:$/m);
    expect(workflow).toMatch(/^permissions:\n {2}contents: read$/m);
    expect(workflow).not.toContain('secrets.');
  });

  it('pins every action to a full commit hash', () => {
    const uses = [...readRepoText('.github/workflows/ci.yml').matchAll(/uses:\s*(\S+)/g)].map((match) => match[1] ?? '');
    expect(uses.length).toBeGreaterThan(0);
    for (const action of uses) expect(action).toMatch(/^[\w.-]+\/[\w.-]+@[0-9a-f]{40}$/);
  });
});

// S6.9 and MODELORA.md 14.2: the four workflow files, as the table of 14.2 describes them, and the
// check of the live site after each deployment (PRODUCTION_READINESS O-02).
const WORKFLOWS = ['ci.yml', 'tick.yml', 'daily.yml', 'nightly.yml', 'post-deploy.yml'] as const;
const workflow = (name: string): string => readRepoText(`.github/workflows/${name}`);

/** The top-level block of a key, for example everything under `permissions:`. */
function block(text: string, key: string): string {
  const match = new RegExp(`^${key}:\\n((?: {2}.*\\n|\\n)+)`, 'm').exec(text);
  return match?.[1] ?? '';
}

describe('the workflows (S6.9)', () => {
  it.each(WORKFLOWS)('%s exists', (name) => {
    expect(repoFileExists(`.github/workflows/${name}`)).toBe(true);
  });

  it.each(WORKFLOWS)('%s pins every action to a 40-character commit hash', (name) => {
    const uses = [...workflow(name).matchAll(/^[ \t]*(?:- )?uses:[ \t]*(\S+)/gm)].map((match) => match[1] ?? '');
    expect(uses.length).toBeGreaterThan(0);
    for (const action of uses) expect(action).toMatch(/^[\w.-]+\/[\w.-]+@[0-9a-f]{40}$/);
  });

  it.each(WORKFLOWS)('%s declares its permissions, and never all of them', (name) => {
    const permissions = block(workflow(name), 'permissions');
    expect(permissions).toMatch(/^ {2}contents: (read|write)$/m);
    expect(workflow(name)).not.toMatch(/permissions:\s*write-all/);
  });

  it.each(WORKFLOWS)('%s never runs on a pull request with secrets', (name) => {
    const text = workflow(name);
    expect(text).not.toContain('pull_request_target');
    if (text.includes('secrets.')) expect(block(text, 'on')).not.toContain('pull_request');
  });

  it('only the daily run may write to the repository, and only it may re-enable workflows', () => {
    expect(block(workflow('ci.yml'), 'permissions')).toBe('  contents: read\n\n');
    expect(block(workflow('tick.yml'), 'permissions')).toBe('  contents: read\n\n');
    expect(block(workflow('daily.yml'), 'permissions')).toBe('  contents: write\n  actions: write\n\n');
    expect(block(workflow('nightly.yml'), 'permissions')).toBe('  contents: read\n  issues: write\n\n');
    expect(block(workflow('post-deploy.yml'), 'permissions')).toBe('  contents: read\n\n');
  });
});

describe('tick.yml (14.2)', () => {
  const text = workflow('tick.yml');

  it('runs at minute 7 of every hour, and by hand, where an alert drill can be asked for', () => {
    expect(block(text, 'on')).toMatch(/^ {2}schedule:\n {4}- cron: '7 \* \* \* \*'\n {2}workflow_dispatch:\n {4}inputs:\n {6}drill:\n/);
    expect(block(text, 'on')).toContain('        type: boolean\n        default: false\n');
  });

  it('fails a drill in its first step, before it checks anything out or reads a secret (S10.8, HG-6)', () => {
    const steps = text.split('      - name: ');
    const [, first = ''] = steps;
    expect(first).toMatch(/^Alert drill\n\s+if: inputs\.drill\n\s+run: \|\n[\s\S]*exit 1\n/);
    expect(first).not.toContain('secrets.');
    // The steps after it keep the default condition, so a failed drill skips them all.
    expect(steps.slice(2).every((step) => !/if: (always|failure)\(\)/.test(step))).toBe(true);
  });

  it('runs one tick at a time and never cancels a run in progress', () => {
    expect(block(text, 'concurrency')).toBe('  group: tick\n  cancel-in-progress: false\n\n');
  });

  it('stops after 20 minutes', () => {
    expect(text).toMatch(/^ {4}timeout-minutes: 20$/m);
  });

  it('runs `pnpm job tick`, or `pnpm job tick --paused` when MODELORA_PAUSED is true', () => {
    expect(text).toMatch(/if: vars\.MODELORA_PAUSED != 'true'\n\s+run: pnpm job tick\n/);
    expect(text).toMatch(/if: vars\.MODELORA_PAUSED == 'true'\n\s+run: pnpm job tick --paused\n/);
  });

  it('gives the tick the write token, and the paused tick no model key', () => {
    const [, live = '', paused = ''] = text.split(/run: pnpm job tick/);
    expect(live).toContain('TURSO_AUTH_TOKEN: ${{ secrets.TURSO_AUTH_TOKEN }}');
    expect(live.split('- name:')[0]).toContain('LLM_API_KEY: ${{ secrets.LLM_API_KEY }}');
    expect(paused).not.toContain('LLM_API_KEY');
  });
});

describe('daily.yml (14.2)', () => {
  const text = workflow('daily.yml');

  it('runs at 03:23 UTC, and by hand', () => {
    expect(block(text, 'on')).toBe("  schedule:\n    - cron: '23 3 * * *'\n  workflow_dispatch:\n\n");
  });

  it('runs `pnpm job daily` with the read-only token and commits the export to the backups branch', () => {
    expect(text).toMatch(/run: pnpm job daily --backups "\$RUNNER_TEMP\/backups\/log"\n/);
    expect(text).toContain('TURSO_AUTH_TOKEN: ${{ secrets.TURSO_READONLY_TOKEN }}');
    expect(text).not.toContain('secrets.TURSO_AUTH_TOKEN');
    expect(text).toContain('git push origin HEAD:refs/heads/backups');
  });

  it('re-enables every scheduled workflow through the GitHub API', () => {
    expect(text).toContain('for workflow in tick.yml daily.yml nightly.yml; do');
    expect(text).toContain('gh api --method PUT "repos/$GITHUB_REPOSITORY/actions/workflows/$workflow/enable"');
  });
});

describe('nightly.yml (14.2)', () => {
  const text = workflow('nightly.yml');

  it('runs at 02:41 UTC, and by hand', () => {
    expect(block(text, 'on')).toBe("  schedule:\n    - cron: '41 2 * * *'\n  workflow_dispatch:\n\n");
  });

  it('runs the scenario, the soak, the replay of production and the full mutation run', () => {
    expect(text).toContain('pnpm job scenario thirty-days');
    expect(text).toContain('pnpm job soak --days 365 --seed 1');
    expect(text).toContain('pnpm job replay --verify');
    expect(text).toContain('pnpm mutate --scope "$scope" --full');
  });

  it('reads production with the read-only token only', () => {
    expect(text).toContain('TURSO_AUTH_TOKEN: ${{ secrets.TURSO_READONLY_TOKEN }}');
    expect(text).not.toContain('secrets.TURSO_AUTH_TOKEN');
    expect(text).not.toContain('secrets.LLM_API_KEY');
  });

  it('opens an issue with the failing output when a part fails', () => {
    expect(text).toMatch(/if: \$\{\{ failure\(\) \}\}/);
    expect(text).toContain('gh issue create');
  });
});

describe('post-deploy.yml (O-02)', () => {
  const text = workflow('post-deploy.yml');

  it('runs when CI has passed on main (Vercel has deployed by then), and by hand, never on a pull request', () => {
    expect(block(text, 'on')).toBe('  workflow_run:\n    workflows: [CI]\n    types: [completed]\n    branches: [main]\n  workflow_dispatch:\n\n');
    expect(text).toContain("github.event_name == 'workflow_dispatch' || github.event.workflow_run.conclusion == 'success'");
    expect(text).not.toContain('pull_request');
  });

  it('checks the live site from outside, with no secret: smoke, then headers and caching', () => {
    expect(text).not.toContain('secrets.');
    expect(text).toMatch(/run: pnpm check:live smoke "\$SITE"/);
    expect(text).toMatch(/run: pnpm check:live headers "\$SITE"/);
    expect(text).not.toMatch(/continue-on-error|\|\| true/);
  });
});
