// The stand-in content and AI (task 1.6; origin R24; plan: "Actor channel").
// Everything here is sim state in typed arrays, sized at level load, so a tick
// allocates nothing. sim/state.ts calls it in this order each tick:
//
//   1. selectWeapon, then playerFire. The rifle takes over a launcher left
//      under LAUNCHER_AMMO rounds, or a bomb left under BOMB_AMMO, neither of
//      which can fire, on the tick after its last shell or throw; a press of 2
//      under LAUNCHER_AMMO, or of 4 under BOMB_AMMO, is refused, and nothing
//      switches back. Then the selected weapon fires while fire is held, once
//      per period, if there is ammo. Weapon 1 (rapid-fire hitscan) damages the
//      nearest creature on the aim line that the player can see; weapon 2
//      launches a projectile (aimed vertically at that creature, if any), and
//      only into a free projectile slot: with every slot in use it does not
//      fire at all (no ammo, no cooldown), so a held fire tries again next
//      tick. A shot is a noise: unaware creatures within NOISE_RANGE are
//      alerted. Weapon 3, the fist, strikes behind the same gate at any ammo,
//      once per FIST_PERIOD_TICKS on the shared cooldown: its blow lands at
//      once on that same nearest creature when it stands within FIST_REACH
//      along the aim, for FIST_DAMAGE. A strike costs no ammo, is no shot (no
//      report, no muzzle light) and makes no noise; the strike bit marks the
//      last attack as the fist's, and a gun's shot clears it. Weapon 4, the
//      bomb (R24, at the user's request), is thrown as the launcher fires, for
//      BOMB_AMMO rounds once per BOMB_PERIOD_TICKS: a projectile of the
//      player's that does no damage, from the eye along the aim at BOMB_SPEED,
//      its start falling just enough to land at that creature's feet, and never
//      rising. A throw is reported and is a noise, but lights no muzzle.
//   2. (tickWorld: doors and lifts, sim/world.ts.)
//   3. stepProjectiles: each projectile moves in substeps of PROJECTILE_STEP,
//      dies on a wall, floor or ceiling, or hits a body (the player's hit
//      creatures, the creatures' hit the player) for its damage. A bomb falls
//      BOMB_FALL faster every tick and passes every body: a cell that stops it
//      (a wall, a shut door, a riser, the grid's edge) drops it at its foot,
//      and it bursts on the floor of its own cell. Its blast kills every live
//      creature within BOMB_RADIUS of the burst, whatever stands between,
//      through damageCreature, and the boom is a noise; it never hurts the
//      player.
//   4. refreshFlow, every FLOW_REFRESH_TICKS ticks: the shared flow field
//      (sim/flow.ts) from the cells the player overlaps.
//   5. stepCreatures, per creature in index order:
//      - unaware until it sees the player (line of sight, sim/los.ts, eye to
//        eye, in its front half-plane), is hurt, or hears a shot; then alerted
//        for good;
//      - an alerted creature with line of sight and no cooldown starts its
//        attack: the wind-up, one clear state (CreatureState.attacking,
//        AlertState.attacking in the ActorView). The spitter's lasts
//        SPITTER_WINDUP_TICKS, then it throws a dodgeable projectile at where
//        the player is; losing line of sight cancels it. The gunner's wind-up
//        is its hitscan warning (sim/warn.ts, task 1.5): it asks for one of
//        WARN_MAX warn slots and waits, chasing, in the FIFO until it gets one;
//        the warning lasts WARN_TICKS, then its shot lands (recorded in
//        hitBy); losing sight, or dying, cancels it, with a REWARN_COOLDOWN.
//        Then a cooldown, during which it chases.
//      - otherwise it chases: towards the neighbour cell one step nearer on the
//        flow field, or straight at the player in the player's cell (or when it
//        sees the player but the field does not reach it), keeping
//        CREATURE_KEEP_GAP off the player's circle;
//      then the warnings resolve (sim/warn.ts: cancels and shots free their
//      slots, then the FIFO head is granted), then separation: overlapping
//      creatures push each other apart (half the overlap each, through
//      moveBody), and off the player, so a horde never stacks in one cell.
//   6. stepSpawners: each spawner thing throws a creature-side projectile
//      along its facing every SPAWNER_PERIOD_TICKS (staggered), while it sees
//      the live player within SPAWNER_RANGE. Spawners hold no state.
//   7. takePickups: health, ammo and armor when the player can use them (up to
//      their caps; never health or armor in immortal mode), and a key when no
//      key of its kind is held: it sets its Tag bit in sim.keys, and a second
//      key of the kind stays on the floor, as health does at full health,
//      until the use that opens a locked door (sim/world.ts useCell) has taken
//      the one held, so each key opens a door. Then the dead creatures' drops,
//      each AMMO_DROP rounds taken as an ammo pickup is, and held while a shut
//      door is over one (which only a restored state can hold: an opened door
//      never shuts again, and a drop lies where its creature fell, in an open
//      cell).
//   8. stepRefill: a live player out of ammo counts the ticks, and
//      REFILL_TICKS after ammo first read 0 gets REFILL_AMMO rounds, again
//      while it stays dry. Any ammo ends the count; a dead player's stops.
//
// Damage: armor takes 1/ARMOR_ABSORB_DIVISOR of a hit (floored) while it lasts.
// A creature at 0 health is dead: it leaves the ActorView and sim.bodies, and
// its drop lies where it fell, whatever killed it, until the player takes it
// (it never expires; cDrop marks it taken). A player at 0 health is dead:
// sim/state.ts stops moving, using and firing.
// In immortal mode (ActorState.immortal, toggled by sim/state.ts) nothing
// changes the player's health or armor (requirement R22, at the user's
// request), so the player cannot die and leaves the mode with the health and
// armor it entered with. A hit lowers neither, but it still lands: a
// projectile is consumed and a gunner's hit recorded in hitBy. No health or
// armor pickup is taken: it stays on the floor, as a health pickup does at
// full health, until the player is mortal again. Ammo, keys and drops are
// taken as in normal mode.
//
// The shot report (derived, never encoded, like hitBy): this tick's player
// shot, written by playerFire (the weapon, its aim target, the shell's or the
// bomb's slot, and where autoaim aimed), and the stops of the player's shells
// and bombs, written by stepProjectiles (the slot and the stop point, whatever
// stopped it; a bomb's is its burst). sim/
// state.ts clears it first in every tick, and decodeActors on a restore; the
// Session's shot record (render/shot-record.ts) reads it after every tick. Only
// these two steps know it: later in the tick the creatures move, a kill takes
// the target out of `bodies`, and a creature's projectile may take a freed slot.
// With it, hurtN: this tick's hits that landed on the live player, from every
// source (a gunner's shot, a spit, a spawner's projectile; immortal mode's
// too), counted in damagePlayer, the one place a hit on the player lands, and
// cleared with the report. A player hit leaves no other trace a later reader
// can trust: a projectile's hit is in no report, immortal mode moves neither
// health nor armor, and a same-tick pickup can undo the drop. The Session's hit
// record (render/hit-record.ts) reads it after every tick (the frame border).
// Beside it, hurtDamage and hurtAbsorb sum the same hits' damage and the share
// of it armor would take (each hit's floor(damage / ARMOR_ABSORB_DIVISOR),
// before the armor left caps it), so a reader knows what the tick's hits took
// or, in immortal mode, would have taken: armor takes min(hurtAbsorb, the
// armor) whatever their order, and health the rest.
//
// Entity ids: creature k is 1 + k; projectile slot s is 1 + n + s; pickup j is
// 1 + n + MAX_PROJECTILES + j (n = creatures), and creature k's drop continues
// that range as pickup nPickups + k. The ActorView rows are the live creatures
// in index order.

