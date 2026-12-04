// The shot trace and impact marks: typeset/shots.ts draws, every typeset,
// overlay cells from the weapon's muzzle on screen to where each recent
// player shot went (the OverlayFrame's ShotView), a streak to each of the
// player's shells in flight (the ProjectileView), and an impact mark at each
// end point that has one. End points are projected afresh from the frame's
// pose (world-anchored), the cells are the marker family's white, and every
// scene actor shows through them.

import { describe, expect, it } from 'vitest';
import { createCellBuffer, createOverlayBuffer, FG, FLAGS, GLYPH, overlayIndex, ROLE, TEXEL_BYTES, writeCell, writeOverlayCell, type CellBuffer, type OverlayBuffer, type OverlayView } from '../../src/core/cells/buffer.ts';
import { Flag, Role, ROLE_RULES } from '../../src/core/cells/roles.ts';
import { FONT_CELL_H, FONT_CELL_W, FONT_ROWS } from '../../src/core/font/glyphs.gen.ts';
import { BAM_TURN, simYaw, type RenderYaw } from '../../src/core/math/angle.ts';
import { DEFAULT_RENDER_OPTIONS, optionBits, withOptions } from '../../src/core/options.ts';
import { castFrame, createCaster, type Caster } from '../../src/core/render/caster.ts';
import { createActorView, createProjectileView, createShotView, ShotKind, type Pose, type ProjectileView } from '../../src/core/render/contracts.ts';
import { createProjection, renderYawFor, type Projection } from '../../src/core/render/projection.ts';
import { createShotRecord, fillShotView, recordShots, SHOT_VIEW_ROWS, TRACE_TICKS } from '../../src/core/render/shot-record.ts';
import { lumaForOptionBits } from '../../src/core/replay/flash-check.ts';
import { expandReplay } from '../../src/core/replay/format.ts';
import { sessionForReplay } from '../../src/core/replay/run.ts';
import { createSim, stepSim } from '../../src/core/sim/state.ts';
import { IDLE_INTENT } from '../../src/core/sim/input.ts';
import { EYE_HEIGHT, FLASH_DELTA, MAX_RANGE, PLAYER_RADIUS } from '../../src/core/tuning.ts';
import { createActorPass, type ActorPass } from '../../src/core/typeset/actor-pass.ts';
import { aimMarkCells, drawAim } from '../../src/core/typeset/aim.ts';
import { isAllowed, RESERVED_GLYPHS } from '../../src/core/typeset/classes.ts';
import { EDGE_MARK_FG, EDGE_MARK_FLAGS, EDGE_MARK_LEFT, EDGE_MARK_RIGHT } from '../../src/core/typeset/edge-mark.ts';
import { CVD_KINDS, Family, SHADES, THREAT_PRESETS } from '../../src/core/typeset/palette.gen.ts';
import { createShotPass, drawShots, SHOT_FADE_GLYPH, SHOT_FG, SHOT_FLAGS, SHOT_GLYPHS, SHOT_IMPACT_GLYPH, SHOT_IMPACT_TOP_GLYPH, SHOT_TRACE_GLYPH, type ShotPass } from '../../src/core/typeset/shots.ts';
import { createTypesetter, typesetFrame, type OverlayFrame } from '../../src/core/typeset/typesetter.ts';
import { createWeaponPass, drawWeapon, muzzleRow, type WeaponPass } from '../../src/core/typeset/weapon.ts';
import { level as levelText, replay } from '../determinism/shared.ts';
import { level } from '../render/scene.ts';

const FOV = 70;
const EYE_Z = EYE_HEIGHT / 16;
const glyphOf = (ch: string): number => ch.charCodeAt(0) - 0x20;
const chOf = (g: number): string => String.fromCharCode(0x20 + g);

/** One grid's pass and its inputs: the eye at (20.5, 20.5) facing east (yaw 0) unless a test turns it. */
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
  pose: Pose;
  yaw: number;
  ry: RenderYaw;
}

function rig(cols: number, rows: number, weapon: 0 | 1 | 2 = 1): Rig {
  const proj = createProjection(cols, rows, FOV);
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
    pv: createProjectileView(4),
    view: { weapon, sinceShot: -1, wait: 0, aim: 0, shots: createShotView(SHOT_VIEW_ROWS) },
    pose: { x: 20.5, y: 20.5, eyeZ: EYE_Z },
    yaw: 0,
    ry: renderYawFor(proj, simYaw(0)),
  };
}

/** Turns the rig's eye to `bam`. */
function turn(r: Rig, bam: number): void {
  r.yaw = bam >>> 0;
  r.ry = renderYawFor(r.proj, simYaw(r.yaw));
}

/** The world point `d` cells from the eye, `dc` columns right of the view's centre, at height z (cells). */
function pointAt(r: Rig, dc: number, d: number, z = EYE_Z): [number, number, number] {
  const a = (r.yaw / BAM_TURN) * 2 * Math.PI + dc * r.proj.dtheta;
  return [r.pose.x + d * Math.cos(a), r.pose.y + d * Math.sin(a), z];
}

/** Where a world point lands in the overlay (fractional column, row), from atan2: its bearing past col0, less the pan; its sample row over 4. */
function screenOf(r: Rig, at: readonly [number, number, number]): [number, number] {
  const p = r.proj;
  const a = Math.atan2(at[1] - r.pose.y, at[0] - r.pose.x);
  let col = (((a / p.dtheta - r.ry.col0) % p.M) + p.M) % p.M;
  if (col > p.M / 2) col -= p.M;
  const d = Math.hypot(at[0] - r.pose.x, at[1] - r.pose.y);
  return [col - r.ry.frac / 256, (p.horizon - (p.Fs * (at[2] - r.pose.eyeZ)) / d) / 4];
}

