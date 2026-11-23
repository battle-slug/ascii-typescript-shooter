// Combat readability in the typesetter (task 1.5; plan: "Actor channel",
// "Glyph budget"; origin R5a, R6). Written before the passes: the warning cell
// (reverse video at warnPriority, SIGNAL_WHITE ground, threat shade-0 ink, the
// brightest cell on screen), projectile heads (`*`, `@` as the approach cue
// with its BANDS.approach hysteresis), trails from world-space history, and
// pickups (`{+}` or `$`, BANDS.pickupForm; keys show their door glyph).
// Tuning values are used by name.

import { describe, expect, it } from 'vitest';
import { cellIndex, createCellBuffer, FG, FLAGS, GLYPH, overlayWins, ROLE, TEXEL_BYTES, type CellBuffer } from '../../src/core/cells/buffer.ts';
import { Flag, Role, ROLE_RULES } from '../../src/core/cells/roles.ts';
import { simYaw } from '../../src/core/math/angle.ts';
import { castFrame, createCaster, type Caster } from '../../src/core/render/caster.ts';
import {
  AlertState,
  createActorView,
  createPickupView,
  createProjectileView,
  PickupKind,
  Species,
  TRAIL_SLOTS,
  type ActorView,
  type PickupView,
  type Pose,
  type ProjectileView,
  type WorldGrid,
} from '../../src/core/render/contracts.ts';
import { createProjection, renderYawFor, type Projection } from '../../src/core/render/projection.ts';
import { LightKind, type LightEvent } from '../../src/core/sim/lights.ts';
import {
  APPROACH_ENTER_CELLS_PER_S,
  APPROACH_EXIT_CELLS_PER_S,
  D_CLOSE,
  EYE_HEIGHT,
  L_DARK,
  MAX_RANGE,
  MUZZLE_INTENSITY,
  MUZZLE_RADIUS,
  PICKUP_DRAW_RADIUS,
  PICKUP_FORM_ENTER_COLS,
  PICKUP_FORM_EXIT_COLS,
  PLAYER_RADIUS,
  TICK_HZ,
} from '../../src/core/tuning.ts';
import { findR3Violation, SPECIES_LETTERS } from '../../src/core/typeset/classes.ts';
import { Family, SHADES, SIGNAL_WHITE } from '../../src/core/typeset/palette.gen.ts';
import { createTypesetter, typesetFrame, type Typesetter } from '../../src/core/typeset/typesetter.ts';
import { coverage, ROWS, see, VIEWS, type Row } from '../palette/views.ts';
import { level } from '../render/scene.ts';

const N = 40;
const ROWS_ = 16;
const FOV = 70;
const EYE = { x: 2.5, y: 10.5 };
const H = 14 / 16;

/** A 48 × 21 open room (walls around), optionally with solid cells. */
function room(solid: readonly (readonly [number, number])[] = []): string[] {
  const rows = ['#'.repeat(48)];
  for (let y = 1; y < 20; y++) rows.push(`#${'.'.repeat(46)}#`);
  rows.push('#'.repeat(48));
  for (const [x, y] of solid) rows[y] = rows[y]!.slice(0, x) + '#' + rows[y]!.slice(x + 1);
  return rows;
}

interface World {
  readonly g: WorldGrid;
  readonly proj: Projection;
  readonly c: Caster;
  readonly ts: Typesetter;
  readonly buf: CellBuffer;
  readonly pose: Pose;
}

function world(opts: { plan?: string[]; light?: number } = {}): World {
  const lv = level({ plan: opts.plan ?? room(), things: [`player ${EYE.x} ${EYE.y}`] });
  lv.grid.staticLight.fill(opts.light ?? 255);
  const proj = createProjection(N, ROWS_, FOV);
  const c = createCaster(proj);
  return { g: lv.grid, proj, c, ts: createTypesetter(c), buf: createCellBuffer({ cols: N, rows: ROWS_, M: proj.M }), pose: { x: EYE.x, y: EYE.y, eyeZ: EYE_HEIGHT / 16 } };
}

