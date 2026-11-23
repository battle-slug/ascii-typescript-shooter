// The shared flow field (task 1.6; plan: "Performance", sim per tick): one
// breadth-first search over the grid from the cells the player overlaps (a
// multi-source BFS), giving every cell its step count to the player. Every
// creature paths by it: it steps to a neighbour one step nearer (flowStep).
//
// - Edges are directed: a creature may step from cell a into neighbour b when
//   both are open, b's floor is at most STEP_HEIGHT above a's (a drop of any
//   height is allowed, so a ledge is one-way), and both ceilings leave `height`
//   of headroom over the higher floor. The search runs backwards from the
//   player, so it follows an edge b → a into a.
// - 4-connected; closed cells (walls, shut doors) never enter the field.
// - Typed arrays sized at creation: building and stepping allocate nothing.
//   sim/state.ts rebuilds it every FLOW_REFRESH_TICKS ticks and encodes it in
//   the snapshot (it is sim state between rebuilds).

import { isClosed, type WorldGrid } from '../render/contracts.ts';
import { STEP_HEIGHT } from '../tuning.ts';

/** dist of a cell the search never reached. */
export const FLOW_UNREACHED = 0xffff;

export interface FlowField {
  readonly w: number;
  readonly h: number;
  /** Steps to the player per cell (row-major), FLOW_UNREACHED if none; capped below it. */
  readonly dist: Uint16Array;
  /** The BFS queue (scratch). */
  readonly queue: Int32Array;
}

export function createFlowField(w: number, h: number): FlowField {
  const dist = new Uint16Array(w * h).fill(FLOW_UNREACHED);
  return { w, h, dist, queue: new Int32Array(w * h) };
}

/** Whether a body `height` tall may step from cell `from` into its neighbour `to`. */
export function canStep(g: WorldGrid, from: number, to: number, height: number): boolean {
  if (isClosed(g, from) || isClosed(g, to)) return false;
  const ff = g.floorH[from] ?? 0;
  const ft = g.floorH[to] ?? 0;
  if (ft - ff > STEP_HEIGHT) return false;
  const top = ft > ff ? ft : ff;
  return (g.ceilH[to] ?? 0) - top >= height && (g.ceilH[from] ?? 0) - top >= height;
}

/** The neighbour of cell i in direction d (0 W, 1 E, 2 N, 3 S), or −1 off the grid. */
function neighbour(w: number, h: number, i: number, d: number): number {
  const x = i % w;
  switch (d) {
    case 0:
      return x > 0 ? i - 1 : -1;
    case 1:
      return x < w - 1 ? i + 1 : -1;
    case 2:
      return i >= w ? i - w : -1;
    default:
      return i + w < w * h ? i + w : -1;
  }
}

/**
 * Rebuilds the field: the sources are the open cells the circle `at` (centre
 * x, y, radius) overlaps; `height` is the pathing body's height. The circle is
 * read from its holder (the player's body): a double passed to a call the JIT
 * does not inline is boxed.
 */
export function buildFlowField(f: FlowField, g: WorldGrid, at: { readonly x: number; readonly y: number; readonly radius: number }, height: number): void {
  const x = at.x;
  const y = at.y;
  const r = at.radius;
  const { w, h, dist, queue } = f;
  dist.fill(FLOW_UNREACHED);
  let tail = 0;
  for (let cy = Math.floor(y - r); cy <= Math.floor(y + r); cy++) {
    for (let cx = Math.floor(x - r); cx <= Math.floor(x + r); cx++) {
      if (cx < 0 || cy < 0 || cx >= w || cy >= h) continue;
      const px = x < cx ? cx : x > cx + 1 ? cx + 1 : x;
      const py = y < cy ? cy : y > cy + 1 ? cy + 1 : y;
      if ((x - px) * (x - px) + (y - py) * (y - py) >= r * r) continue;
      const i = cy * w + cx;
      if (isClosed(g, i) || dist[i] === 0) continue;
      dist[i] = 0;
      queue[tail++] = i;
    }
  }
  for (let head = 0; head < tail; head++) {
    const u = queue[head] ?? 0;
    const du = dist[u] ?? 0;
    if (du + 1 >= FLOW_UNREACHED) continue;
    for (let d = 0; d < 4; d++) {
      const v = neighbour(w, h, u, d);
      if (v < 0 || dist[v] !== FLOW_UNREACHED || !canStep(g, v, u, height)) continue;
      dist[v] = du + 1;
      queue[tail++] = v;
    }
  }
}

/**
 * The neighbour of `cell` one step nearer the player that a body `height` tall
 * can step into now (first in W, E, N, S order), or −1 at a source or off the field.
 */
export function flowStep(f: FlowField, g: WorldGrid, cell: number, height: number): number {
  const dc = f.dist[cell] ?? FLOW_UNREACHED;
  if (dc === 0 || dc === FLOW_UNREACHED) return -1;
  let best = -1;
  let bestD = dc;
  for (let d = 0; d < 4; d++) {
    const n = neighbour(f.w, f.h, cell, d);
    if (n < 0) continue;
    const dn = f.dist[n] ?? FLOW_UNREACHED;
    if (dn < bestD && canStep(g, cell, n, height)) {
      best = n;
      bestD = dn;
    }
  }
  return best;
}
