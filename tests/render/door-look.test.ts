// The door look (src/core/render/door-look.ts; origin R7 and R1's door frames, plan task 2.3, before Stage 2 at the
// user's request): a page-only pass that runs after typesetFrame and draws every door from the cast, so a player can
// tell a door from the plain wall beside it by its shape (R3, R11), and which key a locked door needs by the key's own
// sign and colour. Pinned here, each case on one cast of a synthetic grid or of
// levels/typesetter-test.txt, each beside its twin (the same typeset before the pass), and each with its negative
// control:
// - a 1-cell door in a flat wall, shut, at 4 and 9 cells: the leaf is its sign; `[` and `]` one column each on the
//   wall either side; the lintel `_` over the leaf's columns only; every other cell, the header's other rows
//   included, the wall's tone (the control: the tag cleared draws no door role);
// - the leaf and the header split at the door's open height, the pristine level's ceilH: a top of 2 cells in a room
//   of 3.5 has a header and a lintel, a top of 3.5 none (the control: the live grid's ceilH, a shut door's floor,
//   makes the whole face header, so no sign);
// - opening, from the cast alone: the leaf shrinks from below, the posts and the lintel stay put, open shows no leaf;
// - the posts on all four faces: `[` left of the door as seen and `]` right, one column each from 2 to 12 cells, none
//   at 13 cells (under 4 columns: the sign alone) or at grazing incidence;
// - where a post may stand: only beside a door whose own face on that side is exposed (a nook beside a door that
//   opens the other way gets none); a door that fills a passage gets none, and open is a plain gap; a door in a
//   room's corner or at the end of its wall gets one, each with a planted wall as its control;
// - the hit along a wall's face from the face's grid line: at a cell's far corner (the keys room on
//   iphonese2-landscape, where the span's Float32 depth carries the hit across the corner) no stray post; at the
//   grid's edge no neighbour wrapped to the previous row's last cell;
// - off axis, over the keys room's slanted views on every preset and the 9- and 10-row grids, no sign and no lintel
//   in a post's column, and a post ends at the door's open height;
// - a door seen through another open door; a door in the grid's edge; doors in the spare columns; a whole-column
//   turn scrolls every door cell unchanged (R12);
// - the key entries: `!` keyA 3, `?` keyB 0, `&` keyC 0, role keyDoor; posts and lintels wood, role door, never a
//   key colour; light (R8): the tone glyph to the shade, a blank cell blank, a key's sign at its entry in the dark;
// - actors and the overlay win: a creature, its outline and a pickup keep their texels, and the overlay composites
//   over door cells as over walls;
// - 10,000 calls allocate nothing (in a process of their own, tests/render/door-look-calls.ts, against a control
//   that does), drawDoors calls nothing but Math.floor, so no double crosses a call, and it takes no held keys and
//   no phase;
// - the look's glyph codes and POST_STEP.

import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { createCellBuffer, createOverlayBuffer, overlayWins, type CellBuffer, type OverlayBuffer, type U8 } from '../../src/core/cells/buffer.ts';
import { isActorRole, Role } from '../../src/core/cells/roles.ts';
import { toClipboardText } from '../../src/core/cells/text.ts';
import { parseLevel, type Level } from '../../src/core/level/format.ts';
import { LAYOUT_PRESET_IDS, presetLayout } from '../../src/core/layout/presets.ts';
import { fovFor, solveLayout, type Layout } from '../../src/core/layout/solve.ts';
import { BAM_TURN, simYaw, type SimYaw } from '../../src/core/math/angle.ts';
import { castFrame, createCaster, type Caster } from '../../src/core/render/caster.ts';
import { AlertState, createActorView, createPickupView, createShotView, Face, PickupKind, Species, SpanKind, type ActorView, type PickupView, type Pose, type WorldGrid } from '../../src/core/render/contracts.ts';
import { createDoorLook, drawDoors, LINTEL, POST_LEFT, POST_RIGHT, POST_STEP, SIGN_FG, SIGN_GLYPH, type DoorLook } from '../../src/core/render/door-look.ts';
import { bamForCol256, bearingOf, createProjection, renderYawFor, type Projection } from '../../src/core/render/projection.ts';
import { createSim, type Sim } from '../../src/core/sim/state.ts';
import { createWorld, tickWorld, useCell, type World } from '../../src/core/sim/world.ts';
import { CREATURE_HEIGHT, CREATURE_RADIUS, DOOR_SPEED, EYE_HEIGHT, MAX_RANGE } from '../../src/core/tuning.ts';
import { aimMarkCells } from '../../src/core/typeset/aim.ts';
import { Family } from '../../src/core/typeset/palette.gen.ts';
import { createTypesetter, typesetFrame, type OverlayFrame, type Typesetter } from '../../src/core/typeset/typesetter.ts';
import { readLevel } from '../../tools/lib/files.ts';
import { level } from './scene.ts';

const HEIGHT_UNITS = 16;
const EYE = EYE_HEIGHT / HEIGHT_UNITS;
const code = (ch: string): number => ch.charCodeAt(0) - 0x20;
const KEY_FAMILIES: readonly number[] = [Family.keyA, Family.keyB, Family.keyC];

// ---------------------------------------------------------------------------
// Grids. A map's cells: '#' solid; '.' the room (ceiling `room`); 'p' a passage (`passage`); 'D' a door (tagged
// `tag`, its open height `top`: doors are stored open); 'c' the closet behind it (`top`); 'n' a nook (2 cells high).
// Floors are 0; the live grid is createWorld's, so every door is shut (its ceiling at its floor).

interface Built {
  readonly lvl: Level;
  readonly world: World;
  readonly live: WorldGrid;
  /** The pristine level's ceilH: each door's open height. */
  readonly open: Int16Array;
  /** The first door cell, [x, y]. */
  readonly door: readonly [number, number];
}

interface BuildOptions {
  readonly room?: string;
  readonly top?: string;
  readonly passage?: string;
  readonly tag?: string;
  readonly light?: number;
}