import type { Level } from '../level/format.ts';
import { BAM_TURN, type SimYaw } from '../math/angle.ts';
import { detSinCos, detSinCosIn } from '../math/detrig.ts';
import { AlertState, isClosed, PickupKind, Species, Tag, TRAIL_SLOTS, type ActorView, type PickupKindId, type PickupView, type ProjectileView, type SpeciesId, type WorldGrid } from '../render/contracts.ts';
import {
  AMMO_DROP,
  AMMO_MAX,
  AMMO_PICKUP,
  ARMOR_ABSORB_DIVISOR,
  ARMOR_MAX,
  ARMOR_PICKUP,
  BOMB_AMMO,
  BOMB_FALL,
  BOMB_PERIOD_TICKS,
  BOMB_RADIUS,
  BOMB_SPEED,
  CREATURE_EYE_HEIGHT,
  CREATURE_HEIGHT,
  CREATURE_KEEP_GAP,
  CREATURE_RADIUS,
  EYE_HEIGHT,
  FIST_DAMAGE,
  FIST_PERIOD_TICKS,
  FIST_REACH,
  GUNNER_COOLDOWN_TICKS,
  GUNNER_DAMAGE,
  GUNNER_HEALTH,
  GUNNER_SPEED,
  HEALTH_PICKUP,
  LAUNCHER_AMMO,
  LAUNCHER_DAMAGE,
  LAUNCHER_PERIOD_TICKS,
  LAUNCHER_SPEED,
  MAX_PROJECTILES,
  NOISE_RANGE,
  PICKUP_RADIUS,
  PLAYER_HEIGHT,
  PLAYER_MAX_HEALTH,
  PLAYER_START_AMMO,
  PROJECTILE_RADIUS,
  PROJECTILE_STEP,
  PROJECTILE_TTL_TICKS,
  REFILL_AMMO,
  REFILL_TICKS,
  RIFLE_AMMO,
  RIFLE_DAMAGE,
  RIFLE_PERIOD_TICKS,
  SPAWNER_DAMAGE,
  SPAWNER_PERIOD_TICKS,
  SPAWNER_RANGE,
  SPAWNER_SPEED,
  SPAWNER_STAGGER_TICKS,
  SPAWNER_Z,
  SPIT_DAMAGE,
  SPIT_SPEED,
  SPITTER_COOLDOWN_TICKS,
  SPITTER_HEALTH,
  SPITTER_SPEED,
  SPITTER_WINDUP_TICKS,
  WARN_MAX,
  WARN_TICKS,
} from '../tuning.ts';
import { buildFlowField, createFlowField, FLOW_UNREACHED, flowStep, type FlowField } from './flow.ts';
import { lineOfSight, LOS_SLOTS, LOS_X0, LOS_X1, LOS_Y0, LOS_Y1, LOS_Z0, LOS_Z1 } from './los.ts';
import { checkWarn, createWarnState, decodeWarn, encodeWarn, leaveQueue, requestWarn, resolveWarnings, Warn, warnSlotOf, warnStateBytes, type WarnState } from './warn.ts';
import { floorUnder, floorUnderIn, moveBody, type Body, type World } from './world.ts';

export const CreatureState = Object.freeze({
  unaware: 0,
  alerted: 1,
  attacking: 2,
  dead: 3,
} as const);
export type CreatureStateId = (typeof CreatureState)[keyof typeof CreatureState];

export { PickupKind, type PickupKindId };

/** Pickup kind names by id (the level's thing kinds). */
export const PICKUP_NAMES = Object.freeze(['health', 'ammo', 'armor', 'key1', 'key2', 'key3'] as const);
const KEY_BIT = Uint8Array.of(0, 0, 0, Tag.key1, Tag.key2, Tag.key3);

/** Per species: health, speed, wind-up and cooldown ticks. */
const S_HEALTH = Int32Array.of(GUNNER_HEALTH, SPITTER_HEALTH);
const S_SPEED = Float64Array.of(GUNNER_SPEED, SPITTER_SPEED);
const S_WINDUP = Int32Array.of(WARN_TICKS, SPITTER_WINDUP_TICKS);
const S_COOLDOWN = Int32Array.of(GUNNER_COOLDOWN_TICKS, SPITTER_COOLDOWN_TICKS);

export interface ActorState {
  // The player's combat state.
  health: number;
  armor: number;
  ammo: number;
  /** The selected weapon: 1 the rapid-fire hitscan, 2 the projectile launcher, 3 the fist, 4 the bomb. */
  weapon: 1 | 2 | 3 | 4;
  /** Ticks until the weapon may fire again. */
  fireCooldown: number;
  /**
   * Immortal mode: 1 while on (sim/state.ts toggles it), when nothing changes health or armor: no hit lowers them, and
   * no health or armor pickup is taken. Off at every start.
   */
  immortal: 0 | 1;
  /** The refill count: ticks the live player has been out of ammo, 0 to REFILL_TICKS; 0 whenever ammo is above 0. */
  refillT: number;
  /** The strike bit: 1 while the player's last attack was the fist's strike, 0 after a gun's shot. */
  struck: 0 | 1;

  /** Creatures, by index (the level's gunner and spitter things in order). */
  readonly n: number;
  readonly cSpecies: Uint8Array;
  readonly cId: Uint16Array;
  readonly cBody: readonly Body[];
  /** The facing an unaware creature looks along (its thing's degrees). */
  readonly cFaceX: Float64Array;
  readonly cFaceY: Float64Array;
  readonly cHealth: Int32Array;
  readonly cState: Uint8Array;
  /** 1 once the ammo a dead creature dropped where it fell is taken; only a dead creature's can be. */
  readonly cDrop: Uint8Array;
  /**
   * Where each dead creature fell, its drop's point: the body's x and y at death, 0 while alive (derived, never
   * encoded: damageCreature writes them, and decodeActors from the decoded bodies). Copies, so the drop's readers
   * every tick take them from typed arrays.
   */
  readonly dX: Float64Array;
  readonly dY: Float64Array;
  /** Ticks into the wind-up while attacking. */
  readonly cAttackT: Int32Array;
  readonly cCooldown: Int32Array;
  /** This tick's line of sight to the player, and dead bits (sim/warn.ts inputs). */
  readonly cSees: Uint8Array;
  readonly cDead: Uint8Array;
  /** The hitscan warnings (sim/warn.ts). */
  readonly warn: WarnState;
  /** This tick's hitscan hits on the player: the attackers' entity ids (derived, never encoded). */
  readonly hitBy: Uint16Array;
  hitN: number;

  /**
   * This tick's player shot (derived, never encoded; cleared first in every tick and on decode, see the header): the
   * weapon that fired (0 none, a fist's strike included: it is no shot; 1 the rifle, 2 the launcher, 4 the bomb's
   * throw), its aim target's creature index (−1 for none), the shell's or the bomb's projectile slot (−1 for the
   * rifle), and in shotAt (SHOT_X..SHOT_TARGET_Z) the shooter's x, y and eye z, the target's distance along the aim
   * and its mid-height, where autoaim aimed (z in 1/16 cell; 0 and 0 without a target).
   */
  shotWeapon: 0 | 1 | 2 | 4;
  shotTarget: number;
  shotSlot: number;
  readonly shotAt: Float64Array;
  /** This tick's stops of the player's shells and bombs (derived, never encoded): endN of them, their slots and per stop [x, y, z] (z in 1/16 cell). */
  readonly endSlot: Uint8Array;
  readonly endAt: Float64Array;
  endN: number;
  /**
   * This tick's hits that landed on the live player, from every source, immortal mode's included (derived, never
   * encoded; cleared with the shot report, see the header). None counts once the player is dead, so on the death tick a
   * gunner shot after the killing one is in hitBy but not here.
   */
  hurtN: number;
  /**
   * The same hits' damage, summed, and the share of it armor would take, each hit's floor(damage /
   * ARMOR_ABSORB_DIVISOR) summed before the armor left caps it (derived, never encoded; cleared with hurtN). Armor takes
   * a hit's share while it lasts, so the tick's hits take min(hurtAbsorb, the armor before them) from armor and the
   * rest of hurtDamage from health, whatever their order: what they would have taken in immortal mode too, which
   * applies neither.
   */
  hurtDamage: number;
  hurtAbsorb: number;

  /** Projectile slots (MAX_PROJECTILES); positions in cells, z in 1/16 cell, velocities per tick. */
  readonly pAlive: Uint8Array;
  readonly pFromPlayer: Uint8Array;
  readonly pX: Float64Array;
  readonly pY: Float64Array;
  readonly pZ: Float64Array;
  readonly pVX: Float64Array;
  readonly pVY: Float64Array;
  readonly pVZ: Float64Array;
  readonly pTtl: Int32Array;
  readonly pDamage: Int32Array;

  /** Pickups, by index (the level's pickup things in order). */
  readonly nPickups: number;
  readonly kKind: Uint8Array;
  readonly kX: Float64Array;
  readonly kY: Float64Array;
  readonly kTaken: Uint8Array;

