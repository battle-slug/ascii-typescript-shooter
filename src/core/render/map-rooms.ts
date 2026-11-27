// The map's rooms, for the map in the view's lower-right corner (at the
// user's request, before Stage 2). The levels mark no rooms, so the rooms are
// worked out from the walls, once per session, as one kind per cell of the
// pristine level grid (the level as parsed, every door open).
//
// A room is an open area bounded by walls. Rooms meet at doorways: door cells
// (key doors too) and gaps, short openings through a wall between two rooms.
// A corridor is a room too, a narrow passage whatever its bends and branches,
// and it meets a room at its mouth.
//
// roomKinds gives each cell a RoomKind. Doors count as walls in steps 1 and 2.
// 1. Cores. A free cell (open, and no door) inside a fully free CORE × CORE
//    block is a room's core. Touching cores (4-connected) are one room.
// 2. Passages. Every other free cell is a passage cell. Each 4-connected set
//    of passage cells is classified by its length, the longer side of its
//    bounding box, and by the rooms whose cores it touches:
//    - at most SHORT long and touching two rooms or more: a gap, a doorway;
//    - at most SHORT long and touching one room: a nook of that room (a
//      niche or an alcove), the room's kind;
//    - anything else, longer or touching no room: a corridor.
// 3. Doors. Door cells are doorways, open or shut, so the kinds never depend
//    on a door's state: a shut door links its rooms as an open one does.
// So two touching cells of one kind are in one room or corridor (touching
// cores join; a passage set is maximal, and a nook touches its room only),
// and the map needs no room ids: a step into a doorway from outside one, or
// between a room's cell and a corridor's (a mouth), enters the next room.
//
// The 3×3 block makes a 2-wide passage a passage and a 3-wide opening part of
// the rooms it joins. No gap in the committed levels is longer than 2 cells;
// the 2×4 passage between the crowd room and the arena of
// levels/typesetter-test.txt is a corridor at SHORT 3, so the arena lies two
// rooms from the crowd room. Heights split nothing: a window you can see but
// not climb through, a sill, a ledge and a lift are openings and floor like
// any other.
//
// roomDepths finds the rooms the map shows from a start cell (the player's):
// a breadth-first search over cells by depth. For d = 0, 1 and 2:
// - flood: from the cells at depth d, every open neighbour reached without
//   entering another room takes depth d. A doorway's cell steps into any open
//   cell; any other cell steps within its own kind;
// - cross: from the room and corridor cells at depth d, a neighbour across a
//   doorway or a mouth (into a doorway, or from a room's cell into a
//   corridor's, or back) takes depth d + 1; from depth 2, doorway cells only.
// Last, the doorway cells at 3 flood through their own doorway at 3, so each
// doorway out of a depth-2 room is there whole: a 2-cell door shows its whole
// block. Every other cell, rock included, is UNREACHED. So the player's room
// is at 0, and in a doorway the doorway and every room it joins (nothing
// flips while the player stands in it); the rooms one and two doorways away
// are at 1 and 2; and a corridor three links away is not reached, so its
// mouth shows as an opening in the outer room's wall.
//
// Every step is symmetric in x and y and independent of scan order: no axis
// goes first, and no cell order decides a kind or a depth. Integer scans and
// one queue, no floats, so the results are the same in every engine. Neither
// function reads anything outside the grid. roomKinds allocates the kinds, a
// room number per cell and a queue, each of the grid's size, and keeps only
// the kinds. roomDepths is a pure function of its start cell, whatever its
// buffers held, and allocates nothing; the map reruns it only when the
// player's cell changes.

import { Tag, type WorldGrid } from './contracts.ts';

/** A cell's kind in the map's rooms (roomKinds). Append, never renumber. */
export const RoomKind = Object.freeze({
  /** Rock: shut, and no door. */
  solid: 0,
  /** A room's cell: a core, or a nook of the room. */
  room: 1,
  /** A corridor's cell. */
  corridor: 2,
  /** A doorway's cell: a door, or a gap between two rooms. */
  doorway: 3,
} as const);

/** The side of the fully free square whose cells are a room's core. */
export const CORE = 3;
/** The longest a passage set may be (the longer side of its bounding box) and still be a gap or a nook. */
export const SHORT = 3;
/** roomDepths' depth for a cell it does not reach: past the doorways out of the rooms two away, or rock. */
export const UNREACHED = 255;

const SOLID = RoomKind.solid;
const ROOM = RoomKind.room;
const CORRIDOR = RoomKind.corridor;
const DOORWAY = RoomKind.doorway;

/** Cell i's neighbour in direction e (0 west, 1 east, 2 north, 3 south) in a w-wide grid of n cells, or −1 off the grid. */
function neighbour(i: number, e: number, w: number, n: number): number {
  if (e === 0) return i % w > 0 ? i - 1 : -1;
  if (e === 1) return i % w < w - 1 ? i + 1 : -1;
  if (e === 2) return i >= w ? i - w : -1;
  return i + w < n ? i + w : -1;
}

/** Whether the CORE × CORE block at (x, y) is free: every cell a passage or a core so far. */
function blockFree(kind: Uint8Array, w: number, x: number, y: number): boolean {
  for (let dy = 0; dy < CORE; dy++) {
    for (let dx = 0; dx < CORE; dx++) {
      const k = kind[(y + dy) * w + x + dx];
      if (k !== CORRIDOR && k !== ROOM) return false;
    }
  }
  return true;
}

