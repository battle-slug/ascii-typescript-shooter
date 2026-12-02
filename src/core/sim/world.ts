// The heightfield world model: a live WorldGrid, doors and lifts as animated
// heights driven by ticks, and simple circle-against-grid collision.
//
// - createWorld copies the parsed level's grid (the Level stays pristine for a
//   restart), groups 4-connected door or lift cells with the same tag into one
//   mover, and closes every door.
// - A door moves its ceiling between its floor (closed, the rest state) and its
//   authored ceiling. A lift moves its floor between its authored floor (the
//   top, the rest state) and the lowest neighbouring floor. A door runs
//   rest → active → open and stays open for the rest of the session, whether a
//   use or a switch opened it (origin R24, at the user's request: "The door
//   once opened by a player should never close"), so it never closes on a
//   body. A lift runs rest → active → wait → returning → rest, and lowers
//   again rather than rise into a body. A moving lift carries the bodies over
//   it: their z follows the highest floor under them.
//   The rise check scans every cell a body overlaps (the lift's neighbours
//   too) at the z the body would have after the step, so a lift never lifts a
//   body into a lower ceiling beside it.
// - Invariants after every tick (tests/sim/invariants.test.ts): each body
//   stands exactly on floorUnder, overlaps no solid cell, and has at least its
//   height of headroom in every cell it overlaps. A new mover kind that writes
//   floorH or ceilH must fix the bodies it affects in the same tick.
// - Collision moves a circle in substeps of at most half its radius. Each
//   substep tries the full move, then each axis alone, binary-searching an
//   axis to contact. A cell can be entered when it is open, its floor is at
//   most STEP_HEIGHT above the body's, and it leaves `height` of headroom over
//   the highest floor under the circle. A body stands on that highest floor.
// No allocation per tick or per move.

import type { Level, Link } from '../level/format.ts';
import { isClosed, KEY_MASK, Tag, type WorldGrid } from '../render/contracts.ts';
import { DOOR_SPEED, LIFT_SPEED, LIFT_WAIT_TICKS, STEP_HEIGHT, USE_REACH } from '../tuning.ts';

/** A moving circle. x and y in cells; z, the standing height, and height in 1/16 cell. */
export interface Body {
  x: number;
  y: number;
  z: number;
  readonly radius: number;
  readonly height: number;
}

/** A door: rest → active → open, for good. A lift: rest → active → wait → returning → rest. */
export const MoverPhase = Object.freeze({
  rest: 0,
  active: 1,
  wait: 2,
  returning: 3,
  open: 4,
} as const);
export type MoverPhaseId = (typeof MoverPhase)[keyof typeof MoverPhase];

export interface Mover {
  readonly kind: 'door' | 'lift';
  /** The key bit a door needs (Tag.key1..3), or 0. */
  readonly key: number;
  readonly cells: Int32Array;
  /** Per cell: the rest height (a door's floor, a lift's top). */
  readonly rest: Int16Array;
  /** Per cell: the far height (a door's open ceiling, a lift's bottom). */
  readonly away: Int16Array;
  /** The largest |away − rest|: travel runs 0..span. */
  readonly span: number;
  travel: number;
  phase: MoverPhaseId;
  timer: number;
}

export interface World {
  /** The live grid: doors write ceilH, lifts write floorH. */
  readonly grid: WorldGrid;
  readonly movers: readonly Mover[];
  /** Cell → index into movers, or −1. */
  readonly moverOf: Int32Array;
  readonly links: readonly Link[];
}

/** A cell is solid when its ceiling is at or below its floor (walls, closed doors). */
export const isSolid = isClosed;

/** Substep cap per moveBody call. */
const MAX_SUBSTEPS = 256;
/** Bisection rounds when an axis move is blocked (contact to 1/4096 of a substep). */
const CONTACT_ROUNDS = 12;
/** use() samples its ray every 1/16 cell. */
const USE_SAMPLES_PER_CELL = 16;

function cloneGrid(g: WorldGrid): WorldGrid {
  return {
    w: g.w,
    h: g.h,
    floorH: g.floorH.slice(),
    ceilH: g.ceilH.slice(),
    wallMat: g.wallMat.slice(),
    floorMat: g.floorMat.slice(),
    ceilMat: g.ceilMat.slice(),
    staticLight: g.staticLight.slice(),
    tags: g.tags.slice(),
  };
}

