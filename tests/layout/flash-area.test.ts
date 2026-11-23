// The governor's "large" threshold over every layout the solver can produce
// (layout/flash-area.ts governorNThr). N_THR_MIN is N_thr at the largest
// preset CSS cell, but the solver's scale has no upper bound: a 4K monitor at
// DPR 1 has 36 × 72 px cells and an N_thr of 9. The governor classifies
// against the smaller of N_THR_MIN and the live layout's own N_thr, so it is
// never laxer than the layout it draws.

import { describe, expect, it } from 'vitest';
import { flashArea, governorNThr, N_THR_MIN } from '../../src/core/layout/flash-area.ts';
import { solveLayout } from '../../src/core/layout/solve.ts';

describe('governorNThr', () => {
  it('a 4K, an ultrawide and a 5K-wide monitor at DPR 1 have their own N_thr under N_THR_MIN, and the governor uses it', () => {
    for (const [devW, devH, nThr] of [
      [3840, 2160, 9],
      [3440, 1440, 13],
      [5120, 1440, 5],
    ] as const) {
      const L = solveLayout({ devW, devH });
      expect(flashArea(L, 1).nThr, `${devW}x${devH}`).toBe(nThr);
      expect(governorNThr(L, 1)).toBe(nThr);
    }
  });

  it('never exceeds the layout\'s own N_thr nor N_THR_MIN, over the solver\'s range at DPR 1 and 2', () => {
    for (let devW = 320; devW <= 7680; devW += 80) {
      for (const devH of [480, 900, 1440, 2160, 4320]) {
        for (const dpr of [1, 2]) {
          const L = solveLayout({ devW, devH });
          const g = governorNThr(L, dpr);
          expect(g).toBeLessThanOrEqual(flashArea(L, dpr).nThr);
          expect(g).toBeLessThanOrEqual(N_THR_MIN);
          expect(g).toBeGreaterThanOrEqual(1);
        }
      }
    }
  });
});
