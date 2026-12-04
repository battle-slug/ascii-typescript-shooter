// The sim state and its one tick: the player stand-in (sim/player.ts), `use`,
// doors and lifts (sim/world.ts), and the stand-in creatures, weapons,
// projectiles and pickups (sim/actors.ts, task 1.6). The Session,
// replay/run.ts and src/web/main.ts all step it through stepSim.
//
// Per tick, in order (a dead player skips 0 to 3), after clearing the last
// tick's shot report and hit count (sim/actors.ts clearShotReport, before the
// alive gate, so they hold this tick's shot, shell stops and landed hits only,
// a dead player's ticks too):
//   0. immortal mode, toggled on the rising edge of intent.toggleImmortal (a
//      tick with 1 after one with 0, as use is): first in the tick, so every
//      hit later in it (steps 5 and 7) and the pickups (step 9) already see
//      the new mode: the switch-on tick takes no health or armor pickup, and
//      the switch-off tick takes one as normal mode does; a dead player's
//      toggle does nothing;
//   1. stepPlayer: turn by intent.turnBam, then walk and strafe; then the
//      weapon (sim/actors.ts selectWeapon): the rifle takes over a launcher
//      left under LAUNCHER_AMMO rounds or a bomb left under BOMB_AMMO, neither
//      of which can fire, and intent.weapon selects one, the launcher only
//      from LAUNCHER_AMMO rounds and the bomb only from BOMB_AMMO;
//   2. use, edge-triggered (a tick with use = 1 after one with use = 0): the
//      first switch, door or lift within USE_REACH along the new yaw; a
//      locked door started from rest takes its key here (sim/world.ts
//      useCell), so the state after the tick holds the key gone and the door
//      rising;
//   3. the player's weapon fires, or the fist strikes, or a bomb is thrown
//      (damage and deaths resolve here, but a bomb's, in step 5);
//   4. tickWorld: doors and lifts advance, a door to its full travel, where
//      it stays open, and a lift never rising into a body; a lift carries the
//      bodies standing on it;
//   5. projectiles move and hit; a bomb that meets a floor bursts, and its
//      blast kills every live creature within BOMB_RADIUS;
//   6. on ticks that are a multiple of FLOW_REFRESH_TICKS, the flow field is
//      rebuilt from the player's cells;
//   7. creatures: awareness (line of sight), attacks (the spitter's wind-up
//      and throw), chasing, then the hitscan warnings resolve (sim/warn.ts:
//      cancels and shots free their slots, the FIFO head is granted; the
//      shots land) and separation;
//   8. projectile spawners (sim/actors.ts stepSpawners), for the tick about to begin;
//   9. pickups, no health or armor pickup while immortal mode is on (nothing
//      changes health or armor then), then the drops killed creatures leave
//      (a kill in step 3 or 5 can be taken here, on its own tick; a shut door
//      holds one in its cell, which only a restored state can hold, an opened
//      door never shutting);
//  9b. the slow refill (sim/actors.ts stepRefill): a live player out of ammo
//      counts the ticks, and REFILL_TICKS after ammo first read 0 gets
//      REFILL_AMMO rounds; any ammo, step 9's included, ends the count, and a
//      dead player's stops where it was;
//  10. the muzzle light fades or, on a shot, relights (sim/lights.ts); then the
//      tick count advances, the tick's LightEvents are emitted, and the
//      ActorView, ProjectileView and PickupView are filled.
//
// encodeSim writes the whole state as deterministic little-endian bytes (the
// Session snapshot and simHash read them): the header, the movers, the grid's
// heights, then the actor state (sim/actors.ts). decodeSimInto validates and
// restores them, and never throws. No wall clock, no Math.random. The light
// events, the ActorView and the shot report are derived (decodeSimInto clears
// the report): only the muzzle tick count is light state, in byte 55, which
// stays 0 for a sim that never fires. The header's flags: byte 52 the previous
// tick's use, 53 the keys held, 54 the previous tick's immortal toggle (0 in a
// stream that never toggles, so the state and its hash are unchanged there, and
// a state from before it restores as 0).

import type { Level } from '../level/format.ts';
import { createActorView, createPickupView, createProjectileView, MAX_ACTORS, type ActorView, type PickupView, type ProjectileView } from '../render/contracts.ts';
import { BAM_TURN, simYaw } from '../math/angle.ts';
import { detSinCosIn } from '../math/detrig.ts';
import { fnv1a32, fnv1a32U16 } from '../math/hash.ts';
import { FLOW_REFRESH_TICKS, MAX_PROJECTILES, MUZZLE_TICKS } from '../tuning.ts';
import {
  ACTOR_HEADER_BYTES,
  actorStateBytes,
  checkActors,
  clearShotReport,
  createActorState,
  CREATURE_BYTES,
  decodeActors,
  encodeActors,
  fillActorView,
  fillPickupView,
  fillProjectileView,
  playerFire,
  refreshFlow,
  selectWeapon,
  stepCreatures,
  stepProjectiles,
  stepRefill,
  stepSpawners,
  takePickups,
  type ActorState,
} from './actors.ts';
import type { TickIntent } from './input.ts';
import { createLights, emitLights, stepMuzzle, type Lights } from './lights.ts';
import { createPlayer, stepPlayer, type Player } from './player.ts';
import { warnStateBytes } from './warn.ts';
import { createWorld, MoverPhase, tickWorld, useCell, useTarget, type Body, type Mover, type World } from './world.ts';

