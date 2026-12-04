// The BOOM balloon (src/core/render/boom-look.ts; R9, the request of 2026-12-03: "when thrown it explodes when hits
// the floor, and then it draws a baloon saying BOOM").
//
// Its place, in a Session: each case throws a real bomb in levels/typesetter-test.txt, the player placed by an
// in-memory copy of its `player` line (and one gunner added for the ledge); the file is never written. For the 60
// frames after the burst (1 s), the overlay holds every one of the art's cells in Role.boom, so no kept cell (the
// weapon art, its muzzle cell, the aim mark: shot-cells.ts shotKept) and no edge column took one, and none of them lies
// on or under the aim mark's row, (rows − 1) >> 1, which is over the weapon's footprint at every size. On the 61st
// frame there is none.
// - Point-blank: walked into the lit room's west wall, or up to the shut mech-room door, the player throws; the bomb
//   drops at the foot, a fifth of a cell from the eye (within PLAYER_RADIUS, where project() draws nothing), and the
//   balloon stands at the top centre, its tail's tip in the centre column (the control: from 0.5 cells it projects).
// - Thrown down from the balcony at a gunner on the floor below, on every preset: the burst projects into the weapon's
//   rows, and the balloon sits over the aim mark's row, whole.
// - Its cells, cell for cell: the art at the top centre, `.`, `-`, `'` and the blanks in the marker family's white
//   (SHOT_FG), the rest in fresh splatter's orange (BOOM_FG), all Role.boom with the overlay flag; and the same cells
//   under reducedFlash, reducedMotion and mono, which have nothing of it to change.
//
// The pass alone, on a synthetic frame (the eye at (20.5, 20.5) facing east, the typesetter's weapon, shot and aim
// passes run first, as on the page): the tail's tip on the point a cell over the burst; only a boom row draws one;
// none past MAX_RANGE; a burst off the view's side or behind the eye kept whole at that edge, never in columns 0 and
// cols − 1, the edge marks left as they are; scene actors show through it and walls never do; each of its cells listed
// once in the shot pass's written list (over this frame's trace, over another balloon) and cleared with the shot marks
// before the next frame's; on a grid of fewer than 13 rows, where it cannot sit over the aim mark's row, it stands at
// the top and the aim mark and the art keep their cells. And 10,000 calls in a process of their own allocate nothing
// (tests/render/boom-look-calls.ts, against a control that does).

import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { BALLOON_ART } from '../../src/core/art/balloon.ts';
import { createCellBuffer, createOverlayBuffer, FG, FLAGS, GLYPH, ROLE, TEXEL_BYTES, writeCell, writeOverlayCell, type CellBuffer, type OverlayBuffer, type OverlayView } from '../../src/core/cells/buffer.ts';
import { Flag, Role } from '../../src/core/cells/roles.ts';
import { toClipboardText } from '../../src/core/cells/text.ts';
import { createSession } from '../../src/core/dev-formats.ts';
import { LAYOUT_PRESETS } from '../../src/core/layout/presets.ts';
import { simYaw, type RenderYaw } from '../../src/core/math/angle.ts';
import type { RenderOptions } from '../../src/core/options.ts';
import { BOOM_FG, drawBooms } from '../../src/core/render/boom-look.ts';
import { createCaster, type Caster } from '../../src/core/render/caster.ts';
import { createProjectileView, createShotView, ShotKind, type Pose, type ProjectileView } from '../../src/core/render/contracts.ts';
import { createProjection, renderYawFor, type Projection } from '../../src/core/render/projection.ts';
import type { TickIntent } from '../../src/core/sim/input.ts';
import { EYE_HEIGHT, MAX_RANGE, PLAYER_RADIUS } from '../../src/core/tuning.ts';
import { createActorPass, type ActorPass } from '../../src/core/typeset/actor-pass.ts';
import { aimMarkCells, drawAim } from '../../src/core/typeset/aim.ts';
import { isAllowed } from '../../src/core/typeset/classes.ts';
import { EDGE_MARK_FG, EDGE_MARK_FLAGS, EDGE_MARK_LEFT, EDGE_MARK_RIGHT } from '../../src/core/typeset/edge-mark.ts';
import { Family, SHADES } from '../../src/core/typeset/palette.gen.ts';
import { createShotPass, drawShots, SHOT_FG, type ShotPass } from '../../src/core/typeset/shots.ts';
import type { OverlayFrame } from '../../src/core/typeset/typesetter.ts';
import { createWeaponPass, drawWeapon, type WeaponPass } from '../../src/core/typeset/weapon.ts';

