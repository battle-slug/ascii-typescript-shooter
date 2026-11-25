// Negative control for tests/typeset/shots-fist.test.ts: with a trace drawn from the bottom edge while the fist is in
// hand, as if no art were drawn, the 1366x216 stage's (113x9) on-screen check of the dry run with its swaps to the
// fist fails. This file swaps typeset/weapon.ts's muzzleRow for that rule (the bottom edge, rows, for weapon 3), so
// the shot pass (typeset/shots.ts) starts each trace there: on the frames after a swap the fist's muzzle cell holds
// its art, not the trace's first cell.

import { describe, expect, it, vi } from 'vitest';
import { muzzleRow } from '../../src/core/typeset/weapon.ts';
import { onScreen } from '../determinism/onscreen.ts';
import { REPLAY_TIMEOUT_MS } from '../determinism/shared.ts';
import { fistSwaps } from './fist-swaps.ts';

vi.mock(import('../../src/core/typeset/weapon.ts'), async (importOriginal) => {
  const m = await importOriginal();
  return { ...m, muzzleRow: (cols, rows, f) => (f !== null && f.weapon === 3 ? rows : m.muzzleRow(cols, rows, f)) };
});

describe('with a trace drawn from the bottom edge for the fist', () => {
  it('the rule: weapon 3’s muzzle row is the bottom edge, the rifle’s its art’s top', () => {
    expect(muzzleRow(113, 9, { weapon: 3, sinceShot: -1, wait: 3, aim: 1 } as never)).toBe(9);
    expect(muzzleRow(113, 9, { weapon: 1, sinceShot: -1, wait: 0, aim: 1 } as never)).toBeLessThan(9);
  });

  it("the 1366x216 stage's check fails: at 60 Hz the dry run's traces after a swap to the fist leave its muzzle cell to the art", () => {
    const r = onScreen('dry-run', 1, 0, { devW: 1366, devH: 216 }, fistSwaps().stream);
    expect([r.cols, r.rows]).toEqual([113, 9]);
    expect(r.failures.some((f) => /: the shot of \d+, age [1-3]: its muzzle cell \(56, \d\) holds role \d+$/.test(f)), r.failures.join('\n')).toBe(true);
    expect(r.withFist).toBe(0);
  }, REPLAY_TIMEOUT_MS);
});