export interface Sim {
  /** The parsed level, kept pristine (createWorld copies its grid). */
  readonly level: Level;
  readonly world: World;
  readonly player: Player;
  /** The bodies a returning lift must not crush and a moving one carries: the player, then the live creatures. */
  readonly bodies: Body[];
  readonly seed: number;
  /** fnv1a32 of the pristine level, so a snapshot cannot restore into another level. */
  readonly levelHash: number;
  /** Ticks run since tick 0. */
  tick: number;
  /** The previous tick's use button (use is edge-triggered). */
  useHeld: 0 | 1;
  /** The previous tick's immortal toggle (toggleImmortal is edge-triggered, as use is). */
  immortalHeld: 0 | 1;
  /** The Tag.key1..3 bits the player holds: key pickups set them (step 9), and the use that opens a locked door clears its key's (step 2). */
  keys: number;
  /** Lamps, point lights and the muzzle light; events holds this tick's LightEvents. */
  readonly lights: Lights;
  /** Creatures, projectiles, pickups and the player's combat state (sim/actors.ts). */
  readonly act: ActorState;
  /**
   * The actors the typesetter draws (render/contracts.ts ActorView): the live
   * creatures, derived from the sim state each tick; never encoded.
   */
  readonly actors: ActorView;
  /** The live projectiles with their world-space history, and the pickups still in the world, the drops kills left among them (derived, never encoded). */
  readonly projectiles: ProjectileView;
  readonly pickups: PickupView;
  /** Scratch [sin, cos] for the use ray. */
  readonly sc: Float64Array;
}

export const SIM_STATE_VERSION = 3;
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

/** Sim overrides for tests only (the game never passes any). */
export interface SimTestOverrides {
  /** Ticks from warning to shot instead of WARN_TICKS: the unwarned-hit detector's negative control. */
  readonly warnTicks?: number;
}

/** The documented initial state: tick 0, the player on its thing, every door closed, every lift up. */
export function createSim(level: Level, seed: number, test: SimTestOverrides = {}): Sim {
  const world = createWorld(level);
  const st = startOf(level);
  const player = createPlayer(world, st.x, st.y, simYaw(Math.round((st.deg / 360) * BAM_TURN)));
  const act = createActorState(level, world, test.warnTicks);
  const sim: Sim = {
    level,
    world,
    player,
    bodies: [player.body, ...act.cBody],
    seed: seed >>> 0,
    levelHash: levelHash(level),
    tick: 0,
    useHeld: 0,
    immortalHeld: 0,
    keys: 0,
    lights: createLights(level),
    act,
    actors: createActorView(Math.max(MAX_ACTORS, act.n)),
    projectiles: createProjectileView(MAX_PROJECTILES),
    // Every level pickup and every creature's drop at once: none is ever left out, and the typesetter's pickup-form
    // latch, sized from it (session.ts), never grows.
    pickups: createPickupView(act.nPickups + act.n),
    sc: new Float64Array(2),
  };
  refreshFlow(act, world, player.body);
  emitLights(sim.lights, sim, player.body);
  fillViews(sim);
  return sim;
}

/** Runs one tick. Allocates nothing. */
export function stepSim(sim: Sim, intent: TickIntent): void {
  const pl = sim.player;
  const act = sim.act;
  clearShotReport(act);
  let fired: 0 | 1 = 0;
  if (act.health > 0) {
    if (intent.toggleImmortal === 1 && sim.immortalHeld === 0) act.immortal = act.immortal === 1 ? 0 : 1;
    stepPlayer(sim.world, pl, intent);
    selectWeapon(act, intent.weapon);
    if (intent.use === 1 && sim.useHeld === 0) {
      sim.sc[0] = pl.yaw;
      detSinCosIn(sim.sc, BAM_TURN);
      const cell = useTarget(sim.world, pl.body.x, pl.body.y, sim.sc[1] ?? 0, sim.sc[0] ?? 0);
      if (cell >= 0) sim.keys = useCell(sim.world, cell, sim.keys);
    }
    fired = playerFire(act, sim.world, pl.body, pl, intent.fire, sim.bodies);
  }
  sim.useHeld = intent.use;
  sim.immortalHeld = intent.toggleImmortal === 1 ? 1 : 0;
  tickWorld(sim.world, sim.bodies);
  stepProjectiles(act, sim.world, pl.body, sim.bodies);
  if (sim.tick % FLOW_REFRESH_TICKS === 0) refreshFlow(act, sim.world, pl.body);
  stepCreatures(act, sim.world, pl.body);
  stepSpawners(act, sim.world, pl.body, sim.tick + 1);
  sim.keys = takePickups(act, sim.world.grid, pl.body, sim.keys);
  stepRefill(act);
  stepMuzzle(sim.lights, fired);
  sim.tick += 1;
  emitLights(sim.lights, sim, pl.body);
  fillViews(sim);
}

