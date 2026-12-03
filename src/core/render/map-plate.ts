// The map in the view's lower-right corner (at the user's request, before Stage 2): a plate of font px that the GPU
// sink draws over a square of cells at the grid's lower right, on the glyphs' own pixel grid, in the frame's palette
// row. Heading-up: the player is a white arrowhead fixed at the centre, pointing up, and the rooms turn and slide
// under it, clipped to a disc. It shows the player's room and every room one or two doorways away
// (render/map-rooms.ts roomDepths), behind shut and locked doors too and visited or not, with every live creature
// and every untaken pickup in them, seen or not.
//
// - The square (mapRect): 2h columns by h rows flush with the grid's lower-right corner, h 30% of the rows, at least
//   MAP_ROWS_MIN and at most MAP_ROWS_MAX, below the edge marks' rows (typeset/edge-mark.ts, which straddle the aim
//   mark's row) and a column right of the widest weapon's footprint at its size (typeset/weapon.ts; the fist fits
//   inside the guns' widths). No map with no weapon: under 9 rows, under #hint's 40 columns, or with a probe view
//   (the Session passes no weapon width there).
// - The plate: size × size font px (size 12h, at most MAP_MAX), one byte each, row-major: 0 black (the sink keeps
//   its ground there: black, or the frame border's band), else a palette entry + 1. Nothing is drawn in the frame
//   border's band (BORDER_FONT_PX px from each edge of the square): a 1-px rim lies at BORDER_FONT_PX, the ring just
//   outside the disc of radius mapRadius, and the square's corners are black.
// - The transform: a world point (dx, dy) from the player, with yaw θ (x east, y south, a growing yaw turning
//   clockwise on the map), is the plate point u = c + k·(dy·cosθ − dx·sinθ), t = c − k·(dx·cosθ + dy·sinθ),
//   c = size / 2: ahead is up and the player's right is right. k is MAP_K font px a world cell, MAP_K_SMALL on a
//   plate under MAP_SMALL_BELOW px.
// - Walls: a 1-px line along each side of a shown cell that faces rock in the pristine level, so a thin wall between
//   two shown rooms gets both faces. A door is shut when its ceiling is at its floor in the live grid. A shut door
//   fills its cell in door brown: its four sides, lines 1/(2k) of a cell apart across it, and then every pixel still
//   black whose centre lies inside the turned cell, so no pixel inside it stays black at any heading or spot (with
//   the lines alone one stayed black, from under one pose in a hundred); an open door is a gap. A shut locked door is
//   its key's sign, in the key's colour as the 3D view draws a key door's sign, between two door-brown bars: the bars
//   tell it from the key that opens it. The doorways out of the rooms two away (depth 3) are drawn whole, so a shut
//   door there shows its whole block.
// - The marks are an original design traced from no game's sprites. Each kind has its own shape (R11): a 2×2 dot
//   for an enemy, coloured by its species as an extra; `+` health, `=` ammo (a killed creature's drop too), a shield
//   for armor, all pickup green; `! ? &` for keys 1-3 in their keys' colours; the notched arrowhead for the player.
//   They stay upright as the map turns, each in a one-pixel black halo, and are stamped in one order: the pickups,
//   the locked doors (the bars, then the sign), the creatures, the arrowhead, all after every wall line, so no wall
//   runs into a mark, and where two marks meet the later one's halo clips the earlier: a shut locked door is whole
//   in front of the pickup in the closet behind it.
// - Flash-safe by construction (R14) in the flash checker's cell model, where a cell's luminance is the mean of its
//   72 font px: the rim and the arrowhead never change; every other value weighs its colour's relative luminance in
//   the brightest of the palette rows a frame can use, per mille, rounded up (MAP_WEIGHTS; the plate's wt). After the
//   raster, a plate cell (6 × 12 px, the grid cell it covers) whose weights reach BUDGET loses its walls and doors
//   (the blocks and the locked doors' bars), then its marks' pixels in scan order, until it is under BUDGET. So no
//   plate cell's mean can move by FLASH_DELTA, at any rate or threshold, in any palette row, on any level or crowd;
//   and since the square is fixed per layout, no cell switches between the plate and a lit surface.
// - A pure function of the pristine level's room kinds, the live grid's doors, the player's position and yaw, the
//   ActorView, the PickupView and the size: the depths are kept for one player cell and searched again when it
//   changes, so the plate holds nothing a snapshot needs.
//
// Allocation-free per frame: every array is made by createMapPlate, and doubles cross no call (they ride in sc).
// Integer cell maths, IEEE doubles in one order, the yaw's sine and cosine from math/detrig.ts, and only floor, ceil,
// round, min, max and abs, so every engine draws the same plate. Module-level `const` only; the colours, the marks
// and the weights' list are built once at load (the size-gated typesetter library bundles no render/map- module).

