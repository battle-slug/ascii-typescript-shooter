// Layout solver (plan: "Layout solver", task 0.7). The expected-grids table is
// the first test.each; then the s = 1 fallback, maxCols clamping and the
// asymmetric row hysteresis.

import { describe, expect, it } from 'vitest';
import { createRowHysteresis, placeLayout, sameLayout, settleLayout, settleLayoutNow, solveLayout, type Layout } from '../../src/core/layout/solve.ts';
import { LAYOUT_PRESETS, presetLayout } from '../../src/core/layout/presets.ts';
import * as T from '../../src/core/tuning.ts';

interface Row {
  readonly preset: string;
  readonly devW: number;
  readonly devH: number;
  readonly s: number;
  readonly cols: number;
  readonly rows: number;
  /** The device's devicePixelRatio (docs/testing/device-matrix.md, DPR column; desktop: 1, the conservative end of 1–2). */
  readonly dpr: number;
}

// The plan's expected-grids table (6×12 cell, before HUD, deck and browser chrome).
// One deviation: the plan lists Galaxy A51 landscape as 3× → 133 × 30, but the
// plan's own rule picks the largest s with floor(2400 / 6s) ≥ 100, and
// floor(2400 / 24) = 100 exactly, so the rule gives 4× → 100 × 22. The formula is
// the authority (exit criterion: "the solver's (s, cols, rows) equals the formula
// applied to each device's logged size"); the next row pins 3× one pixel narrower.
const EXPECTED: readonly Row[] = [
  { preset: 'iphone11-portrait', devW: 828, devH: 1792, s: 2, cols: 69, rows: 74, dpr: 2 },
  { preset: 'iphone11-landscape', devW: 1792, devH: 828, s: 2, cols: 149, rows: 34, dpr: 2 },
  { preset: 'iphone11-landscape-safe', devW: 1600, devH: 828, s: 2, cols: 133, rows: 34, dpr: 2 },
  { preset: 'iphonese2-portrait', devW: 750, devH: 1334, s: 2, cols: 62, rows: 55, dpr: 2 },
  { preset: 'iphonese2-landscape', devW: 1334, devH: 750, s: 2, cols: 111, rows: 31, dpr: 2 },
  { preset: 'pixel4a-portrait', devW: 1080, devH: 2340, s: 3, cols: 60, rows: 65, dpr: 2.75 },
  { preset: 'pixel4a-landscape', devW: 2340, devH: 1080, s: 3, cols: 130, rows: 30, dpr: 2.75 },
  { preset: 'a51-portrait', devW: 1080, devH: 2400, s: 3, cols: 60, rows: 66, dpr: 2.625 },
  { preset: 'a51-landscape', devW: 2400, devH: 1080, s: 4, cols: 100, rows: 22, dpr: 2.625 },
  { preset: 'a51-landscape-nav', devW: 2399, devH: 1080, s: 3, cols: 133, rows: 30, dpr: 2.625 },
  { preset: 'motog7play-portrait', devW: 720, devH: 1512, s: 2, cols: 60, rows: 63, dpr: 2 },
  { preset: 'motog7play-landscape', devW: 1512, devH: 720, s: 2, cols: 126, rows: 30, dpr: 2 },
  { preset: 'a10-portrait', devW: 720, devH: 1520, s: 2, cols: 60, rows: 63, dpr: 2 },
  { preset: 'a10-landscape', devW: 1520, devH: 720, s: 2, cols: 126, rows: 30, dpr: 2 },
  { preset: 'desktop-1366', devW: 1366, devH: 768, s: 2, cols: 113, rows: 32, dpr: 1 },
  { preset: 'desktop-1920', devW: 1920, devH: 1080, s: 3, cols: 106, rows: 30, dpr: 1 },
  { preset: 'desktop-2560', devW: 2560, devH: 1440, s: 4, cols: 106, rows: 30, dpr: 1 },
];

describe('solveLayout: the expected-grids table', () => {
  it.each(EXPECTED)('$preset ($devW×$devH) → $s× $cols × $rows', ({ devW, devH, s, cols, rows }) => {
    const L = solveLayout({ devW, devH });
    expect({ s: L.s, cols: L.cols, rows: L.rows, belowMin: L.belowMin }).toEqual({ s, cols, rows, belowMin: false });
    expect(L.cellW).toBe(6 * s);
    expect(L.cellH).toBe(12 * s);
    expect(L.portrait).toBe(devW < devH);
  });

  it('the remainder is a black margin, centred (floor on odd remainders)', () => {
    const L = solveLayout({ devW: 1366, devH: 768 });
    expect(L.marginX).toBe(Math.floor((1366 - 113 * 12) / 2)); // 5
    expect(L.marginY).toBe(Math.floor((768 - 32 * 24) / 2)); // 0
    expect(L.marginX + L.cols * L.cellW + L.marginX).toBeLessThanOrEqual(L.devW);
  });

  it('orientation picks the column bounds: portrait 50..75, landscape (and square) 100..160', () => {
    expect(solveLayout({ devW: 828, devH: 1792 })).toMatchObject({ portrait: true, minCols: T.LAYOUT_MIN_COLS_PORTRAIT, maxCols: T.LAYOUT_MAX_COLS_PORTRAIT });
    expect(solveLayout({ devW: 1000, devH: 1000 })).toMatchObject({ portrait: false, minCols: T.LAYOUT_MIN_COLS_LANDSCAPE, maxCols: T.LAYOUT_MAX_COLS_LANDSCAPE });
    expect([T.LAYOUT_MIN_COLS_PORTRAIT, T.LAYOUT_MAX_COLS_PORTRAIT, T.LAYOUT_MIN_COLS_LANDSCAPE, T.LAYOUT_MAX_COLS_LANDSCAPE]).toEqual([50, 75, 100, 160]);
  });
});

