// The Stage 1 debug edge mark (plan: "Actor channel", Hitscan warning
// lifecycle: "If the letter cell is off-grid or in the partial pan column,
// Stage 1 shows a debug edge mark in the overlay layer; later, #4's bearing
// ring takes it"). Written before the pass. A warning whose attacker letter is
// not drawn in a fully visible column (behind the player, beside the view, in
// a spare column: the partial pan column) gets one overlay cell at the screen
// edge on the side of the attacker's bearing, `<` on the left or `>` on the
// right, for as long as the warning lasts; an on-grid warning gets none. The
// mark is in the overlay, so it never pans; its row is its warn slot's.

import { describe, expect, it } from 'vitest';
import { cellIndex, createCellBuffer, createOverlayBuffer, FG, FLAGS, GLYPH, overlayIndex, ROLE, TEXEL_BYTES, type CellBuffer, type OverlayBuffer } from '../../src/core/cells/buffer.ts';
import { Flag, Role, ROLE_RULES } from '../../src/core/cells/roles.ts';
import { simYaw } from '../../src/core/math/angle.ts';
import { castFrame, createCaster, type Caster } from '../../src/core/render/caster.ts';
import { AlertState, createActorView, createShotView, Species, type ActorView, type Pose, type WorldGrid } from '../../src/core/render/contracts.ts';
import { bamForCol256, createProjection, renderYawFor, type Projection } from '../../src/core/render/projection.ts';
import { EYE_HEIGHT, MAX_RANGE, WARN_MAX } from '../../src/core/tuning.ts';
import { findR3Violation } from '../../src/core/typeset/classes.ts';
import { EDGE_MARK_FG, EDGE_MARK_LEFT, EDGE_MARK_RIGHT, edgeMarkRow } from '../../src/core/typeset/edge-mark.ts';
import { Family, SHADES } from '../../src/core/typeset/palette.gen.ts';
import { createTypesetter, typesetFrame, type OverlayFrame, type Typesetter } from '../../src/core/typeset/typesetter.ts';
import { level } from '../render/scene.ts';

const N = 40;
const ROWS = 16;
const FOV = 70;
const EYE = { x: 24.5, y: 10.5 };
const H = 14 / 16;

function room(): string[] {
  const rows = ['#'.repeat(48)];
  for (let y = 1; y < 20; y++) rows.push(`#${'.'.repeat(46)}#`);
  rows.push('#'.repeat(48));
  return rows;
}

interface World {
  readonly g: WorldGrid;
  readonly proj: Projection;
  readonly c: Caster;
  readonly ts: Typesetter;
  readonly buf: CellBuffer;
  readonly ov: OverlayBuffer;
  readonly pose: Pose;
}

function world(): World {
  const lv = level({ plan: room(), things: [`player ${EYE.x} ${EYE.y}`] });
  lv.grid.staticLight.fill(255);
  const proj = createProjection(N, ROWS, FOV);
  const c = createCaster(proj);
  return { g: lv.grid, proj, c, ts: createTypesetter(c), buf: createCellBuffer({ cols: N, rows: ROWS, M: proj.M }), ov: createOverlayBuffer(N, ROWS), pose: { x: EYE.x, y: EYE.y, eyeZ: EYE_HEIGHT / 16 } };
}

interface Creature {
  readonly x: number;
  readonly y: number;
  readonly ent: number;
  readonly warn?: boolean;
  readonly slot?: number;
}

function actorView(cs: readonly Creature[]): ActorView {
  const v = createActorView();
  cs.forEach((s, i) => {
    v.x[i] = s.x;
    v.y[i] = s.y;
    v.z[i] = 0;
    v.radius[i] = 0.25;
    v.height[i] = H;
    v.species[i] = Species.hitscan;
    v.alert[i] = s.warn === true ? AlertState.attacking : AlertState.alerted;
    v.entity[i] = s.ent;
    v.warn[i] = s.warn === true ? 1 : 0;
    v.warnSlot[i] = s.slot ?? 0;
  });
  v.count = cs.length;
  return v;
}

