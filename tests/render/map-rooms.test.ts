// The map's rooms (render/map-rooms.ts), for the map in the view's lower-right
// corner (at the user's request, before Stage 2). The levels mark no rooms, so
// they are worked out from the walls of the pristine level grid.
//
// roomKinds gives every cell one kind: solid, a room's, a corridor's or a
// doorway's (a door, or a gap: a short opening through a wall between two
// rooms). Pinned here:
// - synthetic levels, each with its expected picture: a 2-wide L-shaped and a
//   T-shaped corridor, a niche in a corridor's wall, side rooms whose openings
//   are 2 and 3 cells apart on a corridor (each one corridor); a niche and an
//   alcove in a room's wall (the room's); closets behind doors; a 2-wide
//   passage 3 long (a gap) and 4 long (a corridor); a 3-wide opening (one
//   room); a 1-cell window in a 1-thick wall (a gap) and a 1-wide channel 4
//   long (a corridor); an airlock between two doors (a corridor); a pillar one
//   cell from a room's wall (in a short room the strip behind it is a
//   corridor, in a taller room the room stays one) and a colonnade (its aisle
//   a corridor); a chain of rooms; rooms with no link; a level of 2-wide
//   passages only (every region a corridor);
// - every committed level (levels/*.txt): its picture
//   (tests/golden/map/rooms-<level>.txt, written by `npm run golden:accept`),
//   its rooms, corridors, doorways and links, and the same kinds from the live
//   grid at load, where every door is shut;
// - the properties: two derivations are equal and leave the grid as it was; a
//   transposed or mirrored level gets the transposed or mirrored kinds, on the
//   committed levels and on 3,000 random carved plans with doors;
// - the limits: the smallest level (3×3) and the largest (256×256), and grids
//   no level text can make (1×1, a gap and a ring of doors at the grid's
//   edge, open cells at a row's two ends), read through arrays that throw on
//   any index outside the grid.
//
// roomDepths, from a start cell, puts the start's room (in a doorway, the
// doorway and every room it joins) at depth 0, every room one or two doorways
// or mouths away at depth 1 or 2, the whole of every doorway out of a depth-2
// room at depth 3, and every other cell at 255. Pinned here:
// - from cells of the synthetic levels, the rooms at each depth and the
//   doorway cells at 3;
// - on typesetter-test, the rooms at each depth and the cells shown from the
//   start, the corridor, the keys room, the mech room, the crowd room, the
//   arena, the stairs, closet K, the window and the E-F door; from closet K
//   both cells of the E-F door at 3; and the other levels' rooms;
// - an oracle of the search's meaning on regions (rooms by flood, links
//   through doorway sets and across mouths, a breadth-first search to 2, the
//   doorway union, the doorways out at 3), equal to the search from every open
//   cell of every committed level and of the 3,000 random plans, where each
//   move of the plan also moves the depths;
// - a pure function of the start cell (whatever the buffers held), reading
//   nothing outside the grid, at the same limits as roomKinds;
// - 10,000 calls allocate nothing, in a process of their own
//   (tests/render/map-rooms-calls.ts), against a control that does.
//
// The pictures: '#' solid, '+' a gap, '=' '!' '?' '&' a door (plain, key 1-3),
// and one letter per room or corridor, in scan order: capitals for rooms,
// lower case for corridors.