describe('layout presets', () => {
  it('one preset per row of the table, solving to that row', () => {
    expect(Object.keys(LAYOUT_PRESETS).sort()).toEqual(EXPECTED.map((r) => r.preset).sort());
    for (const r of EXPECTED) {
      expect(LAYOUT_PRESETS[r.preset]).toMatchObject({ devW: r.devW, devH: r.devH, dpr: r.dpr });
      expect(presetLayout(r.preset)).toMatchObject({ s: r.s, cols: r.cols, rows: r.rows });
    }
  });

  it('an unknown preset is undefined, not a throw', () => {
    expect(presetLayout('nope')).toBeUndefined();
  });

  it('placeLayout letterboxes a preset grid inside a larger stage', () => {
    const p = presetLayout('iphonese2-portrait')!;
    const L = placeLayout(p, 2560, 1440);
    expect({ s: L.s, cols: L.cols, rows: L.rows, devW: L.devW, devH: L.devH }).toEqual({ s: 2, cols: 62, rows: 55, devW: 2560, devH: 1440 });
    expect(L.marginX).toBe((2560 - 62 * 12) / 2);
    expect(L.marginY).toBe(Math.floor((1440 - 55 * 24) / 2));
  });
});

describe('solveLayout: fallback and clamping', () => {
  it('no s ≥ 1 qualifies: s = 1, fewer columns, belowMin (280×600 → 46 cols)', () => {
    const L = solveLayout({ devW: 280, devH: 600 });
    expect(L).toMatchObject({ s: 1, cols: 46, rows: 50, belowMin: true, hint: false });
  });

  it('below LAYOUT_HINT_COLS columns, the result asks for the rotate-or-enlarge hint', () => {
    expect(T.LAYOUT_HINT_COLS).toBe(40);
    expect(solveLayout({ devW: 239, devH: 600 })).toMatchObject({ s: 1, cols: 39, belowMin: true, hint: true });
    expect(solveLayout({ devW: 240, devH: 600 })).toMatchObject({ cols: 40, hint: false });
    expect(solveLayout({ devW: 1792, devH: 828 }).hint).toBe(false);
  });

  it('never returns an empty grid, even for a zero-sized stage', () => {
    expect(solveLayout({ devW: 0, devH: 0 })).toMatchObject({ s: 1, cols: 1, rows: 1, belowMin: true, marginX: 0, marginY: 0 });
  });

  it('rejects non-finite or negative sizes', () => {
    expect(() => solveLayout({ devW: Number.NaN, devH: 10 })).toThrow(RangeError);
    expect(() => solveLayout({ devW: 10, devH: -1 })).toThrow(RangeError);
  });

  it('clamps cols to maxCols and widens the margin (landscape 1199 px → 160, portrait 590 px → 75)', () => {
    const land = solveLayout({ devW: 1199, devH: 700 });
    expect(land).toMatchObject({ s: 1, cols: T.LAYOUT_MAX_COLS_LANDSCAPE, belowMin: false });
    expect(land.marginX).toBe(Math.floor((1199 - 160 * 6) / 2));
    const port = solveLayout({ devW: 590, devH: 1200 });
    expect(port).toMatchObject({ s: 1, cols: T.LAYOUT_MAX_COLS_PORTRAIT, belowMin: false });
    // Without the clamp it would be floor(590/6) = 98.
    expect(Math.floor(590 / 6)).toBeGreaterThan(T.LAYOUT_MAX_COLS_PORTRAIT);
  });

  it('s is the largest integer reaching minCols, so crispness is never traded for columns', () => {
    for (let w = 600; w <= 4000; w += 7) {
      const L = solveLayout({ devW: w, devH: w < 1000 ? 2000 : 900 });
      if (L.belowMin) continue;
      expect(Math.floor(w / (6 * L.s))).toBeGreaterThanOrEqual(L.minCols);
      expect(Math.floor(w / (6 * (L.s + 1)))).toBeLessThan(L.minCols);
    }
  });
});

