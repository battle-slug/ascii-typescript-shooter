// The shot record: the player's last SHOT_RING shots, Session render state
// beside the flash governor (render/flash-governor.ts). recordShots reads the
// sim's derived shot report (sim/actors.ts: this tick's shot and the stops of
// the player's shells) after every stepSim, in every Session path that steps
// the sim, so no shot is missed at any render mode or cadence; fillShotView
// turns it into the ShotView a typeset draws (render/contracts.ts). The
// snapshot carries it (encodeShotRecord, decodeShotRecord), so a restore at
// any tick reproduces the frame. It holds world points, so another grid keeps
// it, and no option or degrade step reaches it.
//
// An entry: its kind (RecordKind), the launcher shell's or the bomb's slot
// (NO_SHELL for the rifle), its tick (the shot's first typeset tick: sim.tick
// after its step), a burst's or a boom's tick (end; 0 for every other kind),
// the yaw it was fired along (BAM),
// and its origin and end point (x, y in cells, z in cells: the sim's 1/16 cell
// divided by 16):
// - a rifle hit ends on the aim line at the target's along-aim distance, at
//   its mid-height: where autoaim aimed, so it may end off the aim point;
// - a rifle miss ends at the first cell that blocks the aim at eye height, by
//   lineOfSight's rule (sim/los.ts: closed, off the grid, a floor at or over the
//   eye, a ceiling at or under it), walked here (Amanatides and Woo) at that
//   constant height. With none within MAX_RANGE it is far, ending MAX_RANGE
//   cells out (MAX_RANGE, never rangeCut's MAX_RANGE_CUT, so no option changes
//   it). A hit beyond MAX_RANGE is far too, ending MAX_RANGE cells along its
//   path (at the height the shot has there, between the eye and the target);
// - a launch keeps its shell's slot and ends at its origin. When the sim
//   reports that slot's stop, the newest launch of the slot becomes a burst
//   ending at the stop point, at that tick. The report holds the stop point, so
//   a creature's projectile taking the slot later in the tick changes nothing;
// - a bomb's throw is a toss, kept as a launch is, and its stop, the bomb's
//   burst on a floor, makes it a boom: an impact mark and, for BOOM_TICKS, the
//   balloon saying BOOM (render/boom-look.ts draws it).
// SHOT_RING entries keep every launch until its burst's impact mark has shown
// in full, under continuous rifle fire after it: the rifle's first shot comes
// LAUNCHER_PERIOD_TICKS (40) after the launch (the cooldown is shared) and one
// every RIFLE_PERIOD_TICKS (6) after it, so the SHOT_RING-th takes the launch's
// entry 40 + 6·(SHOT_RING − 1) ticks after it; a shell flies at most
// PROJECTILE_TTL_TICKS − 1 (599) ticks, about 180 cells, and its mark lasts
// IMPACT_TICKS (8) more, so 96 entries (gone after 610 ticks) are the fewest
// that outlive 607. A launch overwritten first would leave no burst. A toss
// is kept through its balloon: the rifle's first shot comes BOMB_PERIOD_TICKS
// (60) after the throw, so its entry goes 60 + 6·95 = 630 ticks after it,
// while a bomb lands within 155 ticks of its throw (tests/tuning.test.ts) and
// its balloon shows BOOM_TICKS (60) more, 215 in all.
//
// Allocation-free per tick and per typeset: typed arrays only, the walk written
// inline, doubles through Float64Array slots (a call that the JIT does not
// inline boxes a double argument; a once-a-shot walk helper measured so), and
// no local that holds a double on one path and MAX_RANGE on another (the JIT
// boxed the walk's distance on every miss, measured).

import { BAM_TURN } from '../math/angle.ts';
import { detSinCosIn } from '../math/detrig.ts';
import { SHOT_ALONG, SHOT_EYE_Z, SHOT_TARGET_Z, SHOT_X, SHOT_Y } from '../sim/actors.ts';
import type { Sim } from '../sim/state.ts';
import { MAX_PROJECTILES, MAX_RANGE } from '../tuning.ts';
import { ShotKind, type ShotView } from './contracts.ts';