const LEVEL = readFileSync(fileURLToPath(new URL('../../levels/typesetter-test.txt', import.meta.url)), 'utf8');
const ROWS = BALLOON_ART.split('\n');
/** The art's cells: each row's from its first glyph on. */
const CELLS = ROWS.reduce((n, row) => n + row.trimStart().length, 0);
/** The tail's tip: the bottom row's last glyph's column in the art. */
const TIP = ROWS[ROWS.length - 1]!.length - 1;
const I = (o: Partial<TickIntent> = {}): TickIntent => ({ move: 0, strafe: 0, turnBam: 0, fire: 0, use: 0, weapon: 0, ...o });

interface Throw {
  x: number;
  y: number;
  deg: number;
  walk: number;
  add?: string;
}

interface Seen {
  /** Boom cells per frame from the burst, ages 0 to 60. */
  readonly cells: number[];
  /** Per frame, the lowest row and the bottom row's columns holding a boom cell. */
  readonly bottom: number[];
  readonly bottomCols: number[][];
  /** Per frame, every boom texel as "column,row glyph fg flags". */
  readonly texels: string[][];
  readonly cols: number;
  readonly rows: number;
  /** The burst's distance from the player. */
  readonly d: number;
}

function burst(layout: string, t: Throw, options: Partial<RenderOptions> = {}): Seen {
  let level = LEVEL.replace(/^player [^\n]*$/m, `player ${t.x} ${t.y} ${t.deg}`);
  if (t.add !== undefined) level = level.replace(/^\[things\]\n/m, `[things]\n${t.add}\n`);
  const s = createSession({ level, seed: 0, layout, name: 'boom-look', options });
  s.step([...Array<TickIntent>(t.walk).fill(I({ move: 1 })), I({ weapon: 4 }), I({ fire: 1 })]);
  let last = s.state().projectiles.find((q) => q.bomb === true);
  expect(last, 'a bomb in flight').toBeDefined();
  for (let n = 0; n < 600 && s.state().projectiles.some((q) => q.bomb === true); n++) {
    last = s.state().projectiles.find((q) => q.bomb === true);
    s.step([I()]);
  }
  const p = s.state().player;
  const seen: Seen = { cells: [], bottom: [], bottomCols: [], texels: [], cols: s.overlay.cols, rows: s.overlay.rows, d: Math.hypot((last?.x ?? 0) - p.x, (last?.y ?? 0) - p.y) };
  for (let age = 0; age <= 60; age++) {
    if (age > 0) s.step([I()]);
    const { cols, rows, gpu } = s.overlay;
    let n = 0;
    let low = -1;
    const texels: string[] = [];
    for (let i = 0; i < cols * rows; i++) {
      const o = i * TEXEL_BYTES;
      if (gpu[o + ROLE] !== Role.boom) continue;
      n++;
      low = Math.max(low, Math.floor(i / cols));
      texels.push(`${i % cols},${Math.floor(i / cols)} ${gpu[o + GLYPH]} ${gpu[o + FG]} ${gpu[o + FLAGS]}`);
    }
    const at: number[] = [];
    for (let c = 0; low >= 0 && c < cols; c++) if (gpu[(low * cols + c) * TEXEL_BYTES + ROLE] === Role.boom) at.push(c);
    seen.cells.push(n);
    seen.bottom.push(low);
    seen.bottomCols.push(at);
    seen.texels.push(texels);
  }
  return seen;
}

