// The map plate (src/core/render/map-plate.ts), the map in the view's lower-right corner (at the user's request,
// before Stage 2): a square of font px the GPU sink draws over the grid's lower-right corner. It turns and slides
// with the player, who stays a white arrowhead at its centre, pointing up, and it shows the player's room and the
// rooms one and two doorways away (render/map-rooms.ts), with every enemy in them as a dot and every pickup and key
// as its own mark. Pinned here:
// - mapRect, the square: on every page grid the map was designed on (the presets less the key strip, the e2e page,
//   the small pins, the folded Fold, the 9-10-row grids, 4K and the wide monitors) and on every preset's own grid;
//   never over the widest weapon's footprint at its size (the fist's included), the aim mark's cells or the edge
//   marks' cells; none under 9 rows or 40 columns, or with no weapon;
// - the marks: each kind its own shape (R11), every two at least 3 px apart (the arrowhead and the three locked
//   doors, bars and sign together, included), each key 10 px from its own locked door, and none a wall's straight
//   line; the controls: two equal bitmaps, a stemmed arrow beside the health cross, and a locked door drawn as its
//   key's sign alone each fail;
// - the colours: ten palette entries, none new, and each changing one's weight, its luminance in the brightest of
//   the 8 palette rows a frame can use, per mille, rounded up (a weight one below fails);
// - drawMap: nothing in the frame border's band, the rim at BORDER_FONT_PX and the disc inside it; the arrowhead at
//   the centre pointing up, it and the rim the same at every heading and spot; ahead up and the player's right
//   right; a wall a 1-px line on each side of a shown cell that faces rock; a shut door its cell filled, with no
//   black pixel inside it at any of 72 headings; a locked door its key's sign in the key's colour between two
//   door-brown bars; an open door a gap;
// - the keys room: no locked door's pixel and no pickup's touches a wall's at 24 headings; where marks meet (the
//   closets' pickups 2 cells behind their shut doors), the later in the stamp order clips the earlier: at 108 px
//   every locked door keeps every pixel, at 36 px door 2 loses at most 5 of its 15 to door 3, and each closet's
//   pickup is whole once its door opens;
// - two rooms deep: a room three links away inside the disc draws nothing, the rooms one and two links away draw
//   their walls, and every creature and pickup in a shown room draws, out of sight too;
// - the cap, flash safety by construction (R14): a crowd of 30 creatures within 2 cells of the player and a
//   checkerboard of shut doors keep every plate cell's changing pixels under BUDGET, so under FLASH_DELTA in every
//   palette row; in the keys room close to the closets it drops the bar of a cell where a door's bright sign, a bar
//   and a pickup meet;
// - the plate lint (tests/render/map-checks.ts) and its control, a threat-coloured wall pixel;
// - render/map-pierce.ts, the one table of what shows through the map: a hitscan warning and a projectile head;
// - 10,000 drawMap calls allocate nothing, in a process of their own (tests/render/map-plate-calls.ts), against a
//   control that does.

import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { Flag, Role } from '../../src/core/cells/roles.ts';
import { parseLevel, type Level } from '../../src/core/level/format.ts';
import { LAYOUT_PRESET_IDS, presetLayout } from '../../src/core/layout/presets.ts';
import { DEFAULT_RENDER_OPTIONS, optionBits, withOptions } from '../../src/core/options.ts';
import { createActorView, createPickupView, PickupKind, Species, type ActorView, type PickupView, type WorldGrid } from '../../src/core/render/contracts.ts';
import { MAP_PIERCE, mapPierceMacro, mapPierces } from '../../src/core/render/map-pierce.ts';
import {
  BUDGET,
  createMapPlate,
  createMapRect,
  drawMap,
  MAP_CREATURE,
  MAP_DOOR,
  MAP_K,
  MAP_K_SMALL,
  MAP_KEY,
  MAP_MAX,
  MAP_PICKUP,
  MAP_PLAYER,
  MAP_RIM,
  MAP_ROWS_MAX,
  MAP_ROWS_MIN,
  MAP_VALUES,
  MAP_WALL,
  MAP_WEIGHTS,
  mapRadius,
  mapRect,
  mapScale,
  MARK_BARS,
  MARK_ENEMY,
  MARK_PICKUP,
  MARK_PLAYER,
  type MapMark,
  type MapPlate,
} from '../../src/core/render/map-plate.ts';
import { roomKinds, UNREACHED } from '../../src/core/render/map-rooms.ts';
import { BORDER_FONT_PX } from '../../src/core/render/pixel-map.ts';
import { lumaForOptionBits } from '../../src/core/replay/flash-check.ts';
import { createWorld } from '../../src/core/sim/world.ts';
import { FLASH_DELTA, WARN_MAX } from '../../src/core/tuning.ts';
import { aimMarkCells } from '../../src/core/typeset/aim.ts';
import { edgeMarkRow } from '../../src/core/typeset/edge-mark.ts';
import { COLOR_RGB, CVD_KINDS, Family, SHADES, THREAT_PRESETS } from '../../src/core/typeset/palette.gen.ts';
import { WEAPON_PIECES, WEAPON_SIZES, weaponSize } from '../../src/core/typeset/weapon.ts';
import { readLevel } from '../../tools/lib/files.ts';
import { dist2, doorMarks, inHalo, keyDoorsOf, onDisc, onRim, pickupMark, planLevel, platePoint, plateLint, radiusOf, stamped, yawOfDeg, type LintFrame } from './map-checks.ts';

// ---------------------------------------------------------------------------
// Helpers

const committed = (id: string): Level => {
  const r = parseLevel(readLevel(id));
  if (!r.ok) throw new Error(`${id} ${r.line}:${r.col}: ${r.reason}`);
  return r.level;
};

/** The widest weapon's width at the grid's size, or 0 with no weapon (typeset/weapon.ts). */
const weaponW = (cols: number, rows: number): number => {
  const i = weaponSize(cols, rows);
  return i < 0 ? 0 : (WEAPON_SIZES[i]?.w ?? 0);
};
const rectOf = (cols: number, rows: number): { c0: number; r0: number; h: number } => ({ ...mapRect(cols, rows, weaponW(cols, rows), createMapRect()) });

/** No creatures. */
const NO_ACTORS = createActorView(0);
/** No pickups. */
const NO_PICKUPS = createPickupView(0);

/** A PickupView of `list`. */
function pickupView(list: readonly { x: number; y: number; kind: number }[]): PickupView {
  const v = createPickupView(Math.max(1, list.length));
  list.forEach((p, j) => {
    v.x[j] = p.x;
    v.y[j] = p.y;
    v.kind[j] = p.kind;
    v.entity[j] = 100 + j;
  });
  v.count = list.length;
  return v;
}

/** An ActorView of `list`. */
function actorView(list: readonly { x: number; y: number; species: number }[]): ActorView {
  const v = createActorView(Math.max(1, list.length));
  list.forEach((a, j) => {
    v.x[j] = a.x;
    v.y[j] = a.y;
    v.species[j] = a.species;
    v.entity[j] = 1 + j;
  });
  v.count = list.length;
  return v;
}

const KIND_OF: Readonly<Record<string, number>> = { health: PickupKind.health, ammo: PickupKind.ammo, armor: PickupKind.armor, key1: PickupKind.key1, key2: PickupKind.key2, key3: PickupKind.key3 };
/** A level's pickup things, in the level's order. */
const levelPickups = (lv: Level): { x: number; y: number; kind: number }[] => lv.things.filter((t) => t.kind in KIND_OF).map((t) => ({ x: t.x, y: t.y, kind: KIND_OF[t.kind] ?? 0 }));

/** A copy of the live grid `g` with the doors at `open` (cell indices) opened: their ceilings raised off their floors. */
function opened(g: WorldGrid, open: readonly number[]): WorldGrid {
  const ceilH = Int16Array.from(g.ceilH);
  for (const i of open) ceilH[i] = (g.floorH[i] ?? 0) + 32;
  return { ...g, ceilH };
}

/** A fresh plate of side `size` for a level of `cells` cells. */
function plateOf(size: number, cells: number): MapPlate {
  const p = createMapPlate(cells);
  p.size = size;
  return p;
}

/** drawMap into p for a player at (x, y) facing `deg` degrees; returns the frame's pixels (a copy of the first size² bytes). */
function draw(p: MapPlate, kinds: Uint8Array, g: WorldGrid, x: number, y: number, deg: number, actors: ActorView = NO_ACTORS, pickups: PickupView = NO_PICKUPS): Uint8Array {
  drawMap(p, kinds, g, { x, y, eyeZ: 0.5 }, { yaw: yawOfDeg(deg) }, actors, pickups);
  return p.px.slice(0, p.size * p.size);
}