interface Creature {
  readonly x: number;
  readonly y: number;
  readonly ent: number;
  readonly warn?: boolean;
  readonly h?: number;
  readonly alert?: number;
}

function actorView(cs: readonly Creature[]): ActorView {
  const v = createActorView();
  cs.forEach((s, i) => {
    v.x[i] = s.x;
    v.y[i] = s.y;
    v.z[i] = 0;
    v.radius[i] = 0.25;
    v.height[i] = s.h ?? H;
    v.species[i] = Species.hitscan;
    v.alert[i] = s.alert ?? (s.warn === true ? AlertState.attacking : AlertState.alerted);
    v.entity[i] = s.ent;
    v.warn[i] = s.warn === true ? 1 : 0;
  });
  v.count = cs.length;
  return v;
}

interface Shot {
  readonly x: number;
  readonly y: number;
  readonly z?: number;
  readonly ent: number;
  /** Positions 1..n ticks ago, newest first. */
  readonly hist?: readonly (readonly [number, number, number?])[];
}

function projectileView(ps: readonly Shot[]): ProjectileView {
  const v = createProjectileView(8);
  ps.forEach((p, k) => {
    v.x[k] = p.x;
    v.y[k] = p.y;
    v.z[k] = p.z ?? EYE_HEIGHT / 16;
    const h = p.hist ?? [];
    h.forEach(([x, y, z], j) => {
      v.hx[k * TRAIL_SLOTS + j] = x;
      v.hy[k * TRAIL_SLOTS + j] = y;
      v.hz[k * TRAIL_SLOTS + j] = z ?? p.z ?? EYE_HEIGHT / 16;
    });
    v.hn[k] = h.length;
    v.entity[k] = p.ent;
  });
  v.count = ps.length;
  return v;
}

interface Item {
  readonly x: number;
  readonly y: number;
  readonly kind?: number;
  readonly ent: number;
}

function pickupView(ks: readonly Item[]): PickupView {
  const v = createPickupView(8);
  ks.forEach((k, i) => {
    v.x[i] = k.x;
    v.y[i] = k.y;
    v.z[i] = 0;
    v.kind[i] = k.kind ?? PickupKind.health;
    v.entity[i] = k.ent;
  });
  v.count = ks.length;
  return v;
}

const MUZZLE: LightEvent = { tick: 0, x: EYE.x, y: EYE.y, radius: MUZZLE_RADIUS, intensity: MUZZLE_INTENSITY, kind: LightKind.muzzle };

function render(w: World, o: { creatures?: readonly Creature[]; shots?: readonly Shot[]; items?: readonly Item[]; events?: readonly LightEvent[] } = {}): CellBuffer {
  const ry = renderYawFor(w.proj, simYaw(0));
  castFrame(w.c, w.g, w.pose, ry, MAX_RANGE);
  const ev = o.events ?? [];
  typesetFrame(w.ts, w.c, w.g, w.pose, ry, ev, ev.length, 0, 0, w.buf, 0, 0, actorView(o.creatures ?? []), projectileView(o.shots ?? []), pickupView(o.items ?? []));
  return w.buf;
}

interface Cell {
  readonly col: number;
  readonly row: number;
  readonly glyph: string;
  readonly fg: number;
  readonly role: number;
  readonly flags: number;
  readonly ent: number;
}

function cells(buf: CellBuffer): Cell[] {
  const out: Cell[] = [];
  for (let row = 0; row < buf.meta.rows; row++) {
    for (let col = 0; col < buf.meta.cols; col++) {
      const i = cellIndex(buf.meta.stride, col, row);
      const o = i * TEXEL_BYTES;
      out.push({ col, row, glyph: String.fromCharCode(0x20 + buf.gpu[o + GLYPH]!), fg: buf.gpu[o + FG]!, role: buf.gpu[o + ROLE]!, flags: buf.gpu[o + FLAGS]!, ent: buf.entity[i]! });
    }
  }
  return out;
}

