// Every rifle shot shows with the fist drawn (the user's "the trace of player's shot should also be shown every time
// the player shoots", and origin R24, at the user's request: a fist): the dry run with a manual swap to the fist 1, 2
// or 3 ticks after each of its rifle shots (tests/typeset/fist-swaps.ts), so the fist is drawn, lowered and rising
// after the gun's shot, through the rest of the shot's trace. A trace fired before the swap runs from the fist's
// muzzle cell (typeset/weapon.ts muzzleRow, typeset/shots.ts), the one cell of the art a rifle trace may cover, so
// tests/determinism/onscreen.ts's checks hold on every frame: each rifle trace at its muzzle cell in each typeset of
// ages 0-3, a cell of each shot shown, each impact at its end point, the muzzle cell the art's or the trace's, the
// aim mark kept. At the 17 layout presets, the DPR-1 monitors (3840x2160, 3440x1440, 5120x1440, 7680x4320,
// 15360x8640, 12000x3000 and 11520x2160) and the 1366x216 stage (113x9), at 60 Hz and at 30 Hz at both phases. The
// trace typesets with the fist in hand are counted: exactly those from each swap (or the dry run's own) on. Its
// control, a trace drawn from the bottom edge for the fist, fails: tests/typeset/shots-fist-control.test.ts.
//
// The launcher's streaks, which that bar does not judge, are checked too, with one exception found here: on the
// three short monitor grids (114x24, 106x15 and 100x12) the dry run's first shell, flying at the near lit-room
// spitter, shows its head but no streak cell on a few frames of its flight, the spitter's body over the streak's
// cells (bodies win their cells over the overlay, R5, as they may over a rifle trace). The swaps change nothing
// there: the dry run's own replay shows the same frames.

import { describe, expect, it } from 'vitest';
import { LAYOUT_PRESET_IDS } from '../../src/core/layout/presets.ts';
import { TRACE_TICKS } from '../../src/core/render/shot-record.ts';
import type { RunOptions } from '../../src/core/replay/run.ts';
import { CADENCES, onScreen, SHORT_GRID_ROWS } from '../determinism/onscreen.ts';
import { REPLAY_TIMEOUT_MS } from '../determinism/shared.ts';
import { fistSwaps } from './fist-swaps.ts';

/** The DPR-1 monitors (a layout that is not a preset is taken at DPR 1). */
const MONITORS: readonly (readonly [number, number])[] = [
  [3840, 2160],
  [3440, 1440],
  [5120, 1440],
  [7680, 4320],
  [15360, 8640],
  [12000, 3000],
  [11520, 2160],
];
const LAYOUTS: readonly (readonly [string, RunOptions['layout']])[] = [
  ...LAYOUT_PRESET_IDS.map((id) => [id, id] as const),
  ...MONITORS.map(([devW, devH]) => [`${devW}x${devH}`, { devW, devH }] as const),
  ['the 1366x216 stage (113x9)', { devW: 1366, devH: 216 }],
];
/** Where the first shell shows its head but no streak cell on some flight frames (the header's exception). */
const HEAD_ONLY: ReadonlySet<string> = new Set(['3440x1440', '5120x1440', '12000x3000']);
const SWAPS = fistSwaps();

describe('the stream', () => {
  it('the dry run’s 20 rifle shots: 18 swapped to the fist 1, 2 or 3 ticks after (6 of each), the 5th by the dry run’s own 3 two ticks after, the 3rd kept (the dry run presses 2 next)', () => {
    expect(SWAPS.shots).toHaveLength(20);
    const from = SWAPS.shots.map((s) => s.fistFrom);
    expect(from.filter((k) => k === null)).toHaveLength(1);
    expect(from[2]).toBe(null);
    expect(from[4]).toBe(2);
    for (const k of [1, 2, 3]) expect(from.filter((x) => x === k).length, `k ${k}`).toBe(k === 2 ? 7 : 6);
  });
});

describe.each(LAYOUTS)('at %s: every rifle shot shows with the fist drawn', (name, layout) => {
  it.each(CADENCES)('$label: each trace at its muzzle cell in each typeset of ages 0-3 (2 at 30 Hz), the fist in hand from its swap on, every on-screen check held', ({ every, phase }) => {
    const r = onScreen('dry-run', every, phase, layout, SWAPS.stream);
    // The exception: the first shell's frames that show its head and no streak cell, on the short monitor grids only.
    const headOnly = r.failures.filter((f) => /^dry-run at (\d+): shell 0 shows no streak cell \(its head shows\)$/.test(f));
    expect(r.failures.filter((f) => !headOnly.includes(f))).toEqual([]);
    if (!HEAD_ONLY.has(name)) expect(headOnly).toEqual([]);
    // The first shell flies from tick 20 to its kill on 39; the second is fired on 60.
    for (const f of headOnly) expect(Number(/at (\d+):/.exec(f)![1]), f).toBeLessThan(60);
    expect([r.rifle, r.launcher]).toEqual([20, 9]);
    expect(r.ageTypesets.size).toBe(r.rifle);
    for (const [tick, n] of r.ageTypesets) {
      expect(n, `the shot of ${tick}`).toBe(every === 1 ? TRACE_TICKS : TRACE_TICKS / 2);
      expect(r.traced.get(tick), `the shot of ${tick}`).toBe(n);
    }
    // The trace typesets drawn with the fist in hand: those at or after each shot's swap.
    const typeset = (t: number): boolean => every === 1 || t % 2 === phase;
    let fist = 0;
    for (const { tick, fistFrom } of SWAPS.shots) for (let age = fistFrom ?? TRACE_TICKS; age < TRACE_TICKS; age++) if (typeset(tick + age)) fist++;
    expect(fist).toBeGreaterThan(every === 1 ? 30 : 15);
    expect(r.withFist).toBe(fist);
    expect(r.impactCells).toBeGreaterThan(r.rifle);
    if (r.rows > SHORT_GRID_ROWS && !HEAD_ONLY.has(name)) expect(r.headOnly, 'a streak cell on every flight frame').toBe(0);
  }, REPLAY_TIMEOUT_MS);
});

describe('the exception, without the swaps', () => {
  it.each([...HEAD_ONLY])('at %s the dry run’s own replay shows the first shell’s head without a streak cell on the same frames', (name) => {
    const [devW, devH] = name.split('x').map(Number) as [number, number];
    for (const { every, phase } of CADENCES) {
      const own = onScreen('dry-run', every, phase, { devW, devH });
      const swapped = onScreen('dry-run', every, phase, { devW, devH }, SWAPS.stream);
      expect(own.failures, `${every} ${phase}`).toEqual(swapped.failures);
    }
    expect(onScreen('dry-run', 1, 0, { devW, devH }).failures.length).toBeGreaterThan(0);
  }, 3 * REPLAY_TIMEOUT_MS);
});
