// Layout solver (plan: "Layout solver", origin R15, R16): pure grid math.
//
// src/web/layout/measure.ts measures the stage in device pixels and calls this.
//   portrait  = devW < devH; minCols/maxCols are 50/75 in portrait, 100/160 otherwise.
//   s         = the largest integer with floor(devW / 6s) ≥ minCols (glyphs stay crisp:
//               an integer scale of the 6×12 font, never a fractional one).
//   cols      = min(floor(devW / 6s), maxCols), rows = floor(devH / 12s).
//   Fallback  : no s ≥ 1 qualifies → s = 1 with fewer columns, belowMin = true;
//               below LAYOUT_HINT_COLS the page shows a rotate-or-enlarge hint.
// The remainder is a black margin, centred (floor), drawn by the shader.
//
// Row hysteresis (settleLayout) is asymmetric: a shrink applies at once; a grow
// applies once the same target row count has held for LAYOUT_GROW_HOLD_MS of rAF
// time (absorbs iOS toolbar show and hide). Meanwhile the held grid is recentred
// in the new stage size, so the canvas always matches the stage.
// settleLayoutNow applies the target at once, a held grow included: main.ts
// calls it at Start, so a grow held while the start dialog was up never
// settles in the run's first frames (a ?perf=1 run would log a resize).

import { FONT_CELL_H, FONT_CELL_W } from '../font/glyphs.gen.ts';
import {
  FOV_LANDSCAPE_DEG,
  FOV_PORTRAIT_DEG,
  LAYOUT_GROW_HOLD_MS,
  LAYOUT_HINT_COLS,
  LAYOUT_MAX_COLS_LANDSCAPE,
  LAYOUT_MAX_COLS_PORTRAIT,
  LAYOUT_MIN_COLS_LANDSCAPE,
  LAYOUT_MIN_COLS_PORTRAIT,
} from '../tuning.ts';

export interface LayoutRequest {
  /** Stage size in device pixels. */
  readonly devW: number;
  readonly devH: number;
}

export interface Layout {
  /** The stage (and canvas backing store) in device pixels. */
  readonly devW: number;
  readonly devH: number;
  readonly portrait: boolean;
  /** Integer font scale. */
  readonly s: number;
  /** Cell size in device pixels: 6s × 12s. */
  readonly cellW: number;
  readonly cellH: number;
  readonly cols: number;
  readonly rows: number;
  readonly minCols: number;
  readonly maxCols: number;
  /** No scale reached minCols: s = 1 with fewer columns. */
  readonly belowMin: boolean;
  /** cols < LAYOUT_HINT_COLS: show the rotate-or-enlarge hint. */
  readonly hint: boolean;
  /** The black margin left of and above the grid, in device pixels (≥ 0). */
  readonly marginX: number;
  readonly marginY: number;
}

function checkSize(name: string, v: number): number {
  if (!Number.isFinite(v) || v < 0) throw new RangeError(`${name} = ${v} is not a finite size ≥ 0`);
  return Math.floor(v);
}

function build(devW: number, devH: number, portrait: boolean, s: number, cols: number, rows: number, belowMin: boolean): Layout {
  const cellW = FONT_CELL_W * s;
  const cellH = FONT_CELL_H * s;
  return Object.freeze({
    devW,
    devH,
    portrait,
    s,
    cellW,
    cellH,
    cols,
    rows,
    minCols: portrait ? LAYOUT_MIN_COLS_PORTRAIT : LAYOUT_MIN_COLS_LANDSCAPE,
    maxCols: portrait ? LAYOUT_MAX_COLS_PORTRAIT : LAYOUT_MAX_COLS_LANDSCAPE,
    belowMin,
    hint: cols < LAYOUT_HINT_COLS,
    marginX: Math.max(0, Math.floor((devW - cols * cellW) / 2)),
    marginY: Math.max(0, Math.floor((devH - rows * cellH) / 2)),
  });
}

/** Solves the grid for a stage measured in device pixels. */
export function solveLayout(req: LayoutRequest): Layout {
  const devW = checkSize('devW', req.devW);
  const devH = checkSize('devH', req.devH);
  const portrait = devW < devH;
  const minCols = portrait ? LAYOUT_MIN_COLS_PORTRAIT : LAYOUT_MIN_COLS_LANDSCAPE;
  const maxCols = portrait ? LAYOUT_MAX_COLS_PORTRAIT : LAYOUT_MAX_COLS_LANDSCAPE;
  // floor(devW / 6s) falls as s grows, so the largest qualifying s is floor(devW / (6·minCols)).
  const sMax = Math.floor(devW / (FONT_CELL_W * minCols));
  const belowMin = sMax < 1;
  const s = belowMin ? 1 : sMax;
  const cols = Math.max(1, Math.min(Math.floor(devW / (FONT_CELL_W * s)), maxCols));
  const rows = Math.max(1, Math.floor(devH / (FONT_CELL_H * s)));
  return build(devW, devH, portrait, s, cols, rows, belowMin);
}