describe('row hysteresis (asymmetric)', () => {
  const at = (devH: number): Layout => solveLayout({ devW: 750, devH }); // SE portrait: 2×, 62 cols, rows = floor(devH/24)
  const HOLD = T.LAYOUT_GROW_HOLD_MS;

  it('the first layout applies at once', () => {
    const h = createRowHysteresis();
    expect(settleLayout(h, at(1334), 0).rows).toBe(55);
  });

  it('a shrink applies at once', () => {
    const h = createRowHysteresis();
    settleLayout(h, at(1334), 0);
    expect(settleLayout(h, at(1200), 5).rows).toBe(50);
  });

  it('a grow applies only once the same target has held for LAYOUT_GROW_HOLD_MS; meanwhile the grid is recentred in the new size', () => {
    expect(HOLD).toBe(1000);
    const h = createRowHysteresis();
    settleLayout(h, at(1200), 0);
    const held = settleLayout(h, at(1334), 100);
    expect(held.rows).toBe(50);
    expect(held.devH).toBe(1334); // the canvas matches the stage: no stretch
    expect(held.marginY).toBe(Math.floor((1334 - 50 * 24) / 2));
    expect(settleLayout(h, at(1334), 100 + HOLD - 1).rows).toBe(50);
    expect(settleLayout(h, at(1334), 100 + HOLD).rows).toBe(55);
  });

  it('a different grow target resets the clock; a same-rows size change does not', () => {
    const h = createRowHysteresis();
    settleLayout(h, at(1200), 0);
    settleLayout(h, at(1300), 0); // target 54 rows
    settleLayout(h, at(1305), 600); // still 54 rows: same target, clock kept
    expect(settleLayout(h, at(1305), 1000).rows).toBe(54);
    settleLayout(h, at(1200), 1100); // back to 50: nothing pending
    settleLayout(h, at(1300), 2000); // 54 again, clock starts at 2000
    settleLayout(h, at(1334), 2500); // 55: a different target, clock restarts at 2500
    expect(settleLayout(h, at(1334), 3400).rows).toBe(50);
    expect(settleLayout(h, at(1334), 3500).rows).toBe(55);
  });

  it('a shrink cancels a pending grow', () => {
    const h = createRowHysteresis();
    settleLayout(h, at(1200), 0);
    settleLayout(h, at(1334), 0);
    expect(settleLayout(h, at(1100), 500).rows).toBe(45);
    expect(settleLayout(h, at(1100), 2000).rows).toBe(45);
    expect(h.pendingRows).toBe(-1);
  });

  it('a change of scale, columns or orientation applies at once, rows included', () => {
    const h = createRowHysteresis();
    settleLayout(h, at(1200), 0);
    const rot = settleLayout(h, solveLayout({ devW: 1334, devH: 750 }), 10);
    expect({ cols: rot.cols, rows: rot.rows }).toEqual({ cols: 111, rows: 31 });
    const back = settleLayout(h, at(1334), 20);
    expect({ cols: back.cols, rows: back.rows }).toEqual({ cols: 62, rows: 55 });
  });

  it('is idempotent: settling the applied layout again returns the same object', () => {
    const h = createRowHysteresis();
    const a = settleLayout(h, at(1334), 0);
    expect(settleLayout(h, at(1334), 50)).toBe(a);
    expect(sameLayout(a, at(1334))).toBe(true);
    expect(sameLayout(a, at(1333))).toBe(false); // same grid, different stage size
  });

  it('settleLayoutNow (the Start of a run) applies a held grow at once and clears it, so no frame applies it later', () => {
    const h = createRowHysteresis();
    settleLayout(h, at(1200), 0);
    expect(settleLayout(h, at(1334), 100).rows).toBe(50); // held
    const now = settleLayoutNow(h, at(1334));
    expect(now.rows).toBe(55);
    expect(h.pendingRows).toBe(-1);
    expect(h.applied).toBe(now);
    // Nothing is left to settle: the frames after it see the applied layout itself.
    expect(settleLayout(h, at(1334), 100 + HOLD)).toBe(now);
    // The control: without it, that frame would apply the grow then.
    const c = createRowHysteresis();
    settleLayout(c, at(1200), 0);
    const held = settleLayout(c, at(1334), 100);
    expect(settleLayout(c, at(1334), 100 + HOLD)).not.toBe(held);
  });

  it('settleLayoutNow applies a shrink or any other change at once too, and returns the applied layout when nothing changes', () => {
    const h = createRowHysteresis();
    const a = settleLayoutNow(h, at(1334));
    expect(a.rows).toBe(55);
    expect(settleLayoutNow(h, at(1334))).toBe(a);
    expect(settleLayoutNow(h, at(1100)).rows).toBe(45);
    const rot = settleLayoutNow(h, solveLayout({ devW: 1334, devH: 750 }));
    expect({ cols: rot.cols, rows: rot.rows }).toEqual({ cols: 111, rows: 31 });
  });
});
