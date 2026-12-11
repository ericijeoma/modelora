// `pnpm secrets:selftest` (S2.19): proves the secret scan bites. The untouched tree must pass; with
// a fake key planted in a temporary file the scan must fail.
import { spawnSync } from 'node:child_process';
import { rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { ROOT, report } from './lib/selftest.ts';

const PLANTED_FILE = join(ROOT, 'secret-scan-selftest.tmp.txt');

/**
 * A made-up string in the shape of a GitHub token. It is assembled here from pieces so that this
 * source file does not itself contain a key-shaped string.
 */
function fakeKey(): string {
  const body = Array.from({ length: 36 }, (_, index) => 'k7Qm2Xv9Lb4Tz8Rw3Np6Hs1Yd5Gc0Fj'.charAt((index * 7) % 30)).join('');
  return ['gh', 'p_'].join('') + body;
}

function scan(): number {
  const result = spawnSync(process.execPath, [join(ROOT, 'scripts/secret-scan.ts')], { cwd: ROOT, encoding: 'utf8' });
  if (result.error !== undefined) throw result.error;
  return result.status ?? 1;
}

const clean = scan();
let planted: number;
writeFileSync(PLANTED_FILE, `# planted by secrets:selftest, removed straight away\ngithub_token = "${fakeKey()}"\n`);
try {
  planted = scan();
} finally {
  rmSync(PLANTED_FILE, { force: true });
}

process.exit(
  report('secrets:selftest', [
    { name: 'the untouched tree passes the scan', caught: clean === 0, detail: `exit ${String(clean)}` },
    { name: 'a planted fake key fails the scan', caught: planted !== 0, detail: `exit ${String(planted)}` },
  ]),
);