  /**
   * Projectile spawners (the level's spawner things in order): position, eye
   * (a body for line of sight) and facing. Constant: a spawner has no state.
   */
  readonly nSpawners: number;
  readonly sBody: readonly Body[];
  readonly sDirX: Float64Array;
  readonly sDirY: Float64Array;

  readonly flow: FlowField;
  /** Line-of-sight endpoints (sim/los.ts) and [sin, cos] scratch. */
  readonly los: Float64Array;
  readonly sc: Float64Array;
  /** The pickup view's circle for sim/world.ts floorUnderIn: x, y and the radius. */
  readonly floorAt: Float64Array;
}

/** Slots of ActorState.shotAt: the shooter's x, y and eye z, the target's distance along the aim, its mid-height. */
export const SHOT_X = 0;
export const SHOT_Y = 1;
export const SHOT_EYE_Z = 2;
export const SHOT_ALONG = 3;
export const SHOT_TARGET_Z = 4;
export const SHOT_AT_SLOTS = 5;

const SPECIES_OF_KIND = { gunner: Species.hitscan, spitter: Species.projectile } as const;

/** `warnTicks` is WARN_TICKS except in the unwarned-hit detector's negative control. */
export function createActorState(level: Level, world: World, warnTicks: number = WARN_TICKS): ActorState {
  const creatures = level.things.filter((t) => t.kind === 'gunner' || t.kind === 'spitter');
  const pickups = level.things.filter((t) => PICKUP_NAMES.some((k) => k === t.kind));
  const spawners = level.things.filter((t) => t.kind === 'spawner');
  const n = creatures.length;
  const sc = new Float64Array(2);
  const a: ActorState = {
    health: PLAYER_MAX_HEALTH,
    armor: 0,
    ammo: PLAYER_START_AMMO,
    weapon: 1,
    fireCooldown: 0,
    immortal: 0,
    refillT: 0,
    struck: 0,
    n,
    cSpecies: new Uint8Array(n),
    cId: new Uint16Array(n),
    cBody: creatures.map((t) => ({ x: t.x, y: t.y, z: floorUnder(world, t.x, t.y, CREATURE_RADIUS), radius: CREATURE_RADIUS, height: CREATURE_HEIGHT })),
    cFaceX: new Float64Array(n),
    cFaceY: new Float64Array(n),
    cHealth: new Int32Array(n),
    cState: new Uint8Array(n),
    cDrop: new Uint8Array(n),
    dX: new Float64Array(n),
    dY: new Float64Array(n),
    cAttackT: new Int32Array(n),
    cCooldown: new Int32Array(n),
    cSees: new Uint8Array(n),
    cDead: new Uint8Array(n),
    warn: createWarnState(n, warnTicks),
    hitBy: new Uint16Array(WARN_MAX),
    hitN: 0,
    shotWeapon: 0,
    shotTarget: -1,
    shotSlot: -1,
    shotAt: new Float64Array(SHOT_AT_SLOTS),
    endSlot: new Uint8Array(MAX_PROJECTILES),
    endAt: new Float64Array(3 * MAX_PROJECTILES),
    endN: 0,
    hurtN: 0,
    hurtDamage: 0,
    hurtAbsorb: 0,
    pAlive: new Uint8Array(MAX_PROJECTILES),
    pFromPlayer: new Uint8Array(MAX_PROJECTILES),
    pX: new Float64Array(MAX_PROJECTILES),
    pY: new Float64Array(MAX_PROJECTILES),
    pZ: new Float64Array(MAX_PROJECTILES),
    pVX: new Float64Array(MAX_PROJECTILES),
    pVY: new Float64Array(MAX_PROJECTILES),
    pVZ: new Float64Array(MAX_PROJECTILES),
    pTtl: new Int32Array(MAX_PROJECTILES),
    pDamage: new Int32Array(MAX_PROJECTILES),
    nPickups: pickups.length,
    kKind: Uint8Array.from(pickups, (t) => PICKUP_NAMES.findIndex((k) => k === t.kind)),
    kX: Float64Array.from(pickups, (t) => t.x),
    kY: Float64Array.from(pickups, (t) => t.y),
    kTaken: new Uint8Array(pickups.length),
    nSpawners: spawners.length,
    sBody: spawners.map((t) => ({ x: t.x, y: t.y, z: floorUnder(world, t.x, t.y, PROJECTILE_RADIUS), radius: PROJECTILE_RADIUS, height: SPAWNER_Z })),
    sDirX: new Float64Array(spawners.length),
    sDirY: new Float64Array(spawners.length),
    flow: createFlowField(world.grid.w, world.grid.h),
    los: new Float64Array(LOS_SLOTS),
    sc,
    floorAt: new Float64Array(3),
  };
  creatures.forEach((t, k) => {
    const sp: SpeciesId = SPECIES_OF_KIND[t.kind as keyof typeof SPECIES_OF_KIND];
    a.cSpecies[k] = sp;
    a.cId[k] = 1 + k;
    a.cHealth[k] = S_HEALTH[sp] ?? 0;
    detSinCos(t.deg, 360, sc);
    a.cFaceX[k] = sc[1] ?? 0;
    a.cFaceY[k] = sc[0] ?? 0;
  });
  spawners.forEach((t, k) => {
    detSinCos(t.deg, 360, sc);
    a.sDirX[k] = sc[1] ?? 0;
    a.sDirY[k] = sc[0] ?? 0;
  });
  return a;
}

/** Live projectiles. */
export function liveProjectiles(a: ActorState): number {
  let c = 0;
  for (let k = 0; k < MAX_PROJECTILES; k++) c += a.pAlive[k] ?? 0;
  return c;
}

export const projectileId = (a: ActorState, slot: number): number => 1 + a.n + slot;
export const pickupId = (a: ActorState, k: number): number => 1 + a.n + MAX_PROJECTILES + k;

// ---------------------------------------------------------------------------
// Damage

/**
 * Applies a hit to the player through armor, counting it in hurtN and summing its damage and its armor share in
 * hurtDamage and hurtAbsorb when the player is alive; in immortal mode it counts and sums and changes nothing else (the
 * caller still consumes or records the shot).
 */
function damagePlayer(a: ActorState, dmg: number): void {
  if (a.health <= 0) return;
  let absorbed = Math.floor(dmg / ARMOR_ABSORB_DIVISOR);
  a.hurtDamage += dmg;
  a.hurtAbsorb += absorbed;
  a.hurtN += 1;
  if (a.immortal === 1) return;
  if (absorbed > a.armor) absorbed = a.armor;
  a.armor -= absorbed;
  a.health -= dmg - absorbed;
}

/** Removes body b from bodies, keeping the order (no allocation). */
function removeBody(bodies: Body[], b: Body): void {
  let w = 0;
  for (let r = 0; r < bodies.length; r++) {
    const x = bodies[r] as Body;
    if (x !== b) bodies[w++] = x;
  }
  bodies.length = w;
}

/**
 * Hurts creature i (alerting it); at 0 health it is dead and leaves `bodies`, and its drop lies where it fell (dX,
 * dY), whatever killed it.
 */
function damageCreature(a: ActorState, i: number, dmg: number, bodies: Body[]): void {
  if (a.cState[i] === CreatureState.dead) return;
  const h = (a.cHealth[i] ?? 0) - dmg;
  a.cHealth[i] = h;
  if (h <= 0) {
    const b = a.cBody[i] as Body;
    a.cState[i] = CreatureState.dead;
    a.cAttackT[i] = 0;
    a.dX[i] = b.x;
    a.dY[i] = b.y;
    removeBody(bodies, b);
  } else if (a.cState[i] === CreatureState.unaware) a.cState[i] = CreatureState.alerted;
}

/**
 * The player's kills: the creatures in state dead. Every death is one (only damageCreature kills, and only the
 * player's rifle, shells, fist and bombs' blasts call it), and cState is encoded, so the count needs no state of its
 * own and a restore restores it. n byte reads; no allocation.
 */
export function killCount(a: ActorState): number {
  let k = 0;
  for (let i = 0; i < a.n; i++) if (a.cState[i] === CreatureState.dead) k++;
  return k;
}

/** A gunshot, a throw or a bomb's burst at (x, y): unaware creatures within NOISE_RANGE are alerted. */
function noise(a: ActorState, x: number, y: number): void {
  const r2 = NOISE_RANGE * NOISE_RANGE;
  for (let i = 0; i < a.n; i++) {
    if (a.cState[i] !== CreatureState.unaware) continue;
    const b = a.cBody[i] as Body;
    const dx = b.x - x;
    const dy = b.y - y;
    if (dx * dx + dy * dy <= r2) a.cState[i] = CreatureState.alerted;
  }
}