/** The bytes of a mark, a row per string: '#' ink, '.' none. */
const rowsOf = (m: MapMark): string[] => Array.from({ length: m.h }, (_, r) => Array.from({ length: m.w }, (_, c) => (m.ink[r * m.w + c] === 1 ? '#' : '.')).join(''));
/** A mark from rows, as the plate's are written. */
const markOf = (rows: readonly string[]): MapMark => ({ w: rows[0]?.length ?? 0, h: rows.length, ink: Uint8Array.from(rows.join('').split(''), (c) => (c === '#' ? 1 : 0)) });

/** A shape: the ink of its marks stamped centred on one point (each at round(−w/2), round(−h/2)), as "u,t" keys. */
function shape(...marks: readonly MapMark[]): Set<string> {
  const out = new Set<string>();
  for (const m of marks) for (const [u, t] of stamped(m, 0, 0).ink) out.add(`${u},${t}`);
  return out;
}
/** The pixels two shapes differ by at the best shift of up to 1 px each way. */
function shapeDistance(a: Set<string>, b: Set<string>): number {
  let best = Infinity;
  for (let dy = -1; dy <= 1; dy++) {
    for (let dx = -1; dx <= 1; dx++) {
      const moved = new Set([...b].map((k) => k.split(',').map(Number)).map(([u, t]) => `${(u ?? 0) + dx},${(t ?? 0) + dy}`));
      let d = 0;
      for (const k of a) if (!moved.has(k)) d++;
      for (const k of moved) if (!a.has(k)) d++;
      best = Math.min(best, d);
    }
  }
  return best;
}
/** Every pair of `shapes` closer than `min` px. */
const closePairs = (shapes: readonly (readonly [string, Set<string>])[], min: number): string[] => {
  const out: string[] = [];
  for (let i = 0; i < shapes.length; i++) for (let j = i + 1; j < shapes.length; j++) if (shapeDistance(shapes[i]![1], shapes[j]![1]) < min) out.push(`${shapes[i]![0]} vs ${shapes[j]![0]}`);
  return out;
};

/** The marks, each kind's shape. */
const SHAPES: readonly (readonly [string, Set<string>])[] = [
  ['enemy', shape(MARK_ENEMY)],
  ['health +', shape(MARK_PICKUP[PickupKind.health]!)],
  ['ammo =', shape(MARK_PICKUP[PickupKind.ammo]!)],
  ['armor', shape(MARK_PICKUP[PickupKind.armor]!)],
  ['key 1 !', shape(MARK_PICKUP[PickupKind.key1]!)],
  ['key 2 ?', shape(MARK_PICKUP[PickupKind.key2]!)],
  ['key 3 &', shape(MARK_PICKUP[PickupKind.key3]!)],
  ['the arrowhead', shape(MARK_PLAYER)],
  ['locked door 1', shape(...doorMarks(1).map(([m]) => m))],
  ['locked door 2', shape(...doorMarks(2).map(([m]) => m))],
  ['locked door 3', shape(...doorMarks(3).map(([m]) => m))],
];

/** The 8 palette rows a frame can use (colour, mono, the threat presets, ?cvd=): each entry's relative luminance. */
const LUMA_ROWS: readonly (readonly [string, Float64Array])[] = [
  ['color', lumaForOptionBits(0)],
  ['mono', lumaForOptionBits(optionBits(withOptions(DEFAULT_RENDER_OPTIONS, { mono: true })))],
  ...THREAT_PRESETS.map((t) => [`threat ${t}`, lumaForOptionBits(optionBits(withOptions(DEFAULT_RENDER_OPTIONS, { threatPreset: t })))] as const),
  ...CVD_KINDS.map((k) => [`cvd ${k}`, lumaForOptionBits(optionBits(withOptions(DEFAULT_RENDER_OPTIONS, { cvd: k })))] as const),
];
/** A plate value's luminance in its brightest palette row. */
const yMax = (v: number): number => Math.max(...LUMA_ROWS.map(([, Y]) => Y[v - 1] ?? 0));
/** The weights in `table` below their value's brightest luminance, per mille. */
const weightFailures = (table: readonly (readonly [number, number])[]): string[] => table.filter(([v, w]) => w < yMax(v) * 1000).map(([v, w]) => `value ${v}: ${w} < ${(yMax(v) * 1000).toFixed(1)}`);

/** The sRGB hex of a plate value in the colour row. */
const hexOf = (v: number): string => `#${[0, 1, 2].map((c) => (COLOR_RGB[(v - 1) * 3 + c] ?? 0).toString(16).padStart(2, '0')).join('')}`;

// ---------------------------------------------------------------------------

describe('mapRect: the map takes a square of cells at the grid’s lower right', () => {
  // The page grids the map was designed on (each device less the key strip), with the e2e page's, the pins', the
  // folded Fold's and the short and wide views'. [name, cols, rows, h, c0, r0]: the map is 2h columns by h rows from
  // column c0, row r0.
  const PAGE_GRIDS: readonly (readonly [string, number, number, number, number, number])[] = [
    ['iphone11-portrait', 69, 71, 11, 47, 60],
    ['iphone11-landscape', 149, 31, 9, 131, 22],
    ['iphone11-landscape-safe', 133, 31, 9, 115, 22],
    ['iphonese2-portrait', 62, 52, 9, 44, 43],
    ['iphonese2-landscape', 111, 28, 8, 95, 20],
    ['pixel4a-portrait', 60, 62, 9, 42, 53],
    ['pixel4a-landscape', 130, 27, 8, 114, 19],
    ['a51-portrait', 60, 64, 9, 42, 55],
    ['a51-landscape', 100, 20, 6, 88, 14],
    ['a51-landscape-nav', 133, 27, 8, 117, 19],
    ['motog7play and a10, portrait', 60, 60, 9, 42, 51],
    ['motog7play and a10, landscape', 126, 27, 8, 110, 19],
    ['desktop-1366', 113, 31, 9, 95, 22],
    ['desktop-1920, desktop-2560 and 3840×2160', 106, 29, 8, 90, 21],
    ['the e2e page, 1280×720 at DPR 1', 106, 28, 8, 90, 20],
    ['the 320×569 pin at DPR 1.5', 75, 67, 12, 51, 55],
    ['the 360×640 pin at DPR 1.5', 75, 75, 12, 51, 63],
    ['the 640×360 pin at DPR 1.5', 160, 40, 12, 136, 28],
    ['the 568×320 pin at DPR 2', 160, 49, 12, 136, 37],
    ['the 568×270 pin at DPR 2', 160, 41, 12, 136, 29],
    ['the folded Fold, 280×653 at DPR 3', 70, 76, 11, 48, 65],
    ['the 1366×216 stage', 113, 9, 3, 107, 6],
    ['the 1366×240 stage and the 1366×262 page', 113, 10, 3, 107, 7],
    ['5120×1440 at DPR 1', 106, 14, 4, 98, 10],
    ['11520×2160 at DPR 1', 101, 9, 3, 95, 6],
  ];

  it('on every page grid: 30% of the rows, at most 12, below the edge marks and right of the weapon; 3 rows on the 9-10-row grids', () => {
    for (const [name, cols, rows, h, c0, r0] of PAGE_GRIDS) expect(rectOf(cols, rows), `${name} ${cols}×${rows}`).toEqual({ c0, r0, h });
    // 2560×262 and 3840×262 (5 and 3 rows) have no weapon, so no map.
    for (const rows of [5, 3]) expect(rectOf(106, rows).h, `106×${rows}`).toBe(0);
  });

  it('on every preset’s own grid (the replays’, the goldens’ and the flash gate’s)', () => {
    const want: Readonly<Record<string, number>> = {
      'iphone11-portrait': 11,
      'iphone11-landscape': 10,
      'iphone11-landscape-safe': 10,
      'iphonese2-portrait': 9,
      'iphonese2-landscape': 9,
      'pixel4a-portrait': 9,
      'pixel4a-landscape': 9,
      'a51-portrait': 9,
      'a51-landscape': 6,
      'a51-landscape-nav': 9,
      'motog7play-portrait': 9,
      'motog7play-landscape': 9,
      'a10-portrait': 9,
      'a10-landscape': 9,
      'desktop-1366': 9,
      'desktop-1920': 9,
      'desktop-2560': 9,
    };
    expect(Object.keys(want)).toEqual([...LAYOUT_PRESET_IDS]);
    for (const id of LAYOUT_PRESET_IDS) {
      const { cols, rows } = presetLayout(id)!;
      const h = want[id] ?? 0;
      expect(rectOf(cols, rows), id).toEqual({ c0: cols - 2 * h, r0: rows - h, h });
    }
  });

  it('the plate: 12 font px a map row, so 36 to 144 px; 3 px a world cell, 2 on plates under 72 px; the disc’s radius in world cells', () => {
    expect([MAP_ROWS_MIN, MAP_ROWS_MAX, MAP_MAX]).toEqual([3, 12, 144]);
    expect([MAP_K, MAP_K_SMALL]).toEqual([3, 2]);
    const radius = (h: number): number => mapRadius(12 * h) / mapScale(12 * h);
    expect([3, 4, 5].map((h) => mapScale(12 * h))).toEqual([2, 2, 2]);
    expect([6, 8, 9, 11, 12].map((h) => mapScale(12 * h))).toEqual([3, 3, 3, 3, 3]);
    expect([3, 4, 6, 8, 9, 11, 12].map((h) => Math.round(radius(h) * 10) / 10)).toEqual([7, 10, 10.7, 14.7, 16.7, 20.7, 22.7]);
    for (let h = MAP_ROWS_MIN; h <= MAP_ROWS_MAX; h++) expect(mapRadius(12 * h)).toBe(6 * h - BORDER_FONT_PX - 1);
  });

  it('never over a weapon’s footprint at its size (the fist’s included), the aim mark’s cells or an edge mark’s cell; flush with the corner; none under 9 rows or 40 columns', () => {
    const bad: string[] = [];
    let maps = 0;
    for (let rows = 1; rows <= 120; rows++) {
      for (let cols = 1; cols <= 240; cols++) {
        const { c0, r0, h } = rectOf(cols, rows);
        const size = weaponSize(cols, rows);
        if (rows < 9 || cols < 40 || size < 0) {
          if (h !== 0) bad.push(`${cols}×${rows}: a map with no weapon`);
          continue;
        }
        if (h < 3 || h > Math.max(3, Math.min(12, Math.floor((rows * 3) / 10)))) bad.push(`${cols}×${rows}: h ${h}`);
        if (c0 + 2 * h !== cols || r0 + h !== rows) bad.push(`${cols}×${rows}: not flush with the corner`);
        maps++;
        const inSquare = (c: number, r: number): boolean => c >= c0 && r >= r0;
        for (const weapon of [1, 2, 3]) {
          const p = WEAPON_PIECES[weapon]![size]!;
          const left = (cols - p.w) >> 1;
          for (let c = 0; c < p.w; c++) for (let r = p.top[c] ?? p.h; r < p.h; r++) if (inSquare(left + c, rows - p.h + r)) bad.push(`${cols}×${rows}: weapon ${weapon} (${left + c}, ${rows - p.h + r})`);
        }
        for (const [c, r] of aimMarkCells(cols, rows)) if (inSquare(c, r)) bad.push(`${cols}×${rows}: aim (${c}, ${r})`);
        for (let slot = 0; slot < WARN_MAX; slot++) for (const c of [0, cols - 1]) if (inSquare(c, edgeMarkRow(rows, slot))) bad.push(`${cols}×${rows}: edge mark ${slot}`);
        if (bad.length > 20) break;
      }
    }
    expect(bad).toEqual([]);
    expect(maps).toBeGreaterThan(20_000);
  });

  it('no map with no weapon (the Session passes no width with a probe view)', () => {
    expect(mapRect(106, 29, 0, createMapRect())).toEqual({ c0: 106, r0: 29, h: 0 });
  });
});