/** Shots the record keeps: the fewest that keep a launch through its shell's longest flight and its burst's mark under continuous rifle fire (see the header). */
export const SHOT_RING = 96;
/** Typesets a rifle trace shows: ages 0..TRACE_TICKS − 1, fewer than RIFLE_PERIOD_TICKS, so each shot of a burst shows its own. */
export const TRACE_TICKS = 4;
/** Typesets an impact mark shows: ages 0..IMPACT_TICKS − 1. */
export const IMPACT_TICKS = 8;
/** Typesets a bomb's BOOM balloon shows: ages 0..BOOM_TICKS − 1 from its burst (1 s). */
export const BOOM_TICKS = 60;
/** Rows a ShotView needs to hold every row the record can give: two per entry, a trace and an impact, or a boom's impact and its balloon. */
export const SHOT_VIEW_ROWS = 2 * SHOT_RING;
/** The slot of an entry without a shell. */
export const NO_SHELL = 0xff;

/** Entry kinds: none, a rifle shot's (hit, wall, far), a launcher shot's in flight (launch) and after its shell stopped (burst), a bomb's in flight (toss) and after it burst (boom): each stopped kind its flying kind + 1. */
export const RecordKind = Object.freeze({
  empty: 0,
  hit: 1,
  wall: 2,
  far: 3,
  launch: 4,
  burst: 5,
  toss: 6,
  boom: 7,
} as const);

/** An entry's bytes: kind, slot (u8), tick, end, yaw (u32), then the origin and end point (6 × f64). */
export const SHOT_ENTRY_BYTES = 62;
/** The record's bytes: head (u8), then SHOT_RING entries. */
export const SHOT_RECORD_BYTES = 1 + SHOT_RING * SHOT_ENTRY_BYTES;

/** "No crossing on this axis" (sim/los.ts NEVER: a global Infinity is boxed into the loop's doubles). */
const NEVER = 1e30;

export interface ShotRecord {
  /** The entry the next shot takes (the oldest once the ring is full). */
  head: number;
  readonly kind: Uint8Array;
  readonly slot: Uint8Array;
  readonly tick: Uint32Array;
  readonly end: Uint32Array;
  readonly yaw: Uint32Array;
  /** Per entry, at 6k: origin x, y, z, then end x, y, z (cells). */
  readonly at: Float64Array;
  /** Scratch [sin, cos] of a rifle shot's yaw. */
  readonly sc: Float64Array;
}

export function createShotRecord(): ShotRecord {
  return {
    head: 0,
    kind: new Uint8Array(SHOT_RING),
    slot: new Uint8Array(SHOT_RING).fill(NO_SHELL),
    tick: new Uint32Array(SHOT_RING),
    end: new Uint32Array(SHOT_RING),
    yaw: new Uint32Array(SHOT_RING),
    at: new Float64Array(6 * SHOT_RING),
    sc: new Float64Array(2),
  };
}

