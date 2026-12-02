// The cells a body can stand in on a level, by a flood with the real moveBody (sim/world.ts): the reach the level
// lints share (tests/level/drop-reach.test.ts, where every creature the player can hurt dies; tests/level/keys.test.ts,
// where every key lies).
//
// The flood starts at a cell and walks from each reached cell's centre to each neighbour's in PLAYER_WALK_PER_TICK
// steps, in every world the level can show: its doors open (every door, or only the plain ones, the locked doors shut
// as the level starts them), and every lift at its rest (up) and, when the level has a lift, lowered (a lift carries
// what stands on it up or down, and a switch can move it while the player is elsewhere).

import type { Level } from '../../src/core/level/format.ts';
import { createWorld, moveBody, type Body, type World } from '../../src/core/sim/world.ts';
import { PLAYER_WALK_PER_TICK } from '../../src/core/tuning.ts';

/** The doors a world holds open: every door, or only the plain ones (no key), the locked doors shut. */
export type OpenDoors = 'every' | 'plain';

/** The level's world with its doors open (`doors`), and every lift at its rest (up) or, with `down`, lowered. */
export function worldWith(lv: Level, down: boolean, doors: OpenDoors = 'every'): World {
  const w = createWorld(lv);
  for (const m of w.movers) {
    for (let k = 0; k < m.cells.length; k++) {
      const i = m.cells[k]!;
      if (m.kind === 'door') {
        if (doors === 'every' || m.key === 0) w.grid.ceilH[i] = m.away[k]!;
      } else if (down) w.grid.floorH[i] = m.away[k]!;
    }
  }
  return w;
}

/** The worlds a body can meet: the doors open (`doors`) with the lifts up, and with them down when the level has a lift. */
export function worldsOf(lv: Level, doors: OpenDoors = 'every'): World[] {
  const up = worldWith(lv, false, doors);
  return up.movers.some((m) => m.kind === 'lift') ? [up, worldWith(lv, true, doors)] : [up];
}

/** Whether a body `height` tall fits at cell i's centre, where it overlaps that cell alone. */
export const fits = (w: World, i: number, height: number): boolean => w.grid.ceilH[i]! - w.grid.floorH[i]! >= height;

const STEPS = [
  [1, 0],
  [-1, 0],
  [0, 1],
  [0, -1],
] as const;
const WALK_STEPS = Math.ceil(1 / PLAYER_WALK_PER_TICK);

/** Walks `body` from cell c's centre towards its neighbour (dx, dy) with moveBody; whether it arrives at that cell's centre. */
function walks(w: World, body: Body, c: number, dx: number, dy: number): boolean {
  const W = w.grid.w;
  const cx = c % W;
  const cy = (c - cx) / W;
  body.x = cx + 0.5;
  body.y = cy + 0.5;
  body.z = w.grid.floorH[c]!;
  for (let s = 0; s < WALK_STEPS; s++) moveBody(w, body, dx / WALK_STEPS, dy / WALK_STEPS);
  return Math.abs(body.x - (cx + dx + 0.5)) < 1e-9 && Math.abs(body.y - (cy + dy + 0.5)) < 1e-9;
}

/**
 * Floods the cells a body (radius, height) can stand in from `start` into `reach`, and returns the cells it adds: a
 * reached cell counts in every world the body fits it in (a lift rides with the body, or moves while it is away), and
 * a walk from its centre that arrives at a neighbour's reaches that one. Cells already in `reach` are not walked
 * again, nor is anything they reach.
 */
export function flood(worlds: readonly World[], start: number, radius: number, height: number, reach: Uint8Array): number[] {
  if (reach[start] === 1) return [];
  const W = worlds[0]!.grid.w;
  const body: Body = { x: 0, y: 0, z: 0, radius, height };
  const found = [start];
  reach[start] = 1;
  for (let q = 0; q < found.length; q++) {
    const c = found[q]!;
    for (const w of worlds) {
      if (!fits(w, c, height)) continue;
      for (const [dx, dy] of STEPS) {
        const n = c + dy * W + dx;
        if (reach[n] === 1 || !walks(w, body, c, dx, dy)) continue;
        reach[n] = 1;
        found.push(n);
      }
    }
  }
  return found;
}
