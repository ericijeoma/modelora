// Run by `pnpm install` (the `prepare` script): points git at the hooks kept in `.githooks`, so the
// secret scan runs before every commit. Does nothing outside a git work tree (for example on Vercel).
import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';

const ROOT = resolve(import.meta.dirname, '..');
const inside = spawnSync('git', ['rev-parse', '--is-inside-work-tree'], { cwd: ROOT, encoding: 'utf8' });
if (inside.status === 0 && inside.stdout.trim() === 'true') {
  const result = spawnSync('git', ['config', 'core.hooksPath', '.githooks'], { cwd: ROOT, stdio: 'inherit' });
  process.exit(result.status ?? 1);
}