describe('the marks: each kind its own shape, upright', () => {
  it('as drawn: a 2×2 dot; + = and a shield; ! ? & ; the notched arrowhead; and a locked door’s two bars around its key’s sign', () => {
    expect(rowsOf(MARK_ENEMY)).toEqual(['##', '##']);
    expect(MARK_PICKUP.map(rowsOf)).toEqual([
      ['..#..', '..#..', '#####', '..#..', '..#..'],
      ['#####', '.....', '.....', '#####'],
      ['#####', '#...#', '#...#', '.#.#.', '..#..'],
      ['#', '#', '#', '.', '#'],
      ['##.', '..#', '.#.', '...', '.#.'],
      ['.#.', '#.#', '.#.', '#.#', '.##'],
    ]);
    expect(rowsOf(MARK_PLAYER)).toEqual(['..#..', '.###.', '#####', '##.##']);
    expect(MARK_BARS.map(rowsOf)).toEqual([
      ['#...#', '#...#', '#...#', '#...#', '#...#'],
      ['#.....#', '#.....#', '#.....#', '#.....#', '#.....#'],
      ['#.....#', '#.....#', '#.....#', '#.....#', '#.....#'],
    ]);
    const door = (key: number): string[] => {
      const s = shape(...doorMarks(key).map(([m]) => m));
      const bars = MARK_BARS[key - 1]!;
      const { u0, t0 } = stamped(bars, 0, 0);
      return Array.from({ length: bars.h }, (_, r) => Array.from({ length: bars.w }, (_, c) => (s.has(`${u0 + c},${t0 + r}`) ? '#' : '.')).join(''));
    };
    expect([1, 2, 3].map(door)).toEqual([
      ['#.#.#', '#.#.#', '#.#.#', '#...#', '#.#.#'],
      ['#.##..#', '#...#.#', '#..#..#', '#.....#', '#..#..#'],
      ['#..#..#', '#.#.#.#', '#..#..#', '#.#.#.#', '#..##.#'],
    ]);
  });

  it('every two kinds differ by at least 3 px at the best 1-px shift (the closest, key 1 and key 2, by 3); each key differs from its own locked door by its 10 bar pixels', () => {
    expect(SHAPES).toHaveLength(11);
    expect(closePairs(SHAPES, 3)).toEqual([]);
    expect(shapeDistance(SHAPES[4]![1], SHAPES[5]![1])).toBe(3);
    for (let key = 1; key <= 3; key++) expect(shapeDistance(SHAPES[3 + key]![1], SHAPES[7 + key]![1]), `key ${key}`).toBe(10);
  });

  it('no mark is a wall’s line: none is one straight unbroken row or column of pixels', () => {
    for (const [name, s] of SHAPES) {
      const pts = [...s].map((k) => k.split(',').map(Number) as [number, number]);
      const rows = new Set(pts.map(([, t]) => t));
      const cols = new Set(pts.map(([u]) => u));
      const straight = (rows.size === 1 && cols.size === pts.length && Math.max(...cols) - Math.min(...cols) === pts.length - 1) || (cols.size === 1 && rows.size === pts.length && Math.max(...rows) - Math.min(...rows) === pts.length - 1);
      expect(straight, name).toBe(false);
    }
  });

  it('the controls: two equal bitmaps, the stemmed arrow beside the health cross and a locked door drawn as its key’s sign alone each fail', () => {
    expect(closePairs([...SHAPES, ['the enemy again', shape(MARK_ENEMY)]], 3)).toEqual(['enemy vs the enemy again']);
    const stemmed = shape(markOf(['..#..', '.###.', '#####', '..#..', '..#..']));
    expect(shapeDistance(stemmed, SHAPES[1]![1]), 'the stemmed arrow and the health cross').toBe(2);
    expect(closePairs([...SHAPES.filter(([n]) => n !== 'the arrowhead'), ['the stemmed arrow', stemmed]], 3)).toEqual(['health + vs the stemmed arrow']);
    for (let key = 1; key <= 3; key++) expect(shapeDistance(SHAPES[3 + key]![1], shape(MARK_PICKUP[PickupKind.key1 + key - 1]!)), `key ${key}`).toBeLessThan(10);
  });
});