/** Records the tick `sim` has just run: its player shot, if any, then its shells' stops (after every stepSim). */
export function recordShots(r: ShotRecord, sim: Sim): void {
  const a = sim.act;
  const now = sim.tick;
  const at = r.at;
  if (a.shotWeapon !== 0) {
    const k = r.head;
    r.head = k + 1 < SHOT_RING ? k + 1 : 0;
    const o = 6 * k;
    const sa = a.shotAt;
    const ox = sa[SHOT_X] ?? 0;
    const oy = sa[SHOT_Y] ?? 0;
    const oz = sa[SHOT_EYE_Z] ?? 0;
    at[o] = ox;
    at[o + 1] = oy;
    at[o + 2] = oz / 16;
    r.tick[k] = now;
    r.end[k] = 0;
    // The yaw it was fired along: stepPlayer turns before playerFire, and nothing turns the player after it.
    r.yaw[k] = sim.player.yaw;
    if (a.shotWeapon === 2 || a.shotWeapon === 4) {
      r.kind[k] = a.shotWeapon === 2 ? RecordKind.launch : RecordKind.toss;
      r.slot[k] = a.shotSlot >= 0 ? a.shotSlot : NO_SHELL;
      at[o + 3] = ox;
      at[o + 4] = oy;
      at[o + 5] = oz / 16;
    } else {
      r.slot[k] = NO_SHELL;
      const sc = r.sc;
      sc[0] = sim.player.yaw;
      detSinCosIn(sc, BAM_TURN);
      const s = sc[0] ?? 0;
      const c = sc[1] ?? 0;
      // Each outcome writes its own end point: one variable holding either a double or MAX_RANGE is boxed (measured).
      if (a.shotTarget >= 0) {
        // Where autoaim aimed: the target's along-aim distance and mid-height, or MAX_RANGE cells along that path.
        const along = sa[SHOT_ALONG] ?? 0;
        const tz = sa[SHOT_TARGET_Z] ?? 0;
        if (along <= MAX_RANGE) {
          r.kind[k] = RecordKind.hit;
          at[o + 3] = ox + along * c;
          at[o + 4] = oy + along * s;
          at[o + 5] = tz / 16;
        } else {
          r.kind[k] = RecordKind.far;
          at[o + 3] = ox + MAX_RANGE * c;
          at[o + 4] = oy + MAX_RANGE * s;
          at[o + 5] = (oz + ((tz - oz) * MAX_RANGE) / along) / 16;
        }
      } else {
        // The walk at eye height (sim/los.ts lineOfSight's, with a constant z): the first blocking cell within range.
        const g = sim.world.grid;
        let cx = Math.floor(ox);
        let cy = Math.floor(oy);
        const sx = c > 0 ? 1 : -1;
        const sy = s > 0 ? 1 : -1;
        const tdx = c !== 0 ? Math.abs(1 / c) : NEVER;
        const tdy = s !== 0 ? Math.abs(1 / s) : NEVER;
        let tmx = c > 0 ? (cx + 1 - ox) / c : c < 0 ? (ox - cx) / -c : NEVER;
        let tmy = s > 0 ? (cy + 1 - oy) / s : s < 0 ? (oy - cy) / -s : NEVER;
        let t = 0;
        let blocked = 0;
        while (t <= MAX_RANGE) {
          if (cx < 0 || cy < 0 || cx >= g.w || cy >= g.h) {
            blocked = 1;
            break;
          }
          const i = cy * g.w + cx;
          const floor = g.floorH[i] ?? 0;
          const ceil = g.ceilH[i] ?? 0;
          if (ceil <= floor || oz <= floor || oz >= ceil) {
            blocked = 1;
            break;
          }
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
        if (blocked === 1) {
          r.kind[k] = RecordKind.wall;
          at[o + 3] = ox + t * c;
          at[o + 4] = oy + t * s;
        } else {
          r.kind[k] = RecordKind.far;
          at[o + 3] = ox + MAX_RANGE * c;
          at[o + 4] = oy + MAX_RANGE * s;
        }
        at[o + 5] = oz / 16;
      }
    }
  }
  for (let n = 0; n < a.endN; n++) {
    const slot = a.endSlot[n] ?? NO_SHELL;
    for (let j = 1; j <= SHOT_RING; j++) {
      const k = (r.head + SHOT_RING - j) % SHOT_RING;
      const kind = r.kind[k] ?? RecordKind.empty;
      if ((kind !== RecordKind.launch && kind !== RecordKind.toss) || r.slot[k] !== slot) continue;
      r.kind[k] = kind + 1;
      r.end[k] = now;
      const o = 6 * k;
      at[o + 3] = a.endAt[3 * n] ?? 0;
      at[o + 4] = a.endAt[3 * n + 1] ?? 0;
      at[o + 5] = (a.endAt[3 * n + 2] ?? 0) / 16;
      break;
    }
  }
}

/**
 * The record at `tick` into `v`, oldest shot first, up to its capacity: a hit,
 * wall or far trace at ages 0..TRACE_TICKS − 1; a hit's impact (hitImpact) and
 * a wall's (impact) at ages 0..IMPACT_TICKS − 1; a burst's or a boom's impact
 * at ages 0..IMPACT_TICKS − 1 from its stop, and a boom's balloon (ShotKind
 * boom) at ages 0..BOOM_TICKS − 1. A launch in flight gives no row (its streak
 * follows the ProjectileView), nor does a toss (the bomb draws as a projectile).
 * Ticks compare mod 2^32, as stored.
 */
export function fillShotView(r: ShotRecord, tick: number, v: ShotView): void {
  const now = tick >>> 0;
  let n = 0;
  for (let j = 0; j < SHOT_RING; j++) {
    const k = (r.head + j) % SHOT_RING;
    const kind = r.kind[k] ?? RecordKind.empty;
    if (kind === RecordKind.hit || kind === RecordKind.wall || kind === RecordKind.far) {
      const age = (now - (r.tick[k] ?? 0)) >>> 0;
      if (age < TRACE_TICKS) n = putRow(r, v, n, k, kind === RecordKind.hit ? ShotKind.hit : kind === RecordKind.wall ? ShotKind.wall : ShotKind.far, age);
      if (kind !== RecordKind.far && age < IMPACT_TICKS) n = putRow(r, v, n, k, kind === RecordKind.hit ? ShotKind.hitImpact : ShotKind.impact, age);
    } else if (kind === RecordKind.burst || kind === RecordKind.boom) {
      const age = (now - (r.end[k] ?? 0)) >>> 0;
      if (age < IMPACT_TICKS) n = putRow(r, v, n, k, ShotKind.impact, age);
      if (kind === RecordKind.boom && age < BOOM_TICKS) n = putRow(r, v, n, k, ShotKind.boom, age);
    }
  }
  v.count = n;
}

/** Writes view row n from entry k's end point; returns the rows written (no closure: per typeset). */
function putRow(r: ShotRecord, v: ShotView, n: number, k: number, kind: number, age: number): number {
  if (n >= v.capacity) return n;
  const o = 6 * k + 3;
  v.kind[n] = kind;
  v.age[n] = age;
  v.x[n] = r.at[o] ?? 0;
  v.y[n] = r.at[o + 1] ?? 0;
  v.z[n] = r.at[o + 2] ?? 0;
  return n + 1;
}

// ---------------------------------------------------------------------------
// Snapshot bytes (Session.snapshot)

/** The record as deterministic little-endian bytes (SHOT_RECORD_BYTES). */
export function encodeShotRecord(r: ShotRecord): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(SHOT_RECORD_BYTES);
  const v = new DataView(out.buffer);
  v.setUint8(0, r.head);
  for (let k = 0; k < SHOT_RING; k++) {
    const o = 1 + k * SHOT_ENTRY_BYTES;
    v.setUint8(o, r.kind[k] ?? RecordKind.empty);
    v.setUint8(o + 1, r.slot[k] ?? NO_SHELL);
    v.setUint32(o + 2, r.tick[k] ?? 0, true);
    v.setUint32(o + 6, r.end[k] ?? 0, true);
    v.setUint32(o + 10, r.yaw[k] ?? 0, true);
    for (let f = 0; f < 6; f++) v.setFloat64(o + 14 + 8 * f, r.at[6 * k + f] ?? 0, true);
  }
  return out;
}