import { execFileSync } from 'node:child_process';
import { readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { LEVEL_MAX_CHARS, LEVEL_MAX_DIM, LEVEL_MIN_DIM, parseLevel, type Level } from '../../src/core/level/format.ts';
import { nextBelow, nextU32, stream, type Sfc32 } from '../../src/core/math/rng.ts';
import { Tag, type WorldGrid } from '../../src/core/render/contracts.ts';
import { CORE, roomDepths, roomKinds, RoomKind, SHORT, UNREACHED } from '../../src/core/render/map-rooms.ts';
import { createWorld } from '../../src/core/sim/world.ts';
import { readLevel } from '../../tools/lib/files.ts';

// ---------------------------------------------------------------------------
// Levels and grids

function parsed(text: string): Level {
  const r = parseLevel(text);
  if (!r.ok) throw new Error(`level ${r.line}:${r.col}: ${r.reason}`);
  return r.level;
}

const LEVELS_DIR = fileURLToPath(new URL('../../levels/', import.meta.url));
const LEVEL_IDS = readdirSync(LEVELS_DIR)
  .filter((f) => f.endsWith('.txt'))
  .map((f) => f.slice(0, -'.txt'.length))
  .sort();
const committed = (id: string): Level => parsed(readLevel(id));

const DOORS = '=!?&';
const DOOR_TAGS: Readonly<Record<string, number>> = { '=': Tag.door, '!': Tag.door | Tag.key1, '?': Tag.door | Tag.key2, '&': Tag.door | Tag.key3 };

/** A level through the parser: '#' solid, '=' '!' '?' '&' a door, anything else open floor; the player on the first open cell that is no door. */
function planLevel(plan: readonly string[]): Level {
  const rows = plan.map((r) => r.replace(/[^#]/g, '.'));
  const tags = plan.map((r) => [...r].map((c) => (DOORS.includes(c) ? c : '.')).join(''));
  const heights = (open: string): string[] => rows.map((r) => r.replace(/\./g, open).replace(/#/g, '0'));
  const y = plan.findIndex((r) => /[^#=!?&]/.test(r));
  const x = (plan[y] ?? '').search(/[^#=!?&]/);
  const text = ['#level format=v1 id=plan', '[plan]', ...rows, '[floor]', ...heights('0'), '[ceil]', ...heights('8'), '[tags]', ...tags, '[things]', `player ${x}.5 ${y}.5`, ''].join('\n');
  return parsed(text);
}

/** A WorldGrid straight from a plan, as planLevel reads it, with no parser: so its edge may be open. */
function gridOf(plan: readonly string[]): WorldGrid {
  const h = plan.length;
  const w = (plan[0] ?? '').length;
  const n = w * h;
  const g: WorldGrid = {
    w,
    h,
    floorH: new Int16Array(n),
    ceilH: new Int16Array(n),
    wallMat: new Uint8Array(n),
    floorMat: new Uint8Array(n),
    ceilMat: new Uint8Array(n),
    staticLight: new Uint8Array(n),
    tags: new Uint8Array(n),
  };
  for (let y = 0; y < h; y++) {
    const row = plan[y] ?? '';
    if (row.length !== w) throw new Error(`plan row ${y} has ${row.length} cells, not ${w}`);
    for (let x = 0; x < w; x++) {
      const c = row[x] ?? '#';
      if (c === '#') continue;
      const i = y * w + x;
      g.floorH[i] = 4;
      g.ceilH[i] = 36;
      g.tags[i] = DOOR_TAGS[c] ?? 0;
    }
  }
  return g;
}

/** g with every layer moved cell by cell: the result's cell (x, y), w2 × h2, is g's cell at(x, y). */
function remapGrid(g: WorldGrid, w2: number, h2: number, at: (x: number, y: number) => number): WorldGrid {
  const move = <T extends Int16Array | Uint8Array>(a: T, make: (n: number) => T): T => {
    const o = make(w2 * h2);
    for (let y = 0; y < h2; y++) for (let x = 0; x < w2; x++) o[y * w2 + x] = a[at(x, y)] ?? 0;
    return o;
  };
  const u8 = (n: number): Uint8Array => new Uint8Array(n);
  const i16 = (n: number): Int16Array => new Int16Array(n);
  return {
    w: w2,
    h: h2,
    floorH: move(g.floorH, i16),
    ceilH: move(g.ceilH, i16),
    wallMat: move(g.wallMat, u8),
    floorMat: move(g.floorMat, u8),
    ceilMat: move(g.ceilMat, u8),
    staticLight: move(g.staticLight, u8),
    tags: move(g.tags, u8),
  };
}

/** The same moves on a per-cell array of a w × h grid. */
function remapCells(a: Uint8Array, w2: number, h2: number, at: (x: number, y: number) => number): Uint8Array {
  const o = new Uint8Array(w2 * h2);
  for (let y = 0; y < h2; y++) for (let x = 0; x < w2; x++) o[y * w2 + x] = a[at(x, y)] ?? 0;
  return o;
}

/** The three moves: x and y swapped, x mirrored, y mirrored. Together they make every rotation and reflection. */
const MOVES = [
  { name: 'transposed', size: (w: number, h: number) => [h, w] as const, at: (w: number, _h: number) => (x: number, y: number) => x * w + y },
  { name: 'mirrored in x', size: (w: number, h: number) => [w, h] as const, at: (w: number, _h: number) => (x: number, y: number) => y * w + (w - 1 - x) },
  { name: 'mirrored in y', size: (w: number, h: number) => [w, h] as const, at: (w: number, h: number) => (x: number, y: number) => (h - 1 - y) * w + x },
] as const;

/** For each move, the cells where the moved grid's kinds differ from the moved kinds. */
function asymmetry(g: WorldGrid): string[] {
  const k = roomKinds(g);
  const out: string[] = [];
  for (const m of MOVES) {
    const [w2, h2] = m.size(g.w, g.h);
    const at = m.at(g.w, g.h);
    const expected = remapCells(k, w2, h2, at);
    const got = roomKinds(remapGrid(g, w2, h2, at));
    let diff = 0;
    for (let i = 0; i < expected.length; i++) if (got[i] !== expected[i]) diff++;
    if (diff > 0) out.push(`${m.name}: ${diff} cells`);
  }
  return out;
}

/**
 * The cells whose kind breaks the rule's frame: a door cell is a doorway, open
 * or shut; any other shut cell is solid; any other open cell is a room's, a
 * corridor's or a doorway's.
 */
function kindRuleBreaks(g: WorldGrid, k: Uint8Array): string[] {
  const out: string[] = [];
  for (let i = 0; i < g.w * g.h; i++) {
    const v = k[i] ?? -1;
    const door = ((g.tags[i] ?? 0) & Tag.door) !== 0;
    const open = (g.ceilH[i] ?? 0) > (g.floorH[i] ?? 0);
    const ok = door ? v === RoomKind.doorway : open ? v === RoomKind.room || v === RoomKind.corridor || v === RoomKind.doorway : v === RoomKind.solid;
    if (!ok && out.length < 20) out.push(`(${i % g.w}, ${Math.floor(i / g.w)}) kind ${v}`);
  }
  if (k.length !== g.w * g.h) out.push(`${k.length} kinds for ${g.w * g.h} cells`);
  return out;
}

const equalBytes = (a: ArrayLike<number>, b: ArrayLike<number>): boolean => a.length === b.length && Array.prototype.every.call(a, (v: number, i: number) => v === b[i]);

// ---------------------------------------------------------------------------
// Regions and the picture

/** A cell's 4-neighbours inside a w-wide grid of n cells. */
function neighbours(i: number, w: number, n: number): number[] {
  const x = i % w;
  const out: number[] = [];
  if (x > 0) out.push(i - 1);
  if (x < w - 1) out.push(i + 1);
  if (i >= w) out.push(i - w);
  if (i + w < n) out.push(i + w);
  return out;
}

interface Regions {
  /** The region of each cell, −1 on solid cells. */
  of: Int32Array;
  /** Each region's kind. */
  kind: number[];
}

/** Regions: the maximal 4-connected sets of cells of one non-solid kind. */
function regionsOf(kinds: Uint8Array, w: number): Regions {
  const n = kinds.length;
  const of = new Int32Array(n).fill(-1);
  const kind: number[] = [];
  for (let s = 0; s < n; s++) {
    const k = kinds[s] ?? 0;
    if (k === RoomKind.solid || of[s] !== -1) continue;
    const r = kind.length;
    kind.push(k);
    of[s] = r;
    const stack = [s];
    for (let i = stack.pop(); i !== undefined; i = stack.pop()) {
      for (const j of neighbours(i, w, n)) {
        if (of[j] === -1 && kinds[j] === k) {
          of[j] = r;
          stack.push(j);
        }
      }
    }
  }
  return { of, kind };
}

const LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
const doorMark = (tag: number): string => ((tag & Tag.key1) !== 0 ? '!' : (tag & Tag.key2) !== 0 ? '?' : (tag & Tag.key3) !== 0 ? '&' : '=');

interface Labels {
  rows: string[];
  regions: Regions;
  /** Each room's and corridor's letter, by region. */
  letter: Map<number, string>;
}

/** The kinds as a picture (see the header). */
function labels(kinds: Uint8Array, g: WorldGrid): Labels {
  const regions = regionsOf(kinds, g.w);
  const letter = new Map<number, string>();
  const rows: string[] = [];
  for (let y = 0; y < g.h; y++) {
    let row = '';
    for (let x = 0; x < g.w; x++) {
      const i = y * g.w + x;
      const k = kinds[i] ?? 0;
      const tag = g.tags[i] ?? 0;
      if (k === RoomKind.solid) row += '#';
      else if (k === RoomKind.doorway) row += (tag & Tag.door) !== 0 ? doorMark(tag) : '+';
      else if (k === RoomKind.room || k === RoomKind.corridor) {
        const r = regions.of[i] ?? -1;
        let l = letter.get(r);
        if (l === undefined) {
          const c = LETTERS[letter.size % LETTERS.length] ?? '?';
          l = k === RoomKind.room ? c : c.toLowerCase();
          letter.set(r, l);
        }
        row += l;
      } else row += `<${k}>`;
    }
    rows.push(row);
  }
  return { rows, regions, letter };
}

const picture = (kinds: Uint8Array, g: WorldGrid): string[] => labels(kinds, g).rows;

/**
 * The links between rooms (corridors included), by letter: through each
 * doorway set, every two rooms it touches; and across each mouth, a room's
 * region beside a corridor's.
 */
function linksOf(kinds: Uint8Array, g: WorldGrid): string[] {
  const { regions, letter } = labels(kinds, g);
  const n = kinds.length;
  const touches = new Map<number, Set<number>>();
  const links = new Set<string>();
  const link = (a: number, b: number): void => {
    const [p, q] = [letter.get(a) ?? '?', letter.get(b) ?? '?'].sort();
    links.add(`${p}-${q}`);
  };
  for (let i = 0; i < n; i++) {
    const a = regions.of[i] ?? -1;
    if (a < 0) continue;
    for (const j of neighbours(i, g.w, n)) {
      const b = regions.of[j] ?? -1;
      if (b < 0 || b === a) continue;
      const da = regions.kind[a] === RoomKind.doorway;
      const db = regions.kind[b] === RoomKind.doorway;
      if (da && !db) touches.set(a, (touches.get(a) ?? new Set()).add(b));
      else if (!da && !db) link(a, b);
    }
  }
  for (const rooms of touches.values()) {
    const rs = [...rooms];
    for (let p = 0; p < rs.length; p++) for (let q = p + 1; q < rs.length; q++) link(rs[p] ?? 0, rs[q] ?? 0);
  }
  return [...links].sort();
}

interface Census {
  /** Cells of each kind: solid, room, corridor, doorway. */
  cells: [number, number, number, number];
  rooms: number;
  corridors: number;
  doorways: number;
}

function census(kinds: Uint8Array, w: number): Census {
  const cells: [number, number, number, number] = [0, 0, 0, 0];
  for (const k of kinds) cells[k as 0 | 1 | 2 | 3] += 1;
  const { kind } = regionsOf(kinds, w);
  const count = (k: number): number => kind.filter((v) => v === k).length;
  return { cells, rooms: count(RoomKind.room), corridors: count(RoomKind.corridor), doorways: count(RoomKind.doorway) };
}

// ---------------------------------------------------------------------------
// Depths, and the oracle

/** roomDepths into fresh buffers. */
function depthsFrom(kinds: Uint8Array, w: number, start: number): Uint8Array {
  const d = new Uint8Array(kinds.length);
  roomDepths(kinds, w, start, d, new Int32Array(kinds.length));
  return d;
}

interface Seen {
  /** The rooms and corridors at depth 0, 1 and 2, by letter (sorted, space-separated). */
  rooms: [string, string, string];
  /** The cells at depth 2 or less. */
  shown: number;
  /** The doorway cells at depth 3. */
  out: number;
  /** Rooms or corridors whose cells are not all at one depth. */
  split: string[];
}

/** What the search shows from cell (x, y). */
function seenFrom(kinds: Uint8Array, g: WorldGrid, x: number, y: number): Seen {
  const d = depthsFrom(kinds, g.w, y * g.w + x);
  const { regions, letter } = labels(kinds, g);
  const depthOf = new Map<number, number>();
  const split = new Set<string>();
  let shown = 0;
  let out = 0;
  for (let i = 0; i < kinds.length; i++) {
    const v = d[i] ?? UNREACHED;
    if (v <= 2) shown++;
    if (v === 3) out++;
    const r = regions.of[i] ?? -1;
    const l = letter.get(r);
    if (l === undefined) continue;
    const seen = depthOf.get(r);
    if (seen === undefined) depthOf.set(r, v);
    else if (seen !== v) split.add(l);
  }
  const at: [string[], string[], string[]] = [[], [], []];
  for (const [r, v] of depthOf) if (v <= 2) at[v as 0 | 1 | 2].push(letter.get(r) ?? '?');
  return { rooms: [at[0].sort().join(' '), at[1].sort().join(' '), at[2].sort().join(' ')], shown, out, split: [...split] };
}

interface RoomGraph {
  regions: Regions;
  /** Each region's neighbouring regions. */
  adj: number[][];
}

function roomGraph(kinds: Uint8Array, w: number): RoomGraph {
  const regions = regionsOf(kinds, w);
  const n = kinds.length;
  const adj = regions.kind.map(() => new Set<number>());
  for (let i = 0; i < n; i++) {
    const a = regions.of[i] ?? -1;
    if (a < 0) continue;
    for (const j of neighbours(i, w, n)) {
      const b = regions.of[j] ?? -1;
      if (b >= 0 && b !== a) adj[a]?.add(b);
    }
  }
  return { regions, adj: adj.map((s) => [...s]) };
}

/**
 * The search's meaning, on regions: rooms and corridors are linked through a
 * doorway set both touch, or across a mouth (a room's region beside a
 * corridor's). Depth 0 is the start's room, or, from a doorway, the doorway
 * and every room it touches; then a breadth-first search over the links to
 * depth 2. A doorway takes one more than the shallowest room it touches, so a
 * doorway out of a depth-2 room is at 3; everything else 255.
 */
function oracleDepths(gr: RoomGraph, start: number): Uint8Array {
  const { of, kind } = gr.regions;
  const n = of.length;
  const out = new Uint8Array(n).fill(255);
  const s = start >= 0 && start < n ? (of[start] ?? -1) : -1;
  if (s < 0) return out;
  const door = (r: number): boolean => kind[r] === RoomKind.doorway;
  const rooms = (r: number): number[] => (gr.adj[r] ?? []).filter((x) => !door(x));
  const d = kind.map(() => 255);
  let front = door(s) ? rooms(s) : [s];
  for (const r of front) d[r] = 0;
  for (let depth = 1; depth <= 2; depth++) {
    const next: number[] = [];
    for (const r of front) {
      for (const x of gr.adj[r] ?? []) {
        for (const y of door(x) ? rooms(x) : [x]) {
          if (d[y] === 255) {
            d[y] = depth;
            next.push(y);
          }
        }
      }
    }
    front = next;
  }
  for (let r = 0; r < kind.length; r++) {
    if (!door(r)) continue;
    const shallowest = Math.min(255, ...rooms(r).map((y) => d[y] ?? 255));
    if (shallowest <= 2) d[r] = shallowest + 1;
  }
  if (door(s)) d[s] = 0;
  for (let i = 0; i < n; i++) {
    const r = of[i] ?? -1;
    if (r >= 0) out[i] = d[r] ?? 255;
  }
  return out;
}

/** The start cells (of `starts`) from which the search differs from the oracle, at most 10. */
function oracleBreaks(kinds: Uint8Array, w: number, starts: Iterable<number>): string[] {
  const gr = roomGraph(kinds, w);
  const d = new Uint8Array(kinds.length);
  const q = new Int32Array(kinds.length);
  const bad: string[] = [];
  for (const s of starts) {
    roomDepths(kinds, w, s, d, q);
    const o = oracleDepths(gr, s);
    let diff = 0;
    for (let i = 0; i < o.length; i++) if (d[i] !== o[i]) diff++;
    if (diff > 0 && bad.length < 10) bad.push(`from (${s % w}, ${Math.floor(s / w)}): ${diff} cells`);
  }
  return bad;
}

/** The open cells of a kinds array. */
const openCells = (kinds: Uint8Array): number[] => Array.from(kinds.keys()).filter((i) => kinds[i] !== RoomKind.solid);

/** The golden text: a header, the census and the picture. */
function goldenText(id: string, kinds: Uint8Array, g: WorldGrid): string {
  const c = census(kinds, g.w);
  return [
    `map-rooms-format=1 level=${id} size=${g.w}x${g.h} core=${CORE} short=${SHORT}`,
    `rooms=${c.rooms} corridors=${c.corridors} doorways=${c.doorways} cells: solid=${c.cells[0]} room=${c.cells[1]} corridor=${c.cells[2]} doorway=${c.cells[3]} links=${linksOf(kinds, g).length}`,
    ...picture(kinds, g),
    '',
  ].join('\n');
}

/**
 * A typed array that throws on any read or write of an element outside
 * [0, length): a function given such arrays reads nothing outside the grid.
 */
function strict<T extends Int16Array | Uint8Array | Int32Array>(a: T): T {
  const index = (p: string | symbol): number | null => {
    if (typeof p !== 'string' || p === '' || String(Number(p)) !== p) return null;
    return Number(p);
  };
  const check = (t: T, i: number, what: string): void => {
    if (!Number.isInteger(i) || i < 0 || i >= t.length) throw new RangeError(`${what} at ${i} outside [0, ${t.length})`);
  };
  return new Proxy(a, {
    get(t, p) {
      const i = index(p);
      if (i !== null) {
        check(t, i, 'read');
        return t[i];
      }
      const v: unknown = Reflect.get(t, p, t);
      return typeof v === 'function' ? (v as (...args: unknown[]) => unknown).bind(t) : v;
    },
    set(t, p, v) {
      const i = index(p);
      if (i !== null) {
        check(t, i, 'write');
        t[i] = v as number;
        return true;
      }
      return Reflect.set(t, p, v, t);
    },
  });
}

/** g with every layer behind strict(). */
const strictGrid = (g: WorldGrid): WorldGrid => ({
  w: g.w,
  h: g.h,
  floorH: strict(g.floorH),
  ceilH: strict(g.ceilH),
  wallMat: strict(g.wallMat),
  floorMat: strict(g.floorMat),
  ceilMat: strict(g.ceilMat),
  staticLight: strict(g.staticLight),
  tags: strict(g.tags),
});

// ---------------------------------------------------------------------------
// Random carved plans

/**
 * A random plan: 2 to 7 rectangles of floor carved into rock, about one cell
 * in 25 of them a door (plain or keyed), and up to 3 cells turned back to rock
 * (pillars). One plan in four is carved up to the grid's edge.
 */
function randomPlan(r: Sfc32): string[] {
  const w = 6 + nextBelow(r, 15);
  const h = 6 + nextBelow(r, 15);
  const edge = nextBelow(r, 4) === 0 ? 0 : 1;
  const cells = Array.from({ length: h }, () => Array.from({ length: w }, () => '#'));
  const rects = 2 + nextBelow(r, 6);
  for (let k = 0; k < rects; k++) {
    const rw = 1 + nextBelow(r, 6);
    const rh = 1 + nextBelow(r, 6);
    if (rw > w - 2 * edge || rh > h - 2 * edge) continue;
    const x0 = edge + nextBelow(r, w - 2 * edge - rw + 1);
    const y0 = edge + nextBelow(r, h - 2 * edge - rh + 1);
    for (let y = y0; y < y0 + rh; y++) {
      const row = cells[y];
      if (row === undefined) continue;
      for (let x = x0; x < x0 + rw; x++) row[x] = nextBelow(r, 25) === 0 ? (DOORS[nextBelow(r, DOORS.length)] ?? '=') : '.';
    }
  }
  const pillars = nextBelow(r, 4);
  for (let k = 0; k < pillars; k++) {
    const row = cells[nextBelow(r, h)];
    if (row !== undefined) row[nextBelow(r, w)] = '#';
  }
  return cells.map((row) => row.join(''));
}

const PLANS = 3000;

// ---------------------------------------------------------------------------
// The synthetic levels

interface Start {
  /** The start cell. */
  at: readonly [number, number];
  /** The rooms and corridors at depth 0, 1 and 2, by letter (sorted, space-separated). */
  rooms: readonly [string, string, string];
  /** The doorway cells at depth 3, the doorways out of the depth-2 rooms (0 when left out). */
  out?: number;
}

interface Shape {
  name: string;
  plan: readonly string[];
  /** The expected picture. */
  kinds: readonly string[];
  /** The expected depths from a few cells. */
  from: readonly Start[];
}

const SHAPES: readonly Shape[] = [
  {
    name: 'a 2-wide L-shaped corridor between two rooms is one corridor',
    plan: [
      '################',
      '#....###########',
      '#....###########',
      '#....###########',
      '#.........######',
      '#.........######',
      '########..######',
      '########..######',
      '########..######',
      '######......####',
      '######......####',
      '######......####',
      '################',
    ],
    kinds: [
      '################',
      '#AAAA###########',
      '#AAAA###########',
      '#AAAA###########',
      '#AAAAbbbbb######',
      '#AAAAbbbbb######',
      '########bb######',
      '########bb######',
      '########bb######',
      '######CCCCCC####',
      '######CCCCCC####',
      '######CCCCCC####',
      '################',
    ],
    from: [{ at: [2, 2], rooms: ['A', 'b', 'C'] }, { at: [8, 10], rooms: ['C', 'b', 'A'] }, { at: [8, 5], rooms: ['b', 'A C', ''] }],
  },
  {
    name: 'a T-junction of 2-wide corridors between three rooms is one corridor',
    plan: [
      '#########################',
      '#....###############....#',
      '#....###############....#',
      '#....###############....#',
      '##..#################..##',
      '##..#################..##',
      '##.....................##',
      '##.....................##',
      '###########..############',
      '###########..############',
      '###########..############',
      '#########......##########',
      '#########......##########',
      '#########......##########',
      '#########################',
    ],
    kinds: [
      '#########################',
      '#AAAA###############BBBB#',
      '#AAAA###############BBBB#',
      '#AAAA###############BBBB#',
      '##cc#################cc##',
      '##cc#################cc##',
      '##ccccccccccccccccccccc##',
      '##ccccccccccccccccccccc##',
      '###########cc############',
      '###########cc############',
      '###########cc############',
      '#########DDDDDD##########',
      '#########DDDDDD##########',
      '#########DDDDDD##########',
      '#########################',
    ],
    from: [{ at: [2, 2], rooms: ['A', 'c', 'B D'] }, { at: [21, 2], rooms: ['B', 'c', 'A D'] }, { at: [11, 12], rooms: ['D', 'c', 'A B'] }, { at: [11, 7], rooms: ['c', 'A B D', ''] }],
  },
  {
    name: "a 1-cell niche in a corridor's wall is the corridor's",
    plan: [
      '###################',
      '#....#########....#',
      '#....#########....#',
      '#.................#',
      '#.................#',
      '########.#####....#',
      '##############....#',
      '###################',
    ],
    kinds: [
      '###################',
      '#AAAA#########BBBB#',
      '#AAAA#########BBBB#',
      '#AAAAcccccccccBBBB#',
      '#AAAAcccccccccBBBB#',
      '########c#####BBBB#',
      '##############BBBB#',
      '###################',
    ],
    from: [{ at: [2, 2], rooms: ['A', 'c', 'B'] }, { at: [8, 5], rooms: ['c', 'A B', ''] }],
  },
  {
    name: "two side rooms' 2-wide openings 2 cells apart on a corridor are the corridor's",
    plan: [
      '#########################',
      '#....#....###############',
      '#....#....###############',
      '#....#....###############',
      '##..##..#################',
      '##..##..#################',
      '#......................##',
      '#......................##',
      '#########################',
    ],
    kinds: [
      '#########################',
      '#AAAA#BBBB###############',
      '#AAAA#BBBB###############',
      '#AAAA#BBBB###############',
      '##cc##cc#################',
      '##cc##cc#################',
      '#cccccccccccccccccccccc##',
      '#cccccccccccccccccccccc##',
      '#########################',
    ],
    from: [{ at: [2, 2], rooms: ['A', 'c', 'B'] }, { at: [7, 2], rooms: ['B', 'c', 'A'] }, { at: [20, 6], rooms: ['c', 'A B', ''] }],
  },
  {
    name: "two side rooms' 2-wide openings 3 cells apart on a corridor are the corridor's",
    plan: [
      '#########################',
      '#....##....##############',
      '#....##....##############',
      '#....##....##############',
      '##..###..################',
      '##..###..################',
      '#......................##',
      '#......................##',
      '#########################',
    ],
    kinds: [
      '#########################',
      '#AAAA##BBBB##############',
      '#AAAA##BBBB##############',
      '#AAAA##BBBB##############',
      '##cc###cc################',
      '##cc###cc################',
      '#cccccccccccccccccccccc##',
      '#cccccccccccccccccccccc##',
      '#########################',
    ],
    from: [{ at: [2, 2], rooms: ['A', 'c', 'B'] }, { at: [8, 2], rooms: ['B', 'c', 'A'] }],
  },
  {
    name: "a 1-cell niche and a 2-wide, 2-deep alcove in a room's wall are the room's (nooks)",
    plan: ['#############', '#.........###', '#..........##', '#.........###', '#.........###', '####..#######', '####..#######', '#############'],
    kinds: ['#############', '#AAAAAAAAA###', '#AAAAAAAAAA##', '#AAAAAAAAA###', '#AAAAAAAAA###', '####AA#######', '####AA#######', '#############'],
    from: [{ at: [4, 2], rooms: ['A', '', ''] }, { at: [4, 6], rooms: ['A', '', ''] }],
  },
  {
    name: 'a 2×2 closet behind a door and a 3×3 closet behind a key door are each their own: a corridor and a room',
    plan: ['############', '#..........#', '#..........#', '#..........#', '##=######!##', '#..####...##', '#..####...##', '#######...##', '############'],
    kinds: ['############', '#AAAAAAAAAA#', '#AAAAAAAAAA#', '#AAAAAAAAAA#', '##=######!##', '#bb####CCC##', '#bb####CCC##', '#######CCC##', '############'],
    from: [{ at: [4, 2], rooms: ['A', 'C b', ''] }, { at: [8, 6], rooms: ['C', 'A', 'b'] }],
  },
  {
    name: 'a 2-wide passage 3 long between two rooms is a gap (SHORT 3)',
    plan: ['###########', '#...###...#', '#.........#', '#.........#', '#...###...#', '###########'],
    kinds: ['###########', '#AAA###BBB#', '#AAA+++BBB#', '#AAA+++BBB#', '#AAA###BBB#', '###########'],
    from: [{ at: [2, 2], rooms: ['A', 'B', ''] }],
  },
  {
    name: 'a 2-wide passage 4 long between two rooms is a corridor (SHORT 3)',
    plan: ['############', '#...####...#', '#..........#', '#..........#', '#...####...#', '############'],
    kinds: ['############', '#AAA####BBB#', '#AAAccccBBB#', '#AAAccccBBB#', '#AAA####BBB#', '############'],
    from: [{ at: [2, 2], rooms: ['A', 'c', 'B'] }],
  },
  {
    name: 'a 3-wide opening makes the two rooms one',
    plan: ['#############', '#....#......#', '#...........#', '#...........#', '#...........#', '#....#......#', '#############'],
    kinds: ['#############', '#AAAA#AAAAAA#', '#AAAAAAAAAAA#', '#AAAAAAAAAAA#', '#AAAAAAAAAAA#', '#AAAA#AAAAAA#', '#############'],
    from: [{ at: [2, 2], rooms: ['A', '', ''] }],
  },
  {
    name: 'a 1-cell window in a 1-thick wall between two rooms is a gap',
    plan: ['###########', '#....#....#', '#....#....#', '#.........#', '#....#....#', '#....#....#', '###########'],
    kinds: ['###########', '#AAAA#BBBB#', '#AAAA#BBBB#', '#AAAA+BBBB#', '#AAAA#BBBB#', '#AAAA#BBBB#', '###########'],
    from: [{ at: [2, 2], rooms: ['A', 'B', ''] }, { at: [5, 3], rooms: ['A B', '', ''] }, { at: [8, 4], rooms: ['B', 'A', ''] }],
  },
  {
    name: 'a 1-wide channel 4 long between two 1-thick walls, open into each room, is a corridor',
    plan: ['#############', '#....#.#....#', '#....#......#', '#...........#', '#....#.#....#', '#############'],
    kinds: ['#############', '#AAAA#b#CCCC#', '#AAAA#bbCCCC#', '#AAAAbbbCCCC#', '#AAAA#b#CCCC#', '#############'],
    from: [{ at: [2, 2], rooms: ['A', 'b', 'C'] }],
  },
  {
    name: 'a short passage between two doors (an airlock) is a corridor',
    plan: ['############', '#...=..=...#', '#...#..#...#', '#...####...#', '############'],
    kinds: ['############', '#AAA=bb=CCC#', '#AAA#bb#CCC#', '#AAA####CCC#', '############'],
    from: [{ at: [2, 2], rooms: ['A', 'b', 'C'] }],
  },
  {
    name: "a pillar one cell from a 7×4 room's wall: the strip behind it is a corridor",
    plan: ['#########', '#.......#', '#.#.....#', '#.......#', '#.......#', '#########'],
    kinds: ['#########', '#aaBBBBB#', '#a#BBBBB#', '#aaBBBBB#', '#aaBBBBB#', '#########'],
    from: [{ at: [4, 3], rooms: ['B', 'a', ''] }, { at: [1, 2], rooms: ['a', 'B', ''] }],
  },
  {
    name: "a pillar one cell from a 7×8 room's wall: the room stays one (the cell beside it is a nook)",
    plan: ['#########', '#.......#', '#.......#', '#.......#', '#.#.....#', '#.......#', '#.......#', '#.......#', '#.......#', '#########'],
    kinds: ['#########', '#AAAAAAA#', '#AAAAAAA#', '#AAAAAAA#', '#A#AAAAA#', '#AAAAAAA#', '#AAAAAAA#', '#AAAAAAA#', '#AAAAAAA#', '#########'],
    from: [{ at: [4, 4], rooms: ['A', '', ''] }],
  },
  {
    name: "a colonnade one cell from a hall's wall: its aisle is a corridor",
    plan: ['##############', '#............#', '#.#..#..#..#.#', '#............#', '#............#', '#............#', '#............#', '##############'],
    kinds: ['##############', '#aaaaaaaaaaaa#', '#a#aa#aa#aa#a#', '#BBBBBBBBBBBB#', '#BBBBBBBBBBBB#', '#BBBBBBBBBBBB#', '#BBBBBBBBBBBB#', '##############'],
    from: [{ at: [6, 5], rooms: ['B', 'a', ''] }, { at: [3, 1], rooms: ['a', 'B', ''] }],
  },
  {
    name: 'a chain of rooms through 1-cell gaps, and a gap through a 2-thick wall',
    plan: ['##################', '#...#...#...##...#', '#.......#........#', '#...#.......##...#', '#...#...#...##...#', '##################'],
    kinds: ['##################', '#AAA#BBB#CCC##DDD#', '#AAA+BBB#CCC++DDD#', '#AAA#BBB+CCC##DDD#', '#AAA#BBB#CCC##DDD#', '##################'],
    from: [{ at: [2, 2], rooms: ['A', 'B', 'C'], out: 2 }, { at: [15, 2], rooms: ['D', 'C', 'B'], out: 1 }],
  },
  {
    name: 'two rooms with no opening between them',
    plan: ['###########', '#...#.....#', '#...#.....#', '#...#.....#', '###########'],
    kinds: ['###########', '#AAA#BBBBB#', '#AAA#BBBBB#', '#AAA#BBBBB#', '###########'],
    from: [{ at: [2, 2], rooms: ['A', '', ''] }, { at: [7, 2], rooms: ['B', '', ''] }],
  },
  {
    name: 'a level of 2-wide passages only: every region a corridor',
    plan: [
      '########################',
      '#..............#########',
      '#..............###..####',
      '#..####..####..###..####',
      '#..####..####..###..####',
      '#..............###....##',
      '#..............###....##',
      '########################',
    ],
    kinds: [
      '########################',
      '#aaaaaaaaaaaaaa#########',
      '#aaaaaaaaaaaaaa###bb####',
      '#aa####aa####aa###bb####',
      '#aa####aa####aa###bb####',
      '#aaaaaaaaaaaaaa###bbbb##',
      '#aaaaaaaaaaaaaa###bbbb##',
      '########################',
    ],
    from: [{ at: [1, 1], rooms: ['a', '', ''] }, { at: [18, 2], rooms: ['b', '', ''] }],
  },
];

// ---------------------------------------------------------------------------
// The committed levels

interface Facts extends Census {
  links: readonly string[];
}

const FACTS: Readonly<Record<string, Facts>> = {
  // A-D the lit, dim and dark rooms and the lamp alcove; e the corridor (with
  // its four openings); F the mech room; G the stairs; H the keys room; I the
  // crowd room; j the 2×4 passage; K, L, M the closets; N the arena; O, P, Q
  // the bakeoff's rooms, with no link.
  'typesetter-test': {
    cells: [2617, 1991, 176, 16],
    rooms: 15,
    corridors: 2,
    doorways: 8,
    links: ['A-B', 'B-C', 'C-D', 'A-e', 'G-e', 'H-e', 'I-e', 'F-e', 'G-H', 'H-K', 'H-L', 'H-M', 'I-j', 'N-j'],
  },
  // a the 2×4 entrance, B the 28×26 arena.
  'stress-arena': { cells: [288, 728, 8, 0], rooms: 1, corridors: 1, doorways: 0, links: ['B-a'] },
  // a the 2×44 corridor, B the arena.
  'alloc-range': { cells: [1488, 728, 88, 0], rooms: 1, corridors: 1, doorways: 0, links: ['B-a'] },
  // one T-shaped room.
  bakeoff: { cells: [2032, 410, 0, 0], rooms: 1, corridors: 0, doorways: 0, links: [] },
};

/** Cells of typesetter-test (levels/typesetter-test.txt), by kind. */
const TT_CELLS: readonly { what: string; cells: readonly (readonly [number, number])[]; kind: number }[] = [
  { what: 'the A-B gap', cells: [[14, 6], [15, 6], [14, 7], [15, 7]], kind: RoomKind.doorway },
  { what: 'the B-C gap', cells: [[26, 6], [27, 6], [26, 7], [27, 7]], kind: RoomKind.doorway },
  { what: 'the C-D gap', cells: [[38, 4], [39, 4]], kind: RoomKind.doorway },
  { what: 'the E-F door', cells: [[7, 16], [7, 17]], kind: RoomKind.doorway },
  { what: 'the window between G and H', cells: [[32, 20]], kind: RoomKind.doorway },
  { what: 'the key doors', cells: [[37, 28], [41, 28], [45, 28]], kind: RoomKind.doorway },
  { what: "the corridor's openings into A, G, H and I", cells: [[6, 12], [7, 13], [19, 16], [20, 17], [40, 16], [41, 17], [58, 16], [59, 17]], kind: RoomKind.corridor },
  { what: 'the 2×4 passage between I and the arena', cells: [[60, 28], [61, 28], [60, 31], [61, 31]], kind: RoomKind.corridor },
  { what: "the lift, F's", cells: [[10, 21], [11, 21]], kind: RoomKind.room },
  { what: "the pen's sill ring, I's", cells: [[55, 20], [62, 25]], kind: RoomKind.room },
  { what: 'the closets', cells: [[36, 29], [38, 31], [40, 29], [42, 31], [44, 29], [46, 31]], kind: RoomKind.room },
];

// ---------------------------------------------------------------------------

describe('the kinds and the rule constants', () => {
  it('are numbered solid 0, room 1, corridor 2, doorway 3; a core is a 3×3 block and a gap at most 3 long', () => {
    expect(RoomKind).toEqual({ solid: 0, room: 1, corridor: 2, doorway: 3 });
    expect(Object.isFrozen(RoomKind)).toBe(true);
    expect(CORE).toBe(3);
    expect(SHORT).toBe(3);
  });
});

describe('roomKinds on synthetic levels', () => {
  for (const s of SHAPES) {
    it(s.name, () => {
      const lv = planLevel(s.plan);
      expect(picture(roomKinds(lv.grid), lv.grid)).toEqual(s.kinds);
    });
  }
});

describe('roomKinds on the committed levels', () => {
  it('levels/ holds the four levels these tests characterize', () => {
    expect(LEVEL_IDS).toEqual(Object.keys(FACTS).sort());
  });

  for (const id of LEVEL_IDS) {
    it(`${id}: its picture matches tests/golden/map/rooms-${id}.txt`, async () => {
      const lv = committed(id);
      await expect(goldenText(id, roomKinds(lv.grid), lv.grid)).toMatchFileSnapshot(`../golden/map/rooms-${id}.txt`);
    });

    it(`${id}: its rooms, corridors, doorways and links`, () => {
      const lv = committed(id);
      const k = roomKinds(lv.grid);
      const f = FACTS[id];
      expect(f, `facts for ${id}`).toBeDefined();
      if (f === undefined) return;
      const { links, ...counts } = f;
      expect(census(k, lv.grid.w)).toEqual(counts);
      expect(linksOf(k, lv.grid)).toEqual([...links].sort());
    });

    it(`${id}: a cell is solid exactly when it is shut and no door, and every door cell is a doorway`, () => {
      const g = committed(id).grid;
      expect(kindRuleBreaks(g, roomKinds(g))).toEqual([]);
    });

    it(`${id}: the live grid at load, every door shut, gives the same kinds as the pristine level`, () => {
      const lv = committed(id);
      expect(Array.from(roomKinds(createWorld(lv).grid))).toEqual(Array.from(roomKinds(lv.grid)));
    });

    it(`${id}: transposed, mirrored in x or in y, the level gets its kinds moved the same way`, () => {
      expect(asymmetry(committed(id).grid)).toEqual([]);
    });

    it(`${id}: read through strict arrays, roomKinds reads nothing outside the grid and gives the same kinds`, () => {
      const g = committed(id).grid;
      expect(Array.from(roomKinds(strictGrid(g)))).toEqual(Array.from(roomKinds(g)));
    });
  }

  it("typesetter-test: the gaps, doors, window, openings, passage, lift, pen and closets", () => {
    const g = committed('typesetter-test').grid;
    const k = roomKinds(g);
    for (const c of TT_CELLS) for (const [x, y] of c.cells) expect(k[y * g.w + x], `${c.what} (${x}, ${y})`).toBe(c.kind);
  });

  it('two derivations are byte-equal, and the grid is left as it was', () => {
    for (const id of LEVEL_IDS) {
      const g = committed(id).grid;
      const before = [g.floorH, g.ceilH, g.wallMat, g.floorMat, g.ceilMat, g.staticLight, g.tags].map((a) => Array.from(a));
      const a = roomKinds(g);
      const b = roomKinds(g);
      expect(a).not.toBe(b);
      expect(equalBytes(a, b), id).toBe(true);
      expect([g.floorH, g.ceilH, g.wallMat, g.floorMat, g.ceilMat, g.staticLight, g.tags].map((x) => Array.from(x))).toEqual(before);
    }
  });
});

describe('roomKinds: symmetric in x and y, and independent of scan order', () => {
  it(`on ${PLANS} random carved plans, doors included: each move of the plan gets its kinds moved the same way`, () => {
    const r = stream(7, 'map-rooms/plans');
    const bad: string[] = [];
    /** Plans holding each kind, and gaps (doorways that are no door). */
    const seen = { room: 0, corridor: 0, door: 0, gap: 0, edge: 0 };
    for (let p = 0; p < PLANS; p++) {
      const plan = randomPlan(r);
      const g = gridOf(plan);
      const k: Uint8Array = roomKinds(g);
      const kinds = new Set(k);
      if (kinds.has(RoomKind.room)) seen.room++;
      if (kinds.has(RoomKind.corridor)) seen.corridor++;
      if (g.tags.some((t) => (t & Tag.door) !== 0)) seen.door++;
      if (k.some((v, i) => v === RoomKind.doorway && ((g.tags[i] ?? 0) & Tag.door) === 0)) seen.gap++;
      if (plan.some((row, y) => row[0] !== '#' || row[g.w - 1] !== '#' || ((y === 0 || y === g.h - 1) && /[^#]/.test(row)))) seen.edge++;
      for (const a of asymmetry(g)) bad.push(`plan ${p} ${a}: ${plan.join('/')}`);
    }
    expect(bad).toEqual([]);
    // The plans reach every kind, doors, gaps and the grid's edge.
    expect(seen.room).toBeGreaterThan(PLANS / 2);
    expect(seen.corridor).toBeGreaterThan(PLANS / 2);
    expect(seen.door).toBeGreaterThan(PLANS / 2);
    expect(seen.gap).toBeGreaterThan(PLANS / 20);
    expect(seen.edge).toBeGreaterThan(PLANS / 10);
  }, 120_000);

  it('on every synthetic level, each move of the level gets its kinds moved the same way', () => {
    for (const s of SHAPES) expect(asymmetry(planLevel(s.plan).grid), s.name).toEqual([]);
  });
});

describe('roomKinds at the limits', () => {
  it(`the smallest level (${LEVEL_MIN_DIM}×${LEVEL_MIN_DIM}): its one open cell touches no room, so it is a corridor`, () => {
    const lv = planLevel(['###', '#.#', '###']);
    expect(lv.grid.w).toBe(LEVEL_MIN_DIM);
    expect(Array.from(roomKinds(lv.grid))).toEqual([0, 0, 0, 0, RoomKind.corridor, 0, 0, 0, 0]);
  });

  it(`the largest level (${LEVEL_MAX_DIM}×${LEVEL_MAX_DIM}): every open cell gets a kind, and each move gets its kinds moved`, () => {
    const lv = parsed(bigLevelText(stream(11, 'map-rooms/big')));
    const g = lv.grid;
    expect([g.w, g.h]).toEqual([LEVEL_MAX_DIM, LEVEL_MAX_DIM]);
    const k = roomKinds(g);
    expect(kindRuleBreaks(g, k)).toEqual([]);
    const c = census(k, g.w);
    expect(c.rooms).toBeGreaterThan(200);
    expect(c.corridors).toBeGreaterThan(200);
    expect(c.doorways).toBeGreaterThan(10);
    expect(asymmetry(g)).toEqual([]);
  }, 120_000);

  it('a 1×1 grid: an open cell is a corridor, a door a doorway, rock solid; read through strict arrays', () => {
    expect(Array.from(roomKinds(strictGrid(gridOf(['.']))))).toEqual([RoomKind.corridor]);
    expect(Array.from(roomKinds(strictGrid(gridOf(['=']))))).toEqual([RoomKind.doorway]);
    expect(Array.from(roomKinds(strictGrid(gridOf(['#']))))).toEqual([RoomKind.solid]);
  });

  it("a gap on the grid's edge row joins the rooms on either side, in each move; read through strict arrays", () => {
    const g = gridOf(['.......', '...#...', '...#...']);
    expect(picture(roomKinds(strictGrid(g)), g)).toEqual(['AAA+BBB', 'AAA#BBB', 'AAA#BBB']);
    expect(asymmetry(g)).toEqual([]);
  });

  it('a ring of door cells around a room, on the grid\'s edge: one doorway around one room; read through strict arrays', () => {
    const g = gridOf(['=======', '=.....=', '=.....=', '=.....=', '=.....=', '=.....=', '=======']);
    expect(picture(roomKinds(strictGrid(g)), g)).toEqual(['=======', '=AAAAA=', '=AAAAA=', '=AAAAA=', '=AAAAA=', '=AAAAA=', '=======']);
    expect(census(roomKinds(g), g.w)).toMatchObject({ rooms: 1, corridors: 0, doorways: 1 });
  });

  it("a row's last cell and the next row's first are not neighbours: an open cell at either end of a row touches no room through it", () => {
    // Row-major, (4, 0) and (0, 1) are one index apart, as are (4, 1) and (0, 2).
    const left = gridOf(['##...', '.#...', '##...']);
    expect(picture(roomKinds(strictGrid(left)), left)).toEqual(['##AAA', 'b#AAA', '##AAA']);
    const right = gridOf(['...##', '...#.', '...##']);
    expect(picture(roomKinds(strictGrid(right)), right)).toEqual(['AAA##', 'AAA#b', 'AAA##']);
  });
});

// ---------------------------------------------------------------------------
// roomDepths

/** Spots on typesetter-test (a point in cells: its cell is the start) and what the search shows from each. */
const TT_SPOTS: readonly { name: string; at: readonly [number, number]; rooms: readonly [string, string, string]; shown: number; out: number }[] = [
  { name: 'the start', at: [3.5, 6.5], rooms: ['A', 'B e', 'C F G H I'], shown: 1088, out: 6 },
  { name: 'mid-corridor', at: [40.5, 14.5], rooms: ['e', 'A F G H I', 'B K L M j'], shown: 1023, out: 4 },
  { name: "the corridor's opening into H, the corridor's", at: [40.5, 16.5], rooms: ['e', 'A F G H I', 'B K L M j'], shown: 1023, out: 4 },
  { name: 'the keys room', at: [41.5, 22.5], rooms: ['H', 'G K L M e', 'A F I'], shown: 911, out: 4 },
  { name: 'the mech room', at: [8.5, 22.5], rooms: ['F', 'e', 'A G H I'], shown: 880, out: 8 },
  { name: 'the crowd room', at: [54.5, 26.5], rooms: ['I', 'e j', 'A F G H N'], shown: 1616, out: 8 },
  { name: 'the arena', at: [63.5, 45.5], rooms: ['N', 'j', 'I'], shown: 876, out: 0 },
  { name: 'the middle of the stairs room', at: [20.5, 22.5], rooms: ['G', 'H e', 'A F I K L M'], shown: 911, out: 4 },
  { name: 'closet K', at: [37.5, 30.5], rooms: ['K', 'H', 'G L M e'], shown: 529, out: 2 },
  { name: 'the window, a doorway: both rooms it joins at 0', at: [32.5, 20.5], rooms: ['G H', 'K L M e', 'A F I'], shown: 911, out: 4 },
  { name: 'the E-F door, a doorway: the corridor and the mech room at 0', at: [7.5, 16.5], rooms: ['F e', 'A G H I', 'B K L M j'], shown: 1023, out: 4 },
];

/** The other committed levels: one room and, but in bakeoff, one corridor. */
const OTHER_SPOTS: readonly { level: string; name: string; at: readonly [number, number]; rooms: readonly [string, string, string]; shown: number }[] = [
  { level: 'stress-arena', name: 'the start, in the arena', at: [13, 6.5], rooms: ['B', 'a', ''], shown: 736 },
  { level: 'stress-arena', name: 'the entrance', at: [12.5, 2.5], rooms: ['a', 'B', ''], shown: 736 },
  { level: 'alloc-range', name: 'the start, in the arena', at: [13, 46.5], rooms: ['B', 'a', ''], shown: 816 },
  { level: 'alloc-range', name: 'the corridor', at: [12.5, 10.5], rooms: ['a', 'B', ''], shown: 816 },
  { level: 'bakeoff', name: 'the start', at: [6.5, 20.5], rooms: ['A', '', ''], shown: 410 },
];

const cellAt = (g: WorldGrid, at: readonly [number, number]): number => Math.floor(at[1]) * g.w + Math.floor(at[0]);

/** The depth of each listed cell (x, y), as "x,y:depth". */
const depthsAt = (d: Uint8Array, w: number, cells: readonly (readonly [number, number])[]): string[] => cells.map(([x, y]) => `${x},${y}:${d[y * w + x]}`);

/** Every cell (x, y) of a rectangle, inclusive. */
function rect(x0: number, y0: number, x1: number, y1: number): [number, number][] {
  const out: [number, number][] = [];
  for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) out.push([x, y]);
  return out;
}

describe('roomDepths on synthetic levels', () => {
  for (const s of SHAPES) {
    it(`${s.name}: the rooms at each depth`, () => {
      const lv = planLevel(s.plan);
      const k = roomKinds(lv.grid);
      for (const f of s.from) {
        const seen = seenFrom(k, lv.grid, f.at[0], f.at[1]);
        expect({ from: f.at, rooms: seen.rooms, out: seen.out, split: seen.split }).toEqual({ from: f.at, rooms: [...f.rooms], out: f.out ?? 0, split: [] });
      }
    });
  }

  it('on every synthetic level, from every open cell, the search equals the oracle', () => {
    for (const s of SHAPES) {
      const k = roomKinds(planLevel(s.plan).grid);
      expect(oracleBreaks(k, (s.plan[0] ?? '').length, openCells(k)), s.name).toEqual([]);
    }
  });

  it('the chain: from its first room, both cells of the doorway out of the third are at 3 and the fourth room at 255', () => {
    const lv = planLevel(SHAPES.find((s) => s.name.startsWith('a chain'))?.plan ?? []);
    const d = depthsFrom(roomKinds(lv.grid), lv.grid.w, 2 * lv.grid.w + 2);
    expect(depthsAt(d, lv.grid.w, [[4, 2], [8, 3], [12, 2], [13, 2], [14, 2], [16, 4]])).toEqual(['4,2:1', '8,3:2', '12,2:3', '13,2:3', '14,2:255', '16,4:255']);
  });

  it('a corridor entered by its mouth: one deeper than the room, and from its mouth cell both rooms at 1', () => {
    const lv = planLevel(SHAPES[0]?.plan ?? []);
    const k = roomKinds(lv.grid);
    expect(seenFrom(k, lv.grid, 2, 2).rooms).toEqual(['A', 'b', 'C']);
    expect(seenFrom(k, lv.grid, 5, 4).rooms).toEqual(['b', 'A C', '']);
  });
});

describe('roomDepths on the committed levels', () => {
  const tt = committed('typesetter-test').grid;
  const ttKinds = roomKinds(tt);

  for (const spot of TT_SPOTS) {
    it(`typesetter-test, from ${spot.name} (${spot.at[0]}, ${spot.at[1]}): the rooms at each depth, the cells shown and the doorways out`, () => {
      const seen = seenFrom(ttKinds, tt, Math.floor(spot.at[0]), Math.floor(spot.at[1]));
      expect(seen).toEqual({ rooms: [...spot.rooms], shown: spot.shown, out: spot.out, split: [] });
    });
  }

  it('typesetter-test, from closet K (37.5, 30.5): both cells of the E-F door are at depth 3', () => {
    const d = depthsFrom(ttKinds, tt.w, cellAt(tt, [37.5, 30.5]));
    expect(depthsAt(d, tt.w, [[7, 16], [7, 17]])).toEqual(['7,16:3', '7,17:3']);
  });

  it('typesetter-test, from the keys room: the A-B gap whole at 3, the window and the key doors at 1, the E-F door at 2, and B, C, D, j, N and O not drawn', () => {
    const d = depthsFrom(ttKinds, tt.w, cellAt(tt, [41.5, 22.5]));
    expect(depthsAt(d, tt.w, rect(14, 6, 15, 7))).toEqual(['14,6:3', '15,6:3', '14,7:3', '15,7:3']);
    expect(depthsAt(d, tt.w, [[32, 20], [37, 28], [41, 28], [45, 28], [7, 16], [7, 17]])).toEqual(['32,20:1', '37,28:1', '41,28:1', '45,28:1', '7,16:2', '7,17:2']);
    for (const [x, y] of [[16, 2], [25, 11], [28, 2], [42, 2], [60, 28], [61, 31], [50, 32], [77, 57], [3, 33]] as const) expect(d[y * tt.w + x], `(${x}, ${y})`).toBe(UNREACHED);
  });

  it('typesetter-test, from the start: the 2×4 passage three links away draws nothing (its mouth an opening in the crowd room), nor the arena beyond it', () => {
    const d = depthsFrom(ttKinds, tt.w, cellAt(tt, [3.5, 6.5]));
    const far = [...rect(60, 28, 61, 31), ...rect(50, 32, 77, 57)];
    expect(far.filter(([x, y]) => d[y * tt.w + x] !== UNREACHED)).toEqual([]);
    expect(depthsAt(d, tt.w, [[60, 27], [61, 27]])).toEqual(['60,27:2', '61,27:2']);
  });

  for (const spot of OTHER_SPOTS) {
    it(`${spot.level}, from ${spot.name}: the rooms at each depth and the cells shown`, () => {
      const g = committed(spot.level).grid;
      const seen = seenFrom(roomKinds(g), g, Math.floor(spot.at[0]), Math.floor(spot.at[1]));
      expect(seen).toEqual({ rooms: [...spot.rooms], shown: spot.shown, out: 0, split: [] });
    });
  }

  for (const id of LEVEL_IDS) {
    it(`${id}: from every open cell, the search equals the oracle; from every solid cell, every cell is 255`, () => {
      const g = committed(id).grid;
      const k = roomKinds(g);
      expect(oracleBreaks(k, g.w, openCells(k))).toEqual([]);
      const d = new Uint8Array(k.length);
      const q = new Int32Array(k.length);
      const reached: number[] = [];
      for (let s = 0; s < k.length; s++) {
        if (k[s] !== RoomKind.solid) continue;
        d.fill(7);
        roomDepths(k, g.w, s, d, q);
        if (d.some((v) => v !== UNREACHED)) reached.push(s);
      }
      expect(reached).toEqual([]);
    }, 60_000);
  }
});

describe('roomDepths: the search', () => {
  it('UNREACHED is 255', () => {
    expect(UNREACHED).toBe(255);
  });

  it('is a pure function of the start cell: whatever the buffers held, and whatever start came before, the same depths', () => {
    const g = committed('typesetter-test').grid;
    const k = roomKinds(g);
    const n = k.length;
    const r = stream(3, 'map-rooms/dirty');
    const d = new Uint8Array(n);
    const q = new Int32Array(n);
    const starts = [[3.5, 6.5], [41.5, 22.5], [32.5, 20.5], [7.5, 16.5], [63.5, 45.5], [0.5, 0.5], [37.5, 30.5], [3.5, 6.5]].map((at) => cellAt(g, at as [number, number]));
    for (let round = 0; round < 3; round++) {
      for (const s of starts) {
        for (let i = 0; i < n; i++) {
          d[i] = nextBelow(r, 256);
          q[i] = nextU32(r) | 0;
        }
        roomDepths(k, g.w, s, d, q);
        expect(equalBytes(d, depthsFrom(k, g.w, s)), `from ${s}, round ${round}`).toBe(true);
      }
    }
  });

  it('a start outside the grid gives 255 everywhere and reads nothing outside it', () => {
    const g = committed('typesetter-test').grid;
    const k = roomKinds(g);
    const n = k.length;
    for (const s of [-1, -g.w, n, n + 5]) {
      const d = new Uint8Array(n).fill(9);
      roomDepths(strict(k), g.w, s, strict(d), strict(new Int32Array(n)));
      expect(d.every((v) => v === UNREACHED), `start ${s}`).toBe(true);
    }
  });

  it(`on ${PLANS} random carved plans, doors included: from every open cell the search equals the oracle, and each move of the plan moves the depths`, () => {
    const r = stream(7, 'map-rooms/plans');
    const bad: string[] = [];
    let starts = 0;
    /** Starts from which some cell is at depth 2, and at depth 3. */
    let deep = 0;
    let out = 0;
    for (let p = 0; p < PLANS; p++) {
      const plan = randomPlan(r);
      const g = gridOf(plan);
      const k = roomKinds(g);
      const open = openCells(k);
      starts += open.length;
      for (const b of oracleBreaks(k, g.w, open)) bad.push(`plan ${p} ${b}: ${plan.join('/')}`);
      const base = open.map((s) => depthsFrom(k, g.w, s));
      for (const d of base) {
        if (d.includes(2)) deep++;
        if (d.includes(3)) out++;
      }
      for (const m of MOVES) {
        const [w2, h2] = m.size(g.w, g.h);
        const at = m.at(g.w, g.h);
        const k2 = roomKinds(remapGrid(g, w2, h2, at));
        const moved = new Int32Array(k.length);
        for (let y = 0; y < h2; y++) for (let x = 0; x < w2; x++) moved[at(x, y)] = y * w2 + x;
        open.forEach((s, t) => {
          const expected = remapCells(base[t] ?? new Uint8Array(0), w2, h2, at);
          if (!equalBytes(depthsFrom(k2, w2, moved[s] ?? -1), expected) && bad.length < 20) bad.push(`plan ${p} ${m.name}, from ${s}: ${plan.join('/')}`);
        });
      }
    }
    expect(bad).toEqual([]);
    expect(starts).toBeGreaterThan(PLANS * 10);
    expect(deep).toBeGreaterThan(PLANS);
    expect(out).toBeGreaterThan(PLANS / 10);
  }, 120_000);
});

describe('roomDepths at the limits', () => {
  it(`the smallest level (${LEVEL_MIN_DIM}×${LEVEL_MIN_DIM}): from its one open cell, that cell at 0; from rock, nothing`, () => {
    const k = roomKinds(planLevel(['###', '#.#', '###']).grid);
    expect(Array.from(depthsFrom(k, 3, 4))).toEqual([255, 255, 255, 255, 0, 255, 255, 255, 255]);
    expect(Array.from(depthsFrom(k, 3, 0))).toEqual(Array.from({ length: 9 }, () => 255));
  });

  it(`the largest level (${LEVEL_MAX_DIM}×${LEVEL_MAX_DIM}), and the same grid with doors: from every 97th open cell the search equals the oracle, and reaches depth 2 from most and 3 from some`, () => {
    const g = parsed(bigLevelText(stream(11, 'map-rooms/big'))).grid;
    const doors = remapGrid(g, g.w, g.h, (x, y) => y * g.w + x);
    let placed = 0;
    for (let i = 0; i < g.w * g.h; i += 31) {
      if ((doors.ceilH[i] ?? 0) > (doors.floorH[i] ?? 0)) {
        doors.tags[i] = Tag.door;
        placed++;
      }
    }
    expect(placed).toBeGreaterThan(100);
    for (const grid of [g, doors]) {
      const k = roomKinds(grid);
      const starts = openCells(k).filter((_, t) => t % 97 === 0);
      expect(oracleBreaks(k, grid.w, starts)).toEqual([]);
      const reach = (depth: number): number => starts.filter((s) => depthsFrom(k, grid.w, s).includes(depth)).length;
      expect(reach(2)).toBeGreaterThan(starts.length / 2);
      expect(reach(3)).toBeGreaterThan(starts.length / 10);
    }
  }, 120_000);

  it('a 1×1 grid: from an open cell or a door, that cell at 0; from rock, 255; read through strict arrays', () => {
    for (const [plan, want] of [['.', 0], ['=', 0], ['#', 255]] as const) {
      const k = roomKinds(gridOf([plan]));
      const d = new Uint8Array(1);
      roomDepths(strict(k), 1, 0, strict(d), strict(new Int32Array(1)));
      expect(Array.from(d), plan).toEqual([want]);
    }
  });

  it("a gap on the grid's edge row: from a room, the gap and the other room at 1; from the gap, all at 0; read through strict arrays", () => {
    const g = gridOf(['.......', '...#...', '...#...']);
    const k = roomKinds(g);
    const run = (s: number): number[] => {
      const d = new Uint8Array(k.length);
      roomDepths(strict(k), g.w, s, strict(d), strict(new Int32Array(k.length)));
      return Array.from(d);
    };
    expect(run(8)).toEqual([0, 0, 0, 1, 1, 1, 1, 0, 0, 0, 255, 1, 1, 1, 0, 0, 0, 255, 1, 1, 1]);
    expect(run(3)).toEqual([0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 255, 0, 0, 0, 0, 0, 0, 255, 0, 0, 0]);
  });

  it("a ring of door cells on the grid's edge: from the room, the ring at 1; from the ring, all at 0; read through strict arrays", () => {
    const g = gridOf(['=======', '=.....=', '=.....=', '=.....=', '=.....=', '=.....=', '=======']);
    const k = roomKinds(g);
    const ring = (i: number): boolean => i % 7 === 0 || i % 7 === 6 || i < 7 || i >= 42;
    for (const [s, want] of [[24, (i: number) => (ring(i) ? 1 : 0)], [0, () => 0], [48, () => 0]] as const) {
      const d = new Uint8Array(k.length);
      roomDepths(strict(k), g.w, s, strict(d), strict(new Int32Array(k.length)));
      expect(Array.from(d), `from ${s}`).toEqual(Array.from({ length: 49 }, (_, i) => want(i)));
    }
  });

  it("a row's last cell and the next row's first are not neighbours: the search never steps from one to the other; read through strict arrays", () => {
    for (const [plan, lone] of [[['##...', '.#...', '##...'], 5], [['...##', '...#.', '...##'], 9]] as const) {
      const g = gridOf(plan);
      const k = roomKinds(g);
      for (const s of [lone, 2, 12]) {
        const d = new Uint8Array(k.length);
        roomDepths(strict(k), g.w, s, strict(d), strict(new Int32Array(k.length)));
        const want = Array.from(k, (v, i) => (v === RoomKind.solid ? 255 : (i === lone) === (s === lone) ? 0 : 255));
        expect(Array.from(d), `${plan.join('/')} from ${s}`).toEqual(want);
      }
    }
  });
});

describe('roomDepths allocates nothing', () => {
  const CALLS = fileURLToPath(new URL('./map-rooms-calls.ts', import.meta.url));
  const measure = (control: boolean): { calls: number; reached: number; minorGc: number; heapGrowth: number; baseline: number } =>
    JSON.parse(execFileSync(process.execPath, ['--expose-gc', CALLS, ...(control ? ['--control'] : [])], { encoding: 'utf8' }));

  it('10,000 calls in their own process: no minor GC, and the heap flat (under 1 KB over the measurement’s own cost)', () => {
    const r = measure(false);
    expect(r.calls).toBe(10_000);
    expect(r.reached, 'the calls reached the E-F door from some starts and not from others').toBeGreaterThan(0);
    expect(r.reached).toBeLessThan(r.calls);
    expect(r.minorGc).toBe(0);
    expect(r.heapGrowth - r.baseline).toBeLessThan(1024);
  }, 60_000);

  it('the control: a fresh view of the depths kept per call is caught (a minor GC, or 1 KB or more over the measurement’s own cost)', () => {
    const r = measure(true);
    expect(r.calls).toBe(10_000);
    expect(r.minorGc > 0 || r.heapGrowth - r.baseline >= 1024).toBe(true);
  }, 60_000);
});

/**
 * The text of a 256×256 level, its rooms linked across the whole grid: a
 * lattice of 16 × 16 tiles of 16 cells, one room in each (3 to 12 cells a
 * side), and each room joined to its east and to its south neighbour, 3 times
 * in 4, by a passage 1 or 2 cells wide, straight where the two rooms' sides
 * overlap and bent where they do not. So its links are gaps, corridors and
 * mouths. It has no [tags]: with them the text would pass LEVEL_MAX_CHARS.
 */
function bigLevelText(r: Sfc32): string {
  const n = LEVEL_MAX_DIM;
  const tiles = 16;
  const side = n / tiles;
  const cells = Array.from({ length: n }, () => Array.from({ length: n }, () => '#'));
  /** Floor at (x, y), the border kept solid. */
  const carve = (x: number, y: number): void => {
    if (x > 0 && y > 0 && x < n - 1 && y < n - 1) (cells[y] ?? [])[x] = '.';
  };
  const rooms: { x: number; y: number; w: number; h: number }[] = [];
  for (let ty = 0; ty < tiles; ty++) {
    for (let tx = 0; tx < tiles; tx++) {
      const w = 3 + nextBelow(r, 10);
      const h = 3 + nextBelow(r, 10);
      const room = { x: tx * side + 1 + nextBelow(r, side - 1 - w), y: ty * side + 1 + nextBelow(r, side - 1 - h), w, h };
      rooms.push(room);
      for (let y = room.y; y < room.y + h; y++) for (let x = room.x; x < room.x + w; x++) carve(x, y);
    }
  }
  /** A passage `wide` cells across from room a to room b, which lies east of it (or south, with x and y swapped by `put`). */
  const join = (a0: number, a1: number, aEnd: number, b0: number, b1: number, bStart: number, wide: number, put: (along: number, across: number) => void): void => {
    const lo = Math.max(a0, b0);
    const hi = Math.min(a1, b1) - wide;
    const from = hi >= lo ? lo + nextBelow(r, hi - lo + 1) : a0 + nextBelow(r, a1 - a0);
    const to = hi >= lo ? from : b0 + nextBelow(r, b1 - b0);
    const bend = aEnd + nextBelow(r, Math.max(1, bStart - aEnd));
    for (let k = 0; k < wide; k++) {
      for (let t = aEnd; t <= bend; t++) put(t, from + k);
      for (let c = Math.min(from, to); c <= Math.max(from, to); c++) put(bend + k, c);
      for (let t = bend; t < bStart; t++) put(t, to + k);
    }
  };
  for (let ty = 0; ty < tiles; ty++) {
    for (let tx = 0; tx < tiles; tx++) {
      const a = rooms[ty * tiles + tx];
      const east = rooms[ty * tiles + tx + 1];
      const south = rooms[(ty + 1) * tiles + tx];
      if (a === undefined) continue;
      const wide = 1 + nextBelow(r, 2);
      if (tx + 1 < tiles && east !== undefined && nextBelow(r, 4) > 0) join(a.y, a.y + a.h, a.x + a.w, east.y, east.y + east.h, east.x, wide, (x, y) => carve(x, y));
      if (ty + 1 < tiles && south !== undefined && nextBelow(r, 4) > 0) join(a.x, a.x + a.w, a.y + a.h, south.x, south.x + south.w, south.y, wide, (y, x) => carve(x, y));
    }
  }
  const plan = cells.map((row) => row.join(''));
  const fy = plan.findIndex((row) => row.includes('.'));
  const fx = (plan[fy] ?? '').indexOf('.');
  const heights = (open: string): string[] => plan.map((row) => row.replace(/\./g, open).replace(/#/g, '0'));
  const text = ['#level format=v1 id=big', '[plan]', ...plan, '[floor]', ...heights('0'), '[ceil]', ...heights('8'), '[things]', `player ${fx}.5 ${fy}.5`, ''].join('\n');
  if (text.length > LEVEL_MAX_CHARS) throw new Error(`big level ${text.length} chars`);
  return text;
}