describe('the colours: ten palette entries, none new, and their weights', () => {
  it('walls stone 2, doors wood 2, the rim metal 1, the arrowhead marker 3, gunners threatA 0, spitters threatB 0, pickups pickup 1, keys keyA 3, keyB 0 and keyC 0 (a plate value is the entry + 1)', () => {
    const entry = (family: number, shade: number): number => family * SHADES + shade + 1;
    expect([MAP_WALL, MAP_DOOR, MAP_RIM, MAP_PLAYER, MAP_PICKUP]).toEqual([entry(Family.stone, 2), entry(Family.wood, 2), entry(Family.metal, 1), entry(Family.marker, 3), entry(Family.pickup, 1)]);
    expect(MAP_KEY).toEqual([entry(Family.keyA, 3), entry(Family.keyB, 0), entry(Family.keyC, 0)]);
    expect(MAP_CREATURE[Species.hitscan]).toBe(entry(Family.threatA, 0));
    expect(MAP_CREATURE[Species.projectile]).toBe(entry(Family.threatB, 0));
    expect([MAP_WALL, MAP_DOOR, MAP_RIM, MAP_PLAYER, MAP_PICKUP, ...MAP_KEY, ...MAP_CREATURE].map(hexOf)).toEqual([
      '#575e66',
      '#6e5942',
      '#36454e',
      '#ffffff',
      '#54a859',
      '#6197cd',
      '#72dee4',
      '#ad98d5',
      '#eb8b39',
      '#ed7bab',
    ]);
    expect([...MAP_VALUES].sort((a, b) => a - b)).toEqual([MAP_WALL, MAP_DOOR, MAP_RIM, MAP_PLAYER, MAP_PICKUP, ...MAP_KEY, ...MAP_CREATURE].sort((a, b) => a - b));
  });

  it('each changing value weighs its luminance in the brightest of the 8 palette rows, per mille, rounded up; the rim and the arrowhead never change and weigh 0', () => {
    expect(LUMA_ROWS.map(([n]) => n)).toEqual(['color', 'mono', 'threat default', 'threat deutan', 'threat protan', 'threat tritan', 'cvd p', 'cvd d', 'cvd t']);
    const ascending = (a: number, b: number): number => a - b;
    expect(MAP_WEIGHTS.map(([v]: readonly [number, number]) => v).sort(ascending)).toEqual(MAP_VALUES.filter((v: number) => v !== MAP_RIM && v !== MAP_PLAYER).sort(ascending));
    for (const [v, w] of MAP_WEIGHTS) expect(w, `value ${v}`).toBe(Math.ceil(yMax(v) * 1000));
    expect(weightFailures(MAP_WEIGHTS)).toEqual([]);
    const byValue = new Map(MAP_WEIGHTS);
    expect([MAP_WALL, MAP_DOOR, MAP_PICKUP, ...MAP_KEY, ...MAP_CREATURE].map((v) => byValue.get(v))).toEqual([112, 113, 338, 311, 674, 372, 395, 409]);
    const p = createMapPlate(1);
    expect(Array.from(p.wt)).toEqual(Array.from({ length: 65 }, (_, v) => byValue.get(v) ?? 0));
  });

  it('the control: a weight one below its luminance fails', () => {
    const planted = MAP_WEIGHTS.map(([v, w]: readonly [number, number]) => [v, v === MAP_KEY[1] ? w - 1 : w] as const);
    expect(weightFailures(planted)).toEqual([`value ${MAP_KEY[1]}: 673 < ${(yMax(MAP_KEY[1]!) * 1000).toFixed(1)}`]);
  });
});

describe('drawMap: the disc, the rim and the arrowhead', () => {
  const lv = committed('typesetter-test');
  const kinds = roomKinds(lv.grid);
  const live = createWorld(lv).grid;
  const picks = pickupView(levelPickups(lv));
  const SPOTS: readonly [number, number][] = [
    [3.5, 6.5],
    [40.5, 14.5],
    [41.5, 22.5],
    [54.5, 26.5],
    [63.5, 45.5],
  ];

  it('size 0 draws nothing', () => {
    const p = plateOf(0, kinds.length);
    p.px.fill(7);
    drawMap(p, kinds, live, { x: 3.5, y: 6.5, eyeZ: 0.5 }, { yaw: 0 }, NO_ACTORS, NO_PICKUPS);
    expect(p.px.every((v: number) => v === 7)).toBe(true);
  });

  it('nothing in the frame border’s band; the rim at BORDER_FONT_PX, a ring of its own colour; everything else on the disc inside it', () => {
    const bad: string[] = [];
    for (let h = MAP_ROWS_MIN; h <= MAP_ROWS_MAX; h++) {
      const s = 12 * h;
      const p = plateOf(s, kinds.length);
      for (const [x, y] of SPOTS) {
        for (let deg = 0; deg < 360; deg += 30) {
          const px = draw(p, kinds, live, x, y, deg, NO_ACTORS, picks);
          const at = `${s} px from (${x}, ${y}) at ${deg}°`;
          for (let t = 0; t < s; t++) {
            for (let u = 0; u < s; u++) {
              const v = px[t * s + u] ?? 0;
              const edge = Math.min(u, t, s - 1 - u, s - 1 - t);
              if (edge < BORDER_FONT_PX && v !== 0) bad.push(`${at}: (${u}, ${t}) in the band`);
              if ((v === MAP_RIM) !== onRim(s, u, t)) bad.push(`${at}: (${u}, ${t}) value ${v} on the rim's ring: ${onRim(s, u, t)}`);
              if (v !== 0 && v !== MAP_RIM && (!onDisc(s, u, t) || edge < BORDER_FONT_PX + 1)) bad.push(`${at}: (${u}, ${t}) off the disc`);
            }
          }
          // Through the middle the rim is the 4th pixel from each edge.
          const mid = s / 2;
          if (![px[mid * s + BORDER_FONT_PX], px[mid * s + s - 1 - BORDER_FONT_PX], px[BORDER_FONT_PX * s + mid], px[(s - 1 - BORDER_FONT_PX) * s + mid]].every((v) => v === MAP_RIM)) bad.push(`${at}: the rim off index ${BORDER_FONT_PX}`);
          if (bad.length > 20) break;
        }
      }
    }
    expect(bad).toEqual([]);
  });

  it('the arrowhead: white at the centre, pointing up, in a black halo; it and the rim the same at every heading and spot', () => {
    const tip = ['0,-2', '-1,-1', '0,-1', '1,-1', '-2,0', '-1,0', '0,0', '1,0', '2,0', '-2,1', '-1,1', '1,1', '2,1'].sort();
    for (const s of [36, 108, 144]) {
      const p = plateOf(s, kinds.length);
      const c = s / 2;
      let first: Buffer | null = null;
      const fixed: number[] = [];
      for (let t = 0; t < s; t++) for (let u = 0; u < s; u++) if (onRim(s, u, t) || inHalo(MARK_PLAYER, c - 2, c - 2, u, t)) fixed.push(t * s + u);
      const bad: string[] = [];
      for (const [x, y] of SPOTS) {
        for (let deg = 0; deg < 360; deg += 5) {
          const px = draw(p, kinds, live, x, y, deg, NO_ACTORS, picks);
          const white: string[] = [];
          for (let i = 0; i < s * s; i++) if (px[i] === MAP_PLAYER) white.push(`${(i % s) - c},${Math.floor(i / s) - c}`);
          // The tip on the column right of the centre line, the notch under it: 5 columns by 4 rows from (c − 2, c − 2).
          if (white.sort().join(' ') !== tip.join(' ')) bad.push(`${s} px from (${x}, ${y}) at ${deg}°: ${white.join(' ')}`);
          const now = Buffer.from(Uint8Array.from(fixed, (i) => px[i] ?? 0));
          if (first === null) first = now;
          else if (!now.equals(first)) bad.push(`${s} px from (${x}, ${y}) at ${deg}°: a fixed pixel changed`);
        }
      }
      expect(bad, `${s} px`).toEqual([]);
      expect(first!.filter((v) => v === MAP_RIM).length).toBeGreaterThan(4 * (s / 2 - 4));
      expect(first!.filter((v) => v === MAP_PLAYER).length).toBe(13);
    }
  });

  it('heading-up: a creature ahead is above the centre, one on the player’s right is right of it, at 3 px a world cell (2 on a 36-px plate)', () => {
    const arena = committed('stress-arena');
    const ak = roomKinds(arena.grid);
    const ag = createWorld(arena).grid;
    for (const s of [108, 36]) {
      const k = s === 108 ? 3 : 2;
      const p = plateOf(s, ak.length);
      for (let deg = 0; deg < 360; deg += 45) {
        const th = (deg * Math.PI) / 180;
        const fx = Math.round(Math.cos(th) * 1e6) / 1e6;
        const fy = Math.round(Math.sin(th) * 1e6) / 1e6;
        // 4 cells ahead, and 4 cells to the right (the facing turned a quarter clockwise on the map: y is south).
        const ahead = { x: 16 + 4 * fx, y: 16 + 4 * fy, species: Species.hitscan };
        const right = { x: 16 - 4 * fy, y: 16 + 4 * fx, species: Species.projectile };
        const px = draw(p, ak, ag, 16, 16, deg, actorView([ahead, right]), NO_PICKUPS);
        const centre = (v: number): [number, number] => {
          const pts: [number, number][] = [];
          for (let i = 0; i < s * s; i++) if (px[i] === v) pts.push([i % s, Math.floor(i / s)]);
          expect(pts, `${s} px ${deg}° value ${v}`).toHaveLength(4);
          return [pts.reduce((a, [u]) => a + u, 0) / 4 + 0.5, pts.reduce((a, [, t]) => a + t, 0) / 4 + 0.5];
        };
        const [ua, ta] = centre(MAP_CREATURE[Species.hitscan]!);
        const [ur, tr] = centre(MAP_CREATURE[Species.projectile]!);
        // Each dot's centre within a pixel of where the transform puts it.
        expect(Math.abs(ua - s / 2), `${s} px ${deg}° ahead`).toBeLessThanOrEqual(1);
        expect(Math.abs(ta - (s / 2 - 4 * k)), `${s} px ${deg}° ahead`).toBeLessThanOrEqual(1);
        expect(Math.abs(ur - (s / 2 + 4 * k)), `${s} px ${deg}° right`).toBeLessThanOrEqual(1);
        expect(Math.abs(tr - s / 2), `${s} px ${deg}° right`).toBeLessThanOrEqual(1);
      }
    }
  });

  it('the same inputs, the same plate: a plate whose depths were searched from elsewhere draws what a fresh one does', () => {
    const a = plateOf(108, kinds.length);
    const b = plateOf(108, kinds.length);
    draw(b, kinds, live, 63.5, 45.5, 0);
    for (const [x, y] of SPOTS) {
      a.at = -1;
      a.depth.fill(UNREACHED);
      const fresh = Buffer.from(draw(a, kinds, live, x, y, 33, NO_ACTORS, picks));
      expect(Buffer.from(draw(b, kinds, live, x, y, 33, NO_ACTORS, picks)).equals(fresh), `(${x}, ${y})`).toBe(true);
      expect(Buffer.from(draw(a, kinds, live, x, y, 33, NO_ACTORS, picks)).equals(fresh), `(${x}, ${y}) again`).toBe(true);
    }
  });
});