/**
 * Line of sight from body a's point at height za to body b's at height zb
 * (z in 1/16 cell above each body's feet). Positions go through the scratch
 * array, never as double arguments (an optimizing JIT boxes those).
 */
function inSight(a: ActorState, g: WorldGrid, from: Body, za: number, to: Body, zb: number): boolean {
  const p = a.los;
  p[LOS_X0] = from.x;
  p[LOS_Y0] = from.y;
  p[LOS_Z0] = from.z + za;
  p[LOS_X1] = to.x;
  p[LOS_Y1] = to.y;
  p[LOS_Z1] = to.z + zb;
  return lineOfSight(g, p);
}

// ---------------------------------------------------------------------------
// Projectiles

/** Spawns a projectile into the first free slot; returns the slot, or −1 when every slot is in use (a creature's throw is dropped then). */
function spawnProjectile(a: ActorState, fromPlayer: number, x: number, y: number, z: number, vx: number, vy: number, vz: number, damage: number): number {
  for (let k = 0; k < MAX_PROJECTILES; k++) {
    if (a.pAlive[k] === 1) continue;
    a.pAlive[k] = 1;
    a.pFromPlayer[k] = fromPlayer;
    a.pX[k] = x;
    a.pY[k] = y;
    a.pZ[k] = z;
    a.pVX[k] = vx;
    a.pVY[k] = vy;
    a.pVZ[k] = vz;
    a.pTtl[k] = PROJECTILE_TTL_TICKS;
    a.pDamage[k] = damage;
    return k;
  }
  return -1;
}

/** Clears the shot report, the hit count and its sums (sim/state.ts, first in every tick; decodeActors). */
export function clearShotReport(a: ActorState): void {
  a.shotWeapon = 0;
  a.shotTarget = -1;
  a.shotSlot = -1;
  a.shotAt.fill(0);
  a.endN = 0;
  a.hurtN = 0;
  a.hurtDamage = 0;
  a.hurtAbsorb = 0;
}

/** Reports the stop of the player's shell or bomb in slot k at its stored position (no double crosses the call). */
function reportStop(a: ActorState, k: number): void {
  const n = a.endN;
  a.endN = n + 1;
  a.endSlot[n] = k;
  a.endAt[3 * n] = a.pX[k] ?? 0;
  a.endAt[3 * n + 1] = a.pY[k] ?? 0;
  a.endAt[3 * n + 2] = a.pZ[k] ?? 0;
}

/** Whether a point (x, y, z) is inside body b grown by PROJECTILE_RADIUS. */
function hits(b: Body, x: number, y: number, z: number): boolean {
  const dx = b.x - x;
  const dy = b.y - y;
  const r = b.radius + PROJECTILE_RADIUS;
  return dx * dx + dy * dy < r * r && z >= b.z && z <= b.z + b.height;
}

/**
 * Moves every projectile one tick; walls, floors and ceilings stop it, a body takes its damage. A shell of the
 * player's that stops (its time out, a wall, floor or ceiling, off the grid, a creature) is reported with its slot
 * and its stop point, the position it keeps (endSlot, endAt). The player's bomb (fromPlayer 2) falls BOMB_FALL faster
 * every tick and passes every body; a cell it moves into that stops it puts it back and ends its way forward, so it
 * drops at that cell's foot, and the floor of its own cell bursts it there: reported as a shell's stop, then its blast.
 */
export function stepProjectiles(a: ActorState, world: World, player: Body, bodies: Body[]): void {
  const g = world.grid;
  for (let k = 0; k < MAX_PROJECTILES; k++) {
    if (a.pAlive[k] !== 1) continue;
    const ttl = (a.pTtl[k] ?? 0) - 1;
    a.pTtl[k] = ttl;
    // A bomb lands long before its time runs out: from the eye over the deepest floor a level can hold, 35 digits
    // down, it falls for 155 ticks (tests/tuning.test.ts).
    if (ttl <= 0) {
      a.pAlive[k] = 0;
      if (a.pFromPlayer[k] === 1) reportStop(a, k);
      continue;
    }
    // The bomb (fromPlayer 2) falls BOMB_FALL faster every tick.
    if (a.pFromPlayer[k] === 2) a.pVZ[k] = (a.pVZ[k] ?? 0) - BOMB_FALL;
    let vx = a.pVX[k] ?? 0;
    let vy = a.pVY[k] ?? 0;
    const vz = a.pVZ[k] ?? 0;
    const steps = Math.max(1, Math.ceil(Math.sqrt(vx * vx + vy * vy) / PROJECTILE_STEP));
    let x = a.pX[k] ?? 0;
    let y = a.pY[k] ?? 0;
    let z = a.pZ[k] ?? 0;
    for (let s = 0; s < steps && a.pAlive[k] === 1; s++) {
      const px = x;
      const py = y;
      x += vx / steps;
      y += vy / steps;
      z += vz / steps;
      const cx = Math.floor(x);
      const cy = Math.floor(y);
      const i = cy * g.w + cx;
      if (cx < 0 || cy < 0 || cx >= g.w || cy >= g.h || z <= (g.floorH[i] ?? 0) || z >= (g.ceilH[i] ?? 0)) {
        if (a.pFromPlayer[k] === 2) {
          // A cell the bomb moves into that stops it is a wall, a shut door, a riser or off the grid: it drops at its
          // foot. In its own cell it has met the floor (it never rises, so it meets no ceiling): it bursts on it.
          if (cx !== Math.floor(px) || cy !== Math.floor(py)) {
            x = px;
            y = py;
            vx = vy = a.pVX[k] = a.pVY[k] = 0;
            continue;
          }
          z = g.floorH[i] ?? 0;
        }
        a.pAlive[k] = 0;
        break;
      }
      if (a.pFromPlayer[k] === 2) continue;
      if (a.pFromPlayer[k] === 1) {
        for (let c = 0; c < a.n; c++) {
          if (a.cState[c] === CreatureState.dead || !hits(a.cBody[c] as Body, x, y, z)) continue;
          damageCreature(a, c, a.pDamage[k] ?? 0, bodies);
          a.pAlive[k] = 0;
          break;
        }
      } else if (a.health > 0 && hits(player, x, y, z)) {
        damagePlayer(a, a.pDamage[k] ?? 0);
        a.pAlive[k] = 0;
      }
    }
    a.pX[k] = x;
    a.pY[k] = y;
    a.pZ[k] = z;
    if (a.pAlive[k] === 0 && a.pFromPlayer[k] !== 0) {
      reportStop(a, k);
      if (a.pFromPlayer[k] === 2) blast(a, k, bodies);
    }
  }
}

/**
 * The burst of the bomb in slot k, at its stored point (R24, at the user's request: "all creatures are wiped in a
 * reasonable distance"): every live creature within BOMB_RADIUS cells of it, across the floor, dies through
 * damageCreature, its whole health taken, whatever stands between (a wall, a shut door, a sill, a ledge: no line of
 * sight is asked); then the boom is a noise. The player is never hurt.
 */
function blast(a: ActorState, k: number, bodies: Body[]): void {
  const x = a.pX[k] ?? 0;
  const y = a.pY[k] ?? 0;
  for (let i = 0; i < a.n; i++) {
    const b = a.cBody[i] as Body;
    const dx = b.x - x;
    const dy = b.y - y;
    if (a.cState[i] !== CreatureState.dead && dx * dx + dy * dy <= BOMB_RADIUS * BOMB_RADIUS) damageCreature(a, i, a.cHealth[i] ?? 0, bodies);
  }
  noise(a, x, y);
}

/**
 * The spawners for the tick that has just become `tick`: spawner k throws when
 * (tick + k·SPAWNER_STAGGER_TICKS) is a multiple of SPAWNER_PERIOD_TICKS and
 * the live player is within SPAWNER_RANGE and in its line of sight.
 */