/** Adds a row to the frame's ShotView. */
function shot(r: Rig, kind: number, at: readonly [number, number, number], age = 0): void {
  const v = r.view.shots;
  const n = v.count;
  v.kind[n] = kind;
  v.age[n] = age;
  v.x[n] = at[0];
  v.y[n] = at[1];
  v.z[n] = at[2];
  v.count = n + 1;
}

/** Adds a shell to the frame's ProjectileView (entity 1 + row), the player's unless `fromPlayer` is 0. */
function shell(r: Rig, at: readonly [number, number, number], fromPlayer: 0 | 1 = 1, entity = 1 + r.pv.count): void {
  const k = r.pv.count;
  r.pv.x[k] = at[0];
  r.pv.y[k] = at[1];
  r.pv.z[k] = at[2];
  r.pv.entity[k] = entity;
  r.pv.fromPlayer[k] = fromPlayer;
  r.pv.count = k + 1;
}

/** The weapon pass, then the shot pass, as typesetFrame runs them. */
function draw(r: Rig, view: OverlayFrame | null = r.view): void {
  drawWeapon(r.wp, r.ov, view);
  drawShots(r.sp, r.ap, r.c, r.pose, r.ry, r.pv, view, r.ov, r.scene);
}

interface Cell {
  readonly c: number;
  readonly r: number;
  readonly ch: string;
  readonly role: number;
  readonly fg: number;
  readonly flags: number;
}
const texel = (ov: OverlayView, c: number, r: number): Cell => {
  const o = overlayIndex(ov.cols, c, r) * TEXEL_BYTES;
  return { c, r, ch: chOf(ov.gpu[o + GLYPH]!), role: ov.gpu[o + ROLE]!, fg: ov.gpu[o + FG]!, flags: ov.gpu[o + FLAGS]! };
};
/** Every overlay texel of the shot roles, row-major. */
function shotCells(ov: OverlayView, role?: number): Cell[] {
  const out: Cell[] = [];
  for (let r = 0; r < ov.rows; r++) {
    for (let c = 0; c < ov.cols; c++) {
      const t = texel(ov, c, r);
      if (t.role === Role.shotTrace || t.role === Role.shotImpact) if (role === undefined || t.role === role) out.push(t);
    }
  }
  return out;
}
const at = (cells: readonly Cell[]): string[] => cells.map((k) => `${k.c},${k.r}`).sort();
/** Whether a set of cells is one 8-connected run. */
function connected(cells: readonly Cell[]): boolean {
  if (cells.length === 0) return true;
  const left = new Set(at(cells));
  const todo = [at(cells)[0]!];
  left.delete(todo[0]!);
  while (todo.length > 0) {
    const [c, r] = todo.pop()!.split(',').map(Number) as [number, number];
    for (let dc = -1; dc <= 1; dc++) {
      for (let dr = -1; dr <= 1; dr++) {
        const k = `${c + dc},${r + dr}`;
        if (left.delete(k)) todo.push(k);
      }
    }
  }
  return left.size === 0;
}
/** Every cell a segment from (x0, y0) to (x1, y1) touches, sampled finely (a superset of the pass's half-cell samples). */
function touched(x0: number, y0: number, x1: number, y1: number): Set<string> {
  const out = new Set<string>();
  const n = Math.ceil(64 * Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0))) + 1;
  for (let s = 0; s <= n; s++) out.add(`${Math.floor(x0 + ((x1 - x0) * s) / n)},${Math.floor(y0 + ((y1 - y0) * s) / n)}`);
  return out;
}
function coverage(g: number): number {
  let n = 0;
  for (let r = 0; r < FONT_CELL_H; r++) for (let b = FONT_ROWS[g * FONT_CELL_H + r] ?? 0; b !== 0; b >>= 1) n += b & 1;
  return n / (FONT_CELL_W * FONT_CELL_H);
}

// The planned grids, odd and even, and 39-41 columns by 9-12 rows (no art under 40 columns; tiny on 9-11 rows).
const GRIDS: readonly (readonly [number, number])[] = [
  [60, 65],
  [106, 30],
  [111, 31],
  [69, 74],
  [100, 22],
  ...[39, 40, 41].flatMap((cols) => [9, 10, 11, 12].map((rows) => [cols, rows] as const)),
];

describe('the constants', () => {
  it('the glyphs: a trace `\'`, its far fade `.`, an impact `:` over `"`; shared ink, allowed by R3 in their roles', () => {
    expect([SHOT_TRACE_GLYPH, SHOT_FADE_GLYPH, SHOT_IMPACT_TOP_GLYPH, SHOT_IMPACT_GLYPH].map(chOf)).toEqual(["'", '.', ':', '"']);
    expect([...SHOT_GLYPHS].map(chOf).sort()).toEqual(['"', "'", '.', ':']);
    for (const g of [SHOT_TRACE_GLYPH, SHOT_FADE_GLYPH]) expect(isAllowed(Role.shotTrace, g)).toBe(true);
    for (const g of [SHOT_IMPACT_TOP_GLYPH, SHOT_IMPACT_GLYPH]) expect(isAllowed(Role.shotImpact, g)).toBe(true);
    for (const g of SHOT_GLYPHS) expect(RESERVED_GLYPHS.includes(chOf(g))).toBe(false);
  });

  it('the tone: the marker family’s white, the overlay flag, never reverse (the aim mark’s)', () => {
    expect(SHOT_FG).toBe(Family.marker * SHADES + SHADES - 1);
    expect(SHOT_FLAGS).toBe(Flag.overlay);
    expect(ROLE_RULES.shotTrace.families).toEqual(['marker']);
    expect(ROLE_RULES.shotImpact.families).toEqual(['marker']);
  });

  it('flash-safe as drawn: every glyph the pass writes, at its fg, is below FLASH_DELTA in every palette row the checker judges a frame in (L ≤ 0.0833)', () => {
    const rows = [
      lumaForOptionBits(0),
      lumaForOptionBits(optionBits(withOptions(DEFAULT_RENDER_OPTIONS, { mono: true }))),
      ...THREAT_PRESETS.map((t) => lumaForOptionBits(optionBits(withOptions(DEFAULT_RENDER_OPTIONS, { threatPreset: t })))),
      ...CVD_KINDS.map((k) => lumaForOptionBits(optionBits(withOptions(DEFAULT_RENDER_OPTIONS, { cvd: k })))),
    ];
    let peak = 0;
    for (const Y of rows) {
      for (const g of SHOT_GLYPHS) {
        const L = coverage(g) * (Y[SHOT_FG] ?? 0);
        peak = Math.max(peak, L);
        expect(L, chOf(g)).toBeLessThan(FLASH_DELTA);
      }
    }
    expect(peak).toBeGreaterThan(0.08); // `"`
    expect(peak).toBeLessThanOrEqual(0.0834);
    expect(SHOT_FLAGS & Flag.reverse).toBe(0);
  });
});