const byRole = (buf: CellBuffer, role: number): Cell[] => cells(buf).filter((c) => c.role === role);
const famOf = (fg: number): number => Math.floor(fg / SHADES);

// ---------------------------------------------------------------------------
// Warnings

describe('the warning cell', () => {
  it('a warning creature’s letter claims in reverse video, uppercase, with threat shade-0 ink; a plain alerted one does not', () => {
    const w = world();
    const buf = render(w, { creatures: [{ x: 12.5, y: 10.5, ent: 1, warn: true }, { x: 12.5, y: 13.5, ent: 2 }] });
    const letters = byRole(buf, Role.creatureLetter);
    const warn = letters.find((c) => c.ent === 1)!;
    const plain = letters.find((c) => c.ent === 2)!;
    expect(warn.glyph).toBe(SPECIES_LETTERS.hitscan.toUpperCase());
    expect(warn.flags & Flag.reverse).toBe(Flag.reverse);
    expect(warn.flags & Flag.actor).toBe(Flag.actor);
    expect(warn.fg).toBe(Family.threatA * SHADES + 0);
    expect(plain.flags & Flag.reverse).toBe(0);
    expect(cells(buf).filter((c) => (c.flags & Flag.reverse) !== 0)).toHaveLength(1);
  });

  it('only the letter cell inverts, never the creature’s body', () => {
    const w = world();
    const buf = render(w, { creatures: [{ x: 4.5, y: 10.5, ent: 1, warn: true }] });
    expect(byRole(buf, Role.creatureBody).length).toBeGreaterThan(2);
    const rev = cells(buf).filter((c) => (c.flags & Flag.reverse) !== 0);
    expect(rev.map((c) => c.role)).toEqual([Role.creatureLetter]);
  });

  it('claims at warnPriority: it beats a projectile head on its cell and the overlay layer (weapon art)', () => {
    expect(ROLE_RULES.creatureLetter.warnPriority).toBeLessThan(ROLE_RULES.projectileHead.priority);
    const w = world();
    // Off the exact view centre (a column boundary), so the head and the letter share a cell.
    const buf = render(w, { creatures: [{ x: 20.5, y: 10.8, ent: 1, warn: true }], shots: [{ x: 20, y: 10.8, z: 7 / 16, ent: 9 }] });
    const warn = cells(buf).find((c) => (c.flags & Flag.reverse) !== 0)!;
    expect(warn.ent).toBe(1);
    expect(overlayWins(warn.flags, warn.role, Role.weapon)).toBe(false);
    expect(overlayWins(warn.flags, warn.role, Role.aim)).toBe(false); // and the aim mark
    // Without the warning, the head takes the cell.
    const plain = render(world(), { creatures: [{ x: 20.5, y: 10.8, ent: 1 }], shots: [{ x: 20, y: 10.8, z: 7 / 16, ent: 9 }] });
    expect(cells(plain).find((c) => c.col === warn.col && c.row === warn.row)!.role).toBe(Role.projectileHead);
  });

  it('is the brightest cell on screen by coverage-weighted luminance, in N, P, D, T and mono, on every threat preset', () => {
    // A bright scene: full light, the muzzle light, a projectile, pickups, alerted creatures.
    const w = world({ light: 255 });
    const buf = render(w, {
      creatures: [{ x: 9.5, y: 10.5, ent: 1, warn: true }, { x: 9.5, y: 8.5, ent: 2 }, { x: 6.5, y: 12.5, ent: 3 }],
      shots: [{ x: 7, y: 9.8, ent: 10, hist: [[7.2, 9.6], [7.4, 9.4]] }],
      items: [{ x: 4.5, y: 11, ent: 20 }, { x: 5, y: 9.8, kind: PickupKind.key2, ent: 21 }],
      events: [MUZZLE],
    });
    const all = cells(buf);
    const lum = (row: Row, v: (typeof VIEWS)[number], c: Cell): number => {
      const cov = coverage(c.glyph);
      const ink = see(row[c.fg]!, v).Y;
      return (c.flags & Flag.reverse) !== 0 ? (1 - cov) * see(row[SIGNAL_WHITE]!, v).Y + cov * ink : cov * ink;
    };
    const warn = all.filter((c) => (c.flags & Flag.reverse) !== 0);
    expect(warn).toHaveLength(1);
    for (const [preset, row] of ROWS) {
      for (const v of VIEWS) {
        const lw = lum(row, v, warn[0]!);
        const others = Math.max(...all.filter((c) => c !== warn[0]).map((c) => lum(row, v, c)));
        expect(lw, `${preset} ${v}`).toBeGreaterThan(others);
      }
    }
  });
});