/** The 4-connected cells around `start` whose tag equals its tag. */
function component(g: WorldGrid, start: number, seen: Uint8Array): number[] {
  const tag = g.tags[start];
  const out = [start];
  seen[start] = 1;
  for (let k = 0; k < out.length; k++) {
    const i = out[k] ?? 0;
    const x = i % g.w;
    const next = [x > 0 ? i - 1 : -1, x < g.w - 1 ? i + 1 : -1, i - g.w, i + g.w];
    for (const j of next) {
      if (j < 0 || j >= g.w * g.h || seen[j] === 1 || g.tags[j] !== tag) continue;
      seen[j] = 1;
      out.push(j);
    }
  }
  return out.sort((a, b) => a - b);
}

/** The lowest open floor next to a lift, outside the lift itself; the lift's own floor if none is lower. */
function lowestNeighbour(g: WorldGrid, i: number, moverOf: Int32Array, self: number): number {
  let low = g.floorH[i] ?? 0;
  const x = i % g.w;
  const next = [x > 0 ? i - 1 : -1, x < g.w - 1 ? i + 1 : -1, i - g.w, i + g.w];
  for (const j of next) {
    if (j < 0 || j >= g.w * g.h || moverOf[j] === self || isClosed(g, j)) continue;
    const f = g.floorH[j] ?? 0;
    if (f < low) low = f;
  }
  return low;
}

function applyMover(g: WorldGrid, m: Mover): void {
  for (let k = 0; k < m.cells.length; k++) {
    const i = m.cells[k] ?? 0;
    const rest = m.rest[k] ?? 0;
    const away = m.away[k] ?? 0;
    if (m.kind === 'door') g.ceilH[i] = rest + Math.min(m.travel, away - rest);
    else g.floorH[i] = rest - Math.min(m.travel, rest - away);
  }
}

export function createWorld(level: Level): World {
  const grid = cloneGrid(level.grid);
  const n = grid.w * grid.h;
  const moverOf = new Int32Array(n).fill(-1);
  const seen = new Uint8Array(n);
  const movers: Mover[] = [];
  for (let i = 0; i < n; i++) {
    const tag = grid.tags[i] ?? 0;
    if (seen[i] === 1 || (tag & (Tag.door | Tag.lift)) === 0) continue;
    const cells = component(grid, i, seen);
    const self = movers.length;
    for (const c of cells) moverOf[c] = self;
    const kind = (tag & Tag.door) !== 0 ? 'door' : 'lift';
    const rest = new Int16Array(cells.length);
    const away = new Int16Array(cells.length);
    let span = 0;
    cells.forEach((c, k) => {
      const floor = grid.floorH[c] ?? 0;
      rest[k] = floor;
      away[k] = kind === 'door' ? (grid.ceilH[c] ?? 0) : lowestNeighbour(grid, c, moverOf, self);
      span = Math.max(span, Math.abs((away[k] ?? 0) - floor));
    });
    const m: Mover = { kind, key: tag & KEY_MASK, cells: Int32Array.from(cells), rest, away, span, travel: 0, phase: MoverPhase.rest, timer: 0 };
    applyMover(grid, m); // travel 0: doors close, lifts stay at the top
    movers.push(m);
  }
  return { grid, movers, moverOf, links: level.links };
}

/** Starts a mover at rest or returning; re-arms a waiting one, which only a lift is. An active or open mover is left as it is. */
function activate(m: Mover): void {
  if (m.phase === MoverPhase.rest || m.phase === MoverPhase.returning) m.phase = MoverPhase.active;
  else if (m.phase === MoverPhase.wait) m.timer = LIFT_WAIT_TICKS;
}

/**
 * Uses a cell: a switch drives every door or lift it links to, and needs no
 * key and takes none; a door or lift starts moving, a locked door only with
 * its key. `keys` is the OR of the Tag.key1..3 bits the user holds. Returns
 * the bits held after the use: the press that starts a locked door from rest
 * takes its key (origin R24, at the user's request: "After opening the door
 * the key should not be with the player anymore"); a refused press, and a
 * press on a door already rising or open, take nothing.
 */
