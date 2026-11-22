// The visibility rule (origin R8; plan: "Lighting and visibility"), pure, for
// the actor pass (task 1.4). Its inputs are what the sim knows about one
// creature on this tick: alerted (or attacking), its distance from the eye in
// cells, and its cell's static light. Dynamic lights never enter: they never
// change actor cells.
//
// - An unaware creature in total darkness (static light < L_DARK) beyond
//   D_CLOSE is hidden: the ambush.
// - Otherwise its shade comes from its cell's light under distance fog: the
//   brighter unaware shade at or above CREATURE_BRIGHT_LIGHT, never below
//   FLOOR_LEVEL.
// - An alerted creature is drawn at any distance in line of sight (beyond the
//   cast range too), uppercase, at the unaware shade + ALERT_SHADE_OFFSET for
//   the same light, which the palette tests hold to ALERT_STEP. The rule has
//   no history, so the tick a creature becomes alerted is the tick it shows
//   uppercase.
//
// The result packs into one small integer (no allocation per actor):
// VIS_HIDDEN, or shade | VIS_UPPER when uppercase.

import { FOG } from '../math/trig-table.gen.ts';
import { CREATURE_BRIGHT_LIGHT, D_CLOSE, FLOOR_LEVEL, FOG_SIZE, FOG_STEPS_PER_CELL, L_DARK } from '../tuning.ts';
import { ALERT_SHADE_OFFSET } from './palette.gen.ts';

export const VIS_HIDDEN = -1;
/** Set in a visible result when the letter is uppercase. */
export const VIS_UPPER = 4;
const SHADE_MASK = 3;

/** A static light under the fog at `dist` cells (any distance, +Infinity included). */
export const foggedLight = (light: number, dist: number): number => ((light * (FOG[Math.min(FOG_SIZE - 1, dist * FOG_STEPS_PER_CELL) | 0] ?? 0) + 127) / 255) | 0;

/** VIS_HIDDEN, or the shade (0–3) | VIS_UPPER for an alerted creature. */
export function creatureVisibility(alerted: boolean, dist: number, cellLight: number): number {
  if (!alerted && cellLight < L_DARK && dist > D_CLOSE) return VIS_HIDDEN;
  const base = foggedLight(cellLight, dist) >= CREATURE_BRIGHT_LIGHT ? 1 : 0;
  const unaware = base > FLOOR_LEVEL ? base : FLOOR_LEVEL;
  return alerted ? (unaware + ALERT_SHADE_OFFSET) | VIS_UPPER : unaware;
}

export const visShade = (v: number): number => v & SHADE_MASK;
export const visUpper = (v: number): boolean => v !== VIS_HIDDEN && (v & VIS_UPPER) !== 0;

/** Pickups keep a dim floor within D_CLOSE; beyond it, in total darkness, they are hidden. */
export const pickupVisible = (dist: number, cellLight: number): boolean => dist <= D_CLOSE || cellLight >= L_DARK;