describe('drawMap: walls, doors and locked doors', () => {
  // North up (270°), the player on a cell corner: cell (x, y) covers plate px c + 3(x − 3) .. c + 3(x − 2) across.
  const PLAN = [
    '#############',
    '#....#......#',
    '#....=......#',
    '#....#......#',
    '#....!......#',
    '#....#......#',
    '#############',
  ];
  const lv = planLevel(PLAN, ['player 3 3 0']);
  const kinds = roomKinds(lv.grid);
  const live = createWorld(lv).grid;
  const DOOR = 2 * 13 + 5;
  const LOCKED = 4 * 13 + 5;
  const s = 108;
  const c = s / 2;
  /** The plate pixel at cell (x, y)'s top-left corner, north up from (3, 3). */
  const P = (x: number, y: number): number => (c + 3 * (y - 3)) * s + c + 3 * (x - 3);

  it('a wall is a 1-px line on each side of a shown cell that faces rock', () => {
    const px = draw(plateOf(s, kinds.length), kinds, live, 3, 3, 270);
    const bad: string[] = [];
    // The west wall of the left room, x = 1, from y = 1 to 6: the column c − 6 from row c − 6 to c + 9; the column
    // beside it, inside the room, black between the north and south walls.
    for (let t = c - 6; t <= c + 9; t++) {
      if (px[t * s + c - 6] !== MAP_WALL) bad.push(`(${c - 6}, ${t})`);
      if (t > c - 6 && t < c + 9 && px[t * s + c - 5] !== 0) bad.push(`(${c - 5}, ${t}) inside`);
      if (px[t * s + c - 7] !== 0) bad.push(`(${c - 7}, ${t}) in the rock`);
    }
    // The room's north wall, y = 1.
    for (let u = c - 6; u <= c + 6; u++) if (px[(c - 6) * s + u] !== MAP_WALL) bad.push(`(${u}, ${c - 6})`);
    expect(bad).toEqual([]);
  });

  it('a shut door fills its cell in door brown; an open one is a gap between its jambs', () => {
    const shut = draw(plateOf(s, kinds.length), kinds, live, 3, 3, 270);
    const block = Array.from({ length: 16 }, (_, i) => shut[P(5, 2) + Math.floor(i / 4) * s + (i % 4)] ?? 0);
    // Its four sides and the lines across it, all of its 4 × 4 px; the wall lines of the rock's sides below it end
    // on its two lower corners.
    expect(block.filter((v) => v === 0)).toEqual([]);
    expect(block.filter((v) => v === MAP_DOOR).length).toBeGreaterThanOrEqual(14);
    const open = draw(plateOf(s, kinds.length), kinds, opened(live, [DOOR]), 3, 3, 270);
    const bad: string[] = [];
    for (let t = 1; t <= 2; t++) for (let u = 0; u <= 3; u++) if (open[P(5, 2) + t * s + u] !== 0) bad.push(`(${u}, ${t}) inside the open door`);
    // Its jambs: the cells north and south of it are rock, so its north and south sides are wall lines.
    for (let u = 0; u <= 3; u++) if (open[P(5, 2) + u] !== MAP_WALL || open[P(5, 3) + u] !== MAP_WALL) bad.push(`jamb column ${u}`);
    expect(bad).toEqual([]);
  });

  it('a shut locked door is its key’s sign in the key’s colour between two door-brown bars, upright at every heading; open, a gap', () => {
    const bad: string[] = [];
    for (let deg = 0; deg < 360; deg += 15) {
      const px = draw(plateOf(s, kinds.length), kinds, live, 3, 3, deg);
      const [u, t] = platePoint(s, 3, 3, yawOfDeg(deg), 5.5, 4.5);
      for (const [m, v] of doorMarks(1)) for (const [a, b] of stamped(m, u, t).ink) if (px[b * s + a] !== v) bad.push(`${deg}° (${a}, ${b}) not ${v}`);
      if (px.filter((v) => v === MAP_KEY[0]).length !== 4) bad.push(`${deg}°: key 1’s colour off its sign`);
    }
    expect(bad).toEqual([]);
    const open = draw(plateOf(s, kinds.length), kinds, opened(live, [LOCKED]), 3, 3, 270);
    expect(open.filter((v) => v === MAP_KEY[0])).toHaveLength(0);
    for (let t = 1; t <= 2; t++) for (let u = 0; u <= 3; u++) expect(open[P(5, 4) + t * s + u], `(${u}, ${t})`).toBe(0);
  });

  it('a shut door’s block has no black pixel inside its turned cell at any of 72 headings', () => {
    const p = plateOf(s, kinds.length);
    const bad: string[] = [];
    for (let deg = 0; deg < 360; deg += 5) {
      const px = draw(p, kinds, live, 3, 3, deg);
      const sn = Math.sin((deg * Math.PI) / 180);
      const cs = Math.cos((deg * Math.PI) / 180);
      let inside = 0;
      for (let t = 0; t < s; t++) {
        for (let u = 0; u < s; u++) {
          // The pixel's centre back in the world (the transform inverted).
          const a = (u + 0.5 - c) / 3;
          const b = (c - (t + 0.5)) / 3;
          const x = 3 + b * cs - a * sn;
          const y = 3 + a * cs + b * sn;
          if (x <= 5.02 || x >= 5.98 || y <= 2.02 || y >= 2.98) continue;
          inside++;
          if (px[t * s + u] === 0) bad.push(`${deg}° (${u}, ${t})`);
        }
      }
      if (inside < 4) bad.push(`${deg}°: ${inside} pixels inside`);
    }
    expect(bad).toEqual([]);
  });
});