export function useCell(world: World, cell: number, keys: number): number {
  const tag = world.grid.tags[cell] ?? 0;
  if ((tag & Tag.switch) !== 0) {
    for (const l of world.links) {
      if (l.from !== cell) continue;
      const m = world.movers[world.moverOf[l.to] ?? -1];
      if (m !== undefined) activate(m);
    }
    return keys;
  }
  const m = world.movers[world.moverOf[cell] ?? -1];
  if (m === undefined || (m.key !== 0 && (keys & m.key) === 0)) return keys;
  const starts = m.phase === MoverPhase.rest;
  activate(m);
  return starts ? keys & ~m.key : keys; // m.key is 0 on a plain door and on a lift
}

/** True when the circle overlaps cell (cx, cy) by more than touching. */
function overlaps(x: number, y: number, r: number, cx: number, cy: number): boolean {
  const px = x < cx ? cx : x > cx + 1 ? cx + 1 : x;
  const py = y < cy ? cy : y > cy + 1 ? cy + 1 : y;
  const dx = x - px;
  const dy = y - py;
  return dx * dx + dy * dy < r * r;
}

function bodyOverlapsCell(b: Body, w: number, i: number): boolean {
  return overlaps(b.x, b.y, b.radius, i % w, Math.floor(i / w));
}

/** The floor of cell i once lift m (index mi) has moved to `travel`; the current floor for any other cell. */
function liftFloorAfter(world: World, mi: number, m: Mover, i: number, travel: number): number {
  if (world.moverOf[i] !== mi) return world.grid.floorH[i] ?? 0;
  for (let k = 0; k < m.cells.length; k++) {
    if (m.cells[k] !== i) continue;
    const rest = m.rest[k] ?? 0;
    return rest - Math.min(travel, rest - (m.away[k] ?? 0));
  }
  return world.grid.floorH[i] ?? 0;
}

/**
 * Whether a returning lift's rise to `travel` would crush body b: b stands on
 * the highest floor under it after the step, and every open cell it overlaps,
 * the lift's neighbours included, must leave it `height` of headroom there.
 */
function riseCrushes(world: World, mi: number, m: Mover, b: Body, travel: number): boolean {
  const g = world.grid;
  const x0 = Math.floor(b.x - b.radius);
  const x1 = Math.floor(b.x + b.radius);
  const y0 = Math.floor(b.y - b.radius);
  const y1 = Math.floor(b.y + b.radius);
  let top = -1;
  for (let cy = y0; cy <= y1; cy++) {
    for (let cx = x0; cx <= x1; cx++) {
      if (cx < 0 || cy < 0 || cx >= g.w || cy >= g.h || !overlaps(b.x, b.y, b.radius, cx, cy)) continue;
      const i = cy * g.w + cx;
      if (isClosed(g, i)) continue;
      const f = liftFloorAfter(world, mi, m, i, travel);
      if (f > top) top = f;
    }
  }
  for (let cy = y0; cy <= y1; cy++) {
    for (let cx = x0; cx <= x1; cx++) {
      if (cx < 0 || cy < 0 || cx >= g.w || cy >= g.h || !overlaps(b.x, b.y, b.radius, cx, cy)) continue;
      const i = cy * g.w + cx;
      if (!isClosed(g, i) && (g.ceilH[i] ?? 0) - top < b.height) return true;
    }
  }
  return false;
}

/** Whether a returning lift's next step would crush a body over it (allocation-free). No door returns: an opened door stays open. */
function returnBlocked(world: World, mi: number, m: Mover, bodies: readonly Body[], nextTravel: number): boolean {
  const g = world.grid;
  for (let bi = 0; bi < bodies.length; bi++) {
    const b = bodies[bi] as Body;
    for (let k = 0; k < m.cells.length; k++) {
      if (!bodyOverlapsCell(b, g.w, m.cells[k] ?? 0)) continue;
      if (riseCrushes(world, mi, m, b, nextTravel)) return true;
      break;
    }
  }
  return false;
}