export function stepSpawners(a: ActorState, world: World, p: Body, tick: number): void {
  if (a.health <= 0) return;
  const r2 = SPAWNER_RANGE * SPAWNER_RANGE;
  for (let k = 0; k < a.nSpawners; k++) {
    if ((tick + k * SPAWNER_STAGGER_TICKS) % SPAWNER_PERIOD_TICKS !== 0) continue;
    const b = a.sBody[k] as Body;
    const dx = p.x - b.x;
    const dy = p.y - b.y;
    if (dx * dx + dy * dy > r2 || !inSight(a, world.grid, b, SPAWNER_Z, p, EYE_HEIGHT)) continue;
    spawnProjectile(a, 0, b.x, b.y, b.z + SPAWNER_Z, (a.sDirX[k] ?? 0) * SPAWNER_SPEED, (a.sDirY[k] ?? 0) * SPAWNER_SPEED, 0, SPAWNER_DAMAGE);
  }
}

// ---------------------------------------------------------------------------
// The player's weapons

/**
 * The nearest live creature within its radius of the aim line that the player
 * can see, or −1. The aim's [sin, cos] comes in a.sc (a double call argument
 * is boxed when the JIT does not inline the call).
 */
function aimTarget(a: ActorState, g: WorldGrid, p: Body): number {
  const s = a.sc[0] ?? 0;
  const c = a.sc[1] ?? 0;
  let best = -1;
  let bestT = 1e30; // not Infinity: see sim/los.ts NEVER
  for (let i = 0; i < a.n; i++) {
    if (a.cState[i] === CreatureState.dead) continue;
    const b = a.cBody[i] as Body;
    const dx = b.x - p.x;
    const dy = b.y - p.y;
    const t = dx * c + dy * s;
    if (t <= 0 || t >= bestT) continue;
    if (dx * dx + dy * dy - t * t > b.radius * b.radius) continue;
    if (!inSight(a, g, p, EYE_HEIGHT, b, b.height / 2)) continue;
    best = i;
    bestT = t;
  }
  return best;
}

/**
 * Selects a weapon (0 = no change), on a live tick after the walk (sim/state.ts step 1). The rifle takes over a
 * launcher left under LAUNCHER_AMMO rounds, which cannot fire: the tick before ended with its last shell (whose own
 * frame draws the kick), or a restore left it so; and a bomb left under BOMB_AMMO rounds, likewise. Then the rifle and
 * the fist are selected at any ammo, the launcher only with LAUNCHER_AMMO rounds or more and the bomb only with
 * BOMB_AMMO, so a press of 2 or 4 under that is refused and the weapon in hand stays; nothing switches back to either,
 * and only a press picks the fist.
 */
export function selectWeapon(a: ActorState, weapon: number): void {
  if (a.weapon === 2 && a.ammo < LAUNCHER_AMMO) a.weapon = 1;
  if (a.weapon === 4 && a.ammo < BOMB_AMMO) a.weapon = 1;
  if (weapon === 1 || weapon === 3 || (weapon === 2 && a.ammo >= LAUNCHER_AMMO) || (weapon === 4 && a.ammo >= BOMB_AMMO)) a.weapon = weapon;
}

/**
 * The fist's strike (playerFire, weapon 3, past the gate the guns share): the shared cooldown at FIST_PERIOD_TICKS and
 * the strike bit set, whether the blow lands or not; the blow lands at once on the aim target (aimTarget, the rifle's)
 * when it stands within FIST_REACH along the aim, for FIST_DAMAGE. No ammo, no shot report, no muzzle light, no noise:
 * a creature it hurts is alerted all the same (damageCreature). The yaw is read from its holder, as in playerFire.
 */
function strike(a: ActorState, g: WorldGrid, p: Body, aim: { readonly yaw: SimYaw }, bodies: Body[]): void {
  a.fireCooldown = FIST_PERIOD_TICKS;
  a.struck = 1;
  a.sc[0] = aim.yaw;
  detSinCosIn(a.sc, BAM_TURN);
  const target = aimTarget(a, g, p);
  if (target < 0) return;
  const b = a.cBody[target] as Body;
  if ((b.x - p.x) * (a.sc[1] ?? 0) + (b.y - p.y) * (a.sc[0] ?? 0) <= FIST_REACH) damageCreature(a, target, FIST_DAMAGE, bodies);
}

/**
 * Fires the selected weapon along aim.yaw if `fire` is held, it is ready and
 * there is ammo, and for the launcher a free projectile slot: with every slot
 * in use the launcher does not fire (no ammo spent, no cooldown, no report),
 * so a held fire tries again next tick. Returns 1 when it fired, with this
 * tick's shot report written (ActorState.shotWeapon..shotAt); a gun's shot
 * clears the strike bit. With the fist (weapon 3) it strikes instead, at any
 * ammo, and returns 0: a strike is no shot, so it lights no muzzle. The bomb
 * (weapon 4) is thrown as the launcher fires, a free slot needed, for
 * BOMB_AMMO rounds and BOMB_PERIOD_TICKS: a projectile of the player's
 * (fromPlayer 2) with no damage, at BOMB_SPEED along the aim; it reports the
 * throw, clears the strike bit and makes a noise, and returns 0: a throw
 * lights no muzzle. The yaw is read from its holder (the player): a uint32
 * passed to a call the JIT does not inline is boxed.
 */
export function playerFire(a: ActorState, world: World, p: Body, aim: { readonly yaw: SimYaw }, fire: number, bodies: Body[]): 0 | 1 {
  if (a.fireCooldown > 0) a.fireCooldown -= 1;
  if (fire !== 1 || a.fireCooldown > 0 || a.health <= 0) return 0;
  if (a.weapon === 3) {
    strike(a, world.grid, p, aim, bodies);
    return 0;
  }
  const rifle = a.weapon === 1;
  const bomb = a.weapon === 4;
  const cost = rifle ? RIFLE_AMMO : bomb ? BOMB_AMMO : LAUNCHER_AMMO;
  if (a.ammo < cost) return 0;
  a.sc[0] = aim.yaw;
  detSinCosIn(a.sc, BAM_TURN);
  const s = a.sc[0] ?? 0;
  const c = a.sc[1] ?? 0;
  const target = aimTarget(a, world.grid, p);
  const z = p.z + EYE_HEIGHT;
  let slot = -1;
  if (!rifle) {
    const speed = bomb ? BOMB_SPEED : LAUNCHER_SPEED;
    let vz = 0;
    if (target >= 0) {
      const b = a.cBody[target] as Body;
      const d = Math.sqrt((b.x - p.x) * (b.x - p.x) + (b.y - p.y) * (b.y - p.y));
      // The shell flies at the target's mid-height. The bomb lands at its feet after the d / BOMB_SPEED ticks it flies,
      // falling BOMB_FALL faster each tick (z after n ticks: z + n·vz − BOMB_FALL·n(n + 1)/2), but never rises: past its
      // reach it falls short, as it does at the riser below a target up on a raised floor.
      vz = bomb ? Math.min(0, ((b.z - z) * BOMB_SPEED) / d + (BOMB_FALL * (d / BOMB_SPEED + 1)) / 2) : ((b.z + b.height / 2 - z) * LAUNCHER_SPEED) / d;
    }
    slot = spawnProjectile(a, bomb ? 2 : 1, p.x, p.y, z, c * speed, s * speed, vz, bomb ? 0 : LAUNCHER_DAMAGE);
    if (slot < 0) return 0; // every slot in use: not fired
  }
  a.ammo -= cost;
  a.fireCooldown = rifle ? RIFLE_PERIOD_TICKS : bomb ? BOMB_PERIOD_TICKS : LAUNCHER_PERIOD_TICKS;
  a.struck = 0;
  // The report: where autoaim aimed, before a kill takes the target out of `bodies` (its body keeps its place).
  a.shotWeapon = a.weapon;
  a.shotTarget = target;
  a.shotSlot = slot;
  const at = a.shotAt;
  at[SHOT_X] = p.x;
  at[SHOT_Y] = p.y;
  at[SHOT_EYE_Z] = z;
  if (target >= 0) {
    const b = a.cBody[target] as Body;
    at[SHOT_ALONG] = (b.x - p.x) * c + (b.y - p.y) * s;
    at[SHOT_TARGET_Z] = b.z + b.height / 2;
    if (rifle) damageCreature(a, target, RIFLE_DAMAGE, bodies);
  }
  noise(a, p.x, p.y);
  // A throw is no shot: it lights no muzzle.
  return bomb ? 0 : 1;
}

// ---------------------------------------------------------------------------
// Creatures

/** Rebuilds the shared flow field from the player's cells. */
export function refreshFlow(a: ActorState, world: World, p: Body): void {
  buildFlowField(a.flow, world.grid, p, CREATURE_HEIGHT);
}