describe('a trace: from the muzzle cell to the end point, `\'` a cell', () => {
  it.each(GRIDS)('%i×%i: a straight shot is a column of `\'` in column cols >> 1, from the muzzle cell up to the end point’s row', (cols, rows) => {
    const r = rig(cols, rows);
    shot(r, ShotKind.wall, pointAt(r, 0, 6));
    draw(r);
    const m = muzzleRow(cols, rows, r.view);
    const want: string[] = [];
    for (let row = rows >> 1; row <= Math.min(m, rows - 1); row++) want.push(`${cols >> 1},${row}`);
    const cells = shotCells(r.ov);
    expect(at(cells)).toEqual(want.sort());
    for (const k of cells) expect(k).toMatchObject({ ch: "'", role: Role.shotTrace, fg: SHOT_FG, flags: SHOT_FLAGS });
    // A straight trace never meets the aim mark's cells.
    for (const [c, row] of aimMarkCells(cols, rows)) expect(want.includes(`${c},${row}`)).toBe(false);
  });

  it.each([[60, 65], [111, 31], [40, 10]] as const)('%i×%i: a slanted trace is one run of `\'` along the segment, its ends the muzzle cell and the end point’s cell', (cols, rows) => {
    // Up-left, up-right, far right, and (on the taller grids) a near end point below the eye that stays above the art.
    const ends = [[-7.3, 5, EYE_Z], [4.6, 9, EYE_Z + 0.4], [11.4, 20, EYE_Z], ...(rows >= 30 ? [[-2.2, 3, 0.2] as const] : [])] as const;
    for (const [dc, d, z] of ends) {
      const r = rig(cols, rows);
      const end = pointAt(r, dc, d, z);
      shot(r, ShotKind.hit, end);
      draw(r);
      const [x1, y1] = screenOf(r, end);
      const m = muzzleRow(cols, rows, r.view);
      const cells = shotCells(r.ov);
      const what = `${cols}×${rows} at ${dc}, ${d}, ${z}`;
      expect(cells.length, what).toBeGreaterThan(1);
      expect(cells.every((k) => k.ch === "'" && k.role === Role.shotTrace), what).toBe(true);
      expect(connected(cells), what).toBe(true);
      const path = touched(cols / 2, m, x1, y1);
      for (const k of at(cells)) expect(path.has(k), `${what}: ${k} off the segment`).toBe(true);
      expect(at(cells), what).toContain(`${cols >> 1},${m}`);
      expect(at(cells), what).toContain(`${Math.floor(x1)},${Math.floor(y1)}`);
    }
  });

  it('clipped to the grid: an end point off the left edge draws to the edge, never into columns 0 and cols − 1 or past the grid', () => {
    const r = rig(60, 65);
    writeOverlayCell(r.ov, 0, 40, EDGE_MARK_LEFT, EDGE_MARK_FG, Role.marker, EDGE_MARK_FLAGS);
    writeOverlayCell(r.ov, 59, 40, EDGE_MARK_RIGHT, EDGE_MARK_FG, Role.marker, EDGE_MARK_FLAGS);
    const end = pointAt(r, -50, 6);
    expect(screenOf(r, end)[0]).toBeLessThan(-10);
    shot(r, ShotKind.wall, end);
    shot(r, ShotKind.impact, end);
    draw(r);
    const cells = shotCells(r.ov);
    expect(connected(cells)).toBe(true);
    expect(Math.min(...cells.map((k) => k.c))).toBe(1);
    expect(Math.max(...cells.map((k) => k.c))).toBe(30);
    expect(cells.every((k) => k.role === Role.shotTrace)).toBe(true); // the impact is off the grid
    expect(texel(r.ov, 0, 40)).toMatchObject({ ch: '<', role: Role.marker, flags: EDGE_MARK_FLAGS });
    expect(texel(r.ov, 59, 40)).toMatchObject({ ch: '>', role: Role.marker, flags: EDGE_MARK_FLAGS });
  });

  it('a trace across column 0 or cols − 1 at any slope leaves both edge columns to the edge marks', () => {
    for (const dc of [-60, -45, -31, 31, 45, 60]) {
      for (const z of [EYE_Z, 0, 1.6]) {
        const r = rig(40, 12);
        shot(r, ShotKind.far, pointAt(r, dc, 4, z));
        draw(r);
        for (const k of shotCells(r.ov)) expect(k.c === 0 || k.c === 39, `${dc} ${z}: ${k.c},${k.r}`).toBe(false);
      }
    }
  });

  it('a far trace fades: its last third `.`, the rest `\'`, and it leaves no impact', () => {
    for (const [cols, rows, dc] of [[60, 65, 0], [106, 30, 0], [69, 74, 3.3], [111, 31, -5.2]] as const) {
      const r = rig(cols, rows);
      const end = pointAt(r, dc, MAX_RANGE);
      shot(r, ShotKind.far, end);
      draw(r);
      const [x1, y1] = screenOf(r, end);
      const x0 = cols / 2;
      const y0 = muzzleRow(cols, rows, r.view);
      const len = Math.hypot(x1 - x0, y1 - y0);
      const cells = shotCells(r.ov);
      expect(cells.every((k) => k.role === Role.shotTrace)).toBe(true);
      const dots = cells.filter((k) => k.ch === '.');
      expect(dots.length, `${cols}×${rows}`).toBeGreaterThan(0);
      for (const k of cells) {
        // How far along the segment the cell's centre lies.
        const t = ((k.c + 0.5 - x0) * (x1 - x0) + (k.r + 0.5 - y0) * (y1 - y0)) / (len * len);
        if (t < 2 / 3 - 0.12) expect(k.ch, `${cols}×${rows} ${k.c},${k.r} t ${t.toFixed(2)}`).toBe("'");
        if (t > 2 / 3 + 0.12) expect(k.ch, `${cols}×${rows} ${k.c},${k.r} t ${t.toFixed(2)}`).toBe('.');
      }
    }
  });

  it('world-anchored: after a turn or a step the trace ends where its end point projects in this frame', () => {
    const r = rig(106, 30);
    const end = pointAt(r, 0.4, 7);
    shot(r, ShotKind.wall, end);
    const ends: string[] = [];
    // Turns of a few columns and sub-column pans, either way, and a step to the side.
    for (const [bam, dx, dy] of [[0, 0, 0], [-15_000_000, 0, 0], [21_234_567, 0, 0], [123_456, 0, 0], [-40_000_000, 0, 0], [0, 0, 0.6], [9_876_543, -0.5, -0.4]] as const) {
      turn(r, bam);
      r.pose = { x: 20.5 + dx, y: 20.5 + dy, eyeZ: EYE_Z };
      draw(r);
      const [x1, y1] = screenOf(r, end);
      const cells = at(shotCells(r.ov));
      const cell = `${Math.floor(x1)},${Math.floor(y1)}`;
      expect(cells, `turn ${bam}, step ${dx},${dy}: ${x1.toFixed(3)}`).toContain(cell);
      ends.push(cell);
    }
    expect(new Set(ends).size).toBeGreaterThanOrEqual(5);
  });

  it(`an end point within PLAYER_RADIUS (${PLAYER_RADIUS}) draws nothing`, () => {
    for (const end of [[20.5 + PLAYER_RADIUS * 0.9, 20.5, EYE_Z], [20.5, 20.5 - PLAYER_RADIUS * 0.5, 0], [20.5, 20.5, EYE_Z]] as const) {
      const r = rig(60, 65);
      shot(r, ShotKind.wall, end);
      shot(r, ShotKind.impact, end);
      shell(r, end);
      draw(r);
      expect(shotCells(r.ov), JSON.stringify(end)).toEqual([]);
    }
  });

  it('an end point beside or behind the eye: the trace runs from the muzzle to the edge on the end point’s own side (after a turn of any size); its impact is off the grid', () => {
    // Degrees right of the view's centre (negative: left), at 3 cells.
    for (const [deg, side] of [[60, 58], [85, 58], [100, 58], [150, 58], [170, 58], [179, 58], [-60, 1], [-100, 1], [-150, 1], [-170, 1], [-179, 1]] as const) {
      const r = rig(60, 65);
      const a = (deg / 180) * Math.PI;
      const end = [20.5 + 3 * Math.cos(a), 20.5 + 3 * Math.sin(a), EYE_Z] as const;
      shot(r, ShotKind.wall, end);
      shot(r, ShotKind.impact, end);
      draw(r);
      const cells = shotCells(r.ov);
      expect(cells.every((k) => k.role === Role.shotTrace), `${deg}°`).toBe(true);
      expect(connected(cells), `${deg}°`).toBe(true);
      expect(at(cells), `${deg}°`).toContain(`30,${muzzleRow(60, 65, r.view)}`);
      const cs = cells.map((k) => k.c);
      expect(side === 58 ? Math.max(...cs) : Math.min(...cs), `${deg}°`).toBe(side);
      expect(side === 58 ? Math.min(...cs) : Math.max(...cs), `${deg}°`).toBe(30);
    }
  });

  it('a newer trace over an older one; every kind of trace row draws (hit, wall, far), an impact row never draws a trace', () => {
    const r = rig(60, 65);
    shot(r, ShotKind.hit, pointAt(r, -3.3, 6), 3);
    shot(r, ShotKind.wall, pointAt(r, 3.3, 6), 0);
    draw(r);
    const both = shotCells(r.ov);
    expect(both.every((k) => k.role === Role.shotTrace)).toBe(true);
    expect(both.some((k) => k.c < 30) && both.some((k) => k.c > 30)).toBe(true);
    const only = rig(60, 65);
    shot(only, ShotKind.impact, pointAt(only, -3.3, 6));
    shot(only, ShotKind.hitImpact, pointAt(only, 3.3, 6));
    draw(only);
    expect(shotCells(only.ov).every((k) => k.role === Role.shotImpact)).toBe(true);
    expect(shotCells(only.ov)).toHaveLength(4);
  });
});