/** Sets the standing height of every body over a lift's cells to the floor now under it. */
function carryBodies(world: World, m: Mover, bodies: readonly Body[]): void {
  const g = world.grid;
  for (let bi = 0; bi < bodies.length; bi++) {
    const b = bodies[bi] as Body;
    for (let k = 0; k < m.cells.length; k++) {
      if (!bodyOverlapsCell(b, g.w, m.cells[k] ?? 0)) continue;
      b.z = floorUnder(world, b.x, b.y, b.radius);
      break;
    }
  }
}

/**
 * Advances every door and lift by one tick: a door rises to its full travel and
 * is open there for good (an open door does nothing on any later tick); a lift
 * lowers, waits and rises back. `bodies` are the circles a returning lift must
 * not crush; a moving lift also carries the bodies over it (their z follows its
 * floor).
 */
export function tickWorld(world: World, bodies: readonly Body[]): void {
  const g = world.grid;
  // Indexed loops: the per-tick path allocates no iterators.
  for (let mi = 0; mi < world.movers.length; mi++) {
    const m = world.movers[mi] as Mover;
    const speed = m.kind === 'door' ? DOOR_SPEED : LIFT_SPEED;
    switch (m.phase) {
      case MoverPhase.rest:
        break;
      case MoverPhase.active:
        m.travel = Math.min(m.span, m.travel + speed);
        applyMover(g, m);
        if (m.kind === 'lift') carryBodies(world, m, bodies);
        if (m.travel === m.span) {
          if (m.kind === 'door') m.phase = MoverPhase.open; // for good: the switch has no case for open, so it does nothing on any later tick
          else {
            m.phase = MoverPhase.wait;
            m.timer = LIFT_WAIT_TICKS;
          }
        }
        break;
      case MoverPhase.wait:
        m.timer -= 1;
        if (m.timer <= 0) m.phase = MoverPhase.returning;
        break;
      case MoverPhase.returning: {
        const next = Math.max(0, m.travel - speed);
        if (returnBlocked(world, mi, m, bodies, next)) {
          m.phase = MoverPhase.active;
          break;
        }
        m.travel = next;
        applyMover(g, m);
        if (m.kind === 'lift') carryBodies(world, m, bodies);
        if (m.travel === 0) m.phase = MoverPhase.rest;
        break;
      }
    }
  }
}

/** The standing height for a circle at (x, y): the highest open floor under it (−1 if none). */
function fitHeight(g: WorldGrid, x: number, y: number, r: number, z: number, height: number): number {
  const x0 = Math.floor(x - r);
  const x1 = Math.floor(x + r);
  const y0 = Math.floor(y - r);
  const y1 = Math.floor(y + r);
  if (x0 < 0 || y0 < 0 || x1 >= g.w || y1 >= g.h) return -1;
  let top = -1;
  for (let cy = y0; cy <= y1; cy++) {
    for (let cx = x0; cx <= x1; cx++) {
      if (!overlaps(x, y, r, cx, cy)) continue;
      const i = cy * g.w + cx;
      if (isClosed(g, i)) return -1;
      const f = g.floorH[i] ?? 0;
      if (f > top) top = f;
    }
  }
  if (top < 0 || top - z > STEP_HEIGHT) return -1;
  for (let cy = y0; cy <= y1; cy++) {
    for (let cx = x0; cx <= x1; cx++) {
      if (overlaps(x, y, r, cx, cy) && (g.ceilH[cy * g.w + cx] ?? 0) - top < height) return -1;
    }
  }
  return top;
}

/** The highest open floor under a circle (0 if it overlaps no open cell). */
export function floorUnder(world: World, x: number, y: number, r: number): number {
  FLOOR_AT[0] = x;
  FLOOR_AT[1] = y;
  FLOOR_AT[2] = r;
  return floorUnderIn(world, FLOOR_AT);
}

/** floorUnder's circle, for callers that hold it as doubles. */
const FLOOR_AT = new Float64Array(3);

/**
 * floorUnder with the circle's x, y and radius in f[0], f[1], f[2]: the form for code that runs every tick (the
 * pickup view), since a double passed to a call the JIT does not inline is boxed. It only reads f.
 */
