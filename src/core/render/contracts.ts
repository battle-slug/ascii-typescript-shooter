// Caster contracts (plan: "Caster contracts: WorldGrid and SampleBuffer").
// These have the same status as the cell buffer: field names, units and the
// frozen numbering below are shared by the level format, the sim, the caster
// and later #7's level generator. Append, never renumber.
//
// WorldGrid is the world side (level/format.ts, sim/world.ts); SampleBuffer and
// SpanTable are the caster's output (render/caster.ts), read by the typesetter.

import { TRAIL_POSITIONS } from '../tuning.ts';

/**
 * The heightfield world: one floor and one ceiling per cell, row-major
 * (`i = y * w + x`), x to the right and y down.
 *
 * - Heights are in 1/16-cell units. A cell is solid exactly when
 *   `ceilH[i] <= floorH[i]`: walls are stored closed, and a closed door is a
 *   cell whose ceiling has come down to its floor.
 * - Doors and lifts are animated by the sim (sim/world.ts), which writes
 *   ceilH (doors) and floorH (lifts) in place.
 * - Materials are `Mat` ids; wallMat is the face texture of a solid cell and of
 *   an open cell's risers and upper walls.
 * - staticLight is 0..255; tags are `Tag` bits.
 */
export interface WorldGrid {
  w: number;
  h: number;
  floorH: Int16Array;
  ceilH: Int16Array;
  wallMat: Uint8Array;
  floorMat: Uint8Array;
  ceilMat: Uint8Array;
  staticLight: Uint8Array;
  tags: Uint8Array;
}

/** Cell tag bits. A key door is `door | keyN`. */
export const Tag = Object.freeze({
  door: 1,
  switch: 2,
  lift: 4,
  key1: 8,
  key2: 16,
  key3: 32,
} as const);

/** All key bits; `tags & KEY_MASK` is a door's key requirement. */
export const KEY_MASK = Tag.key1 | Tag.key2 | Tag.key3;

/** Material ids. Solid cells carry only a wall material; open cells all three. */
export const Mat = Object.freeze({
  void: 0,
  brick: 1,
  tone: 2,
} as const);

/** The eye: position in cells and eye height in cells (the caster's input, the sim's output). */
export interface Pose {
  readonly x: number;
  readonly y: number;
  readonly eyeZ: number;
}

/** A cell is solid when its ceiling is at or below its floor. */
export const isClosed = (g: WorldGrid, i: number): boolean => (g.ceilH[i] ?? 0) <= (g.floorH[i] ?? 0);

// ---------------------------------------------------------------------------
// Caster output: SampleBuffer and the per-ray span table.
//
// Rays: 2 per screen column for columns −1..N (the spares), so
//   rays = 2·(N + 2), ray r = 2·(j + 1) + s for screen column j and sub-ray s.
// Samples are column-major: sample (ray, sr) is at ray·SR + sr, SR = 4·rows, so a
// cell (c, r) reads rays 2(c+1) and 2(c+1)+1, rows 4r…4r+3: two runs of 4.
// Capacities are fixed per layout; a layout change allocates new buffers.

/** Spans per ray, the fog span included. */
export const MAX_SPANS = 48;
/** spanIdx of a sample beyond the caster's range (no span covers it). */
export const BEYOND = 0xff;

/** Span kinds. A fog span closes a ray's window on span overflow. */
export const SpanKind = Object.freeze({
  wall: 0,
  floor: 1,
  ceil: 2,
  fog: 3,
} as const);
export type SpanKindId = (typeof SpanKind)[keyof typeof SpanKind];

/**
 * Faces, the low 3 bits of a span's surf (`surf = cellIndex·8 + face`), and the
 * span's normal. west is a cell's −x side (hit by a ray moving +x), north its
 * −y side. surf 0 is void: the grid edge or a fog span.
 */
export const Face = Object.freeze({
  west: 1,
  east: 2,
  north: 3,
  south: 4,
  floor: 5,
  ceil: 6,
} as const);
export type FaceId = (typeof Face)[keyof typeof Face];

export interface SampleBuffer {
  readonly rays: number;
  readonly SR: number;
  /** Index into this ray's span table; BEYOND (0xFF) = beyond range. */
  readonly spanIdx: Uint8Array;
  /** Wall samples: v in 1/256 of a texture period (1 cell), measured up from z = 0. 0 on floors and ceilings. */
  readonly v8: Uint8Array;
  /** Written by typeset/light.ts, never by the caster. */
  readonly light: Uint8Array;
  /**
   * One per ray: the depth of the first solid wall past the range (occlusion-only
   * DDA), or +Infinity if none. When a ray stops within range it holds the stop
   * depth; no sample of that ray is BEYOND then.
   */
  readonly farOccluderDepth: Float32Array;
}