describe('the keys room: its locked doors and the closets behind them', () => {
  const lv = committed('typesetter-test');
  const kinds = roomKinds(lv.grid);
  const live = createWorld(lv).grid;
  const DOORS = keyDoorsOf(lv.grid);
  const at = (d: { cx: number; cy: number }): number => d.cy * live.w + d.cx;
  const PICKS = levelPickups(lv);
  const NAMES = ['health', 'ammo', 'armor', 'key 1', 'key 2', 'key 3'];

  it('the level: doors ! ? & at (37, 28), (41, 28) and (45, 28); keys in the room, health, ammo and armor in the closets 2 cells behind them', () => {
    expect(DOORS).toEqual([
      { cx: 37, cy: 28, key: 1 },
      { cx: 41, cy: 28, key: 2 },
      { cx: 45, cy: 28, key: 3 },
    ]);
    expect(PICKS).toEqual([
      { x: 35.5, y: 20.5, kind: PickupKind.key1 },
      { x: 37.5, y: 30.5, kind: PickupKind.health },
      { x: 39.5, y: 20.5, kind: PickupKind.key2 },
      { x: 41.5, y: 30.5, kind: PickupKind.ammo },
      { x: 43.5, y: 20.5, kind: PickupKind.key3 },
      { x: 45.5, y: 30.5, kind: PickupKind.armor },
    ]);
  });

  /** For a plate drawn at 24 headings from (x, y): the door-brown pixels, the key-colour pixels, the others, and those touching a wall pixel. */
  function touches(size: number, x: number, y: number, pickups: PickupView): { bars: number; signs: number; others: number; touch: string[] } {
    const p = plateOf(size, kinds.length);
    let bars = 0;
    let signs = 0;
    let others = 0;
    const touch: string[] = [];
    for (let deg = 0; deg < 360; deg += 15) {
      const px = draw(p, kinds, live, x, y, deg, NO_ACTORS, pickups);
      for (let t = 1; t < size - 1; t++) {
        for (let u = 1; u < size - 1; u++) {
          const v = px[t * size + u] ?? 0;
          if (v === 0 || v === MAP_WALL || v === MAP_RIM || v === MAP_PLAYER) continue;
          if (v === MAP_DOOR) bars++;
          else if (MAP_KEY.includes(v)) signs++;
          else others++;
          const n = [px[t * size + u - 1], px[t * size + u + 1], px[(t - 1) * size + u], px[(t + 1) * size + u]];
          if (n.includes(MAP_WALL)) touch.push(`${size} px ${deg}° (${u}, ${t}) value ${v}`);
        }
      }
    }
    return { bars, signs, others, touch };
  }

  it('no bar or sign pixel of a locked door touches a wall pixel at 24 headings: 720 bar and 408 sign pixels at 108 px, 661 and 407 at 36 px, from (41.5, 25.5)', () => {
    expect(touches(108, 41.5, 25.5, NO_PICKUPS)).toEqual({ bars: 720, signs: 408, others: 0, touch: [] });
    expect(touches(36, 41.5, 25.5, NO_PICKUPS)).toEqual({ bars: 661, signs: 407, others: 0, touch: [] });
  });

  it('with the level’s pickups too, no pickup pixel and no locked door’s pixel touches a wall pixel, from five spots in the room', () => {
    for (const [x, y] of [
      [41.5, 25.5],
      [41.5, 22.5],
      [41.5, 24.5],
      [40.5, 26.5],
      [37.5, 26.5],
    ] as const) {
      for (const size of [108, 36]) {
        const r = touches(size, x, y, pickupView(PICKS));
        expect(r.touch, `(${x}, ${y}) at ${size} px`).toEqual([]);
        if (size === 108) expect(r.others, `(${x}, ${y}) at ${size} px: the closets’ pickups drawn`).toBeGreaterThan(0);
      }
    }
  });

  type MarkStat = { poses: number; hit: number; worst: number; ink: number; bars: number; sign: number };

  /**
   * Marks that meet: from each spot at 24 headings, each locked door alone (the others open, no pickup) and each
   * pickup alone (every door open), its ink taken as that plate less a plate with no mark at all, then looked up in
   * the full plate (`grid`'s doors, every pickup there), counted where all its ink lies 2 px or more inside the
   * disc's edge. For each mark: the poses counted, those that lost ink, the most lost, its ink, and (a door) the poses
   * that lost a bar pixel or a sign pixel.
   */
  function marksThatMeet(size: number, spots: readonly (readonly [number, number])[], grid: WorldGrid = live): Map<string, MarkStat> {
    const full = plateOf(size, kinds.length);
    const base = plateOf(size, kinds.length);
    const solo = plateOf(size, kinds.length);
    const allOpen = opened(live, DOORS.map(at));
    const r = radiusOf(size);
    const stat = new Map<string, MarkStat>();
    const items: [string, WorldGrid, PickupView][] = [
      ...DOORS.map((d, n) => [`locked door ${n + 1}`, opened(live, DOORS.filter((e) => e !== d).map(at)), NO_PICKUPS] as [string, WorldGrid, PickupView]),
      ...PICKS.map((pk) => [NAMES[pk.kind]!, allOpen, pickupView([pk])] as [string, WorldGrid, PickupView]),
    ];
    for (const [x, y] of spots) {
      for (let deg = 0; deg < 360; deg += 15) {
        const f = draw(full, kinds, grid, x, y, deg, NO_ACTORS, pickupView(PICKS));
        const b = draw(base, kinds, allOpen, x, y, deg);
        for (const [name, g, pv] of items) {
          const o = draw(solo, kinds, g, x, y, deg, NO_ACTORS, pv);
          let ink = 0;
          let lost = 0;
          let barLost = 0;
          let signLost = 0;
          let inside = true;
          for (let i = 0; i < size * size; i++) {
            const v = o[i] ?? 0;
            if (v === 0 || v === b[i]) continue;
            if (dist2(size, i % size, Math.floor(i / size)) > (r - 2) * (r - 2)) {
              inside = false;
              break;
            }
            ink++;
            if (f[i] !== v) {
              lost++;
              if (v === MAP_DOOR) barLost++;
              else if (name.startsWith('locked')) signLost++;
            }
          }
          if (!inside || ink === 0) continue;
          const st = stat.get(name) ?? { poses: 0, hit: 0, worst: 0, ink, bars: 0, sign: 0 };
          st.poses++;
          if (lost > 0) st.hit++;
          st.worst = Math.max(st.worst, lost);
          if (barLost > 0) st.bars++;
          if (signLost > 0) st.sign++;
          stat.set(name, st);
        }
      }
    }
    return stat;
  }

  const THREE: readonly [number, number][] = [
    [41.5, 24.5],
    [41.5, 22.5],
    [40.5, 26.5],
  ];

  it('marks that meet, at 108 px: every shut locked door keeps every pixel, bars and sign (0 of 216 door-poses), in front of its closet’s pickup, which loses an edge or a corner', () => {
    const stat = marksThatMeet(108, THREE);
    expect([1, 2, 3].map((n) => stat.get(`locked door ${n}`))).toEqual([
      { poses: 72, hit: 0, worst: 0, ink: 14, bars: 0, sign: 0 },
      { poses: 72, hit: 0, worst: 0, ink: 15, bars: 0, sign: 0 },
      { poses: 72, hit: 0, worst: 0, ink: 18, bars: 0, sign: 0 },
    ]);
    expect(['ammo', 'armor', 'health'].map((n) => [n, stat.get(n)?.poses, stat.get(n)?.hit, stat.get(n)?.worst, stat.get(n)?.ink])).toEqual([
      ['ammo', 72, 42, 4, 10],
      ['armor', 72, 54, 4, 12],
      ['health', 72, 28, 1, 9],
    ]);
    for (const n of ['key 1', 'key 2', 'key 3']) expect([n, stat.get(n)?.hit]).toEqual([n, 0]);
  });

  it('marks that meet, at 36 px (2 px a cell): door 1 keeps every pixel, door 2 loses at most 5 of its 15 in at most 16 of 48 poses, bar pixels only, the closets’ ammo at most 8 of 10 and health at most 6 of 9 while their doors are shut', () => {
    const stat = marksThatMeet(36, THREE);
    expect(stat.get('locked door 1')).toMatchObject({ poses: 24, hit: 0, worst: 0, ink: 14 });
    const door2 = stat.get('locked door 2');
    expect(door2).toMatchObject({ poses: 48, ink: 15, sign: 0 });
    // Doors 4 cells apart are 8 px apart here: door 3's halo, stamped after it, clips its near bar at some headings.
    expect(door2!.hit).toBeGreaterThan(0);
    expect(door2!.hit).toBeLessThanOrEqual(16);
    expect(door2!.worst).toBeLessThanOrEqual(5);
    expect(door2!.bars).toBe(door2!.hit);
    expect(stat.get('locked door 3')).toBeUndefined();
    expect(stat.get('ammo')).toMatchObject({ poses: 24, hit: 24, worst: 8, ink: 10 });
    expect(stat.get('health')).toMatchObject({ poses: 15, hit: 15, worst: 6, ink: 9 });
    for (const n of ['key 2', 'key 3']) expect([n, stat.get(n)?.hit]).toEqual([n, 0]);
  });

  it('each closet’s pickup is whole once its door opens, at 108 and 36 px', () => {
    const allOpen = opened(live, DOORS.map(at));
    for (const size of [108, 36]) {
      const stat = marksThatMeet(size, THREE, allOpen);
      for (const n of ['ammo', 'armor', 'health']) if (stat.has(n)) expect([n, stat.get(n)?.hit], `${size} px`).toEqual([n, 0]);
      expect(stat.get('ammo')?.poses, `${size} px`).toBeGreaterThan(0);
    }
  });

  const FIVE: readonly [number, number][] = [...THREE, [37.5, 26.5], [45.5, 25.5]];

  it('the cap, close to the closets at 108 px: where a door’s bright sign, a bar and the closet’s pickup share a plate cell, the cell loses its door pixels, a whole bar, in 6 of 360 door-poses from five spots', () => {
    const stat = marksThatMeet(108, FIVE);
    expect([1, 2, 3].map((n) => stat.get(`locked door ${n}`))).toEqual([
      { poses: 120, hit: 0, worst: 0, ink: 14, bars: 0, sign: 0 },
      { poses: 120, hit: 2, worst: 5, ink: 15, bars: 2, sign: 0 },
      { poses: 120, hit: 4, worst: 5, ink: 18, bars: 4, sign: 0 },
    ]);
  });

  it('the cap at 36 px: door 2 loses a whole bar in 16 of its 48 poses from the three spots, the sign never', () => {
    expect(marksThatMeet(36, THREE).get('locked door 2')).toEqual({ poses: 48, hit: 16, worst: 5, ink: 15, bars: 16, sign: 0 });
  });
});

