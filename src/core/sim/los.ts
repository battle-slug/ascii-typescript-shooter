// Line of sight over the heightfield (task 1.6): whether the segment between
// two points (x, y in cells, z in 1/16 cell) is clear. A grid walk (Amanatides
// and Woo) visits every cell the segment's 2D shadow crosses; a cell blocks
// when it is closed, off the grid, or the segment's height over the cell's
// stretch is at or below its floor or at or above its ceiling. So walls, shut
// doors, sills taller than the eyes and low lintels all block.
//
// The endpoints come in a Float64Array (no boxed doubles per call); nothing
// allocates.

import { isClosed, type WorldGrid } from '../render/contracts.ts';

/**
 * "No crossing on this axis": a parameter past any segment end. Not Infinity,
 * a global the optimizing JIT boxes into the loop's doubles (a heap number per
 * call; measured).
 */
const NEVER = 1e30;

/** Slots of the endpoint array. */
export const LOS_X0 = 0;
export const LOS_Y0 = 1;
export const LOS_Z0 = 2;
export const LOS_X1 = 3;
export const LOS_Y1 = 4;
export const LOS_Z1 = 5;
export const LOS_SLOTS = 6;

/** Whether the segment p[LOS_X0..LOS_Z0] → p[LOS_X1..LOS_Z1] is clear. */
export function lineOfSight(g: WorldGrid, p: Float64Array): boolean {
  const x0 = p[LOS_X0] ?? 0;
  const y0 = p[LOS_Y0] ?? 0;
  const z0 = p[LOS_Z0] ?? 0;
  const x1 = p[LOS_X1] ?? 0;
  const y1 = p[LOS_Y1] ?? 0;
  const z1 = p[LOS_Z1] ?? 0;
  let cx = Math.floor(x0);
  let cy = Math.floor(y0);
  const ex = Math.floor(x1);
  const ey = Math.floor(y1);
  const dx = x1 - x0;
  const dy = y1 - y0;
  const dz = z1 - z0;
  const sx = dx > 0 ? 1 : -1;
  const sy = dy > 0 ? 1 : -1;
  const tdx = dx !== 0 ? Math.abs(1 / dx) : NEVER;
  const tdy = dy !== 0 ? Math.abs(1 / dy) : NEVER;
  let tmx = dx > 0 ? (cx + 1 - x0) / dx : dx < 0 ? (x0 - cx) / -dx : NEVER;
  let tmy = dy > 0 ? (cy + 1 - y0) / dy : dy < 0 ? (y0 - cy) / -dy : NEVER;
  let t = 0;
  const steps = Math.abs(ex - cx) + Math.abs(ey - cy);
  for (let k = 0; k <= steps; k++) {
    if (cx < 0 || cy < 0 || cx >= g.w || cy >= g.h) return false;
    const tNext = tmx < tmy ? (tmx < 1 ? tmx : 1) : tmy < 1 ? tmy : 1;
    // The segment's heights over this cell, za..zb (inlined: no double arguments).
    const za = z0 + dz * t;
    const zb = z0 + dz * tNext;
    const i = cy * g.w + cx;
    if (isClosed(g, i) || (za < zb ? za : zb) <= (g.floorH[i] ?? 0) || (za < zb ? zb : za) >= (g.ceilH[i] ?? 0)) return false;
    if (cx === ex && cy === ey) return true;
    if (tmx < tmy) {
      cx += sx;
      t = tmx;
      tmx += tdx;
    } else {
      cy += sy;
      t = tmy;
      tmy += tdy;
    }
  }
  return true;
}