/** Per-ray span table, rays·MAX_SPANS entries; span i of ray r is at r·maxSpans + i. */
export interface SpanTable {
  readonly rays: number;
  readonly maxSpans: number;
  /** Spans in use per ray. */
  readonly count: Uint8Array;
  /** cellIndex·8 + face; 0 = void. Uint32 so large maps never overflow. */
  readonly surf: Uint32Array;
  /** SpanKind. */
  readonly kind: Uint8Array;
  /** Wall and fog: hit distance in cells, clamped at the near plane. */
  readonly depth: Float32Array;
  /** Floor and ceiling: plane height in cells. */
  readonly planeZ: Float32Array;
  /** The half-open window [top, bot) in fractional sample rows. */
  readonly top: Float32Array;
  readonly bot: Float32Array;
  /** Wall: u along the face in 1/256 cell. */
  readonly u8: Uint8Array;
  /** Face of the span (Face). */
  readonly normal: Uint8Array;
}

export function createSampleBuffer(rays: number, SR: number): SampleBuffer {
  return {
    rays,
    SR,
    spanIdx: new Uint8Array(rays * SR).fill(BEYOND),
    v8: new Uint8Array(rays * SR),
    light: new Uint8Array(rays * SR),
    farOccluderDepth: new Float32Array(rays).fill(Infinity),
  };
}

export function createSpanTable(rays: number, maxSpans: number = MAX_SPANS): SpanTable {
  const n = rays * maxSpans;
  return {
    rays,
    maxSpans,
    count: new Uint8Array(rays),
    surf: new Uint32Array(n),
    kind: new Uint8Array(n),
    depth: new Float32Array(n),
    planeZ: new Float32Array(n),
    top: new Float32Array(n),
    bot: new Float32Array(n),
    u8: new Uint8Array(n),
    normal: new Uint8Array(n),
  };
}

// ---------------------------------------------------------------------------
// ActorView (plan: "Actor channel"): the typed-array snapshot of the actors the
// sim fills each tick (task 1.6) and the typesetter's actor pass reads
// (typeset/actor-pass.ts). Row k < count is one actor. Positions are in cells
// (x east, y south, like Pose); z is the feet height and height the body
// height, both in cells (the sim's bodies are in 1/16 cell: divide by 16).
// Entity ids are unique and non-zero; 0 means none in the cell buffer.

/** Alert states. Alerted and attacking creatures are drawn alike (uppercase, origin R4). */
export const AlertState = Object.freeze({
  unaware: 0,
  alerted: 1,
  attacking: 2,
} as const);
export type AlertStateId = (typeof AlertState)[keyof typeof AlertState];

/** Species ids: the Stage 1 stand-ins (R24). typeset/classes.ts SPECIES_LETTERS names their letters. */
export const Species = Object.freeze({
  hitscan: 0,
  projectile: 1,
} as const);
export type SpeciesId = (typeof Species)[keyof typeof Species];
export const SPECIES_COUNT = 2;

/** Rows an ActorView holds by default. */
export const MAX_ACTORS = 64;

export interface ActorView {
  readonly capacity: number;
  /** Rows in use this tick. */
  count: number;
  readonly x: Float64Array;
  readonly y: Float64Array;
  /** Feet height, in cells. */
  readonly z: Float64Array;
  /** Body radius, in cells. */
  readonly radius: Float64Array;
  /** Body height, in cells. */
  readonly height: Float64Array;
  /** Species id. */
  readonly species: Uint8Array;
  /** AlertState id. */
  readonly alert: Uint8Array;
  /** Unique, non-zero entity id. */
  readonly entity: Uint16Array;
  /** 1 while the creature's hitscan warning is active (sim/warn.ts): its letter draws in reverse video. */
  readonly warn: Uint8Array;
  /** The warning's warn slot (0..WARN_MAX−1) while warn is 1: the row of its edge mark (typeset/edge-mark.ts). */
  readonly warnSlot: Uint8Array;
}

export function createActorView(capacity: number = MAX_ACTORS): ActorView {
  if (!Number.isInteger(capacity) || capacity < 0) throw new RangeError(`capacity must be a non-negative integer, got ${capacity}`);
  return {
    capacity,
    count: 0,
    x: new Float64Array(capacity),
    y: new Float64Array(capacity),
    z: new Float64Array(capacity),
    radius: new Float64Array(capacity),
    height: new Float64Array(capacity),
    species: new Uint8Array(capacity),
    alert: new Uint8Array(capacity),
    entity: new Uint16Array(capacity),
    warn: new Uint8Array(capacity),
    warnSlot: new Uint8Array(capacity),
  };
}

