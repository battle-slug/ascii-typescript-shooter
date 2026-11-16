// Integer device pixel → cell mapping for both GPU layers (plan: "WebGL2 sink").
// gl/shader.ts is written line by line from this file; render/frag-mirror.ts
// is built on it. Everything is non-negative integer math, biased by the spare
// column, so GLSL `/` and `%` on ints give the same results as here.
//
// Pixels are device pixels with (0, 0) at the top left (the shader flips
// gl_FragCoord.y). The grid sits at (marginX, marginY); outside it is the
// letterbox (black).
//
// Scene layer (stride cols + 2): turning right raises frac, the bearing of the
// left screen edge past col0, so the pan is added: pixel x reads
//   q.x = (x − marginX) + cellW + offX,  stored column = q.x / cellW
// where offX = panPx + shakeX, clamped to |offX| < cellW, so every stored
// column 0..cols+1 is inside the texture. Vertically
//   q.y = (y − marginY) + cellH + offY,  row = q.y / cellH − 1
// with |offY| ≤ cellH; a row outside 0..rows−1 is EXPOSED (black).
// Overlay layer (stride cols): unpanned and unshaken, cell = (x / cellW, y / cellH).

import { overlayWins } from '../cells/buffer.ts';
import { CELL_W } from './gpu-layout.ts';

/** A letterbox pixel (outside the grid): black. */
export const LETTERBOX = -1;
/** A scene pixel the shake exposes beyond the texture (edge rows): black. */
export const EXPOSED = -2;

/** The integer geometry of a layout, in device pixels. `Layout` satisfies it. */
export interface PixelGrid {
  readonly cols: number;
  readonly rows: number;
  readonly cellW: number;
  readonly cellH: number;
  readonly marginX: number;
  readonly marginY: number;
}

/** One mapped pixel. Reused by the caller: the mappers allocate nothing. */
export interface PixelHit {
  /** Texel index in its layer, or LETTERBOX / EXPOSED. */
  cell: number;
  /** Device pixel inside the cell. */
  px: number;
  py: number;
  /** Font pixel inside the cell (px / s, py / s). */
  gx: number;
  gy: number;
}

export const createPixelHit = (): PixelHit => ({ cell: LETTERBOX, px: 0, py: 0, gx: 0, gy: 0 });

/**
 * The sub-cell pan in device pixels for frac (0–255, 1/256 column) and a cell
 * width in device pixels. The only pan formula: src/web and the mirror call it,
 * and core never stores the result. The rounding of (frac·cellWpx + 128) >> 8
 * can reach cellWpx for frac near 255, which the offset clamp forbids, so it is
 * clamped to cellWpx − 1 (a 1-px step at most, then col0 advances).
 */
export const panPxFor = (frac: number, cellWpx: number): number => Math.min(cellWpx - 1, (frac * cellWpx + 128) >> 8);

/** The scene's horizontal offset, panPx + shakeX, clamped to |offX| ≤ cellW − 1. */
export const sceneOffsetX = (panPx: number, shakeX: number, cellW: number): number => Math.min(cellW - 1, Math.max(1 - cellW, panPx + shakeX));

/** The scene's vertical offset (shake and head-bob), clamped to |offY| ≤ cellH. */
export const sceneOffsetY = (shakeY: number, cellH: number): number => Math.min(cellH, Math.max(-cellH, shakeY));

/** True when (x, y) lies inside the grid; writes the grid-relative pixel to out.px, out.py. */
function inGrid(g: PixelGrid, x: number, y: number, out: PixelHit): boolean {
  const px = x - g.marginX;
  const py = y - g.marginY;
  out.px = px;
  out.py = py;
  if (px < 0 || py < 0 || px >= g.cols * g.cellW || py >= g.rows * g.cellH) {
    out.cell = LETTERBOX;
    return false;
  }
  return true;
}

/**
 * Maps device pixel (x, y) to a scene texel (row·(cols + 2) + stored column),
 * with offX and offY already clamped (sceneOffsetX, sceneOffsetY). Writes
 * LETTERBOX or EXPOSED for black pixels.
 */
export function mapScenePixel(g: PixelGrid, offX: number, offY: number, x: number, y: number, out: PixelHit): void {
  if (!inGrid(g, x, y, out)) return;
  const s = g.cellW / CELL_W;
  const qx = out.px + g.cellW + offX;
  const qy = out.py + g.cellH + offY;
  const col = Math.trunc(qx / g.cellW);
  const row = Math.trunc(qy / g.cellH) - 1;
  out.px = qx % g.cellW;
  out.py = qy % g.cellH;
  out.gx = Math.trunc(out.px / s);
  out.gy = Math.trunc(out.py / s);
  out.cell = row < 0 || row >= g.rows ? EXPOSED : row * (g.cols + 2) + col;
}

/** Maps device pixel (x, y) to an overlay texel (row·cols + column), or LETTERBOX. */
export function mapOverlayPixel(g: PixelGrid, x: number, y: number, out: PixelHit): void {
  if (!inGrid(g, x, y, out)) return;
  const s = g.cellW / CELL_W;
  const col = Math.trunc(out.px / g.cellW);
  const row = Math.trunc(out.py / g.cellH);
  out.px = out.px % g.cellW;
  out.py = out.py % g.cellH;
  out.gx = Math.trunc(out.px / s);
  out.gy = Math.trunc(out.py / s);
  out.cell = row * g.cols + col;
}

/** The layer composite (R5a), defined once in cells/buffer.ts. */
export { overlayWins };
