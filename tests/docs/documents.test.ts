// S8.9: the documentation is complete. Each document exists; RUNBOOK.md covers every command of
// Section 14.1; WHERE_TO_FIX.md holds every row of Section 17.
import { existsSync } from 'node:fs';

import { readRepoText, repoPath } from '@modelora/testkit';
import { describe, expect, it } from 'vitest';

import { COMMANDS } from '../../apps/job/src/cli.ts';

const DOCUMENTS = ['ARCHITECTURE.md', 'RUNBOOK.md', 'WHERE_TO_FIX.md', 'CREDITS.md', 'VERSIONS.md', 'DECISIONS.md'];

/** The symptoms of a two-column table: the first cell of each row under its header. */
function symptoms(markdown: string, header: string): string[] {
  const start = markdown.indexOf(header);
  if (start === -1) return [];
  const rows: string[] = [];
  for (const line of markdown.slice(start).split(/\r?\n/).slice(2)) {
    if (!line.startsWith('|')) break;
    rows.push((line.split('|')[1] ?? '').trim());
  }
  return rows;
}

describe('the documentation (S8.9)', () => {
  it('has every document of Stage 8', () => {
    for (const name of DOCUMENTS) expect(existsSync(repoPath(`docs/${name}`)), name).toBe(true);
  });

  it('has a runbook that covers every command of the job (14.1)', () => {
    const runbook = readRepoText('docs/RUNBOOK.md');
    expect(COMMANDS).toHaveLength(13);
    // Each command has a heading of its own, or shares one with its pair (pause and resume).
    for (const command of COMMANDS) expect(runbook, command).toMatch(new RegExp(`^### .*\`pnpm job ${command}\\b`, 'm'));
    // The one rule, first of all: a command without --database goes to production.
    expect(runbook).toMatch(/--database local/);
    expect(runbook).toMatch(/goes to production/);
  });

  it('has a where-to-fix table that covers the symptoms of Section 17', () => {
    const table = symptoms(readRepoText('docs/WHERE_TO_FIX.md'), '| Symptom | Look here first |');
    expect(table.length).toBeGreaterThanOrEqual(25);
    expect(new Set(table).size).toBe(table.length);
  });

  // MODELORA.md is kept out of the repository (docs/DECISIONS.md P-001): on the owner's machine
  // the table is compared row by row with Section 17 itself.
  it.skipIf(!existsSync(repoPath('MODELORA.md')))('holds every row of Section 17, word for word', () => {
    const spec = readRepoText('MODELORA.md');
    const start = spec.indexOf('## 17. Where to fix things');
    // The section runs to the rule that closes it.
    const section = spec.slice(start, spec.indexOf('\n---', start));
    const doc = readRepoText('docs/WHERE_TO_FIX.md');
    const sectionRows = section.split(/\r?\n/).filter((line) => line.startsWith('| ') && !line.startsWith('| Symptom'));
    expect(sectionRows).toHaveLength(25);
    for (const row of sectionRows) expect(doc, row).toContain(row);
  });
});
