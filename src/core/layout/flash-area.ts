// The flash checker's area constants (plan: "Flash safety" item 4, revised in
// Stage 1 execution), shared by the checker (replay/flash-check.ts) and the
// governor (render/flash-governor.ts).
//
// WCAG 2.2 SC 2.3.1 counts a flash when it covers 25% of any 10° visual field:
// FLASH_AREA_CSS_PX2 of a FLASH_WINDOW_CSS_W × FLASH_WINDOW_CSS_H CSS px window.
// A layout is judged in its own CSS cells: its device cell (6s × 12s) over its
// device pixel ratio (the preset's dpr, docs/testing/device-matrix.md).
// - flashArea(L, dpr): the CSS cell, and N_thr(L) = ceil(FLASH_AREA_CSS_PX2 / CSS
//   cell area), the flashing cells a window must hold; windowCellsFor gives the
//   window in those cells, clipped to the grid.
// - N_THR_MIN = N_thr at the largest CSS cell of any preset (desktop-2560,
//   24 × 48 at DPR 1): the lower bound of every preset's threshold. The
//   solver's scale has no upper bound, though (a 4K monitor at DPR 1 has
//   36 × 72 px cells, N_thr 9), so the governor classifies "large" changes
//   against governorNThr: the smaller of N_THR_MIN and the live layout's own.
// - STRICT_FLASH_AREA: N_THR_MIN in the smallest CSS cell's window (6 × 12, a
//   layout whose scale equals its DPR), the single threshold task 1.8 judged
//   every layout by. The checker reports it as an advisory 'strict' verdict.

import { FONT_CELL_H, FONT_CELL_W } from '../font/glyphs.gen.ts';
import { FLASH_AREA_CSS_PX2, FLASH_WINDOW_CSS_H, FLASH_WINDOW_CSS_W } from '../tuning.ts';
import { LAYOUT_PRESETS, presetDpr, presetLayout } from './presets.ts';

/** A layout's flash area: its CSS cell, and the cells a 10° window must hold flashing to register. */
export interface FlashArea {
  /** The device cell (device px) and the device pixel ratio it is shown at. */
  readonly cellW: number;
  readonly cellH: number;
  readonly dpr: number;
  /** The CSS cell (CSS px): cellW / dpr × cellH / dpr. */
  readonly cssCellW: number;
  readonly cssCellH: number;
  /** N_thr = ceil(FLASH_AREA_CSS_PX2 / CSS cell area). */
  readonly nThr: number;
}

/** ceil(x), forgiving a float a hair over an integer (x·dpr² / device area is exact for the matrix's DPRs). */
const ceilish = (x: number): number => Math.ceil(x - 1e-9);

/** The flash area of a layout with device cell cellW × cellH shown at `dpr`. */
export function flashArea(L: { readonly cellW: number; readonly cellH: number }, dpr: number): FlashArea {
  const d = Number.isFinite(dpr) && dpr > 0 ? dpr : 1;
  return Object.freeze({
    cellW: L.cellW,
    cellH: L.cellH,
    dpr: d,
    cssCellW: L.cellW / d,
    cssCellH: L.cellH / d,
    nThr: ceilish((FLASH_AREA_CSS_PX2 * d * d) / (L.cellW * L.cellH)),
  });
}

/** A preset's flash area, or undefined for an unknown id. */
export function presetFlashArea(id: string): FlashArea | undefined {
  const L = presetLayout(id);
  return L === undefined ? undefined : flashArea(L, presetDpr(id));
}

/** A 10° window (FLASH_WINDOW_CSS_W × FLASH_WINDOW_CSS_H CSS px) in `area`'s CSS cells, clipped to a cols × rows grid. */
export function windowCellsFor(area: FlashArea, cols: number, rows: number): readonly [number, number] {
  return [Math.min(cols, ceilish((FLASH_WINDOW_CSS_W * area.dpr) / area.cellW)), Math.min(rows, ceilish((FLASH_WINDOW_CSS_H * area.dpr) / area.cellH))];
}

/** The largest CSS cell (px²) of any layout preset: desktop-2560's 24 × 48 at DPR 1. */
export function maxCssCellArea(): number {
  let m = 0;
  for (const id of Object.keys(LAYOUT_PRESETS)) {
    const a = presetFlashArea(id);
    if (a !== undefined && a.cssCellW * a.cssCellH > m) m = a.cssCellW * a.cssCellH;
  }
  return m;
}

/** N_thr at the largest preset CSS cell (about 19 cells): the lower bound of every preset's threshold (a display that is not a preset can go lower; see governorNThr). */
export const N_THR_MIN = ceilish(FLASH_AREA_CSS_PX2 / maxCssCellArea());

/**
 * The governor's "large" threshold for a layout with device cell cellW × cellH
 * shown at `dpr`: min(N_THR_MIN, its own N_thr). Arithmetic only (no
 * allocation), so the Session can call it on a layout change.
 */
export function governorNThr(L: { readonly cellW: number; readonly cellH: number }, dpr: number): number {
  const d = Number.isFinite(dpr) && dpr > 0 ? dpr : 1;
  const own = ceilish((FLASH_AREA_CSS_PX2 * d * d) / (L.cellW * L.cellH));
  return own < N_THR_MIN ? (own < 1 ? 1 : own) : N_THR_MIN;
}

/** The strict area: N_THR_MIN over the window of the smallest CSS cell (the font cell at DPR = scale). Advisory. */
export const STRICT_FLASH_AREA: FlashArea = Object.freeze({
  cellW: FONT_CELL_W,
  cellH: FONT_CELL_H,
  dpr: 1,
  cssCellW: FONT_CELL_W,
  cssCellH: FONT_CELL_H,
  nThr: N_THR_MIN,
});

/** The strict area's 10° window, clipped to a cols × rows grid. */
export const windowCells = (cols: number, rows: number): readonly [number, number] => windowCellsFor(STRICT_FLASH_AREA, cols, rows);
