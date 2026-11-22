// The sim state and its one tick (task 0.9): the Phase 0 sim is the player
// stand-in (sim/player.ts), `use`, and doors and lifts (sim/world.ts). The
// Session, replay/run.ts and src/web/main.ts all step it through stepSim.
//
// Per tick, in order:
//   1. stepPlayer: turn by intent.turnBam, then walk and strafe;
//   2. use, edge-triggered (a tick with use = 1 after one with use = 0): the
//      first switch, door or lift within USE_REACH along the new yaw;
//   3. tickWorld: doors and lifts advance, never closing on the player; a lift
//      carries the player standing on it;
//   4. the muzzle light fades or, on fire, relights (sim/lights.ts); then the
//      tick count advances and the tick's LightEvents are emitted.
//
// encodeSim writes the whole state as deterministic little-endian bytes (the
// Session snapshot and simHash read them); decodeSimInto validates and restores
// them, and never throws. No wall clock, no Math.random. The light events are
// derived (sim/lights.ts emitLights): only the muzzle tick count is state, in
// byte 55, which stays 0 for a sim that never fires.

import type { Level } from '../level/format.ts';
import { createActorView, type ActorView } from '../render/contracts.ts';
import { BAM_TURN, simYaw } from '../math/angle.ts';
import { detSinCos } from '../math/detrig.ts';
import { fnv1a32, fnv1a32U16 } from '../math/hash.ts';
import { MUZZLE_TICKS } from '../tuning.ts';
import type { TickIntent } from './input.ts';
import { createLights, emitLights, stepMuzzle, type Lights } from './lights.ts';
import { createPlayer, stepPlayer, type Player } from './player.ts';
import { createWorld, tickWorld, useCell, useTarget, type Body, type World } from './world.ts';

export interface Sim {
  /** The parsed level, kept pristine (createWorld copies its grid). */
  readonly level: Level;
  readonly world: World;
  readonly player: Player;
  /** The bodies doors and lifts must not close on. */
  readonly bodies: readonly Body[];
  readonly seed: number;
  /** fnv1a32 of the pristine level, so a snapshot cannot restore into another level. */
  readonly levelHash: number;
  /** Ticks run since tick 0. */
  tick: number;
  /** The previous tick's use button (use is edge-triggered). */
  useHeld: 0 | 1;
  /** The Tag.key1..3 bits the player holds (none until pickups exist). */
  keys: number;
  /** Lamps, point lights and the muzzle light; events holds this tick's LightEvents. */
  readonly lights: Lights;
  /**
   * The actors the typesetter draws (render/contracts.ts ActorView), derived
   * from the sim state each tick; never encoded. Empty until creatures exist
   * (task 1.6 fills it).
   */
  readonly actors: ActorView;
  /** Scratch [sin, cos] for the use ray. */
  readonly sc: Float64Array;
}

export const SIM_STATE_VERSION = 1;
const MAGIC = [0x47, 0x53, 0x49, 0x4d] as const; // "GSIM"
const HEADER_BYTES = 60;
const MOVER_BYTES = 24;

function levelHash(level: Level): number {
  const g = level.grid;
  let h = fnv1a32(Uint8Array.of(g.w & 0xff, g.w >> 8, g.h & 0xff, g.h >> 8));
  h = fnv1a32U16(new Uint16Array(g.floorH.buffer, g.floorH.byteOffset, g.floorH.length), h);
  h = fnv1a32U16(new Uint16Array(g.ceilH.buffer, g.ceilH.byteOffset, g.ceilH.length), h);
  h = fnv1a32(g.tags, h);
  h = fnv1a32(g.wallMat, h);
  return fnv1a32(g.staticLight, h);
}

/** The player thing's position and facing (the centre of the map and east if none). */
function startOf(level: Level): { x: number; y: number; deg: number } {
  const p = level.things.find((t) => t.kind === 'player');
  return { x: p?.x ?? level.grid.w / 2, y: p?.y ?? level.grid.h / 2, deg: p?.deg ?? 0 };
}

/** The documented initial state: tick 0, the player on its thing, every door closed, every lift up. */
export function createSim(level: Level, seed: number): Sim {
  const world = createWorld(level);
  const st = startOf(level);
  const player = createPlayer(world, st.x, st.y, simYaw(Math.round((st.deg / 360) * BAM_TURN)));
  const sim: Sim = { level, world, player, bodies: [player.body], seed: seed >>> 0, levelHash: levelHash(level), tick: 0, useHeld: 0, keys: 0, lights: createLights(level), actors: createActorView(), sc: new Float64Array(2) };
  emitLights(sim.lights, sim.seed, 0, player.body.x, player.body.y);
  return sim;
}

/** Runs one tick. Allocates nothing. */
export function stepSim(sim: Sim, intent: TickIntent): void {
  const pl = sim.player;
  stepPlayer(sim.world, pl, intent);
  if (intent.use === 1 && sim.useHeld === 0) {
    detSinCos(pl.yaw, BAM_TURN, sim.sc);
    const cell = useTarget(sim.world, pl.body.x, pl.body.y, sim.sc[1] ?? 0, sim.sc[0] ?? 0);
    if (cell >= 0) useCell(sim.world, cell, sim.keys);
  }
  sim.useHeld = intent.use;
  tickWorld(sim.world, sim.bodies);
  stepMuzzle(sim.lights, intent.fire);
  sim.tick += 1;
  emitLights(sim.lights, sim.seed, sim.tick, pl.body.x, pl.body.y);
}