/**
 * The overlay passes the Session runs every typeset: the at-rest rifle and the aim mark share the
 * overlay with the edge marks, which neither pass may touch.
 */
const VIEW: OverlayFrame = { weapon: 1, sinceShot: -1, wait: 0, aim: 1, shots: createShotView(0) };

/** Typesets one frame at yaw `bam` (default: facing east) into the world's buffers. */
function render(w: World, creatures: readonly Creature[], bam = 0): void {
  const ry = renderYawFor(w.proj, simYaw(bam));
  castFrame(w.c, w.g, w.pose, ry, MAX_RANGE);
  typesetFrame(w.ts, w.c, w.g, w.pose, ry, [], 0, 0, 0, w.buf, 0, 0, actorView(creatures), undefined, undefined, undefined, w.ov, VIEW);
}

interface Mark {
  readonly col: number;
  readonly row: number;
  readonly glyph: number;
  readonly fg: number;
  readonly role: number;
  readonly flags: number;
}

/** Every edge mark: the overlay's marker-role texels (the weapon and the aim mark are other roles). */
function marks(ov: OverlayBuffer): Mark[] {
  const out: Mark[] = [];
  for (let row = 0; row < ov.rows; row++) {
    for (let col = 0; col < ov.cols; col++) {
      const o = overlayIndex(ov.cols, col, row) * TEXEL_BYTES;
      if (ov.gpu[o + ROLE] !== Role.marker) continue;
      out.push({ col, row, glyph: ov.gpu[o + GLYPH]!, fg: ov.gpu[o + FG]!, role: ov.gpu[o + ROLE]!, flags: ov.gpu[o + FLAGS]! });
    }
  }
  return out;
}

const glyph = (ch: string): number => ch.charCodeAt(0) - 0x20;
const LEFT = { col: 0, glyph: glyph('<') };
const RIGHT = { col: N - 1, glyph: glyph('>') };

/** The scene column (−1..N) holding entity ent's letter, or null. */
function letterCol(buf: CellBuffer, ent: number): number | null {
  for (let row = 0; row < buf.meta.rows; row++) {
    for (let col = -1; col <= buf.meta.cols; col++) {
      const i = cellIndex(buf.meta.stride, col, row);
      if (buf.entity[i] === ent && buf.gpu[i * TEXEL_BYTES + ROLE] === Role.creatureLetter) return col;
    }
  }
  return null;
}

describe('the edge mark glyphs and role', () => {
  it('is `<` or `>` in the marker role (marker family, brightest shade), allowed by R3', () => {
    expect(EDGE_MARK_LEFT).toBe(glyph('<'));
    expect(EDGE_MARK_RIGHT).toBe(glyph('>'));
    expect(EDGE_MARK_FG).toBe(Family.marker * SHADES + SHADES - 1);
    expect(ROLE_RULES.marker.glyphs).toContain('<');
    expect(ROLE_RULES.marker.glyphs).toContain('>');
    expect(ROLE_RULES.marker.families).toContain('marker');
  });

  it('stacks the warn slots on distinct rows inside the view band', () => {
    const rows = new Set<number>();
    for (let s = 0; s < WARN_MAX; s++) {
      const r = edgeMarkRow(ROWS, s);
      expect(r).toBeGreaterThanOrEqual(0);
      expect(r).toBeLessThan(ROWS);
      rows.add(r);
    }
    expect(rows.size).toBe(WARN_MAX);
    for (let s = 0; s < WARN_MAX; s++) expect(edgeMarkRow(1, s)).toBe(0); // a one-row grid clamps
  });
});