function expectWhole(seen: Seen): void {
  expect(seen.cells.slice(0, 60), 'every cell of the art on each of the 60 frames').toEqual(Array<number>(60).fill(CELLS));
  expect(seen.cells[60], 'gone on the 61st').toBe(0);
  for (const low of seen.bottom.slice(0, 60)) expect(low, 'over the aim mark’s row').toBeLessThan((seen.rows - 1) >> 1);
}

const WALL: Throw = { x: 4.5, y: 6.5, deg: 180, walk: 40 };
const DOOR: Throw = { x: 7.5, y: 14.5, deg: 90, walk: 40 };
const LEDGE: Throw = { x: 25, y: 22.5, deg: 180, walk: 0, add: 'gunner 20.5 22.5 0' };
/** The control's throw: from 0.5 cells off the lit room's west wall, the bomb bursts beyond PLAYER_RADIUS. */
const NEAR: Throw = { x: 2.5, y: 6.5, deg: 180, walk: 0 };

describe('the BOOM balloon’s place', () => {
  it.each(['pixel4a-landscape', 'pixel4a-portrait', 'desktop-1920'])('%s: point-blank at the wall and at the shut door, the whole balloon at the top centre for 1 s', (layout) => {
    for (const t of [WALL, DOOR]) {
      const seen = burst(layout, t);
      expect(seen.d, 'the bomb dropped at the foot, within PLAYER_RADIUS').toBeLessThanOrEqual(PLAYER_RADIUS);
      expectWhole(seen);
      expect(seen.bottom[0], 'its bottom row the art’s last').toBe(ROWS.length - 1);
      expect(seen.bottomCols[0], 'its tail’s tip in the centre column').toEqual([(seen.cols >> 1) - 1, seen.cols >> 1]);
    }
  });

  it('the control: from 0.5 cells the burst projects, and the balloon is drawn where it points', () => {
    const seen = burst('pixel4a-landscape', NEAR);
    expect(seen.d).toBeGreaterThan(PLAYER_RADIUS);
    expectWhole(seen);
  });

  it.each(Object.keys(LAYOUT_PRESETS))('%s: thrown down from the ledge, no balloon cell is lost to the weapon art, its muzzle or the aim mark', (layout) => {
    const seen = burst(layout, LEDGE);
    expectWhole(seen);
  });
});

describe('the BOOM balloon’s cells', () => {
  it('cell for cell the art, at the top centre for a point-blank burst: `.`, `-`, `\'` and the blanks in the marker white, the rest in fresh splatter’s orange, Role.boom, the overlay flag', () => {
    expect(BOOM_FG).toBe(Family.splatter * SHADES + SHADES - 1);
    expect(SHOT_FG).toBe(Family.marker * SHADES + SHADES - 1);
    const seen = burst('pixel4a-landscape', WALL);
    const c0 = (seen.cols >> 1) - TIP;
    const want: string[] = [];
    ROWS.forEach((row, r) => {
      for (let c = row.length - row.trimStart().length; c < row.length; c++) {
        const ch = row[c]!;
        // Every glyph is one R3 lets the boom role draw: strokes and blanks, no letter.
        expect(isAllowed(Role.boom, ch.charCodeAt(0) - 32), JSON.stringify(ch)).toBe(true);
        want.push(`${c0 + c},${r} ${ch.charCodeAt(0) - 32} ${".-' ".includes(ch) ? SHOT_FG : BOOM_FG} ${Flag.overlay}`);
      }
    });
    expect(want).toHaveLength(CELLS);
    for (const age of [0, 30, 59]) expect(seen.texels[age], `age ${age}`).toEqual(want);
    // The white edges and the orange word, sides and tail: both colours drawn.
    expect(new Set(want.map((t) => t.split(' ')[2]))).toEqual(new Set([String(SHOT_FG), String(BOOM_FG)]));
  });

  it.each([
    ['reducedFlash', { reducedFlash: true }],
    ['reducedMotion', { reducedMotion: true }],
    ['mono', { mono: true }],
  ] as const)('under %s the same cells, frame by frame: at point-blank and from 0.5 cells', (_name, options) => {
    for (const t of [WALL, NEAR]) {
      const plain = burst('pixel4a-landscape', t);
      const other = burst('pixel4a-landscape', t, options);
      expect(other.texels).toEqual(plain.texels);
      expect(other.cells.slice(0, 60)).toEqual(Array<number>(60).fill(CELLS));
    }
  });
});