/**
 * Restores encodeShotRecord's bytes; false (and no change) when they are not a
 * record: another length, a head past the ring, an unknown kind, a slot past
 * the projectile pool (NO_SHELL aside), or a point that is not finite.
 */
export function decodeShotRecord(r: ShotRecord, bytes: Uint8Array): boolean {
  if (bytes.length !== SHOT_RECORD_BYTES) return false;
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (v.getUint8(0) >= SHOT_RING) return false;
  for (let k = 0; k < SHOT_RING; k++) {
    const o = 1 + k * SHOT_ENTRY_BYTES;
    if (v.getUint8(o) > RecordKind.boom) return false;
    const slot = v.getUint8(o + 1);
    if (slot !== NO_SHELL && slot >= MAX_PROJECTILES) return false;
    for (let f = 0; f < 6; f++) if (!Number.isFinite(v.getFloat64(o + 14 + 8 * f, true))) return false;
  }
  r.head = v.getUint8(0);
  for (let k = 0; k < SHOT_RING; k++) {
    const o = 1 + k * SHOT_ENTRY_BYTES;
    r.kind[k] = v.getUint8(o);
    r.slot[k] = v.getUint8(o + 1);
    r.tick[k] = v.getUint32(o + 2, true);
    r.end[k] = v.getUint32(o + 6, true);
    r.yaw[k] = v.getUint32(o + 10, true);
    for (let f = 0; f < 6; f++) r.at[6 * k + f] = v.getFloat64(o + 14 + 8 * f, true);
  }
  return true;
}