describe('an off-grid warning gets an edge mark on the side of its bearing', () => {
  // Facing east (yaw 0): screen-left is north (y smaller), screen-right south.
  it.each([
    ['behind, to the left', { x: 20.5, y: 8.5 }, LEFT],
    ['behind, to the right', { x: 20.5, y: 12.5 }, RIGHT],
    ['beside the view, left', { x: 26.5, y: 5.5 }, LEFT],
    ['beside the view, right', { x: 26.5, y: 15.5 }, RIGHT],
  ] as const)('%s', (_name, at, side) => {
    const w = world();
    render(w, [{ ...at, ent: 1, warn: true }]);
    expect(letterCol(w.buf, 1)).toBeNull(); // off-grid: no letter drawn
    const m = marks(w.ov);
    expect(m).toHaveLength(1);
    expect(m[0]).toMatchObject({ col: side.col, row: edgeMarkRow(ROWS, 0), glyph: side.glyph, fg: EDGE_MARK_FG, role: Role.marker });
    expect(m[0]!.flags & (Flag.overlay | Flag.debug)).toBe(Flag.overlay | Flag.debug);
    expect(m[0]!.flags & Flag.reverse).toBe(0);
    expect(findR3Violation(w.buf, w.ov)).toBeNull();
  });

  it('an on-grid warning gets none, and neither does an off-grid creature that is not warning', () => {
    const w = world();
    render(w, [{ x: 30.5, y: 10.5, ent: 1, warn: true }, { x: 20.5, y: 8.5, ent: 2 }]);
    expect(letterCol(w.buf, 1)).not.toBeNull();
    expect(marks(w.ov)).toEqual([]);
  });

  it('each warn slot marks its own row; two warnings on one side make two marks', () => {
    const w = world();
    render(w, [
      { x: 20.5, y: 8.5, ent: 1, warn: true, slot: 2 },
      { x: 26.5, y: 5.5, ent: 2, warn: true, slot: 0 },
      { x: 20.5, y: 12.5, ent: 3, warn: true, slot: 1 },
    ]);
    const m = marks(w.ov).map((k) => [k.col, k.row, k.glyph]);
    expect(m.sort()).toEqual(
      [
        [LEFT.col, edgeMarkRow(ROWS, 2), LEFT.glyph],
        [LEFT.col, edgeMarkRow(ROWS, 0), LEFT.glyph],
        [RIGHT.col, edgeMarkRow(ROWS, 1), RIGHT.glyph],
      ].sort(),
    );
  });
});

describe('the partial pan column', () => {
  /** A yaw with a sub-cell pan, and a creature on the centre ray of bearing col0 + j. */
  function atColumn(w: World, j: number, frac = 128): { bam: number; at: { x: number; y: number } } {
    const bam = bamForCol256(w.proj, 100 * 256 + frac);
    const ry = renderYawFor(w.proj, bam);
    expect(ry.frac).toBe(frac);
    const b = (ry.col0 + j + w.proj.M) % w.proj.M;
    const g = 2 * b; // the bearing's left ray: its centre is inside the column
    const d = 8;
    return { bam, at: { x: EYE.x + d * w.proj.dir[2 * g]!, y: EYE.y + d * w.proj.dir[2 * g + 1]! } };
  }

  it('a warning letter in the right spare column (shown in part by the pan) gets a `>` mark', () => {
    const w = world();
    const { bam, at } = atColumn(w, N);
    render(w, [{ ...at, ent: 1, warn: true }], bam);
    expect(letterCol(w.buf, 1)).toBe(N);
    expect(marks(w.ov)).toMatchObject([{ col: RIGHT.col, glyph: RIGHT.glyph, role: Role.marker }]);
  });

  it('a warning letter in the left spare column gets a `<` mark', () => {
    const w = world();
    const { bam, at } = atColumn(w, -1);
    render(w, [{ ...at, ent: 1, warn: true }], bam);
    expect(letterCol(w.buf, 1)).toBe(-1);
    expect(marks(w.ov)).toMatchObject([{ col: LEFT.col, glyph: LEFT.glyph, role: Role.marker }]);
  });

  // The pan cuts frac/256 of a cell off column 0 and shows that much of column N:
  // a letter in the column the pan shows half of or less is in the partial pan column.
  it.each([
    [0, 240, LEFT],
    [0, 129, LEFT],
    [0, 128, LEFT],
    [0, 127, null],
    [0, 16, null],
    [N, 240, null],
    [N, 129, null],
    [N, 128, RIGHT],
    [N, 16, RIGHT],
  ] as const)('a warning letter in column %i at frac %i: %o', (j, frac, side) => {
    const w = world();
    const { bam, at } = atColumn(w, j, frac);
    render(w, [{ ...at, ent: 1, warn: true }], bam);
    expect(letterCol(w.buf, 1)).toBe(j);
    if (side === null) expect(marks(w.ov)).toEqual([]);
    else expect(marks(w.ov)).toMatchObject([{ col: side.col, glyph: side.glyph, role: Role.marker }]);
  });

  it('one column in (the last full column) gets none', () => {
    const w = world();
    const { bam, at } = atColumn(w, N - 1);
    render(w, [{ ...at, ent: 1, warn: true }], bam);
    expect(letterCol(w.buf, 1)).toBe(N - 1);
    expect(marks(w.ov)).toEqual([]);
  });
});