/** The size of encodeSim's output for this sim's level. */
export const simStateBytes = (sim: Sim): number => HEADER_BYTES + sim.world.movers.length * MOVER_BYTES + sim.world.grid.w * sim.world.grid.h * 4;

/** The whole sim state as deterministic bytes. */
export function encodeSim(sim: Sim): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(simStateBytes(sim));
  const v = new DataView(out.buffer);
  out.set(MAGIC, 0);
  v.setUint32(4, SIM_STATE_VERSION, true);
  v.setUint32(8, sim.levelHash, true);
  v.setUint32(12, sim.seed, true);
  v.setFloat64(16, sim.tick, true);
  const b = sim.player.body;
  v.setFloat64(24, b.x, true);
  v.setFloat64(32, b.y, true);
  v.setFloat64(40, b.z, true);
  v.setUint32(48, sim.player.yaw, true);
  v.setUint8(52, sim.useHeld);
  v.setUint8(53, sim.keys);
  v.setUint8(55, sim.lights.muzzle);
  v.setUint32(56, sim.world.movers.length, true);
  let o = HEADER_BYTES;
  for (const m of sim.world.movers) {
    v.setFloat64(o, m.travel, true);
    v.setFloat64(o + 8, m.timer, true);
    v.setUint8(o + 16, m.phase);
    o += MOVER_BYTES;
  }
  const g = sim.world.grid;
  for (let i = 0; i < g.floorH.length; i++, o += 2) v.setInt16(o, g.floorH[i] ?? 0, true);
  for (let i = 0; i < g.ceilH.length; i++, o += 2) v.setInt16(o, g.ceilH[i] ?? 0, true);
  return out;
}

export type SimDecode = { readonly ok: true } | { readonly ok: false; readonly reason: string };

const fail = (reason: string): SimDecode => ({ ok: false, reason });

/**
 * Restores `bytes` (from encodeSim of a sim of the same level) into `sim`.
 * Validates everything first: on failure the sim is untouched.
 */
export function decodeSimInto(sim: Sim, bytes: Uint8Array): SimDecode {
  if (bytes.length !== simStateBytes(sim)) return fail(`sim state must be ${simStateBytes(sim)} bytes for this level, got ${bytes.length}`);
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  for (let i = 0; i < MAGIC.length; i++) if (bytes[i] !== MAGIC[i]) return fail('not a sim state (bad magic)');
  if (v.getUint32(4, true) !== SIM_STATE_VERSION) return fail('unsupported sim state version');
  if (v.getUint32(8, true) !== sim.levelHash) return fail('sim state is for another level');
  if (v.getUint32(12, true) !== sim.seed) return fail('sim state is for another seed');
  if (v.getUint32(56, true) !== sim.world.movers.length) return fail('mover count differs');
  const tick = v.getFloat64(16, true);
  const x = v.getFloat64(24, true);
  const y = v.getFloat64(32, true);
  const z = v.getFloat64(40, true);
  const useHeld = v.getUint8(52);
  const keys = v.getUint8(53);
  const muzzle = v.getUint8(55);
  if (!Number.isSafeInteger(tick) || tick < 0) return fail('bad tick');
  if (![x, y, z].every(Number.isFinite)) return fail('bad player position');
  if (useHeld > 1 || keys > 0xff) return fail('bad flags');
  if (muzzle > MUZZLE_TICKS) return fail('bad muzzle light');
  let o = HEADER_BYTES;
  for (let k = 0; k < sim.world.movers.length; k++, o += MOVER_BYTES) {
    if (!Number.isFinite(v.getFloat64(o, true)) || !Number.isFinite(v.getFloat64(o + 8, true)) || v.getUint8(o + 16) > 3) return fail(`bad mover ${k}`);
  }
  // Valid: write.
  sim.tick = tick;
  sim.player.body.x = x;
  sim.player.body.y = y;
  sim.player.body.z = z;
  sim.player.yaw = simYaw(v.getUint32(48, true));
  sim.useHeld = useHeld === 1 ? 1 : 0;
  sim.keys = keys;
  sim.lights.muzzle = muzzle;
  o = HEADER_BYTES;
  for (const m of sim.world.movers) {
    m.travel = v.getFloat64(o, true);
    m.timer = v.getFloat64(o + 8, true);
    m.phase = v.getUint8(o + 16) as typeof m.phase;
    o += MOVER_BYTES;
  }
  const g = sim.world.grid;
  for (let i = 0; i < g.floorH.length; i++, o += 2) g.floorH[i] = v.getInt16(o, true);
  for (let i = 0; i < g.ceilH.length; i++, o += 2) g.ceilH[i] = v.getInt16(o, true);
  emitLights(sim.lights, sim.seed, sim.tick, x, y);
  return { ok: true };
}

/** The per-tick sim hash: fnv1a32 of encodeSim. */
export const simHash = (sim: Sim): number => fnv1a32(encodeSim(sim));
