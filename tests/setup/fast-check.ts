// Every property runs at least 200 times (MODELORA.md 11.3). fast-check prints the seed and the
// counterexample of a failing property, so a failure can be replayed exactly.
//
// `PROPERTY_RUNS=5000 pnpm test:property` runs each property more often, to hunt for a rare
// counterexample. A number below 200 is ignored: the minimum is not negotiable.
// `PROPERTY_SEED=<seed> pnpm test:property` draws the same cases as the run that printed that seed.
import fc from 'fast-check';

export const MINIMUM_RUNS = 200;

const asked = Number(process.env.PROPERTY_RUNS ?? MINIMUM_RUNS);
const seed = Number(process.env.PROPERTY_SEED ?? Number.NaN);

fc.configureGlobal({
  numRuns: Number.isSafeInteger(asked) && asked > MINIMUM_RUNS ? asked : MINIMUM_RUNS,
  ...(Number.isSafeInteger(seed) ? { seed } : {}),
});
