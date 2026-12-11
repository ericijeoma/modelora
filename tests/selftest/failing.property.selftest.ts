// A property that is false on purpose. It is run only by `pnpm test:selftest` (S2.5), which requires
// the run to fail and to print the seed and the counterexample. It is not part of `pnpm test`.
import fc from 'fast-check';
import { expect, it } from 'vitest';

it('every integer is below one thousand (deliberately false)', () => {
  fc.assert(
    fc.property(fc.integer({ min: 0, max: 1_000_000 }), (value) => {
      expect(value).toBeLessThan(1000);
    }),
  );
});