// ---------------------------------------------------------------------------
// ProjectileView and PickupView (task 1.5; plan: "Actor channel"): the
// projectiles and pickups the sim fills each tick and the actor pass draws.
// A killed creature's drop is a pickup row of kind ammo (sim/actors.ts
// fillPickupView). Positions in cells, z in cells (the sim's 1/16 cell divided
// by 16).

/** World positions a projectile row holds behind its head (TRAIL_POSITIONS). */
export const TRAIL_SLOTS = TRAIL_POSITIONS;

export interface ProjectileView {
  readonly capacity: number;
  count: number;
  /** The head, now. */
  readonly x: Float64Array;
  readonly y: Float64Array;
  readonly z: Float64Array;
  /**
   * Its world-space history, newest first: position j ticks ago (j = 1..hn) is
   * at row·TRAIL_SLOTS + j − 1. The trail is projected from these every frame,
   * so it never picks up the camera's turn.
   */
  readonly hx: Float64Array;
  readonly hy: Float64Array;
  readonly hz: Float64Array;
  /** Positions held in the history (0 on a projectile's first frame). */
  readonly hn: Uint8Array;
  /** Unique, non-zero entity id. */
  readonly entity: Uint16Array;
  /**
   * 1 for the player's shells (the launcher's), 2 for the player's bombs, 0 for the creatures' projectiles: only a
   * shell gets a shot trace (a bomb draws none, its head and trail as any other projectile's).
   */
  readonly fromPlayer: Uint8Array;
}

export function createProjectileView(capacity: number): ProjectileView {
  if (!Number.isInteger(capacity) || capacity < 0) throw new RangeError(`capacity must be a non-negative integer, got ${capacity}`);
  const h = capacity * TRAIL_SLOTS;
  return {
    capacity,
    count: 0,
    x: new Float64Array(capacity),
    y: new Float64Array(capacity),
    z: new Float64Array(capacity),
    hx: new Float64Array(h),
    hy: new Float64Array(h),
    hz: new Float64Array(h),
    hn: new Uint8Array(capacity),
    entity: new Uint16Array(capacity),
    fromPlayer: new Uint8Array(capacity),
  };
}

// ---------------------------------------------------------------------------
// ShotView: the player's recent shots for one typeset, which the shot pass
// draws (render/shot-record.ts fillShotView fills it from the Session's shot
// record, oldest shot first). A row is a world end point (cells, z in cells)
// and what to draw there: a rifle trace from the weapon's muzzle to it, ending
// at a hit, a wall or, far, past the view's range; or an impact mark on it; or
// a bomb's BOOM balloon over it (render/boom-look.ts, the page's pass after
// the typeset, not the shot pass).

/** ShotView kinds: a rifle trace ending at a hit, a wall or far; a wall's or a burst's impact; a hit's impact; a bomb's burst, its balloon. */
export const ShotKind = Object.freeze({
  hit: 1,
  wall: 2,
  far: 3,
  impact: 4,
  hitImpact: 5,
  boom: 6,
} as const);
export type ShotKindId = (typeof ShotKind)[keyof typeof ShotKind];

export interface ShotView {
  readonly capacity: number;
  /** Rows in use this typeset. */
  count: number;
  /** ShotKind. */
  readonly kind: Uint8Array;
  /** Ticks since the shot (a trace, a hit's or a wall's impact) or since the shell stopped or the bomb burst (a burst's impact, a boom): 0 on its first frame. */
  readonly age: Uint8Array;
  /** The end point: x, y in cells, z in cells. */
  readonly x: Float64Array;
  readonly y: Float64Array;
  readonly z: Float64Array;
}

export function createShotView(capacity: number): ShotView {
  if (!Number.isInteger(capacity) || capacity < 0) throw new RangeError(`capacity must be a non-negative integer, got ${capacity}`);
  return { capacity, count: 0, kind: new Uint8Array(capacity), age: new Uint8Array(capacity), x: new Float64Array(capacity), y: new Float64Array(capacity), z: new Float64Array(capacity) };
}

/** Pickup kinds (the level's pickup things). A key pickup shows its door's key glyph. */
export const PickupKind = Object.freeze({
  health: 0,
  ammo: 1,
  armor: 2,
  key1: 3,
  key2: 4,
  key3: 5,
} as const);
export type PickupKindId = (typeof PickupKind)[keyof typeof PickupKind];
export const PICKUP_KIND_COUNT = 6;

export interface PickupView {
  readonly capacity: number;
  count: number;
  readonly x: Float64Array;
  readonly y: Float64Array;
  /** The floor it rests on, in cells. */
  readonly z: Float64Array;
  /** PickupKind. */
  readonly kind: Uint8Array;
  /** Unique, non-zero entity id. */
  readonly entity: Uint16Array;
}