/** Moves creature i up to `speed` towards (tx, ty), stopping `stop` short of it. */
function moveToward(world: World, b: Body, tx: number, ty: number, speed: number, stop: number): void {
  const dx = tx - b.x;
  const dy = ty - b.y;
  const d = Math.sqrt(dx * dx + dy * dy);
  if (d <= stop) return;
  const step = d - stop < speed ? d - stop : speed;
  moveBody(world, b, (dx / d) * step, (dy / d) * step);
}

/** One tick of chasing for creature i (see the header). */
function chase(a: ActorState, world: World, i: number, p: Body, sees: boolean): void {
  const g = world.grid;
  const b = a.cBody[i] as Body;
  const speed = S_SPEED[a.cSpecies[i] ?? 0] ?? 0;
  const keep = b.radius + p.radius + CREATURE_KEEP_GAP;
  const cell = Math.floor(b.y) * g.w + Math.floor(b.x);
  const d = a.flow.dist[cell] ?? FLOW_UNREACHED;
  if (d !== 0 && d !== FLOW_UNREACHED) {
    const next = flowStep(a.flow, g, cell, b.height);
    if (next >= 0) {
      moveToward(world, b, (next % g.w) + 0.5, Math.floor(next / g.w) + 0.5, speed, 0);
      return;
    }
  }
  if (d === 0 || sees) moveToward(world, b, p.x, p.y, speed, keep);
}

/** Pushes overlapping creatures apart, and off the player. */
function separate(a: ActorState, world: World, p: Body): void {
  for (let i = 0; i < a.n; i++) {
    if (a.cState[i] === CreatureState.dead) continue;
    const bi = a.cBody[i] as Body;
    for (let j = i + 1; j < a.n; j++) {
      if (a.cState[j] === CreatureState.dead) continue;
      const bj = a.cBody[j] as Body;
      const dx = bj.x - bi.x;
      const dy = bj.y - bi.y;
      const min = bi.radius + bj.radius;
      const d2 = dx * dx + dy * dy;
      if (d2 >= min * min) continue;
      const d = Math.sqrt(d2);
      const ux = d > 0 ? dx / d : 1;
      const uy = d > 0 ? dy / d : 0;
      const half = (min - d) / 2;
      moveBody(world, bi, -ux * half, -uy * half);
      moveBody(world, bj, ux * half, uy * half);
    }
    const dx = bi.x - p.x;
    const dy = bi.y - p.y;
    const min = bi.radius + p.radius;
    const d2 = dx * dx + dy * dy;
    if (d2 < min * min) {
      const d = Math.sqrt(d2);
      const ux = d > 0 ? dx / d : 1;
      const uy = d > 0 ? dy / d : 0;
      moveBody(world, bi, ux * (min - d), uy * (min - d));
    }
  }
}

/** One tick of every creature: awareness, attacks, chasing, the warnings, then separation (see the header). */
export function stepCreatures(a: ActorState, world: World, p: Body): void {
  const g = world.grid;
  const alive = a.health > 0;
  const w = a.warn;
  for (let i = 0; i < a.n; i++) {
    let st = a.cState[i] ?? CreatureState.dead;
    a.cDead[i] = st === CreatureState.dead ? 1 : 0;
    a.cSees[i] = 0;
    if (st === CreatureState.dead) {
      leaveQueue(w, i); // killed while queued (a warning in a slot is cancelled by resolveWarnings)
      continue;
    }
    const b = a.cBody[i] as Body;
    const sees = alive && inSight(a, g, b, CREATURE_EYE_HEIGHT, p, EYE_HEIGHT);
    a.cSees[i] = sees ? 1 : 0;
    if (st === CreatureState.unaware) {
      if (!sees || (p.x - b.x) * (a.cFaceX[i] ?? 0) + (p.y - b.y) * (a.cFaceY[i] ?? 0) < 0) continue;
      st = CreatureState.alerted;
    }
    const sp = a.cSpecies[i] ?? 0;
    if ((a.cCooldown[i] ?? 0) > 0) a.cCooldown[i] = (a.cCooldown[i] ?? 0) - 1;
    if (sp === Species.hitscan) {
      // The wind-up is the warning: resolveWarnings grants, cancels and fires it below.
      if (w.state[i] !== Warn.warning) {
        if (sees && a.cCooldown[i] === 0) requestWarn(w, i);
        else leaveQueue(w, i);
      }
    } else if (st === CreatureState.attacking) {
      if (!sees) {
        st = CreatureState.alerted; // cancelled
        a.cAttackT[i] = 0;
      } else {
        const t = (a.cAttackT[i] ?? 0) + 1;
        a.cAttackT[i] = t;
        if (t >= (S_WINDUP[sp] ?? 0)) {
          const z = b.z + CREATURE_EYE_HEIGHT;
          const dx = p.x - b.x;
          const dy = p.y - b.y;
          const d = Math.sqrt(dx * dx + dy * dy);
          if (d > 0) spawnProjectile(a, 0, b.x, b.y, z, (dx / d) * SPIT_SPEED, (dy / d) * SPIT_SPEED, ((p.z + PLAYER_HEIGHT / 2 - z) * SPIT_SPEED) / d, SPIT_DAMAGE);
          st = CreatureState.alerted;
          a.cAttackT[i] = 0;
          a.cCooldown[i] = S_COOLDOWN[sp] ?? 0;
        }
      }
    } else if (sees && a.cCooldown[i] === 0) {
      st = CreatureState.attacking;
      a.cAttackT[i] = 0;
    }
    a.cState[i] = st;
    if (st === CreatureState.alerted && alive && w.state[i] !== Warn.warning) chase(a, world, i, p, sees);
  }
  resolveWarnings(w, a.cSees, a.cDead);
  a.hitN = 0;
  for (let f = 0; f < w.nFired; f++) {
    const i = w.fired[f] ?? 0;
    damagePlayer(a, GUNNER_DAMAGE);
    a.hitBy[a.hitN++] = a.cId[i] ?? 0;
    a.cCooldown[i] = S_COOLDOWN[Species.hitscan] ?? 0;
  }
  // The render flags: a gunner is attacking exactly while it warns.
  for (let i = 0; i < a.n; i++) {
    if (a.cSpecies[i] !== Species.hitscan || a.cState[i] === CreatureState.dead || a.cState[i] === CreatureState.unaware) continue;
    a.cState[i] = w.state[i] === Warn.warning ? CreatureState.attacking : CreatureState.alerted;
  }
  separate(a, world, p);
}

// ---------------------------------------------------------------------------
// Pickups

/**
 * Takes the pickups the player touches and can use, then the dead creatures' drops (index order), each as an ammo
 * pickup: AMMO_DROP rounds, left on the floor at AMMO_MAX, and left too while its cell is closed (a shut door over
 * it, which only a restored state can hold, since an opened door never shuts again; the take radius reaches a point
 * just inside one). In immortal mode no health or armor pickup is taken, so nothing changes health or armor: it stays
 * on the floor, as at full health or full armor, for the player to take once mortal again; ammo, keys and drops as in
 * normal mode. A key is taken only while no key of its kind is held. Returns the key bits after.
 */
export function takePickups(a: ActorState, g: WorldGrid, p: Body, keys: number): number {
  if (a.health <= 0) return keys;
  const r = p.radius + PICKUP_RADIUS;
  for (let k = 0; k < a.nPickups; k++) {
    if (a.kTaken[k] === 1) continue;
    const dx = (a.kX[k] ?? 0) - p.x;
    const dy = (a.kY[k] ?? 0) - p.y;
    if (dx * dx + dy * dy >= r * r) continue;
    switch (a.kKind[k]) {
      case PickupKind.health:
        if (a.health >= PLAYER_MAX_HEALTH || a.immortal === 1) continue;
        a.health = Math.min(PLAYER_MAX_HEALTH, a.health + HEALTH_PICKUP);
        break;
      case PickupKind.ammo:
        if (a.ammo >= AMMO_MAX) continue;
        a.ammo = Math.min(AMMO_MAX, a.ammo + AMMO_PICKUP);
        break;
      case PickupKind.armor:
        if (a.armor >= ARMOR_MAX || a.immortal === 1) continue;
        a.armor = Math.min(ARMOR_MAX, a.armor + ARMOR_PICKUP);
        break;
      default: {
        const bit = KEY_BIT[a.kKind[k] ?? 0] ?? 0;
        if ((keys & bit) !== 0) continue;
        keys |= bit;
      }
    }
    a.kTaken[k] = 1;
  }
  for (let i = 0; i < a.n; i++) {
    if (a.cState[i] !== CreatureState.dead || a.cDrop[i] === 1 || a.ammo >= AMMO_MAX) continue;
    const x = a.dX[i] ?? 0;
    const y = a.dY[i] ?? 0;
    const dx = x - p.x;
    const dy = y - p.y;
    if (dx * dx + dy * dy >= r * r || isClosed(g, Math.floor(y) * g.w + Math.floor(x))) continue;
    a.ammo = Math.min(AMMO_MAX, a.ammo + AMMO_DROP);
    a.cDrop[i] = 1;
  }
  return keys;
}