describe('the muzzle and the weapon art', () => {
  it('the muzzle row: the drawn art’s top in the centre column, at rest and lowered by min(h − 2, wait); the bottom edge with no art', () => {
    for (const [weapon, wait, want] of [[1, 0, 53], [1, 4, 57], [1, 30, 63], [2, 0, 53], [2, 9, 62], [0, 0, 65]] as const) {
      const r = rig(60, 65, weapon);
      r.view.wait = wait;
      shot(r, ShotKind.wall, pointAt(r, 0, 6));
      draw(r);
      const rowsOf = shotCells(r.ov).map((k) => k.r);
      expect(muzzleRow(60, 65, r.view), `weapon ${weapon} wait ${wait}`).toBe(want);
      expect(Math.max(...rowsOf), `weapon ${weapon} wait ${wait}`).toBe(Math.min(want, 64));
    }
  });

  it('a rifle trace’s first cell, the muzzle cell, replaces the art’s top there (the barrel, or a kick’s blank); no other shot cell covers the art', () => {
    for (const weapon of [1, 2] as const) {
      for (const sinceShot of [-1, 0, 1, 2]) {
        for (const wait of [0, 5]) {
          const art = rig(60, 65, weapon);
          art.view.sinceShot = sinceShot;
          art.view.wait = wait;
          draw(art);
          const r = rig(60, 65, weapon);
          r.view.sinceShot = sinceShot;
          r.view.wait = wait;
          const m = muzzleRow(60, 65, r.view);
          // A trace straight up, one that dives into the art (an end point near the floor, just ahead), and impacts on the art.
          shot(r, ShotKind.wall, pointAt(r, 0, 6));
          shot(r, ShotKind.hit, pointAt(r, 0.2, 0.5, 0));
          shot(r, ShotKind.impact, pointAt(r, 1.4, 0.5, 0));
          shot(r, ShotKind.hitImpact, pointAt(r, -1.4, 0.5, 0));
          draw(r);
          const what = `weapon ${weapon} since ${sinceShot} wait ${wait}`;
          expect(texel(r.ov, 30, m), what).toMatchObject({ ch: "'", role: Role.shotTrace });
          for (let row = 0; row < 65; row++) {
            for (let c = 0; c < 60; c++) {
              const a = texel(art.ov, c, row);
              if (a.role !== Role.weapon || (c === 30 && row === m)) continue;
              expect(texel(r.ov, c, row), `${what}: ${c},${row}`).toEqual(a);
            }
          }
        }
      }
    }
  });

  it('a launcher streak never covers the art: its first cell is the one above the muzzle', () => {
    const r = rig(60, 65, 2);
    shell(r, pointAt(r, 0, 0.3));
    draw(r);
    const m = muzzleRow(60, 65, r.view);
    expect(texel(r.ov, 30, m).role).toBe(Role.weapon);
    expect(texel(r.ov, 30, m - 1)).toMatchObject({ ch: "'", role: Role.shotTrace });
  });

  it(`through the record: the muzzle cell shows the trace at ages 0..${TRACE_TICKS - 1}, then the art again`, () => {
    // A wall 4.5 cells east of the player, fired at once.
    const lv = level({ plan: ['##########', '#.....#..#', '##########'], things: ['player 1.5 1.5 0'] });
    const sim = createSim(lv, 1);
    const rec = createShotRecord();
    stepSim(sim, { ...IDLE_INTENT, fire: 1 });
    recordShots(rec, sim);
    const r = rig(60, 65);
    r.pose = { x: 1.5, y: 1.5, eyeZ: EYE_Z };
    const m = muzzleRow(60, 65, r.view);
    const seen: string[] = [];
    for (let age = 0; age <= TRACE_TICKS + 1; age++) {
      fillShotView(rec, sim.tick + age, r.view.shots);
      draw(r);
      seen.push(texel(r.ov, 30, m).ch);
    }
    expect(seen).toEqual(["'", "'", "'", "'", ',', ',']);
  });
});