describe('two rooms deep: what the plate draws', () => {
  // A (the start) – a gap – B – a mouth – the corridor C – a mouth – D: B one link away, C two, D three; all inside
  // the 144-px plate's disc (22.7 cells) from (4, 3).
  const PLAN = [
    '#########################',
    '#.....#.....######......#',
    '#...........cccccc......#',
    '#.....#.....######......#',
    '#.....#.....######......#',
    '#.....#.....######......#',
    '#########################',
  ];
  const lv = planLevel(PLAN, ['player 4 3 0']);
  const kinds = roomKinds(lv.grid);
  const live = createWorld(lv).grid;
  const w = lv.grid.w;
  const S = 144;
  const cells = (x0: number, x1: number, y0: number, y1: number): number[] => {
    const out: number[] = [];
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) out.push(y * w + x);
    return out;
  };
  const B = cells(7, 11, 1, 5);
  const C = cells(12, 17, 2, 2);
  const D = cells(18, 23, 1, 5);

  /** A plate drawn with these depths (0 for every open cell, UNREACHED for `hidden`), as if searched from the player's cell. */
  function drawnWith(hidden: readonly number[], deg: number): Uint8Array {
    const p = plateOf(S, kinds.length);
    p.at = 3 * w + 4;
    for (let i = 0; i < kinds.length; i++) p.depth[i] = kinds[i] === 0 ? UNREACHED : 0;
    for (const i of hidden) p.depth[i] = UNREACHED;
    return draw(p, kinds, live, 4, 3, deg);
  }
  /** The pixels set in a and not in b. */
  const only = (a: Uint8Array, b: Uint8Array): number[] => [...a.keys()].filter((i) => a[i] !== 0 && b[i] === 0);

  it('the rooms: B a room one link away, C a corridor two links away, D a room three links away', () => {
    const kindsOf = (list: readonly number[]): number[] => [...new Set(list.map((i) => kinds[i] ?? -1))];
    expect([kindsOf(B), kindsOf(C), kindsOf(D)]).toEqual([[1], [2], [1]]);
  });

  it('a room three links away draws no pixel inside the disc; the rooms one and two links away draw their walls', () => {
    const bad: string[] = [];
    for (let deg = 0; deg < 360; deg += 30) {
      const px = draw(plateOf(S, kinds.length), kinds, live, 4, 3, deg);
      const all = drawnWith([], deg);
      const dPx = only(all, drawnWith(D, deg));
      if (dPx.length < 40) bad.push(`${deg}°: D draws only ${dPx.length} pixels when shown`);
      for (const i of dPx) if (px[i] !== 0) bad.push(`${deg}°: D's pixel ${i % S}, ${Math.floor(i / S)}`);
      for (const [name, room] of [
        ['B', B],
        ['C', C],
      ] as const) {
        const own = only(all, drawnWith(room, deg));
        if (own.length < 10) bad.push(`${deg}°: ${name} draws only ${own.length} pixels`);
        for (const i of own) if (px[i] !== all[i]) bad.push(`${deg}°: ${name}'s pixel ${i % S}, ${Math.floor(i / S)}`);
      }
    }
    expect(bad.slice(0, 20)).toEqual([]);
  });

  it('every creature and pickup in a shown room draws, out of sight too; none in the room three links away', () => {
    const creatures = [
      { x: 9.5, y: 4.5, species: Species.hitscan }, // B, behind its wall from the start
      { x: 15.5, y: 2.5, species: Species.projectile }, // C
      { x: 21.5, y: 2.5, species: Species.hitscan }, // D
    ];
    const picks = [
      { x: 8.5, y: 1.5, kind: PickupKind.health }, // B
      { x: 12.5, y: 2.5, kind: PickupKind.ammo }, // C
      { x: 20.5, y: 3.5, kind: PickupKind.armor }, // D
    ];
    for (let deg = 0; deg < 360; deg += 45) {
      const px = draw(plateOf(S, kinds.length), kinds, live, 4, 3, deg, actorView(creatures), pickupView(picks));
      const has = (m: MapMark, v: number, x: number, y: number): boolean => stamped(m, ...platePoint(S, 4, 3, yawOfDeg(deg), x, y)).ink.every(([u, t]) => px[t * S + u] === v);
      const count = (v: number): number => px.filter((x) => x === v).length;
      expect(has(MARK_ENEMY, MAP_CREATURE[Species.hitscan]!, 9.5, 4.5), `${deg}°`).toBe(true);
      expect(has(MARK_ENEMY, MAP_CREATURE[Species.projectile]!, 15.5, 2.5), `${deg}°`).toBe(true);
      expect(count(MAP_CREATURE[Species.hitscan]!), `${deg}°: only B’s gunner, not D’s`).toBe(4);
      expect(has(...pickupMark(PickupKind.health), 8.5, 1.5), `${deg}°`).toBe(true);
      expect(has(...pickupMark(PickupKind.ammo), 12.5, 2.5), `${deg}°`).toBe(true);
      expect(count(MAP_PICKUP), `${deg}°: the health and the ammo, not D’s armor`).toBe(9 + 10);
      // D's marks lie well inside the disc: not drawn because D is three links away.
      for (const [x, y] of [
        [21.5, 2.5],
        [20.5, 3.5],
      ] as const) {
        const [u, t] = platePoint(S, 4, 3, yawOfDeg(deg), x, y);
        expect(dist2(S, Math.floor(u), Math.floor(t)), `${deg}°`).toBeLessThan((radiusOf(S) - 4) * (radiusOf(S) - 4));
      }
      const f: LintFrame = { size: S, player: { x: 4, y: 3, yaw: yawOfDeg(deg) }, creatures, pickups: picks, keyDoors: [] };
      expect(plateLint(px, f), `${deg}°`).toEqual([]);
    }
  });
});