import { BAM_TURN } from '../math/angle.ts';
import { detSinCosIn } from '../math/detrig.ts';
import { FONT_CELL_H, FONT_CELL_W } from '../font/glyphs.gen.ts';
import { WARN_MAX } from '../tuning.ts';
import { edgeMarkRow } from '../typeset/edge-mark.ts';
import { ENTRIES, Family, SHADES } from '../typeset/palette.gen.ts';
import { KEY_MASK, PickupKind, Tag, type ActorView, type PickupView, type Pose, type WorldGrid } from './contracts.ts';
import { RoomKind, roomDepths, UNREACHED } from './map-rooms.ts';
import { BORDER_FONT_PX } from './pixel-map.ts';

/** The map's rows: at least MAP_ROWS_MIN, at most MAP_ROWS_MAX. */
export const MAP_ROWS_MIN = 3;
export const MAP_ROWS_MAX = 12;
/** The largest plate's side in font px: a map row is a cell high, its 2 columns as wide. */
export const MAP_MAX = MAP_ROWS_MAX * FONT_CELL_H;
/** Font px a world cell. */
export const MAP_K = 3;
/** Font px a world cell on a plate under MAP_SMALL_BELOW px, the maps of fewer than 6 rows: a 36-px map shows 7 cells about the player, not 4.7. */
export const MAP_K_SMALL = 2;
export const MAP_SMALL_BELOW = 72;

/** Font px a world cell on a plate of side `size`. */
export const mapScale = (size: number): number => (size < MAP_SMALL_BELOW ? MAP_K_SMALL : MAP_K);
/** The disc's radius in font px on a plate of side `size`: the rim lies just outside it, BORDER_FONT_PX px in from the square's edges. */
export const mapRadius = (size: number): number => (size >> 1) - BORDER_FONT_PX - 1;

/** A plate value: palette entry family·SHADES + shade, plus 1 (0 is black). */
const value = (family: number, shade: number): number => family * SHADES + shade + 1;
/** Walls: stone, shade 2 (dim on purpose, so a cell many wall lines cross stays light). */
export const MAP_WALL = value(Family.stone, 2);
/** Shut doors' blocks and the locked doors' bars: wood, shade 2. */
export const MAP_DOOR = value(Family.wood, 2);
/** The rim: metal, shade 1. It never changes. */
export const MAP_RIM = value(Family.metal, 1);
/** The arrowhead: marker white. It never changes. */
export const MAP_PLAYER = value(Family.marker, SHADES - 1);
/** Health, ammo and armor: pickup, shade 1. */
export const MAP_PICKUP = value(Family.pickup, 1);
const KEY_1 = value(Family.keyA, 3);
const KEY_2 = value(Family.keyB, 0);
const KEY_3 = value(Family.keyC, 0);
/** The keys and their locked doors' signs, by key 1-3: keyA 3, keyB 0 and keyC 0. */
export const MAP_KEY: readonly number[] = Object.freeze([KEY_1, KEY_2, KEY_3]);
const GUNNER = value(Family.threatA, 0);
const SPITTER = value(Family.threatB, 0);
/** The enemies' dots by species (render/contracts.ts Species): the 3D view's species colours at their darkest shades. */
export const MAP_CREATURE: readonly number[] = Object.freeze([GUNNER, SPITTER]);
/** Every value a plate holds but black. */
export const MAP_VALUES: readonly number[] = Object.freeze([MAP_WALL, MAP_DOOR, MAP_RIM, MAP_PLAYER, MAP_PICKUP, KEY_1, KEY_2, KEY_3, GUNNER, SPITTER]);