/** The kind of every cell of a pristine level grid (see the header). Creation only: it allocates. */
export function roomKinds(g: WorldGrid): Uint8Array {
  const { w, h } = g;
  const n = w * h;
  const kind = new Uint8Array(n);
  // Doors are doorways; every other open cell is free, a passage cell until a core claims it.
  for (let i = 0; i < n; i++) {
    if (((g.tags[i] ?? 0) & Tag.door) !== 0) kind[i] = DOORWAY;
    else if ((g.ceilH[i] ?? 0) > (g.floorH[i] ?? 0)) kind[i] = CORRIDOR;
  }

  // 1. Cores: every cell of a fully free block. A cell already a core is still free.
  for (let y = 0; y + CORE <= h; y++) {
    for (let x = 0; x + CORE <= w; x++) {
      if (!blockFree(kind, w, x, y)) continue;
      for (let dy = 0; dy < CORE; dy++) kind.fill(ROOM, (y + dy) * w + x, (y + dy) * w + x + CORE);
    }
  }

  // Number the rooms: each 4-connected set of cores gets 1, 2, ... in `id`.
  const id = new Int32Array(n);
  const q = new Int32Array(n);
  let rooms = 0;
  for (let s = 0; s < n; s++) {
    if (kind[s] !== ROOM || id[s] !== 0) continue;
    rooms += 1;
    id[s] = rooms;
    q[0] = s;
    for (let k = 0, len = 1; k < len; k++) {
      const i = q[k] ?? 0;
      for (let e = 0; e < 4; e++) {
        const j = neighbour(i, e, w, n);
        if (j >= 0 && kind[j] === ROOM && id[j] === 0) {
          id[j] = rooms;
          q[len++] = j;
        }
      }
    }
  }

  // 2. Passages: flood each set (marked −1 in `id`), with its bounding box and the rooms its cells touch.
  for (let s = 0; s < n; s++) {
    if (kind[s] !== CORRIDOR || id[s] !== 0) continue;
    id[s] = -1;
    q[0] = s;
    let len = 1;
    let x0 = w;
    let x1 = -1;
    let y0 = h;
    let y1 = -1;
    /** The first room touched, and whether another one is. */
    let first = 0;
    let more = false;
    for (let k = 0; k < len; k++) {
      const i = q[k] ?? 0;
      const x = i % w;
      const y = (i - x) / w;
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      if (y > y1) y1 = y;
      for (let e = 0; e < 4; e++) {
        const j = neighbour(i, e, w, n);
        if (j < 0) continue;
        const r = id[j] ?? 0;
        if (kind[j] === CORRIDOR && r === 0) {
          id[j] = -1;
          q[len++] = j;
        } else if (kind[j] === ROOM && r > 0) {
          if (first === 0) first = r;
          else if (r !== first) more = true;
        }
      }
    }
    // A set at most SHORT long that touches a room is a gap or a nook; any other stays a corridor.
    if (x1 - x0 < SHORT && y1 - y0 < SHORT && first !== 0) {
      const k = more ? DOORWAY : ROOM;
      for (let t = 0; t < len; t++) kind[q[t] ?? 0] = k;
    }
  }
  return kind;
}

/**
 * Writes into `depth` each cell's distance in rooms from cell `start` (see the
 * header): 0 in the start's room (in a doorway, the doorway and every room it
 * joins), 1 and 2 in the rooms one and two doorways or mouths away, 3 in each
 * whole doorway out of a depth-2 room, UNREACHED everywhere else, and
 * everywhere when `start` is rock or off the grid. `kind` is roomKinds' output
 * for a `w`-wide grid; `depth` and `q` have a slot per cell. Allocation-free.
 */
export function roomDepths(kind: Uint8Array, w: number, start: number, depth: Uint8Array, q: Int32Array): void {
  depth.fill(UNREACHED);
  const n = kind.length;
  if (!Number.isInteger(start) || start < 0 || start >= n || kind[start] === SOLID) return;
  depth[start] = 0;
  q[0] = start;
  let head = 0;
  let tail = 1;
  for (let d = 0; d <= 3; d++) {
    // Flood: a doorway's cell steps into any open cell (at depth 3 into its own doorway only), any other cell within its kind.
    for (let k = head; k < tail; k++) {
      const i = q[k] ?? 0;
      const ki = kind[i] ?? SOLID;
      for (let e = 0; e < 4; e++) {
        const j = neighbour(i, e, w, n);
        if (j < 0 || depth[j] !== UNREACHED) continue;
        const kj = kind[j] ?? SOLID;
        if (kj === SOLID) continue;
        if (ki === DOORWAY ? d < 3 || kj === DOORWAY : kj === ki) {
          depth[j] = d;
          q[tail++] = j;
        }
      }
    }
    if (d === 3) break;
    // Cross: from this depth's room and corridor cells into a doorway, or over a mouth, at d + 1; from depth 2 into doorways only.
    const end = tail;
    for (let k = head; k < end; k++) {
      const i = q[k] ?? 0;
      const ki = kind[i] ?? SOLID;
      if (ki === DOORWAY) continue;
      for (let e = 0; e < 4; e++) {
        const j = neighbour(i, e, w, n);
        if (j < 0 || depth[j] !== UNREACHED) continue;
        const kj = kind[j] ?? SOLID;
        if (kj !== SOLID && kj !== ki && (d < 2 || kj === DOORWAY)) {
          depth[j] = d + 1;
          q[tail++] = j;
        }
      }
    }
    head = end;
  }
}