describe('impact marks', () => {
  it('a wall’s, a hit’s and a burst’s impact: `:` over `"` at the end point’s cell', () => {
    for (const kind of [ShotKind.impact, ShotKind.hitImpact]) {
      for (const [cols, rows, dc, d, z] of [[60, 65, 0, 6, EYE_Z], [106, 30, -4.6, 9, 0.3], [111, 31, 7.3, 15, EYE_Z + 0.5]] as const) {
        const r = rig(cols, rows);
        const end = pointAt(r, dc, d, z);
        shot(r, kind, end);
        draw(r);
        const [x1, y1] = screenOf(r, end);
        const c = Math.floor(x1);
        const row = Math.floor(y1);
        expect(shotCells(r.ov)).toEqual([
          { c, r: row - 1, ch: ':', role: Role.shotImpact, fg: SHOT_FG, flags: SHOT_FLAGS },
          { c, r: row, ch: '"', role: Role.shotImpact, fg: SHOT_FG, flags: SHOT_FLAGS },
        ]);
      }
    }
  });

  it(`drawn over its trace; none beyond MAX_RANGE (${MAX_RANGE}) of the eye; clipped by the grid and the edge columns`, () => {
    const r = rig(60, 65);
    const end = pointAt(r, 0.3, 6);
    shot(r, ShotKind.wall, end);
    shot(r, ShotKind.impact, end);
    draw(r);
    expect(texel(r.ov, 30, 32)).toMatchObject({ ch: '"', role: Role.shotImpact });
    expect(texel(r.ov, 30, 31)).toMatchObject({ ch: ':', role: Role.shotImpact });
    expect(texel(r.ov, 30, 33)).toMatchObject({ ch: "'", role: Role.shotTrace });
    const far = rig(60, 65);
    shot(far, ShotKind.impact, pointAt(far, 0.3, MAX_RANGE + 0.5));
    shot(far, ShotKind.hitImpact, pointAt(far, 2.3, MAX_RANGE + 2));
    draw(far);
    expect(shotCells(far.ov)).toEqual([]);
    const near = rig(60, 65);
    shot(near, ShotKind.impact, pointAt(near, 0.3, MAX_RANGE - 0.5));
    draw(near);
    expect(shotCells(near.ov)).toHaveLength(2);
    // On the top row only its `"` fits; in an edge column neither is drawn.
    const top = rig(60, 65);
    shot(top, ShotKind.impact, pointAt(top, 0.3, 2, EYE_Z + 2.6));
    draw(top);
    expect(screenOf(top, pointAt(top, 0.3, 2, EYE_Z + 2.6))[1]).toBeGreaterThan(0.2);
    expect(screenOf(top, pointAt(top, 0.3, 2, EYE_Z + 2.6))[1]).toBeLessThan(0.8);
    expect(shotCells(top.ov).map((k) => k.ch)).toEqual(['"']);
    const edge = rig(60, 65);
    const e = pointAt(edge, -29.7, 6);
    expect(Math.floor(screenOf(edge, e)[0])).toBe(0);
    shot(edge, ShotKind.impact, e);
    draw(edge);
    expect(shotCells(edge.ov)).toEqual([]);
  });

  /** A rig whose scene has a creature body (actor cells) over columns c0..c1, rows r0..r1, around an impact at (30, 32); `scene` is its scene before the pass. */
  function covered(c0: number, c1: number, r0: number, r1: number, kind: number): Rig & { readonly before: Uint8Array } {
    const r = rig(60, 65);
    for (let row = r0; row <= r1; row++) for (let c = c0; c <= c1; c++) writeCell(r.scene, c, row, glyphOf('#'), 29, Role.creatureBody, Flag.actor);
    const before = r.scene.gpu.slice();
    shot(r, kind, pointAt(r, 0.3, 6));
    draw(r);
    return Object.assign(r, { before });
  }
  const impactAt = (r: Rig): string[] => at(shotCells(r.ov, Role.shotImpact));

  it('a hit’s impact beside the body over it: the nearest columns on its rows where neither cell holds an actor, left first', () => {
    expect(impactAt(covered(28, 32, 30, 34, ShotKind.hitImpact))).toEqual(['27,31', '27,32']);
    expect(impactAt(covered(25, 32, 30, 34, ShotKind.hitImpact))).toEqual(['33,31', '33,32']);
    // Only the `:` cell covered (the body's top row is the impact's lower row's neighbour): it still moves.
    expect(impactAt(covered(29, 31, 31, 31, ShotKind.hitImpact))).toEqual(['28,31', '28,32']);
    // Its rows free only in the edge column cols − 1: it may move into columns 1..cols − 2 only, so it stays.
    expect(impactAt(covered(0, 58, 32, 32, ShotKind.hitImpact))).toEqual(['30,31', '30,32']);
    expect(impactAt(covered(1, 59, 32, 32, ShotKind.hitImpact))).toEqual(['30,31', '30,32']);
  });

  it('a hit’s impact with no free column on its rows stays; a wall’s impact never moves; the scene is never written', () => {
    const full = covered(0, 59, 31, 32, ShotKind.hitImpact);
    expect(impactAt(full)).toEqual(['30,31', '30,32']);
    const wall = covered(28, 32, 30, 34, ShotKind.impact);
    expect(impactAt(wall)).toEqual(['30,31', '30,32']);
    for (const r of [full, wall, covered(28, 32, 30, 34, ShotKind.hitImpact)]) expect(Buffer.from(r.scene.gpu).equals(Buffer.from(r.before))).toBe(true);
  });

  /**
   * A 9-row grid with an odd column count (113 × 9, a 1366 × 216 stage at DPR 1): the tiny rifle's top row, the muzzle's (5),
   * lies right under the aim mark's (4), its `,,` in columns 55 and 56 and the arms at (55, 4) and (57, 4). The rig draws the
   * weapon, the shots and the aim mark, as typesetFrame does; `body` lists the scene's actor cells, [column, row]. The impact's
   * end point is the one that projects to overlay (x, y).
   */
  function nineRows(kind: number, x: number, y: number, body: readonly (readonly [number, number])[], trace = false): Rig {
    const r = rig(113, 9);
    r.view.aim = 1;
    for (const [c, row] of body) writeCell(r.scene, c, row, glyphOf('#'), 29, Role.creatureBody, Flag.actor);
    const d = 3;
    const end = [r.pose.x + d * Math.cos((x - 113 / 2) * r.proj.dtheta), r.pose.y + d * Math.sin((x - 113 / 2) * r.proj.dtheta), EYE_Z + ((r.proj.horizon - 4 * y) * d) / r.proj.Fs] as const;
    const [sx, sy] = screenOf(r, end);
    expect([Math.floor(sx), Math.floor(sy)], 'the end point projects to its cell').toEqual([Math.floor(x), Math.floor(y)]);
    if (trace) shot(r, ShotKind.wall, end);
    shot(r, kind, end);
    draw(r);
    drawAim(r.ov, r.view);
    return r;
  }

  it('on a 9-row grid, a hit’s impact moves past a column whose cell holds the aim mark: at 54, not on the arm at (55, 4), where the mark would cover its `"`', () => {
    expect(aimMarkCells(113, 9)).toEqual([[55, 4], [57, 4]]);
    const r = nineRows(ShotKind.hitImpact, 56.5, 4.5, [[56, 3], [56, 4]]);
    expect(shotCells(r.ov, Role.shotImpact).map((k) => `${k.c},${k.r}:${k.ch}`)).toEqual(['54,3::', '54,4:"']);
    for (const [c, row] of aimMarkCells(113, 9)) expect(texel(r.ov, c, row).role).toBe(Role.aim);
  });

  it('on a 9-row grid, a hit’s impact moves past a column whose cell holds a weapon texel: at 60, not at 58, whose (58, 7) is the art’s', () => {
    const r = nineRows(ShotKind.hitImpact, 59.5, 7.5, [[59, 6], [59, 7]]);
    expect(texel(r.ov, 58, 7).role, 'the art at (58, 7)').toBe(Role.weapon);
    expect(shotCells(r.ov, Role.shotImpact).map((k) => `${k.c},${k.r}:${k.ch}`)).toEqual(['60,6::', '60,7:"']);
  });

  it('on a 9-row grid, an impact on the muzzle cell: a wall’s leaves the rifle trace’s `\'` there and draws only its `:`; a hit’s moves beside, past the aim mark’s arms', () => {
    const m = muzzleRow(113, 9, { weapon: 1, sinceShot: -1, wait: 0, aim: 1, shots: createShotView(0) });
    expect(m).toBe(5);
    const wall = nineRows(ShotKind.impact, 56.5, 5.5, [], true);
    expect(texel(wall.ov, 56, 5), "the muzzle cell keeps the trace's first cell").toMatchObject({ ch: "'", role: Role.shotTrace });
    expect(shotCells(wall.ov, Role.shotImpact).map((k) => `${k.c},${k.r}:${k.ch}`)).toEqual(['56,4::']);
    const art = nineRows(ShotKind.impact, 56.5, 5.5, []);
    expect(texel(art.ov, 56, 5), 'with no trace, the art keeps the muzzle cell').toMatchObject({ ch: ',', role: Role.weapon });
    const hit = nineRows(ShotKind.hitImpact, 56.5, 5.5, [], true);
    expect(texel(hit.ov, 56, 5)).toMatchObject({ ch: "'", role: Role.shotTrace });
    expect(shotCells(hit.ov, Role.shotImpact).map((k) => `${k.c},${k.r}:${k.ch}`)).toEqual(['54,4::', '54,5:"']);
  });
});

