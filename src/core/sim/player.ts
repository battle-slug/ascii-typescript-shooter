// The player stand-in (task 0.8): just enough sim to walk and turn the
// placeholder view until the real player and actors exist (sim/actors.ts).
//
// Per tick: the yaw turns by intent.turnBam first, then the body moves by
// PLAYER_WALK_PER_TICK along the new yaw (move) and its screen-right
// perpendicular (strafe, an amount: a multiple of 1/8 of it), √½ on both axes
// when both are held, so no diagonal is faster than a walk, through world.ts
// moveBody (walls, steps, headroom). Yaw 0 faces east (+x); a growing
// yaw turns clockwise on the map (y south), which is screen-right, matching
// render/projection.ts. Direction comes from math/detrig.ts: no Math.sin.

import { BAM_TURN, type SimYaw } from '../math/angle.ts';
import { detSinCosIn } from '../math/detrig.ts';
import type { Pose } from '../render/contracts.ts';
import { EYE_HEIGHT, PLAYER_HEIGHT, PLAYER_RADIUS, PLAYER_WALK_PER_TICK } from '../tuning.ts';
import type { TickIntent } from './input.ts';
import { floorUnder, moveBodyIn, type Body, type World } from './world.ts';

/** WorldGrid heights are in 1/16 cell. */
const HEIGHT_UNITS = 16;

export interface Player {
  readonly body: Body;
  yaw: SimYaw;
  /** Scratch: [sin, cos] of the yaw, then the step [dx, dy] for moveBodyIn. */
  readonly sc: Float64Array;
}

/** A player standing at (x, y) on the highest floor under it. */
export function createPlayer(world: World, x: number, y: number, yaw: SimYaw): Player {
  const z = floorUnder(world, x, y, PLAYER_RADIUS);
  return { body: { x, y, z, radius: PLAYER_RADIUS, height: PLAYER_HEIGHT }, yaw, sc: new Float64Array(2) };
}

/** Advances the player by one tick of intent. */
export function stepPlayer(world: World, pl: Player, intent: TickIntent): void {
  // math/angle.ts addYaw, written out: the uint32 yaw never crosses a call (it would be boxed).
  pl.yaw = ((pl.yaw + (intent.turnBam | 0)) >>> 0) as SimYaw;
  const { move, strafe } = intent;
  if (move === 0 && strafe === 0) return;
  pl.sc[0] = pl.yaw;
  detSinCosIn(pl.sc, BAM_TURN);
  const s = pl.sc[0] ?? 0;
  const c = pl.sc[1] ?? 0;
  const k = move !== 0 && strafe !== 0 ? PLAYER_WALK_PER_TICK * Math.SQRT1_2 : PLAYER_WALK_PER_TICK;
  // Forward is (c, s); screen-right is the forward turned a quarter clockwise, (−s, c).
  // The step goes through the scratch (a double call argument is boxed when not inlined).
  pl.sc[0] = k * (move * c - strafe * s);
  pl.sc[1] = k * (move * s + strafe * c);
  moveBodyIn(world, pl.body, pl.sc);
}

/** The eye pose for the caster. */
export const playerPose = (pl: Player): Pose => poseInto(pl, { x: 0, y: 0, eyeZ: 0 });

/** Writes the eye pose into `out` (the per-frame path reuses one object). */
export function poseInto(pl: Player, out: { x: number; y: number; eyeZ: number }): Pose {
  out.x = pl.body.x;
  out.y = pl.body.y;
  out.eyeZ = (pl.body.z + EYE_HEIGHT) / HEIGHT_UNITS;
  return out;
}