/** One grid's passes and inputs, as tests/typeset/shots.test.ts builds them: the eye at (20.5, 20.5) facing east. */
interface Rig {
  readonly cols: number;
  readonly rows: number;
  readonly proj: Projection;
  readonly c: Caster;
  readonly ap: ActorPass;
  readonly sp: ShotPass;
  readonly wp: WeaponPass;
  readonly ov: OverlayBuffer;
  readonly scene: CellBuffer;
  readonly pv: ProjectileView;
  readonly view: OverlayFrame;
  readonly pose: Pose;
  readonly ry: RenderYaw;
}

function rig(cols: number, rows: number): Rig {
  const proj = createProjection(cols, rows, 70);
  return {
    cols,
    rows,
    proj,
    c: createCaster(proj),
    ap: createActorPass(cols, rows),
    sp: createShotPass(cols, rows),
    wp: createWeaponPass(),
    ov: createOverlayBuffer(cols, rows),
    scene: createCellBuffer({ cols, rows, M: proj.M }),
    pv: createProjectileView(0),
    view: { weapon: 1, sinceShot: -1, wait: 0, aim: 1, shots: createShotView(8) },
    pose: { x: 20.5, y: 20.5, eyeZ: EYE_HEIGHT / 16 },
    ry: renderYawFor(proj, simYaw(0)),
  };
}

/** The point `d` cells from the eye at `deg` degrees from its facing (positive to the right), at floor height z. */
const around = (r: Rig, deg: number, d: number, z = 0): [number, number, number] => [r.pose.x + d * Math.cos((deg * Math.PI) / 180), r.pose.y + d * Math.sin((deg * Math.PI) / 180), z];

/** Adds a ShotView row of `kind` at `at`. */
function row(r: Rig, kind: number, at: readonly [number, number, number]): void {
  const v = r.view.shots;
  v.kind[v.count] = kind;
  v.age[v.count] = 0;
  v.x[v.count] = at[0];
  v.y[v.count] = at[1];
  v.z[v.count] = at[2];
  v.count++;
}

/** A frame as the page draws it: the typesetter's weapon, shot and aim passes, then the balloon. */
function frame(r: Rig): void {
  drawWeapon(r.wp, r.ov, r.view);
  drawShots(r.sp, r.ap, r.c, r.pose, r.ry, r.pv, r.view, r.ov, r.scene);
  drawAim(r.ov, r.view);
  drawBooms(r.sp, r.ap, r.c, r.pose, r.ry, r.view.shots, r.ov);
}

/** The overlay's cells of `role`, as "column,row". */
function cellsOf(ov: OverlayView, role: number): string[] {
  const out: string[] = [];
  for (let i = 0; i < ov.cols * ov.rows; i++) if (ov.gpu[i * TEXEL_BYTES + ROLE] === role) out.push(`${i % ov.cols},${Math.floor(i / ov.cols)}`);
  return out;
}
const roleAt = (ov: OverlayView, c: number, r: number): number => ov.gpu[(r * ov.cols + c) * TEXEL_BYTES + ROLE] ?? -1;

/** Where a world point lands in the overlay (fractional column, row), from atan2, as tests/typeset/shots.test.ts finds it. */
function screenOf(r: Rig, at: readonly [number, number, number]): [number, number] {
  const p = r.proj;
  const a = Math.atan2(at[1] - r.pose.y, at[0] - r.pose.x);
  let col = (((a / p.dtheta - r.ry.col0) % p.M) + p.M) % p.M;
  if (col > p.M / 2) col -= p.M;
  const d = Math.hypot(at[0] - r.pose.x, at[1] - r.pose.y);
  return [col - r.ry.frac / 256, (p.horizon - (p.Fs * (at[2] - r.pose.eyeZ)) / d) / 4];
}