export function floorUnderIn(world: World, f: Float64Array): number {
  const x = f[0] ?? 0;
  const y = f[1] ?? 0;
  const r = f[2] ?? 0;
  const g = world.grid;
  let top = 0;
  for (let cy = Math.floor(y - r); cy <= Math.floor(y + r); cy++) {
    for (let cx = Math.floor(x - r); cx <= Math.floor(x + r); cx++) {
      if (cx < 0 || cy < 0 || cx >= g.w || cy >= g.h || !overlaps(x, y, r, cx, cy)) continue;
      const i = cy * g.w + cx;
      if (!isClosed(g, i) && (g.floorH[i] ?? 0) > top) top = g.floorH[i] ?? 0;
    }
  }
  return top;
}

/** Tries one axis of a substep, moving to contact when the whole step is blocked. */
function moveAxis(g: WorldGrid, b: Body, sx: number, sy: number): void {
  const z = fitHeight(g, b.x + sx, b.y + sy, b.radius, b.z, b.height);
  if (z >= 0) {
    b.x += sx;
    b.y += sy;
    b.z = z;
    return;
  }
  let lo = 0;
  let hi = 1;
  let loZ = -1;
  for (let k = 0; k < CONTACT_ROUNDS; k++) {
    const mid = (lo + hi) / 2;
    const mz = fitHeight(g, b.x + sx * mid, b.y + sy * mid, b.radius, b.z, b.height);
    if (mz >= 0) {
      lo = mid;
      loZ = mz;
    } else hi = mid;
  }
  if (loZ >= 0) {
    b.x += sx * lo;
    b.y += sy * lo;
    b.z = loZ;
  }
}

/** Moves a body by (dx, dy) cells against the grid, sliding along walls. Updates x, y and z. */
export function moveBody(world: World, b: Body, dx: number, dy: number): void {
  MOVE[0] = dx;
  MOVE[1] = dy;
  moveBodyIn(world, b, MOVE);
}

/** moveBody's step, for callers that hold it as doubles. */
const MOVE = new Float64Array(2);

/**
 * moveBody with the step (dx, dy) in d[0], d[1]: the once-a-tick callers' form,
 * since a double passed to a call the JIT does not inline is boxed.
 */
export function moveBodyIn(world: World, b: Body, d: Float64Array): void {
  const dx = d[0] ?? 0;
  const dy = d[1] ?? 0;
  const g = world.grid;
  const len = Math.max(Math.abs(dx), Math.abs(dy));
  if (len === 0) return;
  const n = Math.min(MAX_SUBSTEPS, Math.max(1, Math.ceil(len / (b.radius / 2))));
  const sx = dx / n;
  const sy = dy / n;
  for (let s = 0; s < n; s++) {
    const z = fitHeight(g, b.x + sx, b.y + sy, b.radius, b.z, b.height);
    if (z >= 0) {
      b.x += sx;
      b.y += sy;
      b.z = z;
      continue;
    }
    if (sx !== 0) moveAxis(g, b, sx, 0);
    if (sy !== 0) moveAxis(g, b, 0, sy);
  }
}

/**
 * The first switch, door or lift cell along a ray from (x, y) within USE_REACH
 * (the start cell excluded), or −1 when a solid cell or nothing comes first.
 */
export function useTarget(world: World, x: number, y: number, dirX: number, dirY: number): number {
  const g = world.grid;
  const len = Math.sqrt(dirX * dirX + dirY * dirY);
  if (len === 0) return -1;
  const ux = dirX / len;
  const uy = dirY / len;
  const start = Math.floor(y) * g.w + Math.floor(x);
  const samples = Math.round(USE_REACH * USE_SAMPLES_PER_CELL);
  for (let k = 1; k <= samples; k++) {
    const d = k / USE_SAMPLES_PER_CELL;
    const cx = Math.floor(x + ux * d);
    const cy = Math.floor(y + uy * d);
    if (cx < 0 || cy < 0 || cx >= g.w || cy >= g.h) return -1;
    const i = cy * g.w + cx;
    if (i === start) continue;
    if (((g.tags[i] ?? 0) & (Tag.switch | Tag.door | Tag.lift)) !== 0) return i;
    if (isClosed(g, i)) return -1;
  }
  return -1;
}