/**
 * The slow refill, after the pickups (sim/state.ts step 9b): a live player out of ammo counts the ticks (refillT), and
 * REFILL_TICKS ticks after ammo first read 0 gets REFILL_AMMO rounds, counting again while it stays dry. The spend's
 * own tick counts 1, so the state after it holds 0 rounds for REFILL_TICKS ticks, and held fire shoots the first
 * refilled round on the tick after they land. Any ammo ends the count (a pickup or a drop taken this tick, the refill
 * itself); a dead player's count stops where it was.
 */
export function stepRefill(a: ActorState): void {
  if (a.health <= 0) return;
  if (a.ammo > 0) a.refillT = 0;
  else if (a.refillT >= REFILL_TICKS) {
    a.ammo = REFILL_AMMO;
    a.refillT = 0;
  } else a.refillT += 1;
}

// ---------------------------------------------------------------------------
// The ActorView

const ALERT_OF = Uint8Array.of(AlertState.unaware, AlertState.alerted, AlertState.attacking, AlertState.unaware);

/** Writes the live creatures into the ActorView (index order). */
export function fillActorView(a: ActorState, v: ActorView): void {
  let k = 0;
  for (let i = 0; i < a.n && k < v.capacity; i++) {
    const st = a.cState[i] ?? CreatureState.dead;
    if (st === CreatureState.dead) continue;
    const b = a.cBody[i] as Body;
    v.x[k] = b.x;
    v.y[k] = b.y;
    v.z[k] = b.z / 16;
    v.radius[k] = b.radius;
    v.height[k] = b.height / 16;
    v.species[k] = a.cSpecies[i] ?? 0;
    v.alert[k] = ALERT_OF[st] ?? AlertState.unaware;
    v.entity[k] = a.cId[i] ?? 0;
    v.warn[k] = a.warn.state[i] === Warn.warning ? 1 : 0;
    v.warnSlot[k] = v.warn[k] === 1 ? warnSlotOf(a.warn, i) : 0;
    k++;
  }
  v.count = k;
}

/**
 * Writes the live projectiles into the ProjectileView (slot order), with their
 * world-space history: a projectile flies straight at its velocity, so the
 * position j ticks ago is its position less j velocities, for the ticks it has
 * flown (PROJECTILE_TTL_TICKS − ttl), up to TRAIL_SLOTS (a bomb falls, so its
 * trail follows its velocity of that tick, straight back along it); and whose
 * it is (fromPlayer: 1 the player's shell, 2 the player's bomb).
 */
export function fillProjectileView(a: ActorState, v: ProjectileView): void {
  let k = 0;
  for (let s = 0; s < MAX_PROJECTILES && k < v.capacity; s++) {
    if (a.pAlive[s] !== 1) continue;
    const x = a.pX[s] ?? 0;
    const y = a.pY[s] ?? 0;
    const z = a.pZ[s] ?? 0;
    const vx = a.pVX[s] ?? 0;
    const vy = a.pVY[s] ?? 0;
    const vz = a.pVZ[s] ?? 0;
    v.x[k] = x;
    v.y[k] = y;
    v.z[k] = z / 16;
    const age = PROJECTILE_TTL_TICKS - (a.pTtl[s] ?? 0);
    const hn = age < TRAIL_SLOTS ? (age > 0 ? age : 0) : TRAIL_SLOTS;
    for (let j = 1; j <= hn; j++) {
      const o = k * TRAIL_SLOTS + j - 1;
      v.hx[o] = x - j * vx;
      v.hy[o] = y - j * vy;
      v.hz[o] = (z - j * vz) / 16;
    }
    v.hn[k] = hn;
    v.entity[k] = projectileId(a, s);
    v.fromPlayer[k] = a.pFromPlayer[s] ?? 0;
    k++;
  }
  v.count = k;
}

/**
 * Writes the pickups still in the world into the PickupView: the level's (index order), then the dead creatures'
 * drops not yet taken (creature order), each an ammo row at the point its creature fell (dX, dY) whose entity
 * continues the pickup range (pickupId(nPickups + i)), so the actor pass draws it as level ammo. Every row stands on
 * the live floor under it (a lift's as it moves), its height through floorUnderIn's slot (a.floorAt), so no double
 * crosses a call. A drop under a shut door (only a restored state holds one) stays in the view; the depth clip hides
 * it. sim/state.ts sizes the view for every level pickup and every creature's drop at once.
 */
export function fillPickupView(a: ActorState, world: World, v: PickupView): void {
  const f = a.floorAt;
  f[2] = PICKUP_RADIUS;
  let k = 0;
  for (let j = 0; j < a.nPickups && k < v.capacity; j++) {
    if (a.kTaken[j] === 1) continue;
    const x = a.kX[j] ?? 0;
    const y = a.kY[j] ?? 0;
    v.x[k] = x;
    v.y[k] = y;
    f[0] = x;
    f[1] = y;
    v.z[k] = floorUnderIn(world, f) / 16;
    v.kind[k] = (a.kKind[j] ?? PickupKind.health) as PickupKindId;
    v.entity[k] = pickupId(a, j);
    k++;
  }
  for (let i = 0; i < a.n && k < v.capacity; i++) {
    if (a.cState[i] !== CreatureState.dead || a.cDrop[i] === 1) continue;
    const x = a.dX[i] ?? 0;
    const y = a.dY[i] ?? 0;
    v.x[k] = x;
    v.y[k] = y;
    f[0] = x;
    f[1] = y;
    v.z[k] = floorUnderIn(world, f) / 16;
    v.kind[k] = PickupKind.ammo;
    v.entity[k] = pickupId(a, a.nPickups + i);
    k++;
  }
  v.count = k;
}

// ---------------------------------------------------------------------------
// Snapshot bytes (sim/state.ts appends them after the grid). The derived
// fields (hitBy, the shot report, hurtN and its sums) are never written;
// decodeActors clears them. Nor are the drops' points (dX, dY): a dead
// creature's body keeps its point, and decodeActors copies it.

/**
 * The combat header: health, armor, ammo, fire cooldown (int32; health at most PLAYER_MAX_HEALTH and armor 0 to
 * ARMOR_MAX, as pickups cap them), weapon (u8 @16, 1-4), immortal mode (u8 @17, 0 or 1, and 1 only with health above
 * 0: it goes on only while the player lives, and then nothing lowers health; 0 when never toggled, so a state from
 * before it reads as off), the refill count and the strike bit (u16 @18: the count in bits 0-8, at most REFILL_TICKS
 * and 0 while ammo is above 0, the strike bit at bit 9, bits 10-15 reserved and 0; all 0 until the player runs dry or
 * strikes, so a state from before them restores with neither), creature and pickup counts (u32 @20, @24).
 */
export const ACTOR_HEADER_BYTES = 28;
const REFILL_AT = 18;
const STRUCK_SHIFT = 9;
const REFILL_COUNT = (1 << STRUCK_SHIFT) - 1;
/** Per creature: x, y, z (f64), health, cooldown, wind-up tick (i32), state (u8 @36), drop taken (u8 @37). */
export const CREATURE_BYTES = 40;
export const CREATURE_STATE_AT = 36;
/** Drop taken: 1 once a dead creature's dropped ammo is taken, never on a live one; 0 from before it, so the drop is there. */
export const CREATURE_DROP_AT = 37;
/** Per projectile slot: alive, fromPlayer (u8: 0 a creature's or a spawner's, 1 the player's shell, 2 the player's bomb), ttl, damage (i32), x, y, z, vx, vy, vz (f64). */
const PROJECTILE_BYTES = 64;