/** The balloon's left column and top row, from its cells (its top row is the art's first, one cell in). */
function corner(ov: OverlayView): [number, number] {
  const cells = cellsOf(ov, Role.boom).map((k) => k.split(',').map(Number) as [number, number]);
  return [Math.min(...cells.map(([c]) => c)), Math.min(...cells.map(([, r]) => r))];
}

describe('drawBooms on a frame of its own', () => {
  it.each([
    [60, 65, 6, 3],
    [106, 30, 9, -5],
    [130, 30, 14, 12],
  ] as const)('%i×%i: the tail’s tip on the point a cell over the burst, the whole balloon over it', (cols, rows, d, deg) => {
    const r = rig(cols, rows);
    const at = around(r, deg, d);
    row(r, ShotKind.boom, at);
    frame(r);
    expect(cellsOf(r.ov, Role.boom)).toHaveLength(CELLS);
    const [x, y] = screenOf(r, [at[0], at[1], at[2] + 1]);
    // Away from a rounding edge, so the two projections cannot part on it.
    expect(Math.abs((x % 1) - 0.5), 'the column not at a half').toBeGreaterThan(0.02);
    expect(Math.min(y % 1, 1 - (y % 1)), 'the row not at a whole').toBeGreaterThan(0.02);
    const tip = [Math.round(x), Math.floor(y)] as const;
    expect(roleAt(r.ov, tip[0], tip[1]), 'the tip').toBe(Role.boom);
    expect(r.ov.gpu[(tip[1] * cols + tip[0]) * TEXEL_BYTES + GLYPH], 'the tip is the tail’s `|`').toBe('|'.charCodeAt(0) - 32);
    expect(corner(r.ov)).toEqual([tip[0] - TIP, tip[1] - (ROWS.length - 1)]);
  });

  it('only a boom row draws one: a trace’s, an impact’s or a hit’s row at the same point draws none', () => {
    for (const kind of [ShotKind.hit, ShotKind.wall, ShotKind.far, ShotKind.impact, ShotKind.hitImpact]) {
      const r = rig(60, 65);
      row(r, kind, around(r, 0, 6));
      frame(r);
      expect(cellsOf(r.ov, Role.boom), `kind ${kind}`).toEqual([]);
    }
  });

  it(`none past MAX_RANGE (${MAX_RANGE}) of the eye, as no impact mark there; one just inside it`, () => {
    const far = rig(60, 65);
    row(far, ShotKind.boom, around(far, 0, MAX_RANGE + 0.5));
    frame(far);
    expect(cellsOf(far.ov, Role.boom)).toEqual([]);
    const near = rig(60, 65);
    row(near, ShotKind.boom, around(near, 0, MAX_RANGE - 1.5));
    frame(near);
    expect(cellsOf(near.ov, Role.boom)).toHaveLength(CELLS);
  });

  it.each([
    ['off the view’s left side', -70, 5, 'left'],
    ['behind the eye, on its left', -150, 4, 'left'],
    ['off the view’s right side', 75, 5, 'right'],
    ['behind the eye, on its right', 140, 4, 'right'],
  ] as const)('a burst %s: kept whole at that edge, never in columns 0 and cols − 1, the edge marks as they were', (_name, deg, d, side) => {
    for (const [cols, rows] of [[60, 65], [106, 30]] as const) {
      const r = rig(cols, rows);
      const mid = (rows - 3) >> 1;
      writeOverlayCell(r.ov, 0, mid, EDGE_MARK_LEFT, EDGE_MARK_FG, Role.marker, EDGE_MARK_FLAGS);
      writeOverlayCell(r.ov, cols - 1, mid + 1, EDGE_MARK_RIGHT, EDGE_MARK_FG, Role.marker, EDGE_MARK_FLAGS);
      row(r, ShotKind.boom, around(r, deg, d));
      frame(r);
      const cells = cellsOf(r.ov, Role.boom);
      expect(cells, `${cols}×${rows}`).toHaveLength(CELLS);
      const columns = cells.map((k) => Number(k.split(',')[0]));
      expect(Math.min(...columns), `${cols}×${rows}`).toBe(side === 'left' ? 1 : cols - 1 - ROWS[1]!.length);
      expect(Math.max(...columns), `${cols}×${rows}`).toBe(side === 'left' ? ROWS[1]!.length : cols - 2);
      expect([roleAt(r.ov, 0, mid), roleAt(r.ov, cols - 1, mid + 1)]).toEqual([Role.marker, Role.marker]);
    }
  });

  it('scene actors show through it, a wall never does, and its blanks are drawn blank over the scene (the composite: copy as text)', () => {
    const r = rig(60, 65);
    row(r, ShotKind.boom, around(r, 0, 6));
    frame(r);
    const [c0, r0] = corner(r.ov);
    // The `|` of B's stem on the word's first row, and a blank inside the balloon.
    const stem = [c0 + 4, r0 + 2] as const;
    const blank = [c0 + 2, r0 + 2] as const;
    expect(ROWS[2]![stem[0] - c0]).toBe('|');
    expect(ROWS[2]![blank[0] - c0]).toBe(' ');
    const glyph = (ch: string): number => ch.charCodeAt(0) - 32;
    writeCell(r.scene, stem[0], stem[1], glyph('#'), 3, Role.architecture, 0);
    writeCell(r.scene, blank[0], blank[1], glyph('#'), 3, Role.architecture, 0);
    const text = (): string[] => toClipboardText(r.scene, r.ov).split('\n');
    expect(text()[stem[1]]![stem[0]], 'a wall under the stem').toBe('|');
    expect(text()[blank[1]]![blank[0]], 'a wall under a blank').toBe(' ');
    for (const [role, ch] of [[Role.creatureLetter, 'm'], [Role.creatureBody, '#'], [Role.projectileHead, '*'], [Role.pickup, '$']] as const) {
      writeCell(r.scene, stem[0], stem[1], glyph(ch), 40, role, Flag.actor);
      expect(text()[stem[1]]![stem[0]], `role ${role}`).toBe(ch);
    }
  });

  it('cleared with the shot marks before the next frame’s: a frame with no boom row leaves none, and the aim mark and the art as they are', () => {
    const r = rig(60, 65);
    row(r, ShotKind.boom, around(r, 0, 6));
    row(r, ShotKind.impact, around(r, 0, 6));
    frame(r);
    expect(cellsOf(r.ov, Role.boom)).toHaveLength(CELLS);
    const weapon = cellsOf(r.ov, Role.weapon);
    const aim = cellsOf(r.ov, Role.aim);
    r.view.shots.count = 0;
    frame(r);
    expect(cellsOf(r.ov, Role.boom)).toEqual([]);
    expect(cellsOf(r.ov, Role.shotImpact)).toEqual([]);
    expect(cellsOf(r.ov, Role.weapon)).toEqual(weapon);
    expect(cellsOf(r.ov, Role.aim)).toEqual(aim);
    // Two bursts at once: two balloons, both cleared.
    row(r, ShotKind.boom, around(r, -20, 8));
    row(r, ShotKind.boom, around(r, 20, 8));
    frame(r);
    expect(cellsOf(r.ov, Role.boom).length).toBeGreaterThan(CELLS);
    r.view.shots.count = 0;
    frame(r);
    expect(cellsOf(r.ov, Role.boom)).toEqual([]);
  });

  it('each of its cells is listed once in the shot pass’s written list: over this frame’s trace, or over another balloon, it lists only the cells it is the first to take', () => {
    const r = rig(60, 65);
    // A wall trace straight ahead to a point 2 cells up, 6 cells out: it climbs the centre column through the balloon.
    row(r, ShotKind.wall, [r.pose.x + 6, r.pose.y, 2]);
    row(r, ShotKind.boom, around(r, 0, 6));
    row(r, ShotKind.boom, around(r, 0, 6));
    drawWeapon(r.wp, r.ov, r.view);
    drawShots(r.sp, r.ap, r.c, r.pose, r.ry, r.pv, r.view, r.ov, r.scene);
    drawAim(r.ov, r.view);
    const before = Uint8Array.from(r.ov.gpu);
    const n = r.sp.n;
    drawBooms(r.sp, r.ap, r.c, r.pose, r.ry, r.view.shots, r.ov);
    const boom = cellsOf(r.ov, Role.boom);
    const taken = boom.filter((k) => {
      const [c, y] = k.split(',').map(Number) as [number, number];
      return before[(y * r.cols + c) * TEXEL_BYTES + ROLE] === Role.shotTrace;
    });
    expect(boom).toHaveLength(CELLS);
    expect(taken.length, 'trace cells the balloon took').toBeGreaterThan(0);
    expect(r.sp.n - n).toBe(CELLS - taken.length);
    expect(new Set(r.sp.written.subarray(0, r.sp.n)).size, 'no index twice').toBe(r.sp.n);
  });

  it.each([
    [106, 9, 114],
    [106, 10, 116],
    [106, 11, CELLS],
    [106, 12, CELLS],
    [106, 13, CELLS],
    [40, 9, 114],
  ] as const)('%i×%i, under 13 rows no room over the aim mark’s row: a point-blank balloon stands at the top, %i cells, the aim mark and the art keeping theirs', (cols, rows, cells) => {
    const bare = rig(cols, rows);
    drawWeapon(bare.wp, bare.ov, bare.view);
    drawAim(bare.ov, bare.view);
    const r = rig(cols, rows);
    row(r, ShotKind.boom, around(r, 0, 0.1));
    frame(r);
    const boom = cellsOf(r.ov, Role.boom);
    expect(boom).toHaveLength(cells);
    expect(Math.max(...boom.map((k) => Number(k.split(',')[1])))).toBeLessThanOrEqual(ROWS.length - 1);
    expect(cellsOf(r.ov, Role.weapon)).toEqual(cellsOf(bare.ov, Role.weapon));
    for (const [c, row0] of aimMarkCells(cols, rows)) expect(roleAt(r.ov, c, row0), `the aim mark at ${c},${row0}`).toBe(Role.aim);
    if (rows >= 13) expect(Math.max(...boom.map((k) => Number(k.split(',')[1])))).toBeLessThan((rows - 1) >> 1);
  });
});