/**
 * WEIGHT: each changing value's relative luminance in the brightest of the 8 palette rows a frame can use (colour,
 * mono, the threat presets and ?cvd=), per mille, rounded up (tests/render/map-plate.test.ts checks each against the
 * palette). The rim and the arrowhead never change and weigh 0.
 */
export const MAP_WEIGHTS: readonly (readonly [value: number, perMille: number])[] = Object.freeze([
  [MAP_WALL, 112],
  [MAP_DOOR, 113],
  [MAP_PICKUP, 338],
  [KEY_1, 311],
  [KEY_2, 674],
  [KEY_3, 372],
  [GUNNER, 395],
  [SPITTER, 409],
] as const);

/**
 * A plate cell's changing pixels must weigh less than this, per mille: 72 px × FLASH_DELTA (0.1) is 7,200, less a
 * margin, so the cell's mean moves by less than FLASH_DELTA in every palette row.
 */
export const BUDGET = 7100;

/** A mark: w × h font px, row-major, 1 for ink. */
export interface MapMark {
  readonly w: number;
  readonly h: number;
  readonly ink: Uint8Array;
}

/** A mark from its rows, top first, a space between them: '#' ink, '.' none. */
function mark(rows: string): MapMark {
  const r = rows.split(' ');
  const w = r[0]?.length ?? 0;
  const ink = new Uint8Array(w * r.length);
  for (let y = 0; y < r.length; y++) for (let x = 0; x < w; x++) ink[y * w + x] = r[y]?.[x] === '#' ? 1 : 0;
  return Object.freeze({ w, h: r.length, ink });
}

/** A locked door's two bars around a key's sign, with a blank column each side of it. */
function bars(sign: MapMark): MapMark {
  const w = sign.w + 4;
  const ink = new Uint8Array(w * sign.h);
  for (let y = 0; y < sign.h; y++) ink[y * w] = ink[y * w + w - 1] = 1;
  return Object.freeze({ w, h: sign.h, ink });
}

/** An enemy: the smallest solid blob. */
export const MARK_ENEMY = mark('## ##');
/** By PickupKind: health a thin cross, ammo two bars, armor a shield, keys 1-3 their signs. */
export const MARK_PICKUP: readonly MapMark[] = Object.freeze([
  mark('..#.. ..#.. ##### ..#.. ..#..'),
  mark('##### ..... ..... #####'),
  mark('##### #...# #...# .#.#. ..#..'),
  mark('# # # . #'),
  mark('##. ..# .#. ... .#.'),
  mark('.#. #.# .#. #.# .##'),
]);
/** The player: a notched arrowhead, pointing up, the plate's fixed centre. */
export const MARK_PLAYER = mark('..#.. .###. ##### ##.##');
/** A shut locked door's bars, by key 1-3, around its key's sign (MARK_PICKUP[PickupKind.key1 + key − 1]). */
export const MARK_BARS: readonly MapMark[] = Object.freeze([PickupKind.key1, PickupKind.key2, PickupKind.key3].map((k) => bars(MARK_PICKUP[k] as MapMark)));

/** The map's square of cells: 2h columns by h rows from column c0, row r0 (h 0: no map). */
export interface MapRect {
  c0: number;
  r0: number;
  h: number;
}

export const createMapRect = (): MapRect => ({ c0: 0, r0: 0, h: 0 });