describe('the launcher’s streak', () => {
  it('each of the player’s shells in flight: from the muzzle to its projected position, `\'`; a creature’s shell, an empty row, or one beyond MAX_RANGE gets none', () => {
    const r = rig(60, 65, 2);
    const s = pointAt(r, -6.2, 8, EYE_Z - 0.1);
    shell(r, s);
    shell(r, pointAt(r, 6.2, 8), 0);
    shell(r, pointAt(r, 9.2, 8), 1, 0);
    shell(r, pointAt(r, 3.1, MAX_RANGE + 0.5));
    draw(r);
    const cells = shotCells(r.ov);
    const [x1, y1] = screenOf(r, s);
    expect(cells.length).toBeGreaterThan(5);
    expect(cells.every((k) => k.ch === "'" && k.role === Role.shotTrace)).toBe(true);
    expect(connected(cells)).toBe(true);
    expect(at(cells)).toContain(`${Math.floor(x1)},${Math.floor(y1)}`);
    expect(cells.every((k) => k.c <= 30)).toBe(true);
  });
});

describe('across frames', () => {
  it('each frame first clears last frame’s shot cells; no view clears them all; other overlay texels are never touched', () => {
    const r = rig(60, 65);
    writeOverlayCell(r.ov, 0, 30, EDGE_MARK_LEFT, EDGE_MARK_FG, Role.marker, EDGE_MARK_FLAGS);
    for (const [c, row] of aimMarkCells(60, 65)) writeOverlayCell(r.ov, c, row, glyphOf('-'), 47, Role.aim, Flag.overlay);
    const end = pointAt(r, -9.3, 6);
    shot(r, ShotKind.hit, end);
    shot(r, ShotKind.hitImpact, end);
    draw(r);
    expect(shotCells(r.ov).length).toBeGreaterThan(10);
    // The next frame: one trace elsewhere; nothing of the last frame's is left.
    r.view.shots.count = 0;
    shot(r, ShotKind.wall, pointAt(r, 7.6, 12));
    draw(r);
    const now = rig(60, 65);
    shot(now, ShotKind.wall, pointAt(now, 7.6, 12));
    draw(now);
    expect(at(shotCells(r.ov))).toEqual(at(shotCells(now.ov)));
    for (const v of [{ ...r.view, shots: createShotView(0) }, null]) {
      draw(r, v);
      expect(shotCells(r.ov)).toEqual([]);
      expect(texel(r.ov, 0, 30)).toMatchObject({ ch: '<', role: Role.marker });
      for (const [c, row] of aimMarkCells(60, 65)) expect(texel(r.ov, c, row).role).toBe(Role.aim);
      shot(r, ShotKind.wall, pointAt(r, 7.6, 12));
      draw(r);
    }
  });

  it('a cell another pass took since (the weapon art over last frame’s muzzle cell) is not cleared', () => {
    const r = rig(60, 65);
    shot(r, ShotKind.wall, pointAt(r, 0, 6));
    draw(r);
    expect(texel(r.ov, 30, 53).role).toBe(Role.shotTrace);
    r.view.shots.count = 0;
    draw(r);
    expect(texel(r.ov, 30, 53)).toMatchObject({ ch: ',', role: Role.weapon });
  });

  it('a BOOM balloon’s cells (Role.boom: render/boom-look.ts lists each in the written list, as put lists a shot’s) are cleared with the shot marks before the next frame’s; one not listed is not touched', () => {
    const r = rig(60, 65);
    shot(r, ShotKind.wall, pointAt(r, 0, 6));
    draw(r);
    // As the balloon's pass leaves them after the typeset: one cell listed, and one, for the control, not.
    const orange = Family.splatter * SHADES + SHADES - 1;
    writeOverlayCell(r.ov, 10, 5, glyphOf('|'), orange, Role.boom, SHOT_FLAGS);
    r.sp.written[r.sp.n++] = 5 * 60 + 10;
    writeOverlayCell(r.ov, 12, 5, glyphOf(')'), orange, Role.boom, SHOT_FLAGS);
    r.view.shots.count = 0;
    draw(r);
    expect(texel(r.ov, 10, 5)).toEqual({ c: 10, r: 5, ch: ' ', role: Role.empty, fg: 0, flags: 0 });
    expect(texel(r.ov, 12, 5)).toEqual({ c: 12, r: 5, ch: ')', role: Role.boom, fg: orange, flags: SHOT_FLAGS });
    expect(shotCells(r.ov)).toEqual([]);
  });

  it('allocation-free in shape: the pass keeps one index list the size of the grid and four doubles', () => {
    const sp = createShotPass(60, 65);
    expect(sp.written).toBeInstanceOf(Int32Array);
    expect(sp.written).toHaveLength(60 * 65);
    expect(sp.f).toBeInstanceOf(Float64Array);
    expect(sp.f).toHaveLength(4);
    expect(sp.n).toBe(0);
  });
});

