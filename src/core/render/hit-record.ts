// The hit record: who was hit and when, Session render state beside the shot
// record (render/shot-record.ts), for the two hit cues: a creature hit by the
// player's shot turns red for a moment (R9), and the frame's border turns red
// for a moment when the player is hit (R15's margins).
//
// - Around every stepSim, in every Session path that steps the sim (as
//   recordShots runs, so no hit is missed at any render mode or cadence):
//   hitBeforeTick copies the creatures' health, and recordHits then stamps each
//   creature whose health fell, and the player when the sim counted a landed hit
//   (sim/actors.ts hurtN), with the tick: sim.tick after the step, mod 2^32.
//   Only the player's rifle, shells and fist lower a creature's health, nothing
//   raises it, and a dead creature takes no more damage, so a dead creature's
//   stamp is its kill. 0 is never a hit (the first step ends on tick 1); a hit
//   on a tick that is a multiple of 2^32 is stamped a tick early, its cue one
//   tick short.
//   The health copy is scratch: a restore needs none, since the next tick takes
//   it again first.
// - fillHurtView, before every typeset: each live creature's ticks since its
//   last hit while under HURT_TICKS, by entity id; and each killed creature, as
//   a dying row where it fell, on every typeset at a tick t < M, M being the
//   first multiple of SIZE_EPOCH_TICKS at or after kill + HURT_TICKS (12 to 31
//   ticks, so its vanishing falls on a size epoch, typeset/creature-art.ts). It
//   reads the record and encoded sim state only, and M is computed from the
//   kill's tick each time, so a restore at any tick draws the same frame.
// - borderOn: the border shows for BORDER_TICKS ticks from the player's last
//   hit; a new hit restarts it. Immortal mode's hits count (they land), and none
//   lands on a dead player.
// - The snapshot carries the record (encodeHitRecord, decodeHitRecord): ticks
//   and creature indices only, so another grid keeps it, and no option or
//   degrade step reaches it.
//
// Allocation-free per tick and per typeset: typed arrays only; the kill's tick,
// a double past 2^31, stays inside fillHurtView.

import { CreatureState } from '../sim/actors.ts';
import type { Sim } from '../sim/state.ts';
import { SIZE_EPOCH_TICKS } from '../typeset/creature-art.ts';
import { HURT_NONE, type HurtView } from './contracts.ts';

/** Ticks a hit creature shows red: ages 0..HURT_TICKS − 1 (0.2 s; 6 typesets at 30 Hz at either phase). */
export const HURT_TICKS = 12;
/** Ticks the frame border shows red after the player's last hit: ages 0..BORDER_TICKS − 1 (0.27 s; 8 typesets at 30 Hz). */
export const BORDER_TICKS = 16;

/** The tick a hit on a tick that is a multiple of 2^32 is stamped with, one tick early (its own stamp, 0, means none). */
const WRAP_STAMP = 0xffffffff;

export interface HitRecord {
  /** Per creature (by index), its last hit's tick mod 2^32; 0 for none. */
  readonly creature: Uint32Array;
  /** The player's last hit's tick mod 2^32; 0 for none. */
  player: number;
  /** Scratch: each creature's health before the tick being run (hitBeforeTick). */
  readonly prev: Int32Array;
}

/** A record for a level of `n` creatures, with no hit in it. */
export function createHitRecord(n: number): HitRecord {
  return { creature: new Uint32Array(n), player: 0, prev: new Int32Array(n) };
}

/** Before a stepSim: the creatures' health, for recordHits to compare. */
export function hitBeforeTick(r: HitRecord, sim: Sim): void {
  r.prev.set(sim.act.cHealth);
}

/** After that stepSim: stamps each creature whose health fell, and the player if a hit landed, with the tick just run. */
export function recordHits(r: HitRecord, sim: Sim): void {
  const a = sim.act;
  let now = sim.tick >>> 0;
  if (now === 0) now = WRAP_STAMP;
  for (let i = 0; i < a.n; i++) if ((a.cHealth[i] ?? 0) < (r.prev[i] ?? 0)) r.creature[i] = now;
  if (a.hurtN > 0) r.player = now;
}

/** Whether the frame border shows at `tick`: within BORDER_TICKS ticks of the player's last hit. */
export function borderOn(r: HitRecord, tick: number): boolean {
  return r.player !== 0 && (((tick >>> 0) - r.player) >>> 0) < BORDER_TICKS;
}

/**
 * The hit cues at `tick` into `v` (see the header): the live creatures' ages by entity id, and the dying rows, the
 * creatures killed and still held, in index order, up to its capacity.
 */
export function fillHurtView(r: HitRecord, sim: Sim, tick: number, v: HurtView): void {
  const a = sim.act;
  const now = tick >>> 0;
  v.age.fill(HURT_NONE);
  let k = 0;
  for (let i = 0; i < a.n; i++) {
    const at = r.creature[i] ?? 0;
    if (at === 0) continue;
    const age = (now - at) >>> 0;
    if (a.cState[i] !== CreatureState.dead) {
      if (age < HURT_TICKS) v.age[a.cId[i] ?? 0] = age;
      continue;
    }
    // A kill: held while tick < M, the first multiple of SIZE_EPOCH_TICKS at or after kill + HURT_TICKS. The kill's
    // tick is the frame's less the age (exact for any tick the sim holds), so M follows the real tick past 2^32.
    const past = (((tick - age + HURT_TICKS) % SIZE_EPOCH_TICKS) + SIZE_EPOCH_TICKS) % SIZE_EPOCH_TICKS;
    const hold = HURT_TICKS + (past === 0 ? 0 : SIZE_EPOCH_TICKS - past);
    if (age >= hold || k >= v.capacity) continue;
    const b = a.cBody[i];
    if (b === undefined) continue;
    v.x[k] = b.x;
    v.y[k] = b.y;
    v.z[k] = b.z / 16;
    v.radius[k] = b.radius;
    v.height[k] = b.height / 16;
    v.species[k] = a.cSpecies[i] ?? 0;
    v.entity[k] = a.cId[i] ?? 0;
    v.killAge[k] = age;
    k++;
  }
  v.count = k;
}

// ---------------------------------------------------------------------------
// Snapshot bytes (Session.snapshot: the last section)

/** The record's bytes for `n` creatures: u32 player, u32 n, then n × u32 creature ticks. */
export const hitRecordBytes = (n: number): number => 8 + 4 * n;

/** The record as deterministic little-endian bytes (hitRecordBytes). Allocates (snapshots only). */
export function encodeHitRecord(r: HitRecord): Uint8Array<ArrayBuffer> {
  const n = r.creature.length;
  const out = new Uint8Array(hitRecordBytes(n));
  const v = new DataView(out.buffer);
  v.setUint32(0, r.player, true);
  v.setUint32(4, n, true);
  for (let i = 0; i < n; i++) v.setUint32(8 + 4 * i, r.creature[i] ?? 0, true);
  return out;
}

/** Restores encodeHitRecord's bytes; false (and no change) when they are not a record of r's creature count: another length or another n. */
export function decodeHitRecord(r: HitRecord, bytes: Uint8Array): boolean {
  const n = r.creature.length;
  if (bytes.length !== hitRecordBytes(n)) return false;
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (v.getUint32(4, true) !== n) return false;
  r.player = v.getUint32(0, true);
  for (let i = 0; i < n; i++) r.creature[i] = v.getUint32(8 + 4 * i, true);
  return true;
}