describe('the cap: no plate cell can move by the flash step', () => {
  /** The palette rows' luminance tables, by entry. */
  const ROWS = LUMA_ROWS.map(([name, Y]) => [name, Y] as const);
  /**
   * Each 6 × 12 px plate cell (the flash checker's cell over the map) of a drawn plate: its changing pixels' summed
   * weight must be under BUDGET, and their mean luminance under FLASH_DELTA in every palette row (the rim and the
   * arrowhead never change, so they count for nothing). Returns what breaks that, and the heaviest cell's weight.
   */
  function overBudget(p: MapPlate, at: string): { bad: string[]; heaviest: number } {
    const s = p.size;
    const bad: string[] = [];
    let heaviest = 0;
    for (let cy = 0; cy < s; cy += 12) {
      for (let cx = 0; cx < s; cx += 6) {
        let sum = 0;
        const lum = new Float64Array(ROWS.length);
        for (let t = cy; t < cy + 12; t++) {
          for (let u = cx; u < cx + 6; u++) {
            const v = p.px[t * s + u] ?? 0;
            if (v === 0 || v === MAP_RIM || v === MAP_PLAYER) continue;
            sum += p.wt[v] ?? 0;
            ROWS.forEach(([, Y], r) => (lum[r] = (lum[r] ?? 0) + (Y[v - 1] ?? 0) / 72));
          }
        }
        heaviest = Math.max(heaviest, sum);
        if (sum >= BUDGET) bad.push(`${at}: cell (${cx / 6}, ${cy / 12}) weighs ${sum}`);
        ROWS.forEach(([name], r) => {
          if ((lum[r] ?? 0) >= FLASH_DELTA) bad.push(`${at}: cell (${cx / 6}, ${cy / 12}) ${(lum[r] ?? 0).toFixed(4)} in ${name}`);
        });
      }
    }
    return { bad, heaviest };
  }

  it('BUDGET: 72 px × FLASH_DELTA, per mille, less a margin', () => {
    expect(BUDGET).toBe(7100);
    expect(BUDGET).toBeLessThan(72 * FLASH_DELTA * 1000);
  });

  it('a crowd of 30 creatures within 2 cells of the player: every plate cell under BUDGET in every palette row, at every size and 72 headings; the cap cuts the heaviest to within a pixel of it', () => {
    const arena = committed('stress-arena');
    const ak = roomKinds(arena.grid);
    const ag = createWorld(arena).grid;
    // A sunflower of 30, gunners and spitters by turns.
    const crowd = actorView(Array.from({ length: 30 }, (_, i) => ({ x: 16 + 2 * Math.sqrt((i + 0.5) / 30) * Math.cos(i * 2.39996), y: 16 + 2 * Math.sqrt((i + 0.5) / 30) * Math.sin(i * 2.39996), species: i % 2 })));
    expect(Array.from({ length: 30 }, (_, i) => Math.hypot((crowd.x[i] ?? 0) - 16, (crowd.y[i] ?? 0) - 16)).every((d) => d <= 2)).toBe(true);
    const bad: string[] = [];
    let heaviest = 0;
    for (let h = MAP_ROWS_MIN; h <= MAP_ROWS_MAX; h++) {
      const p = plateOf(12 * h, ak.length);
      for (let deg = 0; deg < 360; deg += 5) {
        draw(p, ak, ag, 16, 16, deg, crowd, NO_PICKUPS);
        const r = overBudget(p, `${12 * h} px ${deg}°`);
        bad.push(...r.bad.slice(0, 3));
        heaviest = Math.max(heaviest, r.heaviest);
      }
    }
    expect(bad.slice(0, 10)).toEqual([]);
    expect(heaviest).toBeGreaterThan(BUDGET - 674);
  });

  it('a checkerboard of shut doors, plain and locked (= ! ? &): every plate cell under BUDGET in every palette row, at every size and 72 headings; the cap cuts the heaviest to within a pixel of it', () => {
    const N = 25;
    const plan = Array.from({ length: N }, (_, y) => Array.from({ length: N }, (_, x) => (x === 0 || y === 0 || x === N - 1 || y === N - 1 ? '#' : (x + y) % 2 === 0 ? ('=!?&'[((x + y) / 2 + y) % 4] ?? '=') : '.')).join(''));
    const lv = planLevel(plan, ['player 11.5 12.5 0']);
    const kinds = roomKinds(lv.grid);
    const live = createWorld(lv).grid;
    const bad: string[] = [];
    let heaviest = 0;
    for (let h = MAP_ROWS_MIN; h <= MAP_ROWS_MAX; h++) {
      const p = plateOf(12 * h, kinds.length);
      for (let deg = 0; deg < 360; deg += 5) {
        draw(p, kinds, live, 11.5, 12.5, deg);
        const r = overBudget(p, `${12 * h} px ${deg}°`);
        bad.push(...r.bad.slice(0, 3));
        heaviest = Math.max(heaviest, r.heaviest);
      }
    }
    expect(bad.slice(0, 10)).toEqual([]);
    expect(heaviest).toBeGreaterThan(BUDGET - 674);
  });

  it('the rim and the arrowhead weigh nothing, so the cap never takes them', () => {
    const p = createMapPlate(1);
    expect([p.wt[MAP_RIM], p.wt[MAP_PLAYER], p.wt[0]]).toEqual([0, 0, 0]);
  });
});

describe('the plate lint', () => {
  const lv = committed('typesetter-test');
  const kinds = roomKinds(lv.grid);
  const live = createWorld(lv).grid;
  const frame = (deg: number): LintFrame => ({ size: 108, player: { x: 41.5, y: 24.5, yaw: yawOfDeg(deg) }, creatures: [], pickups: levelPickups(lv), keyDoors: keyDoorsOf(lv.grid) });

  it('holds on the keys room at 24 headings: every value the map’s, the rim on its ring, the keys’ colours only on their signs', () => {
    for (let deg = 0; deg < 360; deg += 15) expect(plateLint(draw(plateOf(108, kinds.length), kinds, live, 41.5, 24.5, deg, NO_ACTORS, pickupView(levelPickups(lv))), frame(deg)), `${deg}°`).toEqual([]);
  });

  it('the control: a threat-coloured wall pixel, a key-coloured wall pixel and a value outside the map’s each fail it', () => {
    const px = draw(plateOf(108, kinds.length), kinds, live, 41.5, 24.5, 0, NO_ACTORS, pickupView(levelPickups(lv)));
    const wall = px.indexOf(MAP_WALL);
    expect(wall).toBeGreaterThan(0);
    for (const v of [MAP_CREATURE[0]!, MAP_KEY[2]!, 63]) {
      const planted = Uint8Array.from(px);
      planted[wall] = v;
      expect(plateLint(planted, frame(0)), `value ${v}`).toHaveLength(1);
    }
  });
});

describe('render/map-pierce.ts: what shows through the map', () => {
  it('a hitscan warning (a creature letter in reverse video) and a projectile head, and nothing else, over every scene role and flag set', () => {
    expect(MAP_PIERCE).toEqual([
      [Role.creatureLetter, Flag.reverse],
      [Role.projectileHead, 0],
    ]);
    const through: string[] = [];
    for (let role = 0; role < 32; role++) for (let flags = 0; flags < 256; flags++) if (mapPierces(role, flags)) through.push(`${role}/${flags}`);
    const want: string[] = [];
    for (let flags = 0; flags < 256; flags++) {
      if ((flags & Flag.reverse) !== 0) want.push(`${Role.creatureLetter}/${flags}`);
      want.push(`${Role.projectileHead}/${flags}`);
    }
    expect(through.sort()).toEqual(want.sort());
  });

  it('the shader’s macro, from the same table', () => {
    expect(mapPierceMacro()).toBe(`#define MAP_PIERCES(r, fl) (((r) == ${Role.creatureLetter}u && ((fl) & ${Flag.reverse}u) == ${Flag.reverse}u) || ((r) == ${Role.projectileHead}u && ((fl) & 0u) == 0u))`);
  });

  it('it imports only cells/roles.ts and runs no code at load (its top level declares and imports, and calls nothing)', () => {
    const src = readFileSync(fileURLToPath(new URL('../../src/core/render/map-pierce.ts', import.meta.url)), 'utf8');
    expect([...src.matchAll(/^import .* from '([^']+)';$/gm)].map((m) => m[1])).toEqual(['../cells/roles.ts']);
    // Types, comments and strings out; then every '(' at the top level must open a function declaration's parameters.
    const code = stripTypeScriptTypes(src)
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/\/\/.*$/gm, '')
      .replace(/'[^'\n]*'|`[^`]*`/g, "''");
    let depth = 0;
    const calls: string[] = [];
    for (let i = 0; i < code.length; i++) {
      const ch = code[i];
      if (ch === '(' && depth === 0 && !/function\s+\w+\s*$/.test(code.slice(Math.max(0, i - 64), i))) calls.push(code.slice(Math.max(0, i - 30), i + 1));
      if (ch === '{' || ch === '(' || ch === '[') depth++;
      else if (ch === '}' || ch === ')' || ch === ']') depth--;
    }
    expect(calls).toEqual([]);
    expect(depth).toBe(0);
  });
});

describe('drawMap allocates nothing', () => {
  const CALLS = fileURLToPath(new URL('./map-plate-calls.ts', import.meta.url));
  type Run = { minorGc: number; otherGc: number; heapGrowth: number };
  const measure = (control: boolean): { calls: number; drawn: number; runs: Run[]; baseline: number } =>
    JSON.parse(execFileSync(process.execPath, ['--expose-gc', CALLS, ...(control ? ['--control'] : [])], { encoding: 'utf8' }));
  /** The least growth of the measured runs over the measurement's own cost. */
  const least = (r: { runs: Run[]; baseline: number }): number => Math.min(...r.runs.map((x) => x.heapGrowth)) - r.baseline;

  it('10,000 calls in their own process, three times over: no minor GC, and the heap flat (under 1 KB over the measurement’s own cost)', () => {
    const r = measure(false);
    expect(r.runs).toHaveLength(3);
    expect(r.calls).toBe(30_000);
    expect(r.drawn, 'every call drew a wall, a mark and the arrowhead').toBe(30_000);
    expect(r.runs.map((x) => x.minorGc)).toEqual([0, 0, 0]);
    expect(least(r)).toBeLessThan(1024);
  }, 120_000);

  it('the control: a fresh view of the plate kept per call is caught in every run (a minor GC, or 1 KB or more over the measurement’s own cost)', () => {
    const r = measure(true);
    expect(r.calls).toBe(30_000);
    expect(r.runs.every((x) => x.minorGc > 0 || x.heapGrowth - r.baseline >= 1024)).toBe(true);
    expect(least(r)).toBeGreaterThanOrEqual(1024);
  }, 120_000);
});
