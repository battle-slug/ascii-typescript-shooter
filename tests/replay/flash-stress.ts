// The flash-safety stress replay (task 1.8): tests/replays/stress-arena.replay.txt
// on levels/stress-arena.txt, checked at every layout preset in one render mode.
// The checker judges every cell (the scene, the overlay over it and the map in
// the lower-right corner over both, composited as the sink draws them) against
// each layout's own threshold, at gain 1 and at the headroom gain (revised in
// Stage 1 execution: task 1.8 judged surfaces only, against N_THR_MIN).

import { describe, expect, it } from 'vitest';
import { LAYOUT_PRESETS } from '../../src/core/layout/presets.ts';
import { runFlashCheck, type FlashMode } from '../../src/core/replay/flash-check.ts';
import { level, replay } from '../determinism/shared.ts';

export const STRESS = replay('stress-arena');
export const STRESS_LEVEL = level('stress-arena');
export const LAYOUTS: readonly string[] = Object.keys(LAYOUT_PRESETS);
export const STRESS_TIMEOUT_MS = 60_000;

/** A portrait, a phone landscape and a desktop preset (`npm run flash` checks every preset in every mode). */
export const SAMPLE_LAYOUTS: readonly string[] = ['iphonese2-portrait', 'iphone11-landscape', 'desktop-2560'];

/** The governed stress replay passes (no FAIL, at gain 1 and at the headroom gain) at each of `layouts` in `mode`. */
export function governedStressPasses(mode: FlashMode, layouts: readonly string[]): void {
  describe(`the stress replay, governor on, ${mode}`, () => {
    it.each(layouts)('%s: no FAIL at gain 1 or at the headroom gain', (layout) => {
      const r = runFlashCheck(STRESS, STRESS_LEVEL, { layout, mode });
      expect(r.real.frames).toBe(STRESS.ticks + 1);
      expect(r.real.verdict, JSON.stringify(r.real)).not.toBe('FAIL');
      expect(r.headroom.verdict, JSON.stringify(r.headroom)).not.toBe('FAIL');
    }, STRESS_TIMEOUT_MS);
  });
}