/**
 * The map's square on a cols × rows grid, into `out`: 2h columns by h rows at the lower-right corner, h 30% of the
 * rows (at least MAP_ROWS_MIN, at most MAP_ROWS_MAX), its top row under the last edge-mark row and its left column
 * a column right of the widest weapon's footprint, `weaponW` columns centred as typeset/weapon.ts centres it; h 0
 * (no map) with no weapon (weaponW 0) or when fewer than MAP_ROWS_MIN rows fit.
 */
export function mapRect(cols: number, rows: number, weaponW: number, out: MapRect): MapRect {
  const right = ((cols - weaponW) >> 1) + weaponW - 1;
  const h = Math.min(MAP_ROWS_MAX, Math.max(MAP_ROWS_MIN, Math.floor(rows * 0.3)), rows - edgeMarkRow(rows, WARN_MAX - 1) - 1, (cols - right - 2) >> 1);
  out.h = weaponW > 0 && h >= MAP_ROWS_MIN ? h : 0;
  out.c0 = cols - 2 * out.h;
  out.r0 = rows - out.h;
  return out;
}

/** A plate and the raster's state, all made once (createMapPlate). */
export interface MapPlate {
  /** The side in font px, 12 a map row (0: no map), at most MAP_MAX; set before drawMap. */
  size: number;
  /** The pixels, row-major with stride `size`: 0 black, else a palette entry + 1. MAP_MAX² bytes; the first size² are the frame's. */
  readonly px: Uint8Array<ArrayBuffer>;
  /** Each level cell's depth in rooms from cell `at` (render/map-rooms.ts roomDepths). */
  readonly depth: Uint8Array;
  /** roomDepths' queue. */
  readonly q: Int32Array;
  /** The cell the depths are searched from: the player's at the last drawMap; −1 off the grid, and before the first (every depth UNREACHED). */
  at: number;
  /** Scratch doubles: the yaw's sine and cosine, a point, the player's point, a segment's two ends. */
  readonly sc: Float64Array;
  /** Each plate value's weight, per mille (MAP_WEIGHTS; 0 for the rim, the arrowhead and black). */
  readonly wt: Uint16Array;
}

/** A plate for a level of `cells` cells. */
export function createMapPlate(cells: number): MapPlate {
  const wt = new Uint16Array(ENTRIES + 1);
  for (const [v, w] of MAP_WEIGHTS) wt[v] = w;
  return { size: 0, px: new Uint8Array(MAP_MAX * MAP_MAX), depth: new Uint8Array(cells).fill(UNREACHED), q: new Int32Array(cells), at: -1, sc: new Float64Array(10), wt };
}

/** What the Session shows agents and the sink (Session.map): the current frame's plate, its square and the level's room kinds. */
export interface MapView {
  readonly plate: MapPlate;
  readonly rect: MapRect;
  /** One RoomKind per level cell (render/map-rooms.ts roomKinds of the pristine level). */
  readonly kinds: Uint8Array;
}

/** Writes value v at plate pixel (u, t) when its centre lies on the disc. */
function put(p: MapPlate, u: number, t: number, v: number): void {
  const s = p.size;
  const c = s >> 1;
  const r = mapRadius(s);
  const du = u + 0.5 - c;
  const dt = t + 0.5 - c;
  if (du * du + dt * dt <= r * r) p.px[t * s + u] = v;
}

/** The world point (sc[2], sc[3]) as a plate point, in place, from the player's point (sc[4], sc[5]) and the yaw's sine sc[0] and cosine sc[1]. */
function toPlate(p: MapPlate, k: number): void {
  const sc = p.sc;
  const dx = (sc[2] ?? 0) - (sc[4] ?? 0);
  const dy = (sc[3] ?? 0) - (sc[5] ?? 0);
  const c = p.size >> 1;
  sc[2] = c + k * (dy * (sc[1] ?? 0) - dx * (sc[0] ?? 0));
  sc[3] = c - k * (dx * (sc[1] ?? 0) + dy * (sc[0] ?? 0));
}