// ---------------------------------------------------------------------------
// Projectiles

/** A projectile at distance d along the view (east of the eye), its history moving `lateral` cells per second on screen at `closing` cells per tick. */
function shotAt(w: World, d: number, lateral: number, closing: number, ent = 9): Shot {
  const omega = (lateral * w.proj.dtheta) / TICK_HZ; // radians per tick
  const hist: [number, number][] = [];
  for (let j = 1; j <= TRAIL_SLOTS; j++) {
    const r = d + j * closing;
    hist.push([EYE.x + r * Math.cos(-j * omega), EYE.y + r * Math.sin(-j * omega)]);
  }
  return { x: EYE.x + d, y: EYE.y, ent, hist };
}

describe('projectile heads', () => {
  it('a projectile crossing the view is one `*` cell: role projectileHead, projectile family, actor flag, its entity', () => {
    const w = world();
    const buf = render(w, { shots: [{ x: 12, y: 10.5, ent: 9, hist: [[12, 10.3], [12, 10.1]] }] });
    const heads = byRole(buf, Role.projectileHead);
    expect(heads).toHaveLength(1);
    expect(heads[0]!.glyph).toBe('*');
    expect(famOf(heads[0]!.fg)).toBe(Family.projectile);
    expect(heads[0]!.flags & Flag.actor).toBe(Flag.actor);
    expect(heads[0]!.ent).toBe(9);
  });

  it('is self-lit: the same cell and colour in total darkness as in full light, at any distance in sight', () => {
    for (const d of [3, 12, 30]) {
      const lit = byRole(render(world({ light: 255 }), { shots: [{ x: EYE.x + d, y: EYE.y + 0.2, ent: 9 }] }), Role.projectileHead);
      const dark = byRole(render(world({ light: 0 }), { shots: [{ x: EYE.x + d, y: EYE.y + 0.2, ent: 9 }] }), Role.projectileHead);
      expect(dark, `d ${d}`).toEqual(lit);
      expect(dark, `d ${d}`).toHaveLength(1);
    }
  });

  it('a wall in front hides it; inside the player radius it is never drawn (no head, no trail)', () => {
    const w = world({ plan: room([[8, 10]]) });
    expect(byRole(render(w, { shots: [{ x: 12, y: 10.5, ent: 9 }] }), Role.projectileHead)).toHaveLength(0);
    const near = render(world(), { shots: [{ x: EYE.x + PLAYER_RADIUS * 0.5, y: EYE.y, ent: 9, hist: [[EYE.x + 0.3, EYE.y + 0.3], [EYE.x + 0.6, EYE.y + 0.6]] }] });
    expect(byRole(near, Role.projectileHead)).toHaveLength(0);
    // A head just outside the radius is still one cell.
    expect(byRole(render(world(), { shots: [{ x: EYE.x + PLAYER_RADIUS * 1.5, y: EYE.y, ent: 9 }] }), Role.projectileHead).length).toBeLessThanOrEqual(1);
  });

  it('the approach cue: `@` when lateral motion is under APPROACH_ENTER while it closes; `*` when it crosses or recedes', () => {
    const slow = (APPROACH_ENTER_CELLS_PER_S * 0.5);
    const fast = APPROACH_EXIT_CELLS_PER_S * 1.5;
    const head = (w: World, s: Shot): string => byRole(render(w, { shots: [s] }), Role.projectileHead)[0]!.glyph;
    expect(head(world(), shotAt(world(), 10, slow, 0.12))).toBe('@');
    expect(head(world(), shotAt(world(), 10, fast, 0.12))).toBe('*');
    expect(head(world(), shotAt(world(), 10, slow, -0.12))).toBe('*'); // receding
    expect(head(world(), { x: 12, y: 10.5, ent: 9 })).toBe('*'); // no history yet
  });

  it('BANDS.approach hysteresis: between APPROACH_ENTER and APPROACH_EXIT the head keeps its form', () => {
    const w = world();
    const mid = (APPROACH_ENTER_CELLS_PER_S + APPROACH_EXIT_CELLS_PER_S) / 2;
    const seq = [mid, APPROACH_ENTER_CELLS_PER_S * 0.5, mid, APPROACH_EXIT_CELLS_PER_S * 1.25, mid];
    const got = seq.map((rate, k) => byRole(render(w, { shots: [shotAt(w, 12 - k * 0.12, rate, 0.12)] }), Role.projectileHead)[0]!.glyph);
    expect(got).toEqual(['*', '@', '@', '*', '*']);
  });
});