function build(map: readonly string[], o: BuildOptions = {}): Built {
  const ceilOf = (ch: string): string => (ch === '#' ? '0' : ch === 'D' || ch === 'c' ? (o.top ?? '8') : ch === 'p' ? (o.passage ?? '8') : ch === 'n' ? '8' : (o.room ?? 'e'));
  const at = map.findIndex((r) => r.includes('.'));
  const lvl = level({
    plan: map.map((r) => r.replace(/[^#]/g, '.')),
    ceil: map.map((r) => [...r].map(ceilOf).join('')),
    tags: map.map((r) => r.replace(/[^D]/g, '.').replace(/D/g, o.tag ?? '=')),
    things: [`player ${(map[at] ?? '').indexOf('.') + 0.5} ${at + 0.5}`],
  });
  const world = createWorld(lvl);
  world.grid.staticLight.fill(o.light ?? 182);
  const dy = map.findIndex((r) => r.includes('D'));
  return { lvl, world, live: world.grid, open: lvl.grid.ceilH, door: [(map[dy] ?? '').indexOf('D'), dy] };
}

/** The map turned a quarter clockwise on the map (x east, y south): cell (x, y) goes to (h − 1 − y, x). */
const quarter = (m: readonly string[]): string[] => [...(m[0] ?? '')].map((_, x) => m.map((row) => row[x] ?? '#').reverse().join(''));
const turned = (m: readonly string[], k: number): string[] => (k === 0 ? [...m] : turned(quarter(m), k - 1));

/** A room 9 wide and 14 deep, ceiling 3.5 cells, with a 1-cell door in its flat south wall and a closet behind it. */
const ROOM: readonly string[] = [
  '###########',
  ...Array.from({ length: 14 }, () => '#.........#'),
  '#####D#####',
  '####ccc####',
  '####ccc####',
  '###########',
];

// ---------------------------------------------------------------------------
// Casting, typesetting and the pass

interface Rig {
  readonly proj: Projection;
  readonly c: Caster;
  readonly ts: Typesetter;
  readonly dl: DoorLook;
  readonly buf: CellBuffer;
  readonly ov: OverlayBuffer;
}

function rigOf(L: Pick<Layout, 'cols' | 'rows' | 'portrait'>): Rig {
  const proj = createProjection(L.cols, L.rows, fovFor(L as Layout));
  const c = createCaster(proj);
  return { proj, c, ts: createTypesetter(c), dl: createDoorLook(c), buf: createCellBuffer({ cols: L.cols, rows: L.rows, M: proj.M }), ov: createOverlayBuffer(L.cols, L.rows) };
}

const layoutOf = (id: string): Layout => presetLayout(id) ?? solveLayout({ devW: Number(id.split('x')[0]), devH: Number(id.split('x')[1]) });
const rigs = new Map<string, Rig>();
const rig = (id: string): Rig => {
  let r = rigs.get(id);
  if (r === undefined) rigs.set(id, (r = rigOf(layoutOf(id))));
  return r;
};

/** A cast, typeset and drawn: the texels after the pass and before it (the twin), each a copy. */
interface Shot {
  readonly cols: number;
  readonly rows: number;
  readonly stride: number;
  readonly gpu: U8;
  readonly twin: U8;
  readonly pose: Pose;
  readonly col0: number;
  /** The overlay drawn with it, if any. */
  readonly ov: U8 | null;
  readonly buf: CellBuffer;
  readonly rig: Rig;
}

interface ShotSpec {
  readonly live: WorldGrid;
  readonly open: Int16Array;
  readonly x: number;
  readonly y: number;
  /** Degrees (0 east, 90 south), or an exact SimYaw. */
  readonly deg?: number;
  readonly yaw?: SimYaw;
  readonly eyeZ?: number;
  readonly actors?: ActorView;
  readonly pickups?: PickupView;
  readonly overlay?: boolean;
  readonly sim?: Sim;
  /** Run the pass (default true). */
  readonly pass?: boolean;
}

const NO_ACTORS = createActorView(0);
const yawOf = (deg: number): SimYaw => simYaw(Math.round((deg / 360) * BAM_TURN));

function shoot(r: Rig, s: ShotSpec): Shot {
  const pose: Pose = { x: s.x, y: s.y, eyeZ: s.eyeZ ?? EYE };
  const ry = renderYawFor(r.proj, s.yaw ?? yawOf(s.deg ?? 0));
  castFrame(r.c, s.live, pose, ry, MAX_RANGE);
  const view: OverlayFrame = { weapon: 1, sinceShot: -1, wait: 0, aim: 1, shots: createShotView(0) };
  const ev = s.sim?.lights;
  typesetFrame(r.ts, r.c, s.live, pose, ry, ev?.events ?? [], ev?.count ?? 0, 0, 0, r.buf, 0, 0, s.actors ?? NO_ACTORS, undefined, s.pickups, undefined, s.overlay === true ? r.ov : null, s.overlay === true ? view : null);
  const twin = Uint8Array.from(r.buf.gpu);
  if (s.pass !== false) drawDoors(r.dl, r.c, s.live, s.open, pose, r.buf);
  const { cols, rows, stride, col0 } = r.buf.meta;
  return { cols, rows, stride, col0, gpu: Uint8Array.from(r.buf.gpu), twin, pose, ov: s.overlay === true ? Uint8Array.from(r.ov.gpu) : null, buf: r.buf, rig: r };
}

interface Texel {
  readonly ch: string;
  readonly fg: number;
  readonly role: number;
  readonly flags: number;
}

const texel = (gpu: U8, o: number): Texel => ({ ch: String.fromCharCode(0x20 + (gpu[o] ?? 0)), fg: gpu[o + 1] ?? 0, role: gpu[o + 2] ?? 0, flags: gpu[o + 3] ?? 0 });
const off = (s: Shot, c: number, r: number): number => 4 * (r * s.stride + c + 1);
/** The texel at logical column c (−1..cols, the spares included) and row r, after the pass. */
const at = (s: Shot, c: number, r: number): Texel => texel(s.gpu, off(s, c, r));
/** The same texel before the pass. */
const was = (s: Shot, c: number, r: number): Texel => texel(s.twin, off(s, c, r));
const same = (a: Texel, b: Texel): boolean => a.ch === b.ch && a.fg === b.fg && a.role === b.role && a.flags === b.flags;

interface Cell extends Texel {
  readonly c: number;
  readonly r: number;
}

/** Every cell of the logical window (with the spares when `spares`), row-major. */
function cells(s: Shot, spares = false): Cell[] {
  const out: Cell[] = [];
  for (let r = 0; r < s.rows; r++) for (let c = spares ? -1 : 0; c < s.cols + (spares ? 1 : 0); c++) out.push({ c, r, ...at(s, c, r) });
  return out;
}

const isDoorRole = (t: Texel): boolean => t.role === Role.door || t.role === Role.keyDoor;
const SIGNS = new Set(SIGN_GLYPH.map((g: number) => String.fromCharCode(0x20 + g)));
const isSign = (t: Texel): boolean => isDoorRole(t) && SIGNS.has(t.ch);
const isPost = (t: Texel, ch?: string): boolean => t.role === Role.door && (ch === undefined ? t.ch === '[' || t.ch === ']' : t.ch === ch);
const isLintel = (t: Texel): boolean => t.role === Role.door && t.ch === '_';
const text = (s: Shot): string[] => Array.from({ length: s.rows }, (_, r) => Array.from({ length: s.cols }, (_, c) => at(s, c, r).ch).join(''));

interface Box {
  readonly c0: number;
  readonly c1: number;
  readonly r0: number;
  readonly r1: number;
}
const boxOf = (cs: readonly Cell[]): Box => ({ c0: Math.min(...cs.map((k) => k.c)), c1: Math.max(...cs.map((k) => k.c)), r0: Math.min(...cs.map((k) => k.r)), r1: Math.max(...cs.map((k) => k.r)) });
const inBox = (b: Box, c: number, r: number): boolean => c >= b.c0 && c <= b.c1 && r >= b.r0 && r <= b.r1;

/**
 * The faults of a door seen head-on in `s` against the framed look: its sign fills a rectangle of at least 4
 * columns; `[` holds exactly the column left of it and `]` the column right of it, on the sign's rows; with a
 * header, the lintel `_` holds exactly the row above the sign, over the sign's columns; every other cell is its
 * twin's texel (the header's other rows keep the wall's tone).
 */
function framedFaults(s: Shot, o: { sign: string; header: boolean }): string[] {
  const all = cells(s, true);
  const sign = all.filter((k) => isSign(k));
  if (sign.length === 0) return ['no sign'];
  const out: string[] = [];
  const b = boxOf(sign);
  for (let r = b.r0; r <= b.r1; r++) for (let c = b.c0; c <= b.c1; c++) if (at(s, c, r).ch !== o.sign || !isDoorRole(at(s, c, r))) out.push(`(${c},${r}) is ${at(s, c, r).ch}, not the sign ${o.sign}`);
  if (b.c1 - b.c0 + 1 < 4) out.push(`the sign spans ${b.c1 - b.c0 + 1} columns`);
  const left = all.filter((k) => isPost(k, '['));
  const right = all.filter((k) => isPost(k, ']'));
  const lintel = all.filter((k) => isLintel(k));
  const rowsOf = (cs: readonly Cell[]): string => cs.map((k) => `${k.c},${k.r}`).join(' ');
  const want = (c: number, r0: number, r1: number): string => Array.from({ length: r1 - r0 + 1 }, (_, i) => `${c},${r0 + i}`).join(' ');
  if (rowsOf(left) !== want(b.c0 - 1, b.r0, b.r1)) out.push(`[ at ${rowsOf(left)}, not ${want(b.c0 - 1, b.r0, b.r1)}`);
  if (rowsOf(right) !== want(b.c1 + 1, b.r0, b.r1)) out.push(`] at ${rowsOf(right)}, not ${want(b.c1 + 1, b.r0, b.r1)}`);
  const wantLintel = o.header ? Array.from({ length: b.c1 - b.c0 + 1 }, (_, i) => `${b.c0 + i},${b.r0 - 1}`).join(' ') : '';
  if (rowsOf(lintel) !== wantLintel) out.push(`_ at ${rowsOf(lintel)}, not ${wantLintel}`);
  const drawn = (c: number, r: number): boolean => inBox(b, c, r) || ((c === b.c0 - 1 || c === b.c1 + 1) && r >= b.r0 && r <= b.r1) || (o.header && r === b.r0 - 1 && c >= b.c0 && c <= b.c1);
  for (const k of all) if (!drawn(k.c, k.r) && !same(k, was(s, k.c, k.r))) out.push(`(${k.c},${k.r}) changed: ${was(s, k.c, k.r).ch} → ${k.ch}`);
  return out;
}

/**
 * The faults of a door's posts in `s`: `[` holds exactly one column, the one left of the sign, and `]` exactly the
 * one right of it, each a run of rows within a row of the sign column beside it at both ends (near, the projection
 * bows a door's top and foot, so a post's ray and the sign column beside it may split a row differently).
 */
function postFaults(s: Shot): string[] {
  const all = cells(s, true);
  const sign = all.filter(isSign);
  if (sign.length === 0) return ['no sign'];
  const b = boxOf(sign);
  const out: string[] = [];
  for (const [ch, col, beside] of [
    ['[', b.c0 - 1, b.c0],
    [']', b.c1 + 1, b.c1],
  ] as const) {
    const post = all.filter((k) => isPost(k, ch));
    const cols = [...new Set(post.map((k) => k.c))];
    if (cols.length !== 1 || cols[0] !== col) {
      out.push(`${ch} in columns [${cols.join(',')}], not [${col}]`);
      continue;
    }
    const rows = post.map((k) => k.r);
    const signRows = all.filter((k) => k.c === beside && isSign(k)).map((k) => k.r);
    const [p0, p1, s0, s1] = [Math.min(...rows), Math.max(...rows), Math.min(...signRows), Math.max(...signRows)];
    if (rows.length !== p1 - p0 + 1 || Math.abs(p0 - s0) > 1 || Math.abs(p1 - s1) > 1) out.push(`${ch} on rows ${p0}-${p1} (${rows.length}), the sign beside it on ${s0}-${s1}`);
  }
  return out;
}

/** The cells the pass changed. */
const changed = (s: Shot): Cell[] => cells(s, true).filter((k) => !same(k, was(s, k.c, k.r)));

/** Where the viewer stands `d` cells from the face of door (dx, dy) facing `deg` (0, 90, 180 or 270), centred on it. */
function before(door: readonly [number, number], deg: number, d: number): { x: number; y: number } {
  const fx = deg === 0 ? 1 : deg === 180 ? -1 : 0;
  const fy = deg === 90 ? 1 : deg === 270 ? -1 : 0;
  return { x: door[0] + 0.5 - (0.5 + d) * fx, y: door[1] + 0.5 - (0.5 + d) * fy };
}

const PORTRAIT = 'pixel4a-portrait';

// ---------------------------------------------------------------------------
// The geometry behind a post: the rays whose hit on a wall cell's face lies within one ray step of an edge, from the
// cast (the oracle the post cases check their premise with).

interface FaceHit {
  /** Logical column and sub-ray. */
  readonly col: number;
  readonly s: number;
  /** The hit along the face, from the face's grid line, from the cell's low corner (0..1), and the ray step there. */
  readonly u: number;
  readonly step: number;
  /** The hit from the span's Float32 depth (pose + depth·dir), along the face's axis. */
  readonly byDepth: number;
}

/** Every ray of `s` whose first wall span is cell `b`'s face `face`. */
function faceHits(s: Shot, g: WorldGrid, b: number, face: number): FaceHit[] {
  const { proj, c } = s.rig;
  const t = c.spans;
  const out: FaceHit[] = [];
  const bx = b % g.w;
  const by = (b - bx) / g.w;
  const we = face === Face.west || face === Face.east;
  for (let col = -1; col <= s.cols; col++) {
    for (let sub = 0; sub < 2; sub++) {
      const ray = 2 * (col + 1) + sub;
      const gi = 2 * bearingOf(proj, s.col0, col) + sub;
      const dx = proj.dir[2 * gi] ?? 0;
      const dy = proj.dir[2 * gi + 1] ?? 0;
      for (let i = 0; i < (t.count[ray] ?? 0); i++) {
        const k = ray * t.maxSpans + i;
        if (t.kind[k] !== SpanKind.wall) continue;
        if (t.surf[k] === b * 8 + face) {
          const depth = t.depth[k] ?? 0;
          const line = we ? bx + (face === Face.east ? 1 : 0) : by + (face === Face.south ? 1 : 0);
          const hit = we ? s.pose.y + ((line - s.pose.x) * dy) / dx : s.pose.x + ((line - s.pose.y) * dx) / dy;
          out.push({ col, s: sub, u: hit - (we ? by : bx), step: (depth * proj.dtheta) / (2 * Math.abs(we ? dx : dy)), byDepth: we ? s.pose.y + depth * dy : s.pose.x + depth * dx });
        }
        break;
      }
    }
  }
  return out;
}

// ---------------------------------------------------------------------------

describe('a 1-cell door in a flat wall, shut', () => {
  const room = build(ROOM);
  for (const d of [4, 9]) {
    it(`at ${d} cells: the leaf is its sign; [ and ] one column each on the wall either side; the lintel over the leaf's columns only; every other cell the wall's tone`, () => {
      const s = shoot(rig(PORTRAIT), { live: room.live, open: room.open, ...before(room.door, 90, d), deg: 90 });
      expect(framedFaults(s, { sign: '=', header: true })).toEqual([]);
      for (const k of cells(s, true).filter(isDoorRole)) expect(k.fg >> 2, `(${k.c},${k.r})`).toBe(Family.wood);
    });
  }

  it('the control: the same grid with the tag cleared draws no door role, and the frame is its twin', () => {
    const plain = build(ROOM);
    plain.live.tags.fill(0);
    const s = shoot(rig(PORTRAIT), { live: plain.live, open: plain.open, ...before(plain.door, 90, 4), deg: 90 });
    expect(cells(s, true).filter(isDoorRole)).toEqual([]);
    expect(changed(s)).toEqual([]);
    expect(framedFaults(s, { sign: '=', header: true })).toEqual(['no sign']);
  });
});

describe('the leaf and the header: the door’s own size, from its open height', () => {
  it('a top of 2 cells in a room of 3.5: a header over the leaf, its lowest row the lintel; a top of 3.5: no header, the leaf floor to ceiling', () => {
    const low = build(ROOM, { top: '8' });
    const tall = build(ROOM, { top: 'e' });
    const a = shoot(rig(PORTRAIT), { live: low.live, open: low.open, ...before(low.door, 90, 4), deg: 90 });
    const b = shoot(rig(PORTRAIT), { live: tall.live, open: tall.open, ...before(tall.door, 90, 4), deg: 90 });
    expect(framedFaults(a, { sign: '=', header: true })).toEqual([]);
    expect(framedFaults(b, { sign: '=', header: false })).toEqual([]);
    const la = boxOf(cells(a).filter(isSign));
    const lb = boxOf(cells(b).filter(isSign));
    // The same face, floor to the room's ceiling: the low door's leaf ends at its top, about 2 cells up, and the tall
    // one reaches the ceiling; both end at the floor.
    expect(la.r1).toBe(lb.r1);
    const { horizon, Fs } = a.rig.proj;
    const rowOf = (z: number): number => (horizon - (Fs * (z - EYE)) / 4) / 4;
    expect(Math.abs(la.r0 - rowOf(2))).toBeLessThanOrEqual(1);
    expect(Math.abs(lb.r0 - rowOf(3.5))).toBeLessThanOrEqual(1);
    expect(lb.r0).toBeLessThan(la.r0 - 4);
  });

  it('the control: the open height taken from the live grid (a shut door’s ceilH is its floor) makes the whole face header: no sign, and no post', () => {
    const low = build(ROOM, { top: '8' });
    const s = shoot(rig(PORTRAIT), { live: low.live, open: low.live.ceilH, ...before(low.door, 90, 4), deg: 90 });
    expect(cells(s, true).filter(isSign)).toEqual([]);
    expect(cells(s, true).filter((k) => isPost(k))).toEqual([]);
    expect(framedFaults(s, { sign: '=', header: true })).toEqual(['no sign']);
  });
});

describe('opening and open, from the cast alone', () => {
  it('at 4, 8, 12 and 16 ticks after E: the leaf shrinks from below, the posts and the lintel stay put, open shows no leaf', () => {
    const room = build(ROOM);
    const r = rig(PORTRAIT);
    const view = { ...before(room.door, 90, 4), deg: 90 };
    const shut = shoot(r, { live: room.live, open: room.open, ...view });
    expect(framedFaults(shut, { sign: '=', header: true })).toEqual([]);
    const frame = (s: Shot): string[] => cells(s, true).filter((k) => isPost(k) || isLintel(k)).map((k) => `${k.c},${k.r}${k.ch}${k.fg}`);
    const leaf0 = boxOf(cells(shut).filter(isSign));
    const cell = room.door[1] * room.live.w + room.door[0];
    expect(useCell(room.world, cell, 0)).toBe('door');
    let bottom = leaf0.r1;
    for (const ticks of [4, 8, 12, 16]) {
      while (room.world.grid.ceilH[cell]! < Math.min(DOOR_SPEED * ticks, room.open[cell]!)) tickWorld(room.world, []);
      expect(room.live.ceilH[cell], `${ticks} ticks`).toBe(Math.min(DOOR_SPEED * ticks, room.open[cell]!));
      const s = shoot(r, { live: room.live, open: room.open, ...view });
      expect(frame(s), `${ticks} ticks: the posts and the lintel`).toEqual(frame(shut));
      const leaf = cells(s).filter(isSign);
      if (ticks < 16) {
        const b = boxOf(leaf);
        expect([b.r0, b.c0, b.c1], `${ticks} ticks: the leaf's top and columns`).toEqual([leaf0.r0, leaf0.c0, leaf0.c1]);
        expect(b.r1, `${ticks} ticks: the leaf's bottom rises`).toBeLessThan(bottom);
        expect(leaf.length).toBe((b.r1 - b.r0 + 1) * (b.c1 - b.c0 + 1));
        bottom = b.r1;
      } else expect(leaf, 'open: no leaf').toEqual([]);
      // Below the leaf, the gap shows what is behind the door: the twin's texels.
      for (const k of cells(s)) if (k.r > (ticks < 16 ? bottom : leaf0.r0 - 1) && !isPost(k)) expect(same(k, was(s, k.c, k.r)), `(${k.c},${k.r}) at ${ticks} ticks`).toBe(true);
    }
  });

  it('nothing is kept between calls: the open door drawn by the DoorLook that drew it shut equals the open door drawn by a fresh one', () => {
    const room = build(ROOM);
    const r = rig(PORTRAIT);
    const view = { ...before(room.door, 90, 4), deg: 90 };
    shoot(r, { live: room.live, open: room.open, ...view });
    const cell = room.door[1] * room.live.w + room.door[0];
    room.live.ceilH[cell] = room.open[cell]!;
    const reused = shoot(r, { live: room.live, open: room.open, ...view });
    const fresh = shoot({ ...r, dl: createDoorLook(r.c) }, { live: room.live, open: room.open, ...view });
    expect(text(reused)).toEqual(text(fresh));
    expect(cells(reused).filter(isSign)).toEqual([]);
  });
});

describe('the posts on all four faces', () => {
  const FACES = ['north', 'east', 'south', 'west'] as const;
  for (let k = 0; k < 4; k++) {
    const map = turned(ROOM, k);
    const deg = (90 + 90 * k) % 360;
    it(`a door's ${FACES[k]} face: [ left and ] right, one column each, from 2 to 12 cells; none at 13 cells, the sign alone`, () => {
      const room = build(map);
      for (const d of [2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]) {
        const s = shoot(rig(PORTRAIT), { live: room.live, open: room.open, ...before(room.door, deg, d), deg });
        expect(postFaults(s), `${d} cells`).toEqual([]);
        if (d === 4) expect(framedFaults(s, { sign: '=', header: true }), `${d} cells`).toEqual([]);
      }
      const far = shoot(rig(PORTRAIT), { live: room.live, open: room.open, ...before(room.door, deg, 13), deg });
      expect(cells(far, true).filter((c) => isPost(c)), '13 cells: no post').toEqual([]);
      expect(cells(far).filter(isSign).length, '13 cells: the sign').toBeGreaterThan(0);
      expect(cells(far).filter(isLintel).length, '13 cells: the lintel').toBeGreaterThan(0);
    });
  }

  it('exactly one ray per edge lies within a ray step of it while the step is at most POST_STEP, and that ray’s column is the post', () => {
    const room = build(ROOM);
    const g = room.live;
    const [dx, dy] = room.door;
    for (const d of [2, 5, 9, 12]) {
      const s = shoot(rig(PORTRAIT), { live: g, open: room.open, ...before(room.door, 90, d), deg: 90 });
      // The wall cells either side of the door in its plane, their north faces: the west one's east end, the east one's west end.
      const west = faceHits(s, g, dy * g.w + dx - 1, Face.north).filter((h) => h.u >= 1 - h.step);
      const east = faceHits(s, g, dy * g.w + dx + 1, Face.north).filter((h) => h.u < h.step);
      expect([west.length, east.length], `${d} cells`).toEqual([1, 1]);
      expect(Math.max(west[0]!.step, east[0]!.step)).toBeLessThanOrEqual(POST_STEP);
      // Facing south the west wall is on the right: its post is `]`.
      const colOf = (ch: string): number[] => [...new Set(cells(s, true).filter((c) => isPost(c, ch)).map((c) => c.c))];
      expect([colOf(']'), colOf('[')], `${d} cells`).toEqual([[west[0]!.col], [east[0]!.col]]);
    }
  });

  it('at grazing incidence (the step over POST_STEP) no post, though the sign is drawn', () => {
    const room = build(ROOM);
    const g = room.live;
    const [dx, dy] = room.door;
    // 0.3 cells from the south wall, 2.5 and 3.5 cells along it from the door's two edges, facing the door.
    const s = shoot(rig(PORTRAIT), { live: g, open: room.open, x: dx + 3.5, y: dy - 0.3, deg: 174 });
    // The premise: on both walls beside the door, the ray nearest the edge it shares with the door has a step over POST_STEP.
    const east = faceHits(s, g, dy * g.w + dx + 1, Face.north).sort((a, b) => a.u - b.u)[0];
    const west = faceHits(s, g, dy * g.w + dx - 1, Face.north).sort((a, b) => b.u - a.u)[0];
    expect(east!.step).toBeGreaterThan(POST_STEP);
    expect(west!.step).toBeGreaterThan(POST_STEP);
    expect(cells(s, true).filter((c) => isPost(c))).toEqual([]);
    expect(cells(s).filter(isSign).length).toBeGreaterThan(0);
  });
});

describe('where a post may stand', () => {
  it('a nook beside a door that opens the other way: from the nook no post (the door’s own face there is not exposed); from the door’s open side [ and ]', () => {
    // The door (3,4) opens south into the room; the wall west of it, (2,4), shows its north face through the nook
    // (2,3), and the cell across the door's own north face, (3,3), is rock.
    const map = ['#######', '#.....#', '#.....#', '##n####', '###D###', ...Array.from({ length: 6 }, () => '#.....#'), '#######'];
    const perp = build(map, { room: '8', top: '8' });
    const g = perp.live;
    const fromNook = shoot(rig(PORTRAIT), { live: g, open: perp.open, x: 2.5, y: 1.5, deg: 90 });
    // The premise: a ray hits the wall's north face within a ray step of the edge it shares with the door.
    const near = faceHits(fromNook, g, 4 * g.w + 2, Face.north).filter((h) => h.u >= 1 - h.step && h.step <= POST_STEP);
    expect(near.length).toBe(1);
    expect(cells(fromNook, true).filter(isDoorRole)).toEqual([]);
    const fromRoom = shoot(rig(PORTRAIT), { live: g, open: perp.open, ...before(perp.door, 270, 4), deg: 270 });
    expect(framedFaults(fromRoom, { sign: '=', header: false })).toEqual([]);
  });

  describe('a door that fills a passage, no wall beside it in its plane', () => {
    // A 2-wide passage between two rooms, the door across it: only the passage's side walls stand beside the door,
    // perpendicular to its faces.
    const MAP = ['##########', ...Array.from({ length: 4 }, () => '#........#'), '####pp####', '####pp####', '####DD####', '####pp####', '#........#', '#........#', '##########'];
    const VIEWS = [
      { name: 'from the room', x: 5, y: 3, deg: 90 },
      { name: 'from inside the passage', x: 5, y: 5.5, deg: 90 },
      { name: 'from the far room', x: 5, y: 10, deg: 270 },
    ] as const;

    it('from either side and inside it, no [ or ]: shut, its sign field; open, no door cell (the passage is the door’s height)', () => {
      const pass = build(MAP, { room: 'c', passage: '8', top: '8' });
      const doors = [7 * pass.live.w + 4, 7 * pass.live.w + 5];
      for (const v of VIEWS) {
        const shut = shoot(rig(PORTRAIT), { live: pass.live, open: pass.open, ...v });
        expect(cells(shut, true).filter((k) => isPost(k)), v.name).toEqual([]);
        expect(cells(shut).filter(isSign).length, v.name).toBeGreaterThan(20);
        expect(cells(shut).filter(isLintel), v.name).toEqual([]);
      }
      for (const d of doors) pass.live.ceilH[d] = pass.open[d]!;
      for (const v of VIEWS) expect(cells(shoot(rig(PORTRAIT), { live: pass.live, open: pass.open, ...v }), true).filter(isDoorRole), `${v.name}, open`).toEqual([]);
    });

    it('where the passage is taller than the door, the lintel alone over the open gap', () => {
      const pass = build(MAP, { room: 'c', passage: 'c', top: '8' });
      for (const d of [7 * pass.live.w + 4, 7 * pass.live.w + 5]) pass.live.ceilH[d] = pass.open[d]!;
      for (const v of VIEWS) {
        const s = shoot(rig(PORTRAIT), { live: pass.live, open: pass.open, ...v });
        const door = cells(s, true).filter(isDoorRole);
        expect(door.length, v.name).toBeGreaterThan(0);
        expect(door.every(isLintel), v.name).toBe(true);
        expect(new Set(door.map((k) => k.c)).size, `${v.name}: one lintel cell a column`).toBe(door.length);
      }
    });

    it('the control: a wall cell beside the door in its plane given an exposed face (a 1-cell nook planted beside the passage) gives that side’s post', () => {
      const planted = build(MAP.map((r, y) => (y === 6 ? '###npp####' : r)), { room: 'c', passage: '8', top: '8' });
      const s = shoot(rig(PORTRAIT), { live: planted.live, open: planted.open, x: 5, y: 5.5, deg: 90 });
      // The planted nook (3,6) exposes the north face of (3,7), west of the door: facing south, on the right.
      expect(cells(s, true).filter((k) => isPost(k)).map((k) => k.ch)).toContain(']');
      expect(cells(s, true).filter((k) => isPost(k, '['))).toEqual([]);
    });
  });

  it('a door in a room’s corner: one post, on the side of its in-plane wall; the control, the corner opened beside it, gives the second post', () => {
    // The door (5,7) in the south wall, flush against the room's east wall: east of it in its plane is rock with no face.
    const MAP = ['##########', ...Array.from({ length: 6 }, () => '#.....####'), '#####D####', '####ccc###', '##########'];
    const corner = build(MAP, { room: 'c' });
    const s = shoot(rig(PORTRAIT), { live: corner.live, open: corner.open, x: 5.5, y: 3, deg: 90 });
    const posts = cells(s, true).filter((k) => isPost(k));
    // Facing south, the in-plane wall (4,7) is on the right: its post `]`, right of the sign.
    expect([...new Set(posts.map((k) => k.ch))]).toEqual([']']);
    const sign = boxOf(cells(s).filter(isSign));
    expect(new Set(posts.map((k) => k.c))).toEqual(new Set([sign.c1 + 1]));
    const opened = build(MAP.map((r, y) => (y >= 1 && y <= 6 ? '#......###' : r)), { room: 'c' });
    const both = shoot(rig(PORTRAIT), { live: opened.live, open: opened.open, x: 5.5, y: 3, deg: 90 });
    expect(framedFaults(both, { sign: '=', header: true })).toEqual([]);
  });

  it('a door at the end of its wall, open floor beside it in its plane: one post; the control, a wall planted there in the door’s plane, gives the second', () => {
    // The south wall runs from x 0 to 4 and ends at the door (5,7); east of the door the room goes on (6..8, 7).
    const MAP = ['##########', ...Array.from({ length: 6 }, () => '#........#'), '#####D...#', '####cc####', '##########'];
    const open = build(MAP, { room: 'c' });
    const s = shoot(rig(PORTRAIT), { live: open.live, open: open.open, x: 5.5, y: 3, deg: 90 });
    expect([...new Set(cells(s, true).filter((k) => isPost(k)).map((k) => k.ch))]).toEqual([']']);
    const planted = build(MAP.map((r, y) => (y === 7 ? '#####D#..#' : r)), { room: 'c' });
    const both = shoot(rig(PORTRAIT), { live: planted.live, open: planted.open, x: 5.5, y: 3, deg: 90 });
    expect(framedFaults(both, { sign: '=', header: true })).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// The real level

const LEVEL = ((): Level => {
  const r = parseLevel(readLevel('typesetter-test'));
  if (!r.ok) throw new Error(`typesetter-test: ${r.reason}`);
  return r.level;
})();
const SIM = createSim(LEVEL, 0);
const LIVE = SIM.world.grid;
const OPEN = SIM.level.grid.ceilH;
/** The keys room's three locked doors, west to east, in its south wall (y = 28). */
const KEY_DOORS = [
  { x: 37, sign: '!', fg: Family.keyA * 4 + 3 },
  { x: 41, sign: '?', fg: Family.keyB * 4 },
  { x: 45, sign: '&', fg: Family.keyC * 4 },
] as const;
const keysRoom = (x: number, y: number, deg: number, id = PORTRAIT): Shot => shoot(rig(id), { live: LIVE, open: OPEN, x, y, deg, sim: SIM });

/** Every post cell with no sign cell beside it on its door's side in its row: `[` wants a sign on its right, `]` on its left. */
const strayPosts = (s: Shot): string[] =>
  cells(s, true)
    .filter((k) => isPost(k) && !isSign(at(s, k.ch === '[' ? k.c + 1 : k.c - 1, k.r)))
    .map((k) => `${k.ch} at (${k.c},${k.r})`);

describe('the hit along a wall’s face, from the face’s grid line', () => {
  it('at a cell’s far corner (the keys room on iphonese2-landscape from (39.3, 19 + 0.1 added 53 times) at 85°): no post on the wall between the doors', () => {
    let y = 19;
    for (let i = 0; i < 53; i++) y += 0.1;
    expect(y).toBe(24.300000000000075);
    const s = keysRoom(39.3, y, 85, 'iphonese2-landscape');
    // The premise: a ray ends 2.4·10⁻⁷ cell short of the far corner of (42,28)'s north face, where the span's Float32
    // depth puts the hit past the corner, on the edge it shares with (43,28), so the wrapped fraction would name the
    // `?` door (41,28) as its neighbour.
    const corner = faceHits(s, LIVE, 28 * LIVE.w + 42, Face.north).filter((h) => h.u < 1 && h.u > 1 - 1e-6);
    expect(corner.length).toBe(1);
    expect(corner[0]!.byDepth).toBeGreaterThanOrEqual(43);
    expect(strayPosts(s)).toEqual([]);
    expect(cells(s).filter((k) => isPost(k, '[')).length).toBeGreaterThan(0);
  });
});

describe('the grid’s edge', () => {
  it('a wall cell at x = 0 seen within a ray step of its west end, with a door at the previous row’s last cell: no post (the neighbour along a north face is never wrapped)', () => {
    // A 5×5 grid built by hand (a level's border is rock): an open column at x = 0 over the wall (0,3); the door
    // (4,2), shut, is cell (0,3) − 1, with the cell across its north face, (4,1), open.
    const w = 5;
    const plan = ['.###.', '.###.', '.###D', '#####', '#####'];
    const n = w * plan.length;
    const g: WorldGrid = { w, h: plan.length, floorH: new Int16Array(n), ceilH: new Int16Array(n), wallMat: new Uint8Array(n).fill(1), floorMat: new Uint8Array(n).fill(1), ceilMat: new Uint8Array(n).fill(1), staticLight: new Uint8Array(n).fill(182), tags: new Uint8Array(n) };
    const open = new Int16Array(n);
    plan.forEach((row, y) => [...row].forEach((ch, x) => {
      const i = y * w + x;
      if (ch === '.') g.ceilH[i] = 32;
      if (ch === 'D') g.tags[i] = 1;
      open[i] = ch === '#' ? 0 : 32;
    }));
    const s = shoot(rig(PORTRAIT), { live: g, open, x: 0.6, y: 0.5, deg: 90 });
    const edge = faceHits(s, g, 3 * w, Face.north).filter((h) => h.u < h.step && h.step <= POST_STEP);
    expect(edge.length).toBe(1);
    expect(cells(s, true).filter(isDoorRole)).toEqual([]);
  });
});

describe('off axis: the keys room’s slanted views', () => {
  // x 37.5-45.5, y 18.5-23 by 0.25, yaw 80°, 90° and 100°: 285 views a layout.
  const POSES: { x: number; y: number; deg: number }[] = [];
  for (let y = 18.5; y <= 23.01; y += 0.25) for (const x of [37.5, 39.5, 41.5, 43.5, 45.5]) for (const deg of [80, 90, 100]) POSES.push({ x, y, deg });
  /** In every column that holds a post: each door sign and each lintel there. */
  function postColumnFaults(s: Shot): string[] {
    const out: string[] = [];
    for (let c = -1; c <= s.cols; c++) {
      const col = Array.from({ length: s.rows }, (_, r) => at(s, c, r));
      if (!col.some((t) => isPost(t))) continue;
      col.forEach((t, r) => {
        if (isSign(t)) out.push(`sign ${t.ch} at (${c},${r})`);
        if (isLintel(t)) out.push(`lintel at (${c},${r})`);
      });
    }
    return out;
  }
  for (const id of [...LAYOUT_PRESET_IDS, '1366x235', '1366x260', '1920x1061']) {
    it(`${id}: no door sign and no lintel in a post's column, in all ${POSES.length} views`, () => {
      const faults: string[] = [];
      for (const p of POSES) for (const f of postColumnFaults(keysRoom(p.x, p.y, p.deg, id))) faults.push(`(${p.x}, ${p.y}) ${p.deg}°: ${f}`);
      expect(faults).toEqual([]);
    }, 120_000);
  }

  it('the 1920×1061 view at (41.5, 19) facing south: the `!` door’s top row ends in its `]`, the post standing where the column’s other ray has the sign', () => {
    const s = keysRoom(41.5, 19, 90, '1920x1061');
    const bang = cells(s).filter((k) => isSign(k) && k.ch === '!');
    const b = boxOf(bang);
    expect(at(s, b.c1 + 1, b.r0)).toMatchObject({ ch: ']', role: Role.door });
    expect(postColumnFaults(s)).toEqual([]);
  });

  it('head-on, a post ends at its door’s open height: the post’s rows are its sign’s rows, and its column takes no lintel', () => {
    const s = keysRoom(41.5, 19, 90);
    const q = boxOf(cells(s).filter((k) => isSign(k) && k.ch === '?'));
    for (const c of [q.c0 - 1, q.c1 + 1]) {
      const rows = Array.from({ length: s.rows }, (_, r) => r).filter((r) => isPost(at(s, c, r)));
      expect(rows, `column ${c}`).toEqual(Array.from({ length: q.r1 - q.r0 + 1 }, (_, i) => q.r0 + i));
      expect(same(at(s, c, q.r0 - 1), was(s, c, q.r0 - 1)), `column ${c} above the post: the wall's tone`).toBe(true);
    }
    expect(at(s, q.c0, q.r0 - 1)).toMatchObject({ ch: '_', role: Role.door });
  });
});

describe('attack cases', () => {
  it('a door seen through another open door: the far door’s sign inside the near door’s gap, under the near lintel, between the near posts', () => {
    // Two doors in line: the near one (5,7) open, the far one (5,13) shut, a room between them.
    const MAP = ['###########', ...Array.from({ length: 6 }, () => '#.........#'), '#####D#####', ...Array.from({ length: 5 }, () => '#.........#'), '#####D#####', '####ccc####', '###########'];
    const two = build(MAP, { room: 'e' });
    const near = 7 * two.live.w + 5;
    two.live.ceilH[near] = two.open[near]!;
    const s = shoot(rig(PORTRAIT), { live: two.live, open: two.open, x: 5.5, y: 4.5, deg: 90 });
    const posts = cells(s, true).filter((k) => isPost(k));
    const left = Math.min(...posts.filter((k) => k.ch === '[').map((k) => k.c));
    const right = Math.max(...posts.filter((k) => k.ch === ']').map((k) => k.c));
    const sign = cells(s).filter(isSign);
    expect(sign.length).toBeGreaterThan(0);
    expect(sign.every((k) => k.c > left && k.c < right)).toBe(true);
    const lintel = cells(s).filter(isLintel);
    expect(lintel.length).toBeGreaterThan(0);
    expect(Math.min(...lintel.map((k) => k.r))).toBeLessThan(Math.min(...sign.map((k) => k.r)));
    // The far door is framed too, inside the near door's frame: its own posts beside its sign.
    const far = boxOf(sign);
    expect(isPost(at(s, far.c0 - 1, far.r1), '[') && isPost(at(s, far.c1 + 1, far.r1), ']')).toBe(true);
    expect(far.c0 - 1).toBeGreaterThan(left);
    expect(far.c1 + 1).toBeLessThan(right);
  });

  it('a door in the grid’s edge column, shut and open: framed while shut, its frame round the void once open, nothing written off the grid', () => {
    // Built by hand: the door (6,2) is in the last column, the open room west of it.
    const w = 7;
    const plan = ['#######', '......#', '......D', '......#', '#######'];
    const n = w * plan.length;
    const g: WorldGrid = { w, h: plan.length, floorH: new Int16Array(n), ceilH: new Int16Array(n), wallMat: new Uint8Array(n).fill(1), floorMat: new Uint8Array(n).fill(1), ceilMat: new Uint8Array(n).fill(1), staticLight: new Uint8Array(n).fill(182), tags: new Uint8Array(n) };
    const open = new Int16Array(n);
    plan.forEach((row, y) => [...row].forEach((ch, x) => {
      const i = y * w + x;
      if (ch === '.') g.ceilH[i] = 56;
      if (ch === 'D') g.tags[i] = 1;
      open[i] = ch === '#' ? 0 : ch === 'D' ? 32 : 56;
    }));
    const shut = shoot(rig(PORTRAIT), { live: g, open, x: 2, y: 2.5, deg: 0 });
    expect(framedFaults(shut, { sign: '=', header: true })).toEqual([]);
    g.ceilH[2 * w + 6] = 32;
    const opened = shoot(rig(PORTRAIT), { live: g, open, x: 2, y: 2.5, deg: 0 });
    expect(cells(opened).filter(isSign)).toEqual([]);
    expect(cells(opened, true).filter((k) => isPost(k)).length).toBeGreaterThan(0);
  });

  it('doors in the spare columns −1 and N: the pass draws them there too', () => {
    const room = build(ROOM);
    const r = rig(PORTRAIT);
    // Turned so that the door's west edge sits at the view's right edge, and then its east edge at the left edge.
    const spares: string[] = [];
    for (let deg = 40; deg <= 140; deg += 1) {
      const s = shoot(r, { live: room.live, open: room.open, ...before(room.door, 90, 4), deg });
      for (const c of [-1, s.cols]) for (let row = 0; row < s.rows; row++) if (isDoorRole(at(s, c, row))) spares.push(`${c}`);
    }
    expect(new Set(spares)).toEqual(new Set(['-1', '60']));
  });

  it('R12: a turn of 1, 3 or 7 whole columns scrolls every door cell with its column, unchanged, spares included', () => {
    const r = rig(PORTRAIT);
    const p = r.proj;
    let compared = 0;
    for (const [x, y] of [
      [41.5, 19],
      [39.3, 24.3],
      [44, 21.5],
    ] as const) {
      const base = Math.round((0.25 * p.M + 3) * 256);
      const a = shoot(r, { live: LIVE, open: OPEN, x, y, yaw: bamForCol256(p, base), sim: SIM });
      for (const k of [1, 3, 7]) {
        const b = shoot(r, { live: LIVE, open: OPEN, x, y, yaw: bamForCol256(p, base + 256 * k), sim: SIM });
        expect(b.col0).toBe((a.col0 + k) % p.M);
        for (let c = -1; c <= a.cols; c++) {
          if (c - k < -1) continue;
          for (let row = 0; row < a.rows; row++) {
            const ta = at(a, c, row);
            if (isDoorRole(ta)) compared++;
            expect(same(at(b, c - k, row), ta), `(${x}, ${y}) turned ${k}: column ${c}, row ${row}`).toBe(true);
          }
        }
      }
    }
    expect(compared).toBeGreaterThan(500);
  });

  it('the 9- and 10-row grids, a 3×3 level and a door taller than its room: no throw, and every door cell a door role over a tone cell', () => {
    for (const id of ['1366x235', '1366x260']) {
      const s = keysRoom(41.5, 22, 90, id);
      expect(cells(s).filter(isSign).length, id).toBeGreaterThan(0);
      for (const k of changed(s)) expect(was(s, k.c, k.r).role, `${id} (${k.c},${k.r})`).toBe(Role.architecture);
    }
    const tiny = build(['###', '#.#', '###']);
    expect(changed(shoot(rig(PORTRAIT), { live: tiny.live, open: tiny.open, x: 1.5, y: 1.5, deg: 30 }))).toEqual([]);
    const tall = build(ROOM, { room: '8', top: 'e' });
    const s = shoot(rig(PORTRAIT), { live: tall.live, open: tall.open, ...before(tall.door, 90, 4), deg: 90 });
    expect(framedFaults(s, { sign: '=', header: false })).toEqual([]);
  });
});

describe('the key entries and the frame’s colour', () => {
  /** Every door cell in a key colour that is not its key's sign in its key's entry. */
  const keyColourFaults = (s: Shot): string[] =>
    cells(s, true)
      .filter((k) => isDoorRole(k) && (KEY_FAMILIES.includes(k.fg >> 2) || k.role === Role.keyDoor) && !(k.role === Role.keyDoor && KEY_DOORS.some((d) => d.sign === k.ch && d.fg === k.fg)))
      .map((k) => `${k.ch} fg ${k.fg} role ${k.role} at (${k.c},${k.r})`);

  it('from the keys room facing south: `!` keyA 3, `?` keyB 0, `&` keyC 0, role keyDoor; their posts and lintels wood, role door, never a key colour', () => {
    const s = keysRoom(41.5, 19, 90);
    for (const d of KEY_DOORS) {
      const sign = cells(s).filter((k) => k.ch === d.sign && k.role === Role.keyDoor);
      expect(sign.length, d.sign).toBeGreaterThan(8);
      expect(new Set(sign.map((k) => k.fg)), d.sign).toEqual(new Set([d.fg]));
    }
    const frame = cells(s, true).filter((k) => isPost(k) || isLintel(k));
    expect(frame.length).toBeGreaterThan(20);
    for (const k of frame) {
      expect(k.fg >> 2, `${k.ch} at (${k.c},${k.r})`).toBe(Family.wood);
      expect(k.role).toBe(Role.door);
    }
    expect(keyColourFaults(s)).toEqual([]);
    // Facing south the east door is on the left: `&`, `?`, `!` from left to right.
    const order = KEY_DOORS.map((d) => Math.min(...cells(s).filter((k) => k.ch === d.sign && k.role === Role.keyDoor).map((k) => k.c)));
    expect(order[2]!).toBeLessThan(order[1]!);
    expect(order[1]!).toBeLessThan(order[0]!);
  });

  it('a locked door of each key in a flat wall, head-on: framed as a plain door is, its sign at its key’s entry, role keyDoor', () => {
    for (const d of KEY_DOORS) {
      const room = build(ROOM, { tag: d.sign });
      const s = shoot(rig(PORTRAIT), { live: room.live, open: room.open, ...before(room.door, 90, 4), deg: 90 });
      expect(framedFaults(s, { sign: d.sign, header: true }), d.sign).toEqual([]);
      const sign = cells(s).filter(isSign);
      expect(new Set(sign.map((k) => `${k.fg}/${k.role}`)), d.sign).toEqual(new Set([`${d.fg}/${Role.keyDoor}`]));
      expect(keyColourFaults(s), d.sign).toEqual([]);
    }
  });

  it('the control: a key-coloured post fails "never a key colour"', () => {
    const s = keysRoom(41.5, 19, 90);
    const post = cells(s).find((k) => isPost(k))!;
    const planted = Uint8Array.from(s.gpu);
    planted[off(s, post.c, post.r) + 1] = Family.keyB * 4;
    expect(keyColourFaults({ ...s, gpu: planted })).toEqual([`${post.ch} fg ${Family.keyB * 4} role ${Role.door} at (${post.c},${post.r})`]);
  });
});

describe('light (R8): the frame and a plain door follow the wall; a key’s sign keeps its entry', () => {
  /** The shade a door cell takes from the wall's tone glyph under it: ` . :` 0, `;` 1, `+ %` 2, `#` 3. */
  const SHADE: Readonly<Record<string, number>> = { '.': 0, ':': 0, ';': 1, '+': 2, '%': 2, '#': 3 };

  it('every frame and plain-door cell takes the shade of its tone glyph, over every tone glyph, near and far, lit and dark', () => {
    const seen = new Set<string>();
    for (const light of [255, 182, 109, 44, 22, 10]) {
      const room = build(ROOM, { light });
      for (const d of [1.5, 4, 9]) {
        const s = shoot(rig(PORTRAIT), { live: room.live, open: room.open, ...before(room.door, 90, d), deg: 90 });
        for (const k of changed(s)) {
          const tone = was(s, k.c, k.r).ch;
          seen.add(tone);
          expect(k.fg, `light ${light}, ${d} cells: ${k.ch} over ${tone}`).toBe(Family.wood * 4 + SHADE[tone]!);
        }
      }
    }
    expect([...seen].sort()).toEqual(['#', '%', '+', '.', ':', ';']);
  });

  it('a blank cell stays blank: in total darkness the door is blank like its wall', () => {
    const dark = build(ROOM, { light: 0 });
    const s = shoot(rig(PORTRAIT), { live: dark.live, open: dark.open, ...before(dark.door, 90, 4), deg: 90 });
    expect(cells(s).every((k) => k.ch === ' ')).toBe(true);
    expect(changed(s)).toEqual([]);
  });

  it('the keys room relit to 22: the frame drops to wood 0 over the dots, and each sign keeps its key entry', () => {
    const sim = createSim(LEVEL, 0);
    const g = sim.world.grid;
    for (let y = 18; y <= 27; y++) for (let x = 33; x <= 49; x++) g.staticLight[y * g.w + x] = 22;
    const s = shoot(rig(PORTRAIT), { live: g, open: OPEN, x: 41.5, y: 19, deg: 90, sim });
    const frame = cells(s, true).filter((k) => isPost(k) || isLintel(k));
    expect(frame.length).toBeGreaterThan(20);
    for (const k of frame) {
      expect(was(s, k.c, k.r).ch, `(${k.c},${k.r})`).toBe('.');
      expect(k.fg, `(${k.c},${k.r})`).toBe(Family.wood * 4);
    }
    for (const d of KEY_DOORS) {
      const sign = cells(s).filter((k) => k.ch === d.sign && k.role === Role.keyDoor);
      expect(sign.length, d.sign).toBeGreaterThan(8);
      expect(new Set(sign.map((k) => k.fg)), d.sign).toEqual(new Set([d.fg]));
    }
  });
});

describe('actors and the overlay win', () => {
  it('a creature, its outline and a pickup over a door cell keep their texels; the overlay composites over door cells as over walls', () => {
    const room = build(ROOM);
    const view = { ...before(room.door, 90, 4), deg: 90 };
    const bare = shoot(rig(PORTRAIT), { live: room.live, open: room.open, ...view });
    const leaf = boxOf(cells(bare).filter(isSign));
    // A gunner a cell before the door, right of the view's centre (clear of the aim mark's cells), over the leaf and
    // its right post, and an ammo pickup on the floor at the door's foot, over the leaf's bottom row.
    const actors = createActorView(4);
    actors.x[0] = room.door[0] + 0.15;
    actors.y[0] = room.door[1] - 1;
    actors.z[0] = 0;
    actors.radius[0] = CREATURE_RADIUS;
    actors.height[0] = CREATURE_HEIGHT / HEIGHT_UNITS;
    actors.species[0] = Species.hitscan;
    actors.alert[0] = AlertState.alerted;
    actors.entity[0] = 1;
    actors.count = 1;
    const pickups = createPickupView(4);
    pickups.x[0] = room.door[0] + 0.6;
    pickups.y[0] = room.door[1] - 0.15;
    pickups.z[0] = 0;
    pickups.kind[0] = PickupKind.ammo;
    pickups.entity[0] = 9;
    pickups.count = 1;
    const s = shoot(rig(PORTRAIT), { live: room.live, open: room.open, ...view, actors, pickups, overlay: true });
    const claimed = cells(s, true).filter((k) => { const t = was(s, k.c, k.r); return t.role !== Role.architecture && t.role !== Role.empty; });
    const roles = new Set(claimed.map((k) => was(s, k.c, k.r).role));
    expect(roles.has(Role.creatureLetter) && roles.has(Role.creatureBody) && roles.has(Role.pickup), [...roles].join(',')).toBe(true);
    expect(claimed.filter((k) => inBox(leaf, k.c, k.r)).length, 'actors over the leaf').toBeGreaterThan(4);
    for (const k of claimed) expect(same(k, was(s, k.c, k.r)), `(${k.c},${k.r})`).toBe(true);
    // The aim mark's cells lie on the leaf: the composite shows the mark there.
    const lines = toClipboardText(s.buf, { gpu: s.ov!, cols: s.cols, rows: s.rows }).split('\n');
    for (const [c, r] of aimMarkCells(s.cols, s.rows)) {
      const t = at(s, c, r);
      expect(isSign(t), `(${c},${r}) under the aim mark`).toBe(true);
      expect(t.flags).toBe(0);
      expect(isActorRole(t.role)).toBe(false);
      expect(overlayWins(t.flags, t.role, Role.aim)).toBe(true);
      expect(lines[r]![c]).toBe('-');
    }
  });
});

describe('the frame path', () => {
  const CALLS = fileURLToPath(new URL('./door-look-calls.ts', import.meta.url));
  type Run = { minorGc: number; otherGc: number; heapGrowth: number };
  const measure = (control: boolean): { calls: number; drawn: number; runs: Run[]; baseline: number } =>
    JSON.parse(execFileSync(process.execPath, ['--expose-gc', CALLS, ...(control ? ['--control'] : [])], { encoding: 'utf8' }));
  const least = (r: { runs: Run[]; baseline: number }): number => Math.min(...r.runs.map((x) => x.heapGrowth)) - r.baseline;

  it('10,000 calls in their own process, three times over: no minor GC, and the heap flat (under 1 KB over the measurement’s own cost)', () => {
    const r = measure(false);
    expect(r.runs).toHaveLength(3);
    expect(r.calls).toBe(30_000);
    expect(r.drawn, 'every call drew a door').toBe(30_000);
    expect(r.runs.map((x) => x.minorGc)).toEqual([0, 0, 0]);
    expect(least(r)).toBeLessThan(1024);
  }, 120_000);

  it('the control: a per-call subarray is caught in every run (a minor GC, or 1 KB or more over the measurement’s own cost)', () => {
    const r = measure(true);
    expect(r.calls).toBe(30_000);
    expect(r.runs.every((x) => x.minorGc > 0 || x.heapGrowth - r.baseline >= 1024)).toBe(true);
    expect(least(r)).toBeGreaterThanOrEqual(1024);
  }, 120_000);

  const SRC = readFileSync(fileURLToPath(new URL('../../src/core/render/door-look.ts', import.meta.url)), 'utf8');
  /** The module's code: types, comments and strings out. */
  const CODE = stripTypeScriptTypes(SRC)
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/\/\/.*$/gm, '')
    .replace(/'[^'\n]*'|`[^`]*`/g, "''");

  it('drawDoors calls no function but Math.floor (which the JIT inlines, as in the caster): every double it computes stays in it, so no double crosses a call', () => {
    const start = CODE.indexOf('function drawDoors(');
    expect(start).toBeGreaterThan(0);
    const open = CODE.indexOf('{', CODE.indexOf(')', start));
    let depth = 0;
    let end = open;
    for (; end < CODE.length; end++) {
      if (CODE[end] === '{') depth++;
      else if (CODE[end] === '}' && --depth === 0) break;
    }
    const body = CODE.slice(open, end);
    const calls = [...body.matchAll(/([\w$.]+)\s*\(/g)].map((m) => m[1]).filter((f) => !['if', 'for', 'while', 'switch', 'return'].includes(f ?? ''));
    expect(new Set(calls)).toEqual(new Set(['Math.floor']));
  });

  it('it takes no held keys and no phase: drawDoors(dl, c, g, open, pose, buf), and the module imports nothing of the sim', () => {
    expect(drawDoors.length).toBe(6);
    expect(SRC).toMatch(/export function drawDoors\(dl: DoorLook, c: Caster, g: WorldGrid, open: Int16Array, pose: Pose, buf: CellBuffer\): void/);
    expect([...SRC.matchAll(/^import .* from '([^']+)';$/gm)].map((m) => m[1]).filter((p) => (p ?? '').includes('sim/'))).toEqual([]);
  });

  it('per layout: the two rays’ spans as Int32 and a column’s classes', () => {
    const r = rig(PORTRAIT);
    const dl = createDoorLook(r.c);
    expect(dl.part).toBeInstanceOf(Int32Array);
    expect(dl.part).toHaveLength(2 * r.c.spans.maxSpans);
    expect(dl.cls).toBeInstanceOf(Uint8Array);
    expect(dl.cls).toHaveLength(r.proj.rows + 1);
  });
});

describe('the look’s constants', () => {
  /** Faults of a glyph table against the characters it must hold. */
  const codeFaults = (got: readonly number[], want: string): string[] => [...want].flatMap((ch, i) => (got[i] === code(ch) ? [] : [`${ch}: ${got[i]}, not ${code(ch)}`]));

  it('the glyph codes are ASCII − 32: the signs = ! ? & (a plain door, then keys 1-3), the posts [ ], the lintel _', () => {
    expect(codeFaults(SIGN_GLYPH, '=!?&')).toEqual([]);
    expect(codeFaults([POST_LEFT, POST_RIGHT, LINTEL], '[]_')).toEqual([]);
    expect(SIGN_GLYPH).toHaveLength(4);
  });

  it('the control: a swapped code fails', () => {
    expect(codeFaults([SIGN_GLYPH[0]!, SIGN_GLYPH[2]!, SIGN_GLYPH[1]!, SIGN_GLYPH[3]!], '=!?&')).toEqual([`!: ${code('?')}, not ${code('!')}`, `?: ${code('!')}, not ${code('?')}`]);
    expect(codeFaults([POST_RIGHT, POST_LEFT, LINTEL], '[]_')).toHaveLength(2);
  });

  it('a plain door’s sign in wood, the keys’ signs at keyA 3, keyB 0 and keyC 0; a post shows while the ray step is at most 1/8 cell', () => {
    expect(SIGN_FG).toEqual([Family.wood * 4, Family.keyA * 4 + 3, Family.keyB * 4, Family.keyC * 4]);
    expect(POST_STEP).toBe(0.125);
  });
});