describe('lifetime', () => {
  it('the mark goes when the warning ends (cancel or shot), and moves with the bearing, never with the pan', () => {
    const w = world();
    const behind = { x: 20.5, y: 8.5, ent: 1 };
    render(w, [{ ...behind, warn: true }]);
    expect(marks(w.ov)).toHaveLength(1);
    render(w, [behind]); // the warning ended
    expect(marks(w.ov)).toEqual([]);
    // The same warning across sub-cell pans: the mark stays in the same overlay cell.
    const seen = new Set<string>();
    for (const c256 of [10, 64, 128, 200, 255]) {
      render(w, [{ ...behind, warn: true }], bamForCol256(w.proj, c256));
      const m = marks(w.ov);
      expect(m).toHaveLength(1);
      seen.add(`${m[0]!.col},${m[0]!.row}`);
    }
    expect([...seen]).toEqual([`${LEFT.col},${edgeMarkRow(ROWS, 0)}`]);
  });

  it('the marks share the overlay with the weapon and the aim mark, none of them displacing another', () => {
    const w = world();
    const others = (): string[] => {
      const out: string[] = [];
      for (let i = 0; i < w.ov.cols * w.ov.rows; i++) {
        const role = w.ov.gpu[i * TEXEL_BYTES + ROLE]!;
        if (role !== Role.empty && role !== Role.marker) out.push(`${i % w.ov.cols},${Math.floor(i / w.ov.cols)}:${role}:${w.ov.gpu[i * TEXEL_BYTES + GLYPH]}`);
      }
      return out;
    };
    render(w, []);
    const plain = others();
    expect(plain.filter((k) => k.endsWith(`:${Role.aim}:${glyph('_')}`))).toHaveLength(2);
    expect(plain.filter((k) => k.includes(`:${Role.weapon}:`))).toHaveLength(20); // the tiny rifle's footprint at 40×16
    render(w, [{ x: 20.5, y: 8.5, ent: 1, warn: true, slot: 0 }, { x: 20.5, y: 12.5, ent: 2, warn: true, slot: 2 }]);
    expect(marks(w.ov)).toHaveLength(2);
    expect(others()).toEqual(plain);
    render(w, []);
    expect(marks(w.ov)).toEqual([]);
    expect(others()).toEqual(plain);
  });

  it('without an overlay the typesetter draws no marks and the scene is unchanged', () => {
    const a = world();
    const b = world();
    const cs = [{ x: 20.5, y: 8.5, ent: 1, warn: true }];
    render(a, cs);
    const ry = renderYawFor(b.proj, simYaw(0));
    castFrame(b.c, b.g, b.pose, ry, MAX_RANGE);
    typesetFrame(b.ts, b.c, b.g, b.pose, ry, [], 0, 0, 0, b.buf, 0, 0, actorView(cs));
    expect(Buffer.from(b.buf.gpu).equals(Buffer.from(a.buf.gpu))).toBe(true);
    expect(marks(b.ov)).toEqual([]);
  });
});