export const actorStateBytes = (a: ActorState): number => ACTOR_HEADER_BYTES + a.n * CREATURE_BYTES + warnStateBytes(a.warn) + MAX_PROJECTILES * PROJECTILE_BYTES + a.nPickups + a.flow.dist.length * 2;

/** Writes the actor state at offset o; returns the offset after it. */
export function encodeActors(a: ActorState, v: DataView, o: number): number {
  v.setInt32(o, a.health, true);
  v.setInt32(o + 4, a.armor, true);
  v.setInt32(o + 8, a.ammo, true);
  v.setInt32(o + 12, a.fireCooldown, true);
  v.setUint8(o + 16, a.weapon);
  v.setUint8(o + 17, a.immortal);
  v.setUint16(o + REFILL_AT, a.refillT | (a.struck << STRUCK_SHIFT), true);
  v.setUint32(o + 20, a.n, true);
  v.setUint32(o + 24, a.nPickups, true);
  o += ACTOR_HEADER_BYTES;
  for (let i = 0; i < a.n; i++, o += CREATURE_BYTES) {
    const b = a.cBody[i] as Body;
    v.setFloat64(o, b.x, true);
    v.setFloat64(o + 8, b.y, true);
    v.setFloat64(o + 16, b.z, true);
    v.setInt32(o + 24, a.cHealth[i] ?? 0, true);
    v.setInt32(o + 28, a.cCooldown[i] ?? 0, true);
    v.setInt32(o + 32, a.cAttackT[i] ?? 0, true);
    v.setUint8(o + CREATURE_STATE_AT, a.cState[i] ?? 0);
    v.setUint8(o + CREATURE_DROP_AT, a.cDrop[i] ?? 0);
  }
  o = encodeWarn(a.warn, v, o);
  for (let k = 0; k < MAX_PROJECTILES; k++, o += PROJECTILE_BYTES) {
    v.setUint8(o, a.pAlive[k] ?? 0);
    v.setUint8(o + 1, a.pFromPlayer[k] ?? 0);
    v.setInt32(o + 4, a.pTtl[k] ?? 0, true);
    v.setInt32(o + 8, a.pDamage[k] ?? 0, true);
    v.setFloat64(o + 16, a.pX[k] ?? 0, true);
    v.setFloat64(o + 24, a.pY[k] ?? 0, true);
    v.setFloat64(o + 32, a.pZ[k] ?? 0, true);
    v.setFloat64(o + 40, a.pVX[k] ?? 0, true);
    v.setFloat64(o + 48, a.pVY[k] ?? 0, true);
    v.setFloat64(o + 56, a.pVZ[k] ?? 0, true);
  }
  for (let k = 0; k < a.nPickups; k++) v.setUint8(o++, a.kTaken[k] ?? 0);
  const dist = a.flow.dist;
  for (let i = 0; i < dist.length; i++, o += 2) v.setUint16(o, dist[i] ?? 0, true);
  return o;
}

/** Why the actor bytes at offset o cannot be restored into a, or null. */
export function checkActors(a: ActorState, v: DataView, o: number): string | null {
  const weapon = v.getUint8(o + 16);
  if (v.getUint32(o + 20, true) !== a.n || v.getUint32(o + 24, true) !== a.nPickups) return 'actor counts differ';
  if (weapon < 1 || weapon > 4) return 'bad weapon';
  const health = v.getInt32(o, true);
  const armor = v.getInt32(o + 4, true);
  const ammo = v.getInt32(o + 8, true);
  const immortal = v.getUint8(o + 17);
  const refill = v.getUint16(o + REFILL_AT, true);
  const count = refill & REFILL_COUNT;
  if (health > PLAYER_MAX_HEALTH || armor < 0 || armor > ARMOR_MAX || ammo < 0 || v.getInt32(o + 12, true) < 0 || immortal > 1 || (immortal === 1 && health <= 0)) return 'bad combat state';
  if (refill >> STRUCK_SHIFT > 1 || count > REFILL_TICKS || (count > 0 && ammo > 0)) return 'bad combat state';
  o += ACTOR_HEADER_BYTES;
  const c0 = o;
  for (let i = 0; i < a.n; i++, o += CREATURE_BYTES) {
    if (!Number.isFinite(v.getFloat64(o, true)) || !Number.isFinite(v.getFloat64(o + 8, true)) || !Number.isFinite(v.getFloat64(o + 16, true))) return `bad creature ${i} position`;
    const st = v.getUint8(o + CREATURE_STATE_AT);
    if (st > CreatureState.dead || v.getInt32(o + 28, true) < 0 || v.getInt32(o + 32, true) < 0) return `bad creature ${i} state`;
    if (v.getUint8(o + CREATURE_DROP_AT) > (st === CreatureState.dead ? 1 : 0)) return `bad creature ${i} state`;
  }
  const warnBad = checkWarn(a.warn, v, o, (i) => v.getUint8(c0 + i * CREATURE_BYTES + CREATURE_STATE_AT) === CreatureState.dead);
  if (warnBad !== null) return warnBad;
  o += warnStateBytes(a.warn);
  for (let k = 0; k < MAX_PROJECTILES; k++, o += PROJECTILE_BYTES) {
    if (v.getUint8(o) > 1 || v.getUint8(o + 1) > 2) return `bad projectile ${k}`;
    for (let f = 16; f < PROJECTILE_BYTES; f += 8) if (!Number.isFinite(v.getFloat64(o + f, true))) return `bad projectile ${k}`;
  }
  for (let k = 0; k < a.nPickups; k++) if (v.getUint8(o++) > 1) return `bad pickup ${k}`;
  return null;
}

/** Restores checked actor bytes at offset o; rebuilds `bodies` (the player, then the live creatures). */
export function decodeActors(a: ActorState, v: DataView, o: number, player: Body, bodies: Body[]): void {
  a.health = v.getInt32(o, true);
  a.armor = v.getInt32(o + 4, true);
  a.ammo = v.getInt32(o + 8, true);
  a.fireCooldown = v.getInt32(o + 12, true);
  const weapon = v.getUint8(o + 16);
  a.weapon = weapon > 1 && weapon < 5 ? (weapon as 2 | 3 | 4) : 1;
  a.immortal = v.getUint8(o + 17) === 1 ? 1 : 0;
  const refill = v.getUint16(o + REFILL_AT, true);
  a.refillT = refill & REFILL_COUNT;
  a.struck = refill >> STRUCK_SHIFT === 1 ? 1 : 0;
  o += ACTOR_HEADER_BYTES;
  bodies.length = 0;
  bodies.push(player);
  for (let i = 0; i < a.n; i++, o += CREATURE_BYTES) {
    const b = a.cBody[i] as Body;
    b.x = v.getFloat64(o, true);
    b.y = v.getFloat64(o + 8, true);
    b.z = v.getFloat64(o + 16, true);
    a.cHealth[i] = v.getInt32(o + 24, true);
    a.cCooldown[i] = v.getInt32(o + 28, true);
    a.cAttackT[i] = v.getInt32(o + 32, true);
    a.cState[i] = v.getUint8(o + CREATURE_STATE_AT);
    a.cDrop[i] = v.getUint8(o + CREATURE_DROP_AT);
    const dead = a.cState[i] === CreatureState.dead;
    a.dX[i] = dead ? b.x : 0;
    a.dY[i] = dead ? b.y : 0;
    if (!dead) bodies.push(b);
  }
  o = decodeWarn(a.warn, v, o);
  a.hitN = 0;
  clearShotReport(a);
  for (let k = 0; k < MAX_PROJECTILES; k++, o += PROJECTILE_BYTES) {
    a.pAlive[k] = v.getUint8(o);
    a.pFromPlayer[k] = v.getUint8(o + 1);
    a.pTtl[k] = v.getInt32(o + 4, true);
    a.pDamage[k] = v.getInt32(o + 8, true);
    a.pX[k] = v.getFloat64(o + 16, true);
    a.pY[k] = v.getFloat64(o + 24, true);
    a.pZ[k] = v.getFloat64(o + 32, true);
    a.pVX[k] = v.getFloat64(o + 40, true);
    a.pVY[k] = v.getFloat64(o + 48, true);
    a.pVZ[k] = v.getFloat64(o + 56, true);
  }
  for (let k = 0; k < a.nPickups; k++) a.kTaken[k] = v.getUint8(o++);
  const dist = a.flow.dist;
  for (let i = 0; i < dist.length; i++, o += 2) dist[i] = v.getUint16(o, true);
}