describe('in a Session, on the test level', () => {
  it('the far shot east at the end of walk-route, down the 76-cell corridor (desktop-1920): a column of `\'` from the muzzle cell to the horizon row, its last third `.`, and no impact', () => {
    const rp = replay('walk-route');
    const s = sessionForReplay(rp, levelText(rp.header.level), { name: 'walk-route', layout: 'desktop-1920' });
    s.step(expandReplay(rp), { render: 'last' });
    expect(s.state().player.yaw).toBe(0);
    s.step({ ...IDLE_INTENT, fire: 1 }, { render: 'every' });
    const cells = shotCells(s.overlay);
    const { cols, rows } = s.layout;
    expect([cols, rows]).toEqual([106, 30]);
    const m = muzzleRow(cols, rows, { weapon: 1, sinceShot: 0, wait: 0, aim: 1, shots: createShotView(0) });
    expect(cells.map((k) => `${k.c},${k.r}`)).toEqual(Array.from({ length: m - (rows >> 1) + 1 }, (_, i) => `${cols >> 1},${(rows >> 1) + i}`));
    expect(cells.map((k) => k.ch).join('')).toBe("..''''''");
  });
});

describe('in the typesetter: the weapon, then the shots, then the aim mark, then the edge marks', () => {
  it('a trace that ends on an aim-mark cell leaves the mark there; the muzzle cell shows the trace; the scene is the same with or without shots', () => {
    const cols = 60;
    const rows = 65;
    const rows2 = ['#'.repeat(40), ...Array.from({ length: 38 }, () => `#${'.'.repeat(38)}#`), '#'.repeat(40)];
    const lv = level({ plan: rows2, things: ['player 20.5 20.5 0'] });
    lv.grid.staticLight.fill(255);
    const proj = createProjection(cols, rows, FOV);
    const c = createCaster(proj);
    const pose: Pose = { x: 20.5, y: 20.5, eyeZ: EYE_Z };
    const ry = renderYawFor(proj, simYaw(0));
    castFrame(c, lv.grid, pose, ry, MAX_RANGE);
    const typeset = (view: OverlayFrame): { buf: CellBuffer; ov: OverlayBuffer } => {
      const buf = createCellBuffer({ cols, rows, M: proj.M });
      const ov = createOverlayBuffer(cols, rows);
      typesetFrame(createTypesetter(c), c, lv.grid, pose, ry, [], 0, 0, 0, buf, 0, 0, createActorView(), undefined, undefined, undefined, ov, view);
      return { buf, ov };
    };
    const shots = createShotView(SHOT_VIEW_ROWS);
    const [mc, mr] = aimMarkCells(cols, rows)[0]!;
    // The end point at the left mark cell's centre, on the horizon.
    const dc = mc + 0.5 - cols / 2;
    const a = dc * proj.dtheta;
    shots.kind[0] = ShotKind.hit;
    shots.x[0] = pose.x + 6 * Math.cos(a);
    shots.y[0] = pose.y + 6 * Math.sin(a);
    shots.z[0] = EYE_Z;
    shots.count = 1;
    const view: OverlayFrame = { weapon: 1, sinceShot: -1, wait: 0, aim: 1, shots };
    const { buf, ov } = typeset(view);
    expect(texel(ov, mc, mr)).toMatchObject({ ch: mr === (rows - 1) >> 1 && (rows & 1) === 1 ? '-' : '_', role: Role.aim });
    expect(texel(ov, cols >> 1, muzzleRow(cols, rows, view))).toMatchObject({ ch: "'", role: Role.shotTrace });
    expect(shotCells(ov).length).toBeGreaterThan(10);
    // Only the overlay holds them: the scene's planes are those of a frame without shots.
    const plain = typeset({ ...view, shots: createShotView(0) });
    expect(Buffer.from(buf.gpu).equals(Buffer.from(plain.buf.gpu))).toBe(true);
    expect(Buffer.from(buf.entity.buffer).equals(Buffer.from(plain.buf.entity.buffer))).toBe(true);
    expect(Buffer.from(buf.depth.buffer).equals(Buffer.from(plain.buf.depth.buffer))).toBe(true);
    expect(shotCells(plain.ov)).toEqual([]);
    // Without an OverlayFrame no shot is drawn.
    const none = createOverlayBuffer(cols, rows);
    typesetFrame(createTypesetter(c), c, lv.grid, pose, ry, [], 0, 0, 0, createCellBuffer({ cols, rows, M: proj.M }), 0, 0, createActorView(), undefined, undefined, undefined, none, null);
    expect(shotCells(none)).toEqual([]);
  });
});