/** The same grid (s, cols, rows) centred in a stage of another size (presets, held rows). */
export function placeLayout(L: Layout, devW: number, devH: number): Layout {
  return build(checkSize('devW', devW), checkSize('devH', devH), L.portrait, L.s, L.cols, L.rows, L.belowMin);
}

/**
 * The most rows a grid may have: far above any device's (the tallest preset
 * has 74), and low enough that a bad size cannot make the caster and the cell
 * buffers allocate without bound. Not a tuning value (it changes no frame).
 */
export const LAYOUT_MAX_ROWS = 512;

const isSize = (v: unknown): boolean => typeof v === 'number' && Number.isInteger(v) && v >= 0;
const isCount = (v: unknown, max: number): boolean => typeof v === 'number' && Number.isInteger(v) && v >= 1 && v <= max;

/**
 * Why `L` is not a usable Layout (a solved or held grid from outside, such as
 * Session.setLayout's argument), or null: integer stage sizes and margins, a
 * positive integer scale with its 6s × 12s cell, boolean flags, 1..maxCols
 * columns for its orientation and 1..LAYOUT_MAX_ROWS rows.
 */
export function layoutError(L: unknown): string | null {
  if (typeof L !== 'object' || L === null) return 'a layout must be an object';
  const o = L as Record<string, unknown>;
  for (const k of ['devW', 'devH', 'marginX', 'marginY'] as const) if (!isSize(o[k])) return `${k} must be an integer ≥ 0`;
  for (const k of ['portrait', 'belowMin', 'hint'] as const) if (typeof o[k] !== 'boolean') return `${k} must be a boolean`;
  if (!isCount(o['s'], Number.MAX_SAFE_INTEGER)) return 's must be a positive integer';
  const s = o['s'] as number;
  if (o['cellW'] !== FONT_CELL_W * s || o['cellH'] !== FONT_CELL_H * s) return `the cell must be ${FONT_CELL_W}s × ${FONT_CELL_H}s`;
  const maxCols = o['portrait'] === true ? LAYOUT_MAX_COLS_PORTRAIT : LAYOUT_MAX_COLS_LANDSCAPE;
  if (!isCount(o['cols'], maxCols)) return `cols must be an integer in 1..${maxCols}`;
  if (!isCount(o['rows'], LAYOUT_MAX_ROWS)) return `rows must be an integer in 1..${LAYOUT_MAX_ROWS}`;
  return null;
}

/** The provisional target FOV (plan P7) for a layout: 70° in portrait, 85° otherwise. */
export const fovFor = (L: Layout): number => (L.portrait ? FOV_PORTRAIT_DEG : FOV_LANDSCAPE_DEG);

/** Same grid in the same stage: applying b over a would change nothing. */
export const sameLayout = (a: Layout, b: Layout): boolean =>
  a.devW === b.devW && a.devH === b.devH && a.s === b.s && a.cols === b.cols && a.rows === b.rows && a.portrait === b.portrait && a.belowMin === b.belowMin;

/** Same scale, columns and orientation: only rows (or the stage size) differ. */
const sameColumns = (a: Layout, b: Layout): boolean => a.s === b.s && a.cols === b.cols && a.portrait === b.portrait;

export interface RowHysteresis {
  /** The layout in effect, or null before the first settle. */
  applied: Layout | null;
  /** The row count of a pending grow, or −1. */
  pendingRows: number;
  /** The rAF timestamp (ms) the pending grow target was first seen. */
  pendingSince: number;
}

export function createRowHysteresis(): RowHysteresis {
  return { applied: null, pendingRows: -1, pendingSince: 0 };
}

/**
 * The layout to use now for a freshly solved `target`, at rAF time `nowMs`.
 * Returns `h.applied` itself when nothing changes, so callers can compare by
 * identity and apply only on a change (idempotent).
 */
export function settleLayout(h: RowHysteresis, target: Layout, nowMs: number): Layout {
  const cur = h.applied;
  let next: Layout;
  if (cur === null || !sameColumns(cur, target) || target.rows <= cur.rows) {
    h.pendingRows = -1;
    next = target;
  } else {
    if (h.pendingRows !== target.rows) {
      h.pendingRows = target.rows;
      h.pendingSince = nowMs;
    }
    if (nowMs - h.pendingSince >= LAYOUT_GROW_HOLD_MS) {
      h.pendingRows = -1;
      next = target;
    } else {
      next = build(target.devW, target.devH, cur.portrait, cur.s, cur.cols, cur.rows, cur.belowMin);
    }
  }
  if (cur !== null && sameLayout(cur, next)) return cur;
  h.applied = next;
  return next;
}

/** settleLayout with the hold already over: `target` applies now, and no grow is left pending. */
export function settleLayoutNow(h: RowHysteresis, target: Layout): Layout {
  h.pendingRows = -1;
  const cur = h.applied;
  if (cur !== null && sameLayout(cur, target)) return cur;
  h.applied = target;
  return target;
}