describe('the frame path', () => {
  const CALLS = fileURLToPath(new URL('./boom-look-calls.ts', import.meta.url));
  type Run = { minorGc: number; otherGc: number; heapGrowth: number };
  const measure = (control: boolean): { calls: number; drawn: number; top: number; runs: Run[]; baseline: number } =>
    JSON.parse(execFileSync(process.execPath, ['--expose-gc', CALLS, ...(control ? ['--control'] : [])], { encoding: 'utf8' }));
  const least = (r: { runs: Run[]; baseline: number }): number => Math.min(...r.runs.map((x) => x.heapGrowth)) - r.baseline;

  it('10,000 calls in their own process, three times over: no minor GC, and the heap flat (under 1 KB over the measurement’s own cost)', () => {
    const r = measure(false);
    expect(r.runs).toHaveLength(3);
    expect(r.calls).toBe(30_000);
    // Five frames in turn: four draw the whole balloon (ahead, off the left side, behind, point-blank), one none (past
    // MAX_RANGE); the point-blank one at the top centre.
    expect([r.drawn, r.top], 'the calls that drew the whole balloon, and at the top centre').toEqual([24_000, 6_000]);
    expect(r.runs.map((x) => x.minorGc)).toEqual([0, 0, 0]);
    expect(least(r)).toBeLessThan(1024);
  }, 120_000);

  it('the control: a per-call subarray is caught in every run (a minor GC, or 1 KB or more over the measurement’s own cost)', () => {
    const r = measure(true);
    expect(r.calls).toBe(30_000);
    expect(r.runs.every((x) => x.minorGc > 0 || x.heapGrowth - r.baseline >= 1024)).toBe(true);
    expect(least(r)).toBeGreaterThanOrEqual(1024);
  }, 120_000);
});
