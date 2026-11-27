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
// The pictures: '#' solid, '+' a gap, '=' '!' '?' '&' a door (plain, key 1-3),
// and one letter per room or corridor, in scan order: capitals for rooms,
// lower case for corridors.

import { readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { LEVEL_MAX_CHARS, LEVEL_MAX_DIM, LEVEL_MIN_DIM, parseLevel, type Level } from '../../src/core/level/format.ts';
import { nextBelow, stream, type Sfc32 } from '../../src/core/math/rng.ts';
import { Tag, type WorldGrid } from '../../src/core/render/contracts.ts';
import { CORE, roomKinds, RoomKind, SHORT } from '../../src/core/render/map-rooms.ts';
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

interface Shape {
  name: string;
  plan: readonly string[];
  /** The expected picture. */
  kinds: readonly string[];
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
  },
  {
    name: "a 1-cell niche and a 2-wide, 2-deep alcove in a room's wall are the room's (nooks)",
    plan: ['#############', '#.........###', '#..........##', '#.........###', '#.........###', '####..#######', '####..#######', '#############'],
    kinds: ['#############', '#AAAAAAAAA###', '#AAAAAAAAAA##', '#AAAAAAAAA###', '#AAAAAAAAA###', '####AA#######', '####AA#######', '#############'],
  },
  {
    name: 'a 2×2 closet behind a door and a 3×3 closet behind a key door are each their own: a corridor and a room',
    plan: ['############', '#..........#', '#..........#', '#..........#', '##=######!##', '#..####...##', '#..####...##', '#######...##', '############'],
    kinds: ['############', '#AAAAAAAAAA#', '#AAAAAAAAAA#', '#AAAAAAAAAA#', '##=######!##', '#bb####CCC##', '#bb####CCC##', '#######CCC##', '############'],
  },
  {
    name: 'a 2-wide passage 3 long between two rooms is a gap (SHORT 3)',
    plan: ['###########', '#...###...#', '#.........#', '#.........#', '#...###...#', '###########'],
    kinds: ['###########', '#AAA###BBB#', '#AAA+++BBB#', '#AAA+++BBB#', '#AAA###BBB#', '###########'],
  },
  {
    name: 'a 2-wide passage 4 long between two rooms is a corridor (SHORT 3)',
    plan: ['############', '#...####...#', '#..........#', '#..........#', '#...####...#', '############'],
    kinds: ['############', '#AAA####BBB#', '#AAAccccBBB#', '#AAAccccBBB#', '#AAA####BBB#', '############'],
  },
  {
    name: 'a 3-wide opening makes the two rooms one',
    plan: ['#############', '#....#......#', '#...........#', '#...........#', '#...........#', '#....#......#', '#############'],
    kinds: ['#############', '#AAAA#AAAAAA#', '#AAAAAAAAAAA#', '#AAAAAAAAAAA#', '#AAAAAAAAAAA#', '#AAAA#AAAAAA#', '#############'],
  },
  {
    name: 'a 1-cell window in a 1-thick wall between two rooms is a gap',
    plan: ['###########', '#....#....#', '#....#....#', '#.........#', '#....#....#', '#....#....#', '###########'],
    kinds: ['###########', '#AAAA#BBBB#', '#AAAA#BBBB#', '#AAAA+BBBB#', '#AAAA#BBBB#', '#AAAA#BBBB#', '###########'],
  },
  {
    name: 'a 1-wide channel 4 long between two 1-thick walls, open into each room, is a corridor',
    plan: ['#############', '#....#.#....#', '#....#......#', '#...........#', '#....#.#....#', '#############'],
    kinds: ['#############', '#AAAA#b#CCCC#', '#AAAA#bbCCCC#', '#AAAAbbbCCCC#', '#AAAA#b#CCCC#', '#############'],
  },
  {
    name: 'a short passage between two doors (an airlock) is a corridor',
    plan: ['############', '#...=..=...#', '#...#..#...#', '#...####...#', '############'],
    kinds: ['############', '#AAA=bb=CCC#', '#AAA#bb#CCC#', '#AAA####CCC#', '############'],
  },
  {
    name: "a pillar one cell from a 7×4 room's wall: the strip behind it is a corridor",
    plan: ['#########', '#.......#', '#.#.....#', '#.......#', '#.......#', '#########'],
    kinds: ['#########', '#aaBBBBB#', '#a#BBBBB#', '#aaBBBBB#', '#aaBBBBB#', '#########'],
  },
  {
    name: "a pillar one cell from a 7×8 room's wall: the room stays one (the cell beside it is a nook)",
    plan: ['#########', '#.......#', '#.......#', '#.......#', '#.#.....#', '#.......#', '#.......#', '#.......#', '#.......#', '#########'],
    kinds: ['#########', '#AAAAAAA#', '#AAAAAAA#', '#AAAAAAA#', '#A#AAAAA#', '#AAAAAAA#', '#AAAAAAA#', '#AAAAAAA#', '#AAAAAAA#', '#########'],
  },
  {
    name: "a colonnade one cell from a hall's wall: its aisle is a corridor",
    plan: ['##############', '#............#', '#.#..#..#..#.#', '#............#', '#............#', '#............#', '#............#', '##############'],
    kinds: ['##############', '#aaaaaaaaaaaa#', '#a#aa#aa#aa#a#', '#BBBBBBBBBBBB#', '#BBBBBBBBBBBB#', '#BBBBBBBBBBBB#', '#BBBBBBBBBBBB#', '##############'],
  },
  {
    name: 'a chain of rooms through 1-cell gaps, and a gap through a 2-thick wall',
    plan: ['##################', '#...#...#...##...#', '#.......#........#', '#...#.......##...#', '#...#...#...##...#', '##################'],
    kinds: ['##################', '#AAA#BBB#CCC##DDD#', '#AAA+BBB#CCC++DDD#', '#AAA#BBB+CCC##DDD#', '#AAA#BBB#CCC##DDD#', '##################'],
  },
  {
    name: 'two rooms with no opening between them',
    plan: ['###########', '#...#.....#', '#...#.....#', '#...#.....#', '###########'],
    kinds: ['###########', '#AAA#BBBBB#', '#AAA#BBBBB#', '#AAA#BBBBB#', '###########'],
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
    expect(c.rooms).toBeGreaterThan(50);
    expect(c.corridors).toBeGreaterThan(50);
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

/**
 * The text of a 256×256 level: 900 random rectangles of floor carved into
 * rock inside a solid border, and up to 3 cells in each turned back to rock.
 * It has no [tags]: with them the text would pass LEVEL_MAX_CHARS.
 */
function bigLevelText(r: Sfc32): string {
  const n = LEVEL_MAX_DIM;
  const cells = Array.from({ length: n }, () => Array.from({ length: n }, () => '#'));
  for (let k = 0; k < 900; k++) {
    const rw = 1 + nextBelow(r, 9);
    const rh = 1 + nextBelow(r, 9);
    const x0 = 1 + nextBelow(r, n - rw - 1);
    const y0 = 1 + nextBelow(r, n - rh - 1);
    for (let y = y0; y < y0 + rh; y++) for (let x = x0; x < x0 + rw; x++) (cells[y] ?? [])[x] = '.';
    for (let p = nextBelow(r, 4); p > 0; p--) (cells[y0 + nextBelow(r, rh)] ?? [])[x0 + nextBelow(r, rw)] = '#';
  }
  const plan = cells.map((row) => row.join(''));
  const fy = plan.findIndex((row) => row.includes('.'));
  const fx = (plan[fy] ?? '').indexOf('.');
  const heights = (open: string): string[] => plan.map((row) => row.replace(/\./g, open).replace(/#/g, '0'));
  const text = ['#level format=v1 id=big', '[plan]', ...plan, '[floor]', ...heights('0'), '[ceil]', ...heights('8'), '[things]', `player ${fx}.5 ${fy}.5`, ''].join('\n');
  if (text.length > LEVEL_MAX_CHARS) throw new Error(`big level ${text.length} chars`);
  return text;
}