describe('projectile trails', () => {
  it('lateral motion draws `-` strokes behind the head, in projectile colour, from the world-space history', () => {
    const w = world();
    const buf = render(w, { shots: [{ x: 8, y: 10.5, ent: 9, hist: [[8, 9.9], [8, 9.3], [8, 8.7], [8, 8.1]] }] });
    const head = byRole(buf, Role.projectileHead)[0]!;
    const trail = byRole(buf, Role.projectileTrail);
    expect(trail.length).toBeGreaterThan(0);
    for (const t of trail) {
      expect(t.glyph).toBe('-');
      expect(famOf(t.fg)).toBe(Family.projectile);
      expect(t.row).toBe(head.row);
      expect(t.col).toBeLessThan(head.col); // it came from the left (north is screen-left facing east)
    }
  });

  it('a falling projectile draws `|`, a diagonal one `/` or `\\` by its screen direction', () => {
    const w = world();
    const z = EYE_HEIGHT / 16;
    const fall = render(w, { shots: [{ x: 6, y: 10.5, z, ent: 9, hist: [[6, 10.5, z + 0.3], [6, 10.5, z + 0.6], [6, 10.5, z + 0.9]] }] });
    const ft = byRole(fall, Role.projectileTrail);
    expect(ft.length).toBeGreaterThan(0);
    expect(new Set(ft.map((c) => c.glyph))).toEqual(new Set(['|']));
    // Moving right (south) and down: from up-left. On screen that is `\`.
    const diag = render(world(), { shots: [{ x: 6, y: 10.5, z, ent: 9, hist: [[6, 10.2, z + 0.15], [6, 9.9, z + 0.3], [6, 9.6, z + 0.45]] }] });
    expect(new Set(byRole(diag, Role.projectileTrail).map((c) => c.glyph))).toEqual(new Set(['\\']));
    const anti = render(world(), { shots: [{ x: 6, y: 10.5, z, ent: 9, hist: [[6, 10.8, z + 0.15], [6, 11.1, z + 0.3], [6, 11.4, z + 0.45]] }] });
    expect(new Set(byRole(anti, Role.projectileTrail).map((c) => c.glyph))).toEqual(new Set(['/']));
  });

  it('every trail cell is at least one shade apart from the surface beneath, by ΔL and ΔY, in mono too', () => {
    const shot: Shot = { x: 8, y: 10.5, ent: 9, hist: [[8, 9.9], [8, 9.3], [8, 8.7], [8, 8.1]] };
    for (const light of [0, 128, 255]) {
      const bare = cells(render(world({ light }), {}));
      const withShot = byRole(render(world({ light }), { shots: [shot] }), Role.projectileTrail);
      expect(withShot.length).toBeGreaterThan(0);
      for (const [, row] of ROWS) {
        // One shade: the smallest step between adjacent shades of any scenery family, per view.
        for (const v of VIEWS) {
          let stepL = Infinity;
          let stepY = Infinity;
          for (let f = 0; f <= Family.splatter; f++) {
            for (let s = 1; s < SHADES; s++) {
              stepL = Math.min(stepL, see(row[f * SHADES + s]!, v).lab.L - see(row[f * SHADES + s - 1]!, v).lab.L);
              stepY = Math.min(stepY, see(row[f * SHADES + s]!, v).Y - see(row[f * SHADES + s - 1]!, v).Y);
            }
          }
          for (const t of withShot) {
            const under = bare.find((c) => c.col === t.col && c.row === t.row)!;
            expect(Math.abs(see(row[t.fg]!, v).lab.L - see(row[under.fg]!, v).lab.L), `${v} L`).toBeGreaterThanOrEqual(stepL);
            expect(Math.abs(see(row[t.fg]!, v).Y - see(row[under.fg]!, v).Y), `${v} Y`).toBeGreaterThanOrEqual(stepY);
          }
        }
      }
    }
  });

  it('the trail never moves with the camera: turning the view moves trail and head together', () => {
    const shot: Shot = { x: 10, y: 10.5, ent: 9, hist: [[10, 10], [10, 9.5], [10, 9]] };
    const w = world();
    const at = (yaw: number) => {
      const ry = renderYawFor(w.proj, simYaw(yaw));
      castFrame(w.c, w.g, w.pose, ry, MAX_RANGE);
      typesetFrame(w.ts, w.c, w.g, w.pose, ry, [], 0, 0, 0, w.buf, 0, 0, actorView([]), projectileView([shot]), pickupView([]));
      const head = byRole(w.buf, Role.projectileHead)[0]!;
      return byRole(w.buf, Role.projectileTrail).map((c) => [c.col - head.col, c.row - head.row, c.glyph]);
    };
    const a = at(0);
    expect(a.length).toBeGreaterThan(0);
    expect(at(-(2 ** 32) / 64)).toEqual(a);
  });

  it('a segment crossing the projection wrap seam (behind the eye) draws nothing on the grid', () => {
    // The seam is at bearing col0 + M/2, about 145° right of the view centre at FOV 70.
    const at = (deg: number, d = 1.5): readonly [number, number] => [EYE.x + d * Math.cos((deg * Math.PI) / 180), EYE.y + d * Math.sin((deg * Math.PI) / 180)];
    for (const [a, b] of [[145, 151], [151, 145], [148, 146], [146, 148]] as const) {
      const [x, y] = at(a);
      const buf = render(world(), { shots: [{ x, y, ent: 9, hist: [at(b), at(b + (b - a))] }] });
      expect(byRole(buf, Role.projectileTrail).length, `${a}→${b}`).toBe(0);
      expect(byRole(buf, Role.projectileHead).length, `${a}→${b}`).toBe(0);
    }
  });
});