export function createPickupView(capacity: number): PickupView {
  if (!Number.isInteger(capacity) || capacity < 0) throw new RangeError(`capacity must be a non-negative integer, got ${capacity}`);
  return { capacity, count: 0, x: new Float64Array(capacity), y: new Float64Array(capacity), z: new Float64Array(capacity), kind: new Uint8Array(capacity), entity: new Uint16Array(capacity) };
}

// ---------------------------------------------------------------------------
// ProbeView (task 0.3, dev only): glyphs the font-trial harness
// (trial/bakeoff.ts) places in the view, which the actor pass claims like an
// actor's (typeset/actor-pass.ts claimProbes). A row is a world point, a cell
// offset from its projection, and the texel to claim. Outside the ticks
// [from, until) a frame with probes is blank but for the `keep` rows (the
// reticle): the reveal. With count 0 (every Session but the harness's) it
// changes nothing.

/** ProbeView row flags. */
export const ProbeFlag = Object.freeze({
  /** Drawn while the view is blank (the reticle). */
  keep: 1,
  /** Claimed without the depth test (a mark over the floor or ceiling). */
  noDepth: 2,
} as const);

export interface ProbeView {
  readonly capacity: number;
  count: number;
  readonly x: Float64Array;
  readonly y: Float64Array;
  /** Height, in cells. */
  readonly z: Float64Array;
  /** The claimed cell's offset from the projected point, in cells. */
  readonly dCol: Int8Array;
  readonly dRow: Int8Array;
  /** Glyph index (code − 0x20), palette fg and role (cells/roles.ts) of the claim. */
  readonly glyph: Uint8Array;
  readonly fg: Uint8Array;
  readonly role: Uint8Array;
  /** ProbeFlag bits. */
  readonly flags: Uint8Array;
  /** Unique, non-zero entity id. */
  readonly entity: Uint16Array;
  /** The view shows on ticks from ≤ tick < until; otherwise it is blank but for the keep rows. */
  from: number;
  until: number;
}

export function createProbeView(capacity: number): ProbeView {
  if (!Number.isInteger(capacity) || capacity < 0) throw new RangeError(`capacity must be a non-negative integer, got ${capacity}`);
  return {
    capacity,
    count: 0,
    x: new Float64Array(capacity),
    y: new Float64Array(capacity),
    z: new Float64Array(capacity),
    dCol: new Int8Array(capacity),
    dRow: new Int8Array(capacity),
    glyph: new Uint8Array(capacity),
    fg: new Uint8Array(capacity),
    role: new Uint8Array(capacity),
    flags: new Uint8Array(capacity),
    entity: new Uint16Array(capacity),
    from: 0,
    until: 0,
  };
}

// ---------------------------------------------------------------------------
// HurtView (R9: a creature turns red for a moment when the player's shot hits
// it): the hit cues for one typeset, which render/hit-record.ts fillHurtView
// fills from the Session's hit record and the sim's encoded state, and the
// actor pass reads. `age` is by entity id: a live creature's ticks since its
// last hit while under the record's HURT_TICKS, else HURT_NONE (a creature's
// id is 1 + its index, so entry 0 is never one). The dying rows are the
// killed creatures still held on screen (they have left the ActorView): each
// where it fell, as an ActorView row has it (positions in cells, z the feet
// height and height in cells), in index order.

/** The `age` of an entity with no hit to show. */
export const HURT_NONE = 0xff;

export interface HurtView {
  /** By entity id, 0..capacity: a live creature's ticks since its last hit (0 on the hit's frame), or HURT_NONE. */
  readonly age: Uint8Array;
  /** Dying rows the view can hold: the level's creatures. */
  readonly capacity: number;
  /** Dying rows this typeset. */
  count: number;
  readonly x: Float64Array;
  readonly y: Float64Array;
  /** Feet height, in cells. */
  readonly z: Float64Array;
  /** Body radius, in cells. */
  readonly radius: Float64Array;
  /** Body height, in cells. */
  readonly height: Float64Array;
  /** Species id. */
  readonly species: Uint8Array;
  /** Its entity id. */
  readonly entity: Uint16Array;
  /** Ticks since the kill (0 on the kill's frame). */
  readonly killAge: Uint8Array;
}

/** A HurtView for a level of `creatures` creatures (ids 1..creatures): no ages, no dying rows. */
export function createHurtView(creatures: number): HurtView {
  if (!Number.isInteger(creatures) || creatures < 0) throw new RangeError(`creatures must be a non-negative integer, got ${creatures}`);
  const n = creatures;
  return {
    age: new Uint8Array(n + 1).fill(HURT_NONE),
    capacity: n,
    count: 0,
    x: new Float64Array(n),
    y: new Float64Array(n),
    z: new Float64Array(n),
    radius: new Float64Array(n),
    height: new Float64Array(n),
    species: new Uint8Array(n),
    entity: new Uint16Array(n),
    killAge: new Uint8Array(n),
  };
}