/** Draws value v along the world segment from (sc[6], sc[7]) to (sc[8], sc[9]): a pixel per step, the steps the plate segment's longer extent, rounded up. */
function segment(p: MapPlate, k: number, v: number): void {
  const sc = p.sc;
  sc[2] = sc[6] ?? 0;
  sc[3] = sc[7] ?? 0;
  toPlate(p, k);
  const u0 = sc[2] ?? 0;
  const t0 = sc[3] ?? 0;
  sc[2] = sc[8] ?? 0;
  sc[3] = sc[9] ?? 0;
  toPlate(p, k);
  const du = (sc[2] ?? 0) - u0;
  const dt = (sc[3] ?? 0) - t0;
  const m = Math.ceil(Math.max(Math.abs(du), Math.abs(dt)));
  for (let q = 0; q <= m; q++) put(p, Math.floor(u0 + (du * q) / m), Math.floor(t0 + (dt * q) / m), v);
}

/** Side e of cell (cx, cy) in value v: 0 its west side, 1 its east, 2 its north, 3 its south. */
function side(p: MapPlate, k: number, cx: number, cy: number, e: number, v: number): void {
  const sc = p.sc;
  const x = cx + (e === 1 ? 1 : 0);
  const y = cy + (e === 3 ? 1 : 0);
  sc[6] = x;
  sc[7] = y;
  sc[8] = e < 2 ? x : cx + 1;
  sc[9] = e < 2 ? cy + 1 : y;
  segment(p, k, v);
}

/**
 * Fills in value v every pixel on the disc still black whose centre lies inside cell (cx, cy) turned onto the plate:
 * each pixel of the box k around the cell's centre, its centre taken back to the world (the transform inverted, from
 * the player's point (sc[4], sc[5]) and the yaw's sine sc[0] and cosine sc[1]).
 */
function fillCell(p: MapPlate, k: number, cx: number, cy: number, v: number): void {
  const sc = p.sc;
  sc[2] = cx + 0.5;
  sc[3] = cy + 0.5;
  toPlate(p, k);
  const s = p.size;
  const c = s >> 1;
  const u0 = Math.max(0, Math.floor((sc[2] ?? 0) - k));
  const u1 = Math.min(s - 1, Math.ceil((sc[2] ?? 0) + k));
  const t0 = Math.max(0, Math.floor((sc[3] ?? 0) - k));
  const t1 = Math.min(s - 1, Math.ceil((sc[3] ?? 0) + k));
  for (let t = t0; t <= t1; t++) {
    const b = (c - t - 0.5) / k;
    for (let u = u0; u <= u1; u++) {
      if (p.px[t * s + u] !== 0) continue;
      const a = (u + 0.5 - c) / k;
      const x = (sc[4] ?? 0) + b * (sc[1] ?? 0) - a * (sc[0] ?? 0);
      const y = (sc[5] ?? 0) + a * (sc[1] ?? 0) + b * (sc[0] ?? 0);
      if (x > cx && x < cx + 1 && y > cy && y < cy + 1) put(p, u, t, v);
    }
  }
}

/** Stamps mark m in value v centred on the plate point (sc[2], sc[3]), upright, in a one-pixel black halo. */
function stampAt(p: MapPlate, m: MapMark, v: number): void {
  const { w, h, ink } = m;
  const u0 = Math.round((p.sc[2] ?? 0) - w / 2);
  const t0 = Math.round((p.sc[3] ?? 0) - h / 2);
  for (let r = -1; r <= h; r++) for (let c = -1; c <= w; c++) put(p, u0 + c, t0 + r, r >= 0 && r < h && c >= 0 && c < w && ink[r * w + c] === 1 ? v : 0);
}

/** Stamps mark m in value v centred on the world point (sc[2], sc[3]). */
function stamp(p: MapPlate, k: number, m: MapMark, v: number): void {
  toPlate(p, k);
  stampAt(p, m, v);
}

