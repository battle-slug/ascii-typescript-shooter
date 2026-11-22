// The flash checker's area constants (plan: "Flash safety" item 4), shared by
// the checker (replay/flash-check.ts) and the governor (render/flash-governor.ts).

import { FONT_CELL_H, FONT_CELL_W } from '../font/glyphs.gen.ts';
import { FLASH_AREA_CSS_PX2, FLASH_WINDOW_CSS_H, FLASH_WINDOW_CSS_W } from '../tuning.ts';
import { LAYOUT_PRESETS, presetLayout } from './presets.ts';

/** The largest CSS cell (px²) of any layout preset: CSS px ≤ device px, so its device cell. */
export function maxCssCellArea(): number {
  let m = 0;
  for (const id of Object.keys(LAYOUT_PRESETS)) {
    const l = presetLayout(id);
    if (l !== undefined && l.cellW * l.cellH > m) m = l.cellW * l.cellH;
  }
  return m;
}

/** The one, strictest area threshold in cells: a smaller threshold is always stricter. */
export const N_THR_MIN = Math.ceil(FLASH_AREA_CSS_PX2 / maxCssCellArea());

/** A 10° window in cells, in the smallest CSS cell (the font cell, at DPR = scale), clipped to a cols × rows grid. */
export const windowCells = (cols: number, rows: number): readonly [number, number] => [
  Math.min(cols, Math.ceil(FLASH_WINDOW_CSS_W / FONT_CELL_W)),
  Math.min(rows, Math.ceil(FLASH_WINDOW_CSS_H / FONT_CELL_H)),
];