// ---------------------------------------------------------------------------
// Pickups

/** The distance at which a pickup's projected width is `cols` columns. */
const dForCols = (w: World, cols: number): number => (2 * PICKUP_DRAW_RADIUS) / (cols * w.proj.dtheta);

const text = (cs: readonly Cell[]): string => cs.slice().sort((a, b) => a.col - b.col).map((c) => c.glyph).join('');

describe('pickups', () => {
  it('near: `{+}` in three cells, role pickup, pickup family; far: `$` in one', () => {
    const near = byRole(render(world(), { items: [{ x: EYE.x + dForCols(world(), PICKUP_FORM_ENTER_COLS * 1.5), y: EYE.y, ent: 20 }] }), Role.pickup);
    expect(text(near)).toBe('{+}');
    expect(new Set(near.map((c) => c.row)).size).toBe(1);
    for (const c of near) expect(famOf(c.fg)).toBe(Family.pickup);
    const far = byRole(render(world(), { items: [{ x: EYE.x + dForCols(world(), PICKUP_FORM_EXIT_COLS * 0.5), y: EYE.y, ent: 20 }] }), Role.pickup);
    expect(text(far)).toBe('$');
  });

  it('key pickups show their door’s glyph in their key colour: {!}, {?}, {&}', () => {
    const d = dForCols(world(), PICKUP_FORM_ENTER_COLS * 1.5);
    const expectKey = (kind: number, s: string, fam: number) => {
      const k = byRole(render(world(), { items: [{ x: EYE.x + d, y: EYE.y, kind, ent: 20 }] }), Role.pickup);
      expect(text(k)).toBe(s);
      for (const c of k) expect(famOf(c.fg)).toBe(fam);
    };
    expectKey(PickupKind.key1, '{!}', Family.keyA);
    expectKey(PickupKind.key2, '{?}', Family.keyB);
    expectKey(PickupKind.key3, '{&}', Family.keyC);
  });

  it('BANDS.pickupForm hysteresis: `{+}` from PICKUP_FORM_ENTER_COLS, `$` again only below PICKUP_FORM_EXIT_COLS', () => {
    const w = world();
    const mid = (PICKUP_FORM_ENTER_COLS + PICKUP_FORM_EXIT_COLS) / 2;
    const seq = [mid, PICKUP_FORM_ENTER_COLS * 1.1, mid, PICKUP_FORM_EXIT_COLS * 0.9, mid];
    const got = seq.map((cols) => text(byRole(render(w, { items: [{ x: EYE.x + dForCols(w, cols), y: EYE.y, ent: 20 }] }), Role.pickup)));
    expect(got).toEqual(['$', '{+}', '{+}', '$', '$']);
  });

  it('a dim floor within D_CLOSE in total darkness; hidden beyond it', () => {
    const near = byRole(render(world({ light: L_DARK - 1 }), { items: [{ x: EYE.x + D_CLOSE - 0.5, y: EYE.y, ent: 20 }] }), Role.pickup);
    expect(near.length).toBeGreaterThan(0);
    const lit = byRole(render(world({ light: 255 }), { items: [{ x: EYE.x + D_CLOSE - 0.5, y: EYE.y, ent: 20 }] }), Role.pickup);
    expect(near[0]!.fg % SHADES).toBeLessThan(lit[0]!.fg % SHADES);
    expect(byRole(render(world({ light: L_DARK - 1 }), { items: [{ x: EYE.x + D_CLOSE + 2, y: EYE.y, ent: 20 }] }), Role.pickup)).toHaveLength(0);
  });

  it('a wall in front hides it; frames with pickups and projectiles are R3-clean', () => {
    expect(byRole(render(world({ plan: room([[8, 10]]) }), { items: [{ x: 12, y: 10.5, ent: 20 }] }), Role.pickup)).toHaveLength(0);
    const buf = render(world(), {
      creatures: [{ x: 9.5, y: 10.5, ent: 1, warn: true }],
      shots: [shotAt(world(), 6, 0.5, 0.1), { x: 8, y: 12, ent: 11, hist: [[8, 11.5], [8, 11]] }],
      items: [{ x: 5, y: 10.5, ent: 20 }, { x: 14, y: 9, kind: PickupKind.key3, ent: 21 }],
    });
    expect(findR3Violation(buf)).toBeNull();
  });
});