/**
 * Rasterizes the frame's map into p.px (its first p.size² bytes; nothing when p.size is 0): the rim; the walls of the
 * cells within two doorways of the player's (`kinds` the pristine level's roomKinds) and the doorways out of the
 * rooms two away, the shut doors filled (`g` the live grid); the untaken pickups in them; the shut locked doors'
 * bars and signs; the live creatures in them; the arrowhead at the centre. Then the cap: no plate cell's weights
 * reach BUDGET.
 */
export function drawMap(p: MapPlate, kinds: Uint8Array, g: WorldGrid, pose: Pose, yawOf: { readonly yaw: number }, actors: ActorView, pickups: PickupView): void {
  const s = p.size;
  const px = p.px;
  px.fill(0, 0, s * s);
  if (s === 0) return;
  const { w, h } = g;
  const pcx = Math.floor(pose.x);
  const pcy = Math.floor(pose.y);
  const at = pcx >= 0 && pcy >= 0 && pcx < w && pcy < h ? pcy * w + pcx : -1;
  if (at !== p.at) {
    roomDepths(kinds, w, at, p.depth, p.q);
    p.at = at;
  }
  const sc = p.sc;
  sc[0] = yawOf.yaw;
  detSinCosIn(sc, BAM_TURN);
  sc[4] = pose.x;
  sc[5] = pose.y;
  const k = mapScale(s);
  const c = s >> 1;
  const r = mapRadius(s);

  // The rim: the ring of pixel centres just outside the disc.
  for (let t = 0; t < s; t++) {
    const dt = t + 0.5 - c;
    for (let u = 0; u < s; u++) {
      const du = u + 0.5 - c;
      const d2 = du * du + dt * dt;
      if (d2 > r * r && d2 <= (r + 1) * (r + 1)) px[t * s + u] = MAP_RIM;
    }
  }

  // The walls and the shut doors' blocks, cell by cell over every cell the disc can reach.
  const depth = p.depth;
  const n = Math.ceil(r / k) + 1;
  const y0 = Math.max(0, pcy - n);
  const y1 = Math.min(h - 1, pcy + n);
  const x0 = Math.max(0, pcx - n);
  const x1 = Math.min(w - 1, pcx + n);
  for (let cy = y0; cy <= y1; cy++) {
    for (let cx = x0; cx <= x1; cx++) {
      const i = cy * w + cx;
      if ((depth[i] ?? UNREACHED) > 3) continue;
      const tag = g.tags[i] ?? 0;
      if ((tag & Tag.door) !== 0 && (g.ceilH[i] ?? 0) <= (g.floorH[i] ?? 0)) {
        // A shut locked door is stamped after the pickups; a plain one is filled: its sides, lines across it, then
        // every pixel left black inside it.
        if ((tag & KEY_MASK) !== 0) continue;
        for (let e = 0; e < 4; e++) side(p, k, cx, cy, e, MAP_DOOR);
        for (let j = 1; j < 2 * k; j++) {
          sc[6] = cx;
          sc[7] = cy + j / (2 * k);
          sc[8] = cx + 1;
          sc[9] = sc[7] ?? 0;
          segment(p, k, MAP_DOOR);
        }
        fillCell(p, k, cx, cy, MAP_DOOR);
        continue;
      }
      if (cx === 0 || kinds[i - 1] === RoomKind.solid) side(p, k, cx, cy, 0, MAP_WALL);
      if (cx === w - 1 || kinds[i + 1] === RoomKind.solid) side(p, k, cx, cy, 1, MAP_WALL);
      if (cy === 0 || kinds[i - w] === RoomKind.solid) side(p, k, cx, cy, 2, MAP_WALL);
      if (cy === h - 1 || kinds[i + w] === RoomKind.solid) side(p, k, cx, cy, 3, MAP_WALL);
    }
  }

  // The pickups in the rooms within two doorways.
  for (let j = 0; j < pickups.count; j++) {
    sc[2] = pickups.x[j] ?? 0;
    sc[3] = pickups.y[j] ?? 0;
    const mx = Math.floor(sc[2] ?? 0);
    const my = Math.floor(sc[3] ?? 0);
    if (mx < 0 || my < 0 || mx >= w || my >= h || (depth[my * w + mx] ?? UNREACHED) > 2) continue;
    const kind = pickups.kind[j] ?? PickupKind.health;
    const m = MARK_PICKUP[kind];
    if (m !== undefined) stamp(p, k, m, kind >= PickupKind.key1 ? (MAP_KEY[kind - PickupKind.key1] ?? 0) : MAP_PICKUP);
  }

  // The shut locked doors, over the pickups: the bars, then the key's sign, both on the cell's centre.
  for (let cy = y0; cy <= y1; cy++) {
    for (let cx = x0; cx <= x1; cx++) {
      const i = cy * w + cx;
      const tag = g.tags[i] ?? 0;
      if ((depth[i] ?? UNREACHED) > 3 || (tag & Tag.door) === 0 || (tag & KEY_MASK) === 0 || (g.ceilH[i] ?? 0) > (g.floorH[i] ?? 0)) continue;
      const key = (tag & Tag.key1) !== 0 ? 0 : (tag & Tag.key2) !== 0 ? 1 : 2;
      sc[2] = cx + 0.5;
      sc[3] = cy + 0.5;
      toPlate(p, k);
      stampAt(p, MARK_BARS[key] as MapMark, MAP_DOOR);
      stampAt(p, MARK_PICKUP[PickupKind.key1 + key] as MapMark, MAP_KEY[key] ?? 0);
    }
  }

  // The live creatures in the rooms within two doorways, over both.
  for (let a = 0; a < actors.count; a++) {
    sc[2] = actors.x[a] ?? 0;
    sc[3] = actors.y[a] ?? 0;
    const mx = Math.floor(sc[2] ?? 0);
    const my = Math.floor(sc[3] ?? 0);
    if (mx < 0 || my < 0 || mx >= w || my >= h || (depth[my * w + mx] ?? UNREACHED) > 2) continue;
    stamp(p, k, MARK_ENEMY, MAP_CREATURE[actors.species[a] ?? 0] ?? GUNNER);
  }

  // The arrowhead, last: at the centre, pointing up.
  sc[2] = pose.x;
  sc[3] = pose.y;
  stamp(p, k, MARK_PLAYER, MAP_PLAYER);

  // The cap, cell by cell: a cell whose weights reach BUDGET loses its walls and doors, then its marks' pixels in scan
  // order while they would reach it.
  const wt = p.wt;
  for (let ct = 0; ct < s; ct += FONT_CELL_H) {
    for (let cu = 0; cu < s; cu += FONT_CELL_W) {
      let sum = 0;
      for (let t = ct; t < ct + FONT_CELL_H; t++) for (let u = cu; u < cu + FONT_CELL_W; u++) sum += wt[px[t * s + u] ?? 0] ?? 0;
      if (sum < BUDGET) continue;
      sum = 0;
      for (let t = ct; t < ct + FONT_CELL_H; t++) {
        for (let u = cu; u < cu + FONT_CELL_W; u++) {
          const v = px[t * s + u] ?? 0;
          if (v === MAP_WALL || v === MAP_DOOR) px[t * s + u] = 0;
          else sum += wt[v] ?? 0;
        }
      }
      if (sum < BUDGET) continue;
      sum = 0;
      for (let t = ct; t < ct + FONT_CELL_H; t++) {
        for (let u = cu; u < cu + FONT_CELL_W; u++) {
          const x = wt[px[t * s + u] ?? 0] ?? 0;
          if (sum + x >= BUDGET) px[t * s + u] = 0;
          else sum += x;
        }
      }
    }
  }
}
