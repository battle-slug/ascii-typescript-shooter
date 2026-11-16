// Caster contracts (plan: "Caster contracts: WorldGrid and SampleBuffer").
// These have the same status as the cell buffer: field names, units and the
// frozen numbering below are shared by the level format, the sim, the caster
// and later #7's level generator. Append, never renumber.
//
// This file holds the WorldGrid side; SampleBuffer and SpanTable join it with
// the caster (task 0.6).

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

/** A cell is solid when its ceiling is at or below its floor. */
export const isClosed = (g: WorldGrid, i: number): boolean => (g.ceilH[i] ?? 0) <= (g.floorH[i] ?? 0);