/** The derived views the typesetter draws: creatures, projectiles, pickups. */
function fillViews(sim: Sim): void {
  fillActorView(sim.act, sim.actors);
  fillProjectileView(sim.act, sim.projectiles);
  fillPickupView(sim.act, sim.world, sim.pickups);
}

/** The size of encodeSim's output for this sim's level. */
export const simStateBytes = (sim: Sim): number => actorsOffset(sim) + actorStateBytes(sim.act);

/** Where the actor state starts in encodeSim's output. */
const actorsOffset = (sim: Sim): number => HEADER_BYTES + sim.world.movers.length * MOVER_BYTES + sim.world.grid.w * sim.world.grid.h * 4;

/** [offset, length] of the warning block in encodeSim's output (tests corrupt it). */
export const warnByteRange = (sim: Sim): readonly [number, number] => [actorsOffset(sim) + ACTOR_HEADER_BYTES + sim.act.n * CREATURE_BYTES, warnStateBytes(sim.act.warn)];

/** Where creature i's record starts in encodeSim's output (tests corrupt it). */
export const creatureByteOffset = (sim: Sim, i: number): number => actorsOffset(sim) + ACTOR_HEADER_BYTES + i * CREATURE_BYTES;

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
  v.setUint8(54, sim.immortalHeld);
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
  encodeActors(sim.act, v, o);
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
  const immortalHeld = v.getUint8(54);
  const muzzle = v.getUint8(55);
  if (!Number.isSafeInteger(tick) || tick < 0) return fail('bad tick');
  if (![x, y, z].every(Number.isFinite)) return fail('bad player position');
  if (useHeld > 1 || immortalHeld > 1 || keys > 0xff) return fail('bad flags');
  if (muzzle > MUZZLE_TICKS) return fail('bad muzzle light');
  // Each mover's record must hold a state some tick can reach (sim/world.ts), or the state is refused: its travel and
  // timer finite and the travel within 0..span; a phase its kind runs through (a door: rest, active and open, never
  // waiting or returning, its timer never set; a lift: rest, active, wait and returning), open only at the full travel
  // and rest only at travel 0; and each of its cells' restored height the one its travel gives (applyMover: a door's
  // ceiling, a lift's floor, as the Int16Array stores it), read from the bytes before anything is written. An open
  // door never writes its cells again, so one restored shut would stay shut for the session.
  let o = HEADER_BYTES;
  const floorAt = HEADER_BYTES + sim.world.movers.length * MOVER_BYTES;
  const ceilAt = floorAt + 2 * sim.world.grid.w * sim.world.grid.h;
  for (let k = 0; k < sim.world.movers.length; k++, o += MOVER_BYTES) {
    const m = sim.world.movers[k] as Mover;
    const travel = v.getFloat64(o, true);
    const timer = v.getFloat64(o + 8, true);
    const phase = v.getUint8(o + 16);
    const door = m.kind === 'door';
    let bad = !Number.isFinite(travel) || !Number.isFinite(timer) || travel < 0 || travel > m.span || phase > MoverPhase.open;
    bad ||= door ? phase === MoverPhase.wait || phase === MoverPhase.returning || timer !== 0 || (phase === MoverPhase.open && travel !== m.span) : phase === MoverPhase.open;
    bad ||= phase === MoverPhase.rest && travel !== 0;
    for (let c = 0; c < m.cells.length && !bad; c++) {
      const i = m.cells[c] ?? 0;
      const rest = m.rest[c] ?? 0;
      const away = m.away[c] ?? 0;
      const h = door ? rest + Math.min(travel, away - rest) : rest - Math.min(travel, rest - away);
      bad = v.getInt16((door ? ceilAt : floorAt) + 2 * i, true) !== (h << 16) >> 16;
    }
    if (bad) return fail(`bad mover ${k}`);
  }
  const actorsBad = checkActors(sim.act, v, actorsOffset(sim));
  if (actorsBad !== null) return fail(actorsBad);
  // Valid: write.
  sim.tick = tick;
  sim.player.body.x = x;
  sim.player.body.y = y;
  sim.player.body.z = z;
  sim.player.yaw = simYaw(v.getUint32(48, true));
  sim.useHeld = useHeld === 1 ? 1 : 0;
  sim.immortalHeld = immortalHeld === 1 ? 1 : 0;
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
  decodeActors(sim.act, v, o, sim.player.body, sim.bodies);
  emitLights(sim.lights, sim, { x, y });
  fillViews(sim);
  return { ok: true };
}

/** The per-tick sim hash: fnv1a32 of encodeSim. */
export const simHash = (sim: Sim): number => fnv1a32(encodeSim(sim));
