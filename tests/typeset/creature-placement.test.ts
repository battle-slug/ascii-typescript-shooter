// Creature art in the frame (R4, R5, R5a; plan task 2.2): the actor pass draws each creature as its art
// (typeset/creature-art.ts CREATURE_ART) at the size its latch holds (ActorPass.size; tests/typeset/size-latch.test.ts),
// in the pose its state picks. Every expectation here is computed from the projection and the compiled art, not read
// back from the pass:
// - placement: the art's letter column on the column of the creature's centre ray; its bottom row on the projected
//   feet row, (ceil(yBot − 0.5) − 1) >> 2; with the feet below the grid, on the grid's bottom row but never above the
//   true head row: its top row is max(round(yTop / 4), rows − h). The slot is capped at the grid's rows.
// - depth, per cell: an art cell is drawn when any of its 8 samples (2 rays × 4 sample rows) lies beyond the creature,
//   so nothing shows through a wall; cells off the grid are skipped, the spare columns −1 and N written.
// - the letter: in the art's letter cell when that cell is visible and in the logical window (columns 0..N−1);
//   otherwise in the nearest visible cell of the art or of the projected footprint (every cell with a visible sample
//   of the projected box), window cells before the spare columns, then cell-shaped distance (rows count double), ties
//   to the lower cell index. Under SLOT_ROWS[0] (FOOTPRINT_LETTER_ROWS) rows the creature is its letter alone.
// - poses: stand unaware, attack while attacking, and while alerted walkA or walkB by the parity of
//   floor(x / STRIDE) + floor(y / STRIDE). Every pose of a slot has the same cells, so a pose never moves a cell.
// - the footprint's epoch property (seeded, 1,000 runs): off a size epoch, a creature's footprint is its last one
//   moved with its letter cell, so a size change, which moves the head and reshapes the figure in place, waits for
//   an epoch (R14).

import { describe, expect, it } from 'vitest';
import { cellIndex, createCellBuffer, DEPTH_FAR, FG, FLAGS, GLYPH, ROLE, TEXEL_BYTES, type CellBuffer } from '../../src/core/cells/buffer.ts';
import { Flag, PRIORITY_NONE, Role, ROLE_RULES } from '../../src/core/cells/roles.ts';
import { simYaw } from '../../src/core/math/angle.ts';
import { castFrame, createCaster, type Caster } from '../../src/core/render/caster.ts';
import { AlertState, createActorView, Species, type ActorView, type Pose, type WorldGrid } from '../../src/core/render/contracts.ts';
import { depthAt } from '../../src/core/render/depth.ts';
import { bamForCol256, createProjection, renderYawFor, type Projection } from '../../src/core/render/projection.ts';
import { claimActors, createActorPass, type ActorPass } from '../../src/core/typeset/actor-pass.ts';
import { SPECIES_LETTERS } from '../../src/core/typeset/classes.ts';
import { CREATURE_ART, LETTER_MARK, Pose as ArtPose, SIZE_EPOCH_TICKS, SIZE_EPOCH_WINDOW, SLOT_COUNT, SLOT_ROWS, STRIDE, type CreatureArt } from '../../src/core/typeset/creature-art.ts';
import { Family, SHADES } from '../../src/core/typeset/palette.gen.ts';
import { createTypesetter, typesetFrame, type Typesetter } from '../../src/core/typeset/typesetter.ts';
import { creatureVisibility, visShade } from '../../src/core/typeset/visibility.ts';
import { CREATURE_HEIGHT, CREATURE_RADIUS, EYE_HEIGHT, FOOTPRINT_LETTER_ROWS, MAX_RANGE } from '../../src/core/tuning.ts';
import { level } from '../render/scene.ts';

const FOV = 70;
/** A creature's body, as the sim's: 14/16 of a cell tall, 0.3 in radius. */
const H = CREATURE_HEIGHT / 16;
const R = CREATURE_RADIUS;
const EYE_Z = EYE_HEIGHT / 16;
const EYE = { x: 2.5, y: 10.5 };
/** A tick off the size epoch: the latch keeps what it has. */
const OFF = 7;
const SPECIES = [Species.hitscan, Species.projectile] as const;
const NAME = ['gunner', 'spitter'] as const;
const FAMILY = [Family.threatA, Family.threatB];
const letterOf = (sp: number, upper: boolean): string => {
  const l = sp === Species.hitscan ? SPECIES_LETTERS.hitscan : SPECIES_LETTERS.projectile;
  return upper ? l.toUpperCase() : l;
};

/** A 48 × 21 room (walls around), with solid cells, and floor and ceiling digits (quarter cells) where given. */
function plan(solid: readonly (readonly [number, number])[] = []): string[] {
  const rows = ['#'.repeat(48)];
  for (let y = 1; y < 20; y++) rows.push(`#${'.'.repeat(46)}#`);
  rows.push('#'.repeat(48));
  for (const [x, y] of solid) rows[y] = rows[y]!.slice(0, x) + '#' + rows[y]!.slice(x + 1);
  return rows;
}
/** Digit rows for the room's floor or ceiling: `base` everywhere, `at` over the cells given. */
function digits(base: string, at: readonly (readonly [number, number, string])[]): string[] {
  const p = plan();
  const out = p.map((row) => [...row].map((ch) => (ch === '#' ? '0' : base)).join(''));
  for (const [x, y, d] of at) out[y] = out[y]!.slice(0, x) + d + out[y]!.slice(x + 1);
  return out;
}

interface World {
  readonly g: WorldGrid;
  readonly proj: Projection;
  readonly c: Caster;
  readonly ts: Typesetter;
  readonly buf: CellBuffer;
  readonly pose: Pose;
  readonly cols: number;
  readonly rows: number;
  yaw: number;
}

function world(opts: { cols?: number; rows?: number; solid?: readonly (readonly [number, number])[]; ceil?: string[]; eyeZ?: number; yaw?: number } = {}): World {
  const cols = opts.cols ?? 48;
  const rows = opts.rows ?? 32;
  const lv = level({ plan: plan(opts.solid), ...(opts.ceil === undefined ? {} : { ceil: opts.ceil }), things: [`player ${EYE.x} ${EYE.y}`] });
  lv.grid.staticLight.fill(255);
  const proj = createProjection(cols, rows, FOV);
  const c = createCaster(proj);
  return { g: lv.grid, proj, c, ts: createTypesetter(c), buf: createCellBuffer({ cols, rows, M: proj.M }), pose: { x: EYE.x, y: EYE.y, eyeZ: opts.eyeZ ?? EYE_Z }, cols, rows, yaw: opts.yaw ?? 0 };
}

interface Spec {
  readonly x: number;
  readonly y: number;
  readonly ent: number;
  readonly z?: number;
  readonly species?: number;
  readonly alert?: number;
}

function view(specs: readonly Spec[]): ActorView {
  const v = createActorView();
  specs.forEach((s, i) => {
    v.x[i] = s.x;
    v.y[i] = s.y;
    v.z[i] = s.z ?? 0;
    v.radius[i] = R;
    v.height[i] = H;
    v.species[i] = s.species ?? Species.hitscan;
    v.alert[i] = s.alert ?? AlertState.unaware;
    v.entity[i] = s.ent;
    v.warn[i] = 0;
  });
  v.count = specs.length;
  return v;
}

/** One typeset of `specs` at `tick` (off the epoch by default), through the typesetter. */
function render(w: World, specs: readonly Spec[], tick = OFF): CellBuffer {
  const ry = renderYawFor(w.proj, simYaw(w.yaw));
  castFrame(w.c, w.g, w.pose, ry, MAX_RANGE);
  typesetFrame(w.ts, w.c, w.g, w.pose, ry, [], 0, tick, 0, w.buf, 0, 0, view(specs));
  return w.buf;
}

interface Cell {
  readonly glyph: string;
  readonly fg: number;
  readonly role: number;
  readonly flags: number;
  readonly depth: number;
}

/** Entity `ent`'s creature cells (letter and body), "col,row" → its texel. */
function cellsOf(buf: CellBuffer, ent: number): Map<string, Cell> {
  const out = new Map<string, Cell>();
  for (let row = 0; row < buf.meta.rows; row++) {
    for (let col = -1; col <= buf.meta.cols; col++) {
      const i = cellIndex(buf.meta.stride, col, row);
      const o = i * TEXEL_BYTES;
      const role = buf.gpu[o + ROLE]!;
      if (buf.entity[i] !== ent || (role !== Role.creatureLetter && role !== Role.creatureBody)) continue;
      out.set(`${col},${row}`, { glyph: String.fromCharCode(0x20 + buf.gpu[o + GLYPH]!), fg: buf.gpu[o + FG]!, role, flags: buf.gpu[o + FLAGS]!, depth: buf.depth[i]! });
    }
  }
  return out;
}
const glyphsOf = (buf: CellBuffer, ent: number): Map<string, string> => new Map([...cellsOf(buf, ent)].map(([k, c]) => [k, c.glyph]));
const roleAt = (buf: CellBuffer, col: number, row: number): number => buf.gpu[cellIndex(buf.meta.stride, col, row) * TEXEL_BYTES + ROLE]!;

/** The bearing of screen column j's centre (for the world's yaw). */
function bearing(w: World, j: number): number {
  const ry = renderYawFor(w.proj, simYaw(w.yaw));
  return (2 * Math.PI * (ry.col0 + j + 0.5)) / w.proj.M;
}
/** The world position at the centre of screen column j, d cells away. */
function at(w: World, j: number, d: number): { x: number; y: number } {
  const th = bearing(w, j);
  return { x: EYE.x + d * Math.cos(th), y: EYE.y + d * Math.sin(th) };
}
/** The distance at which a creature stands `rows` cell rows tall. */
const distForRows = (w: World, rows: number): number => (w.proj.Fs * H) / (4 * rows);

/** The projected box's top and bottom, in sample rows (the pass's projection: y = horizon − F_s·(z − eye)/d). */
function project(w: World, s: Spec): { readonly d: number; readonly yTop: number; readonly yBot: number } {
  const d = Math.hypot(s.x - w.pose.x, s.y - w.pose.y);
  const z = s.z ?? 0;
  return { d, yTop: w.proj.horizon - (w.proj.Fs * (z + H - w.pose.eyeZ)) / d, yBot: w.proj.horizon - (w.proj.Fs * (z - w.pose.eyeZ)) / d };
}

/** The art's placement: its top row and its left column, for a creature centred on column jc. */
function placement(w: World, s: Spec, art: CreatureArt, jc: number): { readonly top: number; readonly left: number } {
  const { yTop, yBot } = project(w, s);
  const foot = (Math.ceil(yBot - 0.5) - 1) >> 2;
  const top = foot < w.rows ? foot - art.h + 1 : Math.max(Math.round(yTop / 4), w.rows - art.h);
  return { top, left: jc - art.letterC };
}

/** The art's cells for `pose` placed at (top, left) on a w.cols × w.rows grid (spares included): "col,row" → its glyph, the letter as `letter`. */
function artCells(art: CreatureArt, pose: number, top: number, left: number, cols: number, rows: number, letter: string): Map<string, string> {
  const out = new Map<string, string>();
  for (let r = 0; r < art.h; r++) {
    for (let c = 0; c < art.w; c++) {
      const g = art.glyph[pose * art.h * art.w + r * art.w + c]!;
      const col = left + c;
      const row = top + r;
      if (g === 0 || col < -1 || col > cols || row < 0 || row >= rows) continue;
      out.set(`${col},${row}`, g === LETTER_MARK ? letter : String.fromCharCode(0x20 + g));
    }
  }
  return out;
}

/** Whether cell (col, row) has a sample (of its 8) beyond distance d: the pass's per-cell depth test. */
function cellVisible(w: World, col: number, row: number, d: number): boolean {
  for (let ray = 2 * (col + 1); ray <= 2 * (col + 1) + 1; ray++) for (let sr = 4 * row; sr < 4 * row + 4; sr++) if (depthAt(w.c, ray, sr) > d) return true;
  return false;
}

/** Slot index `slot`'s rows × 1.03: inside the slot, below the next one (a fresh entity takes it at once). */
const inside = (slot: number): number => SLOT_ROWS[slot]! * 1.03;

describe('creature art in the frame: placement (R4, R5)', () => {
  for (const sp of SPECIES) {
    it(`${NAME[sp]}: at every slot, a creature projected that tall is drawn as that slot's art, stand pose, its letter on the centre ray's column and its bottom row on the projected feet row`, () => {
      for (let slot = 0; slot < SLOT_COUNT; slot++) {
        const w = world();
        const art = CREATURE_ART[sp]![slot]!;
        const jc = 24;
        const spec = { ...at(w, jc, distForRows(w, inside(slot))), ent: 3, species: sp };
        const buf = render(w, [spec]);
        const { d, yBot } = project(w, spec);
        const { top, left } = placement(w, spec, art, jc);
        const want = artCells(art, ArtPose.stand, top, left, w.cols, w.rows, letterOf(sp, false));
        expect(want.size, `${art.h} rows: the whole figure is on the grid`).toBe([...art.glyph.subarray(0, art.h * art.w)].filter((g) => g !== 0).length);
        expect(glyphsOf(buf, 3), `${NAME[sp]} ${art.h} rows`).toEqual(want);
        const got = cellsOf(buf, 3);
        expect(Math.max(...[...got.keys()].map((k) => Number(k.split(',')[1]))), 'the feet row').toBe((Math.ceil(yBot - 0.5) - 1) >> 2);
        const shade = visShade(creatureVisibility(false, d, 255));
        for (const [k, c] of got) {
          const isLetter = k === `${jc},${top + art.letterR}`;
          expect(c.role, k).toBe(isLetter ? Role.creatureLetter : Role.creatureBody);
          expect(c.fg, k).toBe(FAMILY[sp]! * SHADES + shade);
          expect(c.flags & Flag.actor, k).toBe(Flag.actor);
          expect(c.depth, k).toBe(Math.round(d * 256));
        }
      }
    });
  }

  it('the letter column stays on the centre ray’s column at every pan, and the art around it (bearing-locked, as walls are)', () => {
    const w = world();
    const th = 0.1;
    const d = distForRows(w, inside(3));
    const spec = { x: EYE.x + d * Math.cos(th), y: EYE.y + d * Math.sin(th), ent: 1, alert: AlertState.alerted };
    const art = CREATURE_ART[Species.hitscan]![3]!;
    const bearingCol = Math.floor((th * w.proj.M) / (2 * Math.PI));
    let drawn = 0;
    for (let k = 0; k < 24; k++) {
      const c256 = (((w.proj.M * 256 - 1400 + k * 113) % (w.proj.M * 256)) + w.proj.M * 256) % (w.proj.M * 256);
      w.yaw = bamForCol256(w.proj, c256);
      const ry = renderYawFor(w.proj, simYaw(w.yaw));
      const rel = (((bearingCol - ry.col0) % w.proj.M) + w.proj.M) % w.proj.M;
      const jc = rel > w.proj.M >> 1 ? rel - w.proj.M : rel;
      const got = cellsOf(render(w, [spec]), 1);
      if (jc < 1 || jc >= w.cols - 1) continue; // the letter's own column off the window: the fallback, below
      drawn++;
      const letter = [...got].filter(([, c]) => c.role === Role.creatureLetter);
      expect(letter.length, `col256 ${c256}`).toBe(1);
      expect(Number(letter[0]![0].split(',')[0]), `col256 ${c256}`).toBe(jc);
      const colsDrawn = [...got.keys()].map((key) => Number(key.split(',')[0]));
      expect([Math.min(...colsDrawn), Math.max(...colsDrawn)], `col256 ${c256}`).toEqual([Math.max(-1, jc - art.letterC), Math.min(w.cols, jc - art.letterC + art.w - 1)]);
    }
    expect(drawn).toBeGreaterThan(10);
  });

  it('feet below the grid: the art stands on the grid’s bottom row, or lower when its true head is below rows − h, never above the true head', () => {
    // A 16-row grid: a creature projected 11.5 rows (slot 8) whose feet fall below it.
    const w = world({ rows: 16 });
    const art = CREATURE_ART[Species.hitscan]![3]!;
    const jc = 24;
    const near = { ...at(w, jc, distForRows(w, 11.5)), ent: 2 };
    const p = project(w, near);
    expect((Math.ceil(p.yBot - 0.5) - 1) >> 2, 'the feet below the grid').toBeGreaterThanOrEqual(16);
    expect(Math.round(p.yTop / 4), 'the head above rows − h').toBeLessThan(16 - art.h);
    const a = glyphsOf(render(w, [near]), 2);
    expect(a).toEqual(artCells(art, ArtPose.stand, 16 - art.h, jc - art.letterC, w.cols, 16, letterOf(Species.hitscan, false)));
    expect(Math.max(...[...a.keys()].map((k) => Number(k.split(',')[1])))).toBe(15);
    // The eye high above the floor (a ledge): the whole creature below the horizon, its head at row ≥ rows − h.
    const high = world({ rows: 16, eyeZ: 1.4 });
    const deep = { ...at(high, jc, distForRows(high, 11.5)), ent: 2 };
    const q = project(high, deep);
    const head = Math.round(q.yTop / 4);
    expect(head, 'the head below rows − h').toBeGreaterThan(16 - art.h);
    expect(head).toBeLessThan(16);
    const b = glyphsOf(render(high, [deep]), 2);
    expect(b).toEqual(artCells(art, ArtPose.stand, head, jc - art.letterC, high.cols, 16, letterOf(Species.hitscan, false)));
    expect(Math.min(...[...b.keys()].map((k) => Number(k.split(',')[1]))), 'its top row is the true head row').toBe(head);
  });

  it('the slot is capped at the grid’s rows: a 9-row grid draws slot 8 for a creature projected 20 rows tall, whole', () => {
    const w = world({ rows: 9 });
    const art = CREATURE_ART[Species.projectile]![3]!;
    expect(art.h).toBe(8);
    const jc = 24;
    const spec = { ...at(w, jc, distForRows(w, 20)), ent: 5, species: Species.projectile, alert: AlertState.alerted };
    const p = project(w, spec);
    const top = Math.max(Math.round(p.yTop / 4), 9 - art.h);
    expect(top).toBe(1);
    const pose = ((Math.floor(spec.x / STRIDE) + Math.floor(spec.y / STRIDE)) & 1) === 0 ? ArtPose.walkA : ArtPose.walkB;
    const want = artCells(art, pose, top, jc - art.letterC, w.cols, 9, letterOf(Species.projectile, true));
    expect(want.size).toBe([...art.glyph.subarray(0, art.h * art.w)].filter((g) => g !== 0).length);
    expect(glyphsOf(render(w, [spec]), 5)).toEqual(want);
  });

  it('a wall in front clips the art per cell: a cell is drawn when any of its 8 samples lies beyond the creature', () => {
    // A pillar 3 cells east of the eye; the creature 4.5 cells away, a little to its right, half behind it.
    const w = world({ solid: [[5, 10]] });
    render(w, []);
    let pillar = -1;
    for (let j = 0; j < w.cols && pillar < 0; j++) if (depthAt(w.c, 2 * (j + 1) + 1, w.proj.SR / 2) < 4) pillar = j;
    expect(pillar).toBeGreaterThan(0);
    let right = pillar;
    while (depthAt(w.c, 2 * (right + 1) + 1, w.proj.SR / 2) < 4) right++;
    // The creature's centre two columns right of the pillar's right edge: its left part is behind the pillar.
    const art = CREATURE_ART[Species.hitscan]![2]!;
    const jc = right + 1;
    const spec = { ...at(w, jc, distForRows(w, inside(2))), ent: 4 };
    const { d } = project(w, spec);
    const { top, left } = placement(w, spec, art, jc);
    const whole = artCells(art, ArtPose.stand, top, left, w.cols, w.rows, letterOf(Species.hitscan, false));
    const want = new Map([...whole].filter(([k]) => cellVisible(w, Number(k.split(',')[0]), Number(k.split(',')[1]), d)));
    expect(want.size, 'some of the art is behind the pillar').toBeLessThan(whole.size);
    expect(want.size, 'and some of it beside').toBeGreaterThan(whole.size / 3);
    expect(want.get(`${jc},${top}`), 'the letter’s cell shows').toBe(letterOf(Species.hitscan, false));
    expect(glyphsOf(render(w, [spec]), 4)).toEqual(want);
  });
});

describe('creature art in the frame: the letter (R4, R5)', () => {
  /** The pass's letter rule, written out: the nearest of `cands` to (lr, lc), window cells first, rows counted double, ties to the lower cell index. */
  function nearest(w: World, cands: readonly (readonly [number, number])[], lr: number, lc: number): string {
    let best = '';
    let bestKey = Infinity;
    let bestIdx = Infinity;
    for (const [col, row] of cands) {
      const key = (col < 0 || col >= w.cols ? 1e9 : 0) + (col - lc) ** 2 + (2 * (row - lr)) ** 2;
      const idx = cellIndex(w.cols + 2, col, row);
      if (key < bestKey || (key === bestKey && idx < bestIdx)) {
        bestKey = key;
        bestIdx = idx;
        best = `${col},${row}`;
      }
    }
    return best;
  }
  /** The projected box's visible cells (its rays between the edges, its sample rows), as the pass's footprint has them. */
  function boxCells(w: World, s: Spec): [number, number][] {
    const { d, yTop, yBot } = project(w, s);
    const ry = renderYawFor(w.proj, simYaw(w.yaw));
    const th = Math.atan2(s.y - EYE.y, s.x - EYE.x);
    const half = Math.atan(R / d);
    const out = new Set<string>();
    const srA = Math.max(0, Math.ceil(yTop - 0.5));
    const srB = Math.min(w.proj.SR - 1, Math.ceil(yBot - 0.5) - 1);
    for (let col = -1; col <= w.cols; col++) {
      for (const sub of [0, 1]) {
        // Ray g's centre is at 2π(2g + 1)/(4M); column col's rays are 2(col0 + col) and + 1.
        const g = 2 * (ry.col0 + col) + sub;
        let a = (2 * Math.PI * (2 * g + 1)) / (4 * w.proj.M) - th;
        a = Math.atan2(Math.sin(a), Math.cos(a));
        if (Math.abs(a) > half) continue;
        for (let sr = srA; sr <= srB; sr++) if (depthAt(w.c, 2 * (col + 1) + sub, sr) > d) out.add(`${col},${sr >> 2}`);
      }
    }
    return [...out].map((k) => k.split(',').map(Number) as [number, number]);
  }

  it('a head above the screen: the letter in the nearest visible cell of the art (row 0, the centre column), the art below it', () => {
    const w = world({ rows: 16 });
    const art = CREATURE_ART[Species.hitscan]![3]!;
    const jc = 24;
    // Slot 8, raised so its feet project on row 5: its top two rows, the letter's among them, above the grid.
    const d = distForRows(w, 8.4);
    let z = 0;
    for (; z < 2; z += 0.001) if ((Math.ceil(project(w, { ...at(w, jc, d), ent: 1, z }).yBot - 0.5) - 1) >> 2 <= 5) break;
    const spec = { ...at(w, jc, d), ent: 1, z };
    const { top, left } = placement(w, spec, art, jc);
    expect(top).toBe(-2);
    const got = cellsOf(render(w, [spec]), 1);
    const letter = [...got].filter(([, c]) => c.role === Role.creatureLetter).map(([k]) => k);
    expect(letter).toEqual([`${jc},0`]);
    expect(letter).toEqual([nearest(w, [...got.keys()].map((k) => k.split(',').map(Number) as [number, number]), top, jc)]);
    // Every other visible art cell is drawn as the art has it.
    const want = artCells(art, ArtPose.stand, top, left, w.cols, w.rows, 'm');
    want.set(`${jc},0`, 'm');
    expect(glyphsOf(render(w, [spec]), 1)).toEqual(want);
  });

  it('a head behind a ledge (a low lintel in front): the letter in the nearest visible cell of the art or the projected footprint', () => {
    // The ceiling drops to half a cell over the cell 2 east of the eye's: everything above it there is hidden.
    const ceil = digits('8', [[4, 10, '2'], [4, 9, '2'], [4, 11, '2']]);
    const w = world({ ceil });
    render(w, []);
    const art = CREATURE_ART[Species.projectile]![2]!;
    const jc = 24;
    const spec = { ...at(w, jc, distForRows(w, inside(2))), ent: 6, species: Species.projectile };
    const { d } = project(w, spec);
    const { top, left } = placement(w, spec, art, jc);
    expect(cellVisible(w, jc, top, d), 'the head is hidden').toBe(false);
    const whole = artCells(art, ArtPose.stand, top, left, w.cols, w.rows, 'p');
    const shown = [...whole.keys()].filter((k) => cellVisible(w, Number(k.split(',')[0]), Number(k.split(',')[1]), d));
    expect(shown.length, 'its lower part shows').toBeGreaterThan(0);
    const cands = [...shown.map((k) => k.split(',').map(Number) as [number, number]), ...boxCells(w, spec)];
    const want = nearest(w, cands, top, jc);
    const got = cellsOf(render(w, [spec]), 6);
    expect([...got].filter(([, c]) => c.role === Role.creatureLetter).map(([k]) => k)).toEqual([want]);
    // The body: every visible art cell but the letter's.
    const body = [...got].filter(([, c]) => c.role === Role.creatureBody).map(([k]) => k).sort();
    expect(body).toEqual(shown.filter((k) => k !== want && whole.get(k) !== 'p').sort());
  });

  it('the art off the screen’s edge: the letter in the nearest visible cell, window cells before the spare columns', () => {
    const w = world();
    const art = CREATURE_ART[Species.hitscan]![2]!;
    // Centred on the spare column −1: its letter's own cell is visible there, but the window comes first.
    const spare = { ...at(w, -1, distForRows(w, inside(2))), ent: 7 };
    const got = cellsOf(render(w, [spare]), 7);
    expect(got.has('-1,' + placement(w, spare, art, -1).top), 'the letter’s own cell, in the spare column').toBe(false);
    const ls = [...got].filter(([, c]) => c.role === Role.creatureLetter).map(([k]) => k);
    expect(ls.length).toBe(1);
    expect(Number(ls[0]!.split(',')[0])).toBeGreaterThanOrEqual(0);
    expect(ls).toEqual([nearest(w, [...got.keys(), `-1,${placement(w, spare, art, -1).top}`].map((k) => k.split(',').map(Number) as [number, number]), placement(w, spare, art, -1).top, -1)]);
    // Centred two columns left of the grid (its letter column off it): its right side shows, the letter in the window,
    // in the nearest cell of its art or of its projected box there (here the box's cell on the head's row).
    const off = { ...at(w, -3, distForRows(w, inside(2))), ent: 8 };
    const { top, left } = placement(w, off, art, -3);
    const whole = artCells(art, ArtPose.stand, top, left, w.cols, w.rows, 'm');
    const got2 = cellsOf(render(w, [off]), 8);
    const letter2 = [...got2].filter(([, c]) => c.role === Role.creatureLetter).map(([k]) => k);
    expect(letter2.length).toBe(1);
    expect(Number(letter2[0]!.split(',')[0])).toBeGreaterThanOrEqual(0);
    const cands = [...[...whole.keys()].map((k) => k.split(',').map(Number) as [number, number]), ...boxCells(w, off)];
    expect(letter2).toEqual([nearest(w, cands, top, -3)]);
    expect(letter2[0], 'a cell of the projected box, where the art has none').toBe(`0,${top}`);
    expect([...got2.keys()].sort()).toEqual([...new Set([...whole.keys(), letter2[0]!])].sort());
  });

  it(`FOOTPRINT_LETTER_ROWS is SLOT_ROWS[0], ${SLOT_ROWS[0]}: under it a creature is its letter alone at the projected centre, from it a 2-row figure`, () => {
    expect(FOOTPRINT_LETTER_ROWS).toBe(SLOT_ROWS[0]);
    expect(FOOTPRINT_LETTER_ROWS).toBe(2);
    for (const sp of SPECIES) {
      const w = world();
      const under = { ...at(w, 20, distForRows(w, FOOTPRINT_LETTER_ROWS * 0.97)), ent: 1, species: sp };
      const one = cellsOf(render(w, [under]), 1);
      const { yTop, yBot } = project(w, under);
      expect([...one.keys()]).toEqual([`20,${Math.floor((yTop + yBot) / 8)}`]);
      expect([...one.values()][0]!.role).toBe(Role.creatureLetter);
      const two = { ...at(w, 20, distForRows(w, FOOTPRINT_LETTER_ROWS * 1.02)), ent: 1, species: sp };
      const art = CREATURE_ART[sp]![0]!;
      const { top, left } = placement(w, two, art, 20);
      expect(glyphsOf(render(world(), [two]), 1)).toEqual(artCells(art, ArtPose.stand, top, left, w.cols, w.rows, letterOf(sp, false)));
    }
  });
});

describe('creature art in the frame: poses (R4a)', () => {
  /** A distance near `rows` rows at which the creature's x sits on a stride line and its feet row and slot hold for ±eps. */
  function onStride(w: World, j: number, rows: number, eps: number): number {
    const th = bearing(w, j);
    const d0 = distForRows(w, rows);
    const ks = Array.from({ length: 41 }, (_, i) => Math.round((EYE.x + d0 * Math.cos(th)) / STRIDE) + ((i + 1) >> 1) * (i % 2 === 0 ? 1 : -1));
    for (const k of ks) {
      const d = (k * STRIDE - EYE.x) / Math.cos(th);
      if (!(d > 0.5)) continue;
      const rowsOf = (dd: number): number => (w.proj.Fs * H) / (4 * dd);
      const foot = (dd: number): number => (Math.ceil(w.proj.horizon + (w.proj.Fs * w.pose.eyeZ) / dd - 0.5) - 1) >> 2;
      const y = EYE.y + d * Math.sin(th);
      const yLine = Math.abs(y / STRIDE - Math.round(y / STRIDE)) * STRIDE;
      const slot = (r: number): number => SLOT_ROWS.filter((s) => r >= s).length;
      const dm = d - eps / Math.cos(th);
      const dp = d + eps / Math.cos(th);
      if (foot(dm) === foot(dp) && slot(rowsOf(dm)) === slot(rowsOf(dp)) && slot(rowsOf(d)) === slot(rows) && yLine > 2 * eps) return d;
    }
    throw new Error('no stride line');
  }

  it('unaware draws stand, attacking draws attack, and alerted draws walkA or walkB by stride parity, alternating across a stride line in the same cells', () => {
    for (const sp of SPECIES) {
      for (const slot of [1, 3, 4]) {
        const w = world();
        const art = CREATURE_ART[sp]![slot]!;
        const jc = 24;
        const eps = 0.003;
        const d = onStride(w, jc, inside(slot), eps);
        const th = bearing(w, jc);
        const pos = (dd: number): { x: number; y: number } => ({ x: EYE.x + dd * Math.cos(th), y: EYE.y + dd * Math.sin(th) });
        const near = pos(d - eps / Math.cos(th));
        const far = pos(d + eps / Math.cos(th));
        const parity = (p: { x: number; y: number }): number => (Math.floor(p.x / STRIDE) + Math.floor(p.y / STRIDE)) & 1;
        expect(parity(near), 'the two sides of the stride line').not.toBe(parity(far));
        const drawn = (p: { x: number; y: number }, alert: number): Map<string, string> => glyphsOf(render(world(), [{ ...p, ent: 2, species: sp, alert }]), 2);
        const { top, left } = placement(w, { ...near, ent: 2 }, art, jc);
        const cells = (pose: number, upper: boolean): Map<string, string> => artCells(art, pose, top, left, w.cols, w.rows, letterOf(sp, upper));
        const label = `${NAME[sp]} ${art.h} rows`;
        expect(drawn(near, AlertState.unaware), `${label}: unaware`).toEqual(cells(ArtPose.stand, false));
        expect(drawn(near, AlertState.attacking), `${label}: attacking`).toEqual(cells(ArtPose.attack, true));
        const walk = (p: { x: number; y: number }): number => (parity(p) === 0 ? ArtPose.walkA : ArtPose.walkB);
        expect(drawn(near, AlertState.alerted), `${label}: alerted, near side`).toEqual(cells(walk(near), true));
        expect(drawn(far, AlertState.alerted), `${label}: alerted, far side`).toEqual(cells(walk(far), true));
        expect(new Set([walk(near), walk(far)])).toEqual(new Set([ArtPose.walkA, ArtPose.walkB]));
        expect([...drawn(near, AlertState.alerted).keys()].sort(), `${label}: the same cells`).toEqual([...drawn(far, AlertState.alerted).keys()].sort());
      }
    }
  });
});

describe('creature art in the frame: crowds and outlines (R4)', () => {
  it('a crowd of 7 drawn as art, all in one place: every letter stays visible, each within a cell of the art’s letter cell', () => {
    const w = world();
    const jc = 24;
    const p = at(w, jc, distForRows(w, inside(2)));
    const art = CREATURE_ART[Species.hitscan]![2]!;
    const { top } = placement(w, { ...p, ent: 1 }, art, jc);
    const buf = render(w, [1, 2, 3, 4, 5, 6, 7].map((ent) => ({ ...p, ent, alert: AlertState.alerted })));
    const letters: { ent: number; col: number; row: number }[] = [];
    for (let row = 0; row < w.rows; row++) {
      for (let col = -1; col <= w.cols; col++) {
        const i = cellIndex(buf.meta.stride, col, row);
        if (buf.gpu[i * TEXEL_BYTES + ROLE] === Role.creatureLetter) letters.push({ ent: buf.entity[i]!, col, row });
      }
    }
    expect(letters.map((l) => l.ent).sort((a, b) => a - b)).toEqual([1, 2, 3, 4, 5, 6, 7]);
    for (const l of letters) expect(Math.max(Math.abs(l.col - jc), Math.abs(l.row - top)), `ent ${l.ent}`).toBeLessThanOrEqual(1);
  });

  it('outlines go around the art and into its holes, never over a creature cell and never between two creatures; the spitter’s 3-row arm gaps are outline blanks', () => {
    const w = world();
    const art = CREATURE_ART[Species.projectile]![1]!;
    const jc = 24;
    const spec = { ...at(w, jc, distForRows(w, inside(1))), ent: 9, species: Species.projectile };
    const buf = render(w, [spec]);
    const { top, left } = placement(w, spec, art, jc);
    // ` (p) ` / `/ + \` / `") ("`: the gaps beside the `+` and between the knees.
    for (const [c, r] of [[1, 1], [3, 1], [2, 2], [0, 0], [4, 0]] as const) {
      expect(roleAt(buf, left + c, top + r), `gap (${c}, ${r})`).toBe(Role.outline);
      expect(buf.gpu[cellIndex(buf.meta.stride, left + c, top + r) * TEXEL_BYTES + GLYPH]).toBe(0);
    }
    // Two figures side by side, touching: no outline cell is a creature's, and none sits between them.
    const w2 = world();
    const a = { ...at(w2, 20, distForRows(w2, inside(1))), ent: 1 };
    const b = { ...at(w2, 25, distForRows(w2, inside(1))), ent: 2, species: Species.projectile };
    const two = render(w2, [a, b]);
    const owned = new Set([...cellsOf(two, 1).keys(), ...cellsOf(two, 2).keys()]);
    let outlines = 0;
    for (let row = 0; row < w2.rows; row++) {
      for (let col = -1; col <= w2.cols; col++) {
        if (roleAt(two, col, row) !== Role.outline) continue;
        outlines++;
        expect(owned.has(`${col},${row}`)).toBe(false);
        const left1 = cellsOf(two, 1).has(`${col - 1},${row}`) || cellsOf(two, 2).has(`${col - 1},${row}`);
        const right1 = cellsOf(two, 1).has(`${col + 1},${row}`) || cellsOf(two, 2).has(`${col + 1},${row}`);
        if (left1 && right1) expect(cellsOf(two, 1).has(`${col - 1},${row}`) === cellsOf(two, 1).has(`${col + 1},${row}`), `${col},${row}`).toBe(true);
      }
    }
    expect(outlines).toBeGreaterThan(10);
  });

  it('the composite: art cells carry Flag.actor, the entity and the depth; the outline blanks in the art’s holes carry neither', () => {
    const w = world();
    const jc = 24;
    const art = CREATURE_ART[Species.hitscan]![4]!;
    const spec = { ...at(w, jc, distForRows(w, inside(4))), ent: 5, alert: AlertState.alerted };
    const buf = render(w, [spec]);
    const { d } = project(w, spec);
    const { top, left } = placement(w, spec, art, jc);
    let holes = 0;
    for (let row = 0; row < w.rows; row++) {
      for (let col = -1; col <= w.cols; col++) {
        const i = cellIndex(buf.meta.stride, col, row);
        const role = buf.gpu[i * TEXEL_BYTES + ROLE]!;
        const flags = buf.gpu[i * TEXEL_BYTES + FLAGS]!;
        if (role === Role.creatureLetter || role === Role.creatureBody) {
          expect(flags & Flag.actor).toBe(Flag.actor);
          expect(buf.entity[i]).toBe(5);
          expect(buf.depth[i]).toBe(Math.round(d * 256));
          expect(ROLE_RULES[role === Role.creatureLetter ? 'creatureLetter' : 'creatureBody'].glyphs).toContain(String.fromCharCode(0x20 + buf.gpu[i * TEXEL_BYTES + GLYPH]!));
        } else if (role === Role.outline) {
          // Inside the art's box and a space in its stand pose: a hole.
          const r = row - top;
          const c = col - left;
          if (r >= 0 && r < art.h && c >= 0 && c < art.w && art.glyph[r * art.w + c] === 0) holes++;
          expect(flags & Flag.actor).toBe(0);
          expect(buf.entity[i]).toBe(0);
          expect(buf.depth[i]).toBe(DEPTH_FAR);
        }
      }
    }
    expect(holes, 'outline blanks inside the 12-row figure').toBeGreaterThan(20);
  });
});

// ---------------------------------------------------------------------------
// The footprint's epoch property (seeded, 1,000 runs).

/** A small deterministic PRNG (mulberry32). */
function rng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * A 60 × 40 grid: tall enough that a creature from the letter alone to the 16-row slot (22 rows projected) stays whole
 * on it. Its room's ceiling is 8.75 cells high (digit z), so a figure drawn taller than its projection (its latch's lag
 * while it recedes) never meets the ceiling above its head, whose clip would move with the creature.
 */
const PROP_COLS = 60;
const PROP_ROWS = 40;

interface PropScene {
  readonly w: World;
  readonly ap: ActorPass;
  readonly v: ActorView;
}

/** The creature cells entity `ent` claimed in the pass's last claimActors, as cell indices. */
function claimed(ap: ActorPass, ent: number): number[] {
  const cb = ap.claims;
  const out: number[] = [];
  for (let k = 0; k < cb.n; k++) {
    const i = cb.touched[k]!;
    if (cb.prio[i] !== PRIORITY_NONE && cb.ent[i] === ent && (cb.role[i] === Role.creatureLetter || cb.role[i] === Role.creatureBody)) out.push(i);
  }
  return out.sort((a, b) => a - b);
}
const letterCell = (ap: ActorPass, ent: number): number => {
  const cb = ap.claims;
  for (let k = 0; k < cb.n; k++) {
    const i = cb.touched[k]!;
    if (cb.prio[i] !== PRIORITY_NONE && cb.ent[i] === ent && cb.role[i] === Role.creatureLetter) return i;
  }
  return -1;
};

/**
 * One run: a creature (the gunner or the spitter, in a random state) walks along its view ray from beyond the letter
 * alone (1.2-1.9 rows) to past the 16-row slot (17.5-21.5 rows) and back, then back and forth across one threshold
 * (a slot's height or its band's end) by 10^−6 to 0.3 of it, at 60 or 30 Hz with an odd catch-up now and then, from
 * a random tick; now and then it is left out of a typeset (it comes back fresh) or its state changes (its pose). The
 * pass sees the tick `passTick` gives; the checks below, the real one. Off a size epoch, and for an entry that is not
 * fresh, its footprint must be its last one moved with its letter cell. The first violation, or null.
 */
function footprintRun(sc: PropScene, seed: number, passTick: (tick: number) => number): string | null {
  const next = rng(seed);
  const { w, ap, v } = sc;
  const ry = renderYawFor(w.proj, simYaw(w.yaw));
  const sp = next() < 0.5 ? Species.hitscan : Species.projectile;
  const jc = 22 + Math.floor(16 * next());
  const th = bearing(w, jc);
  const path: number[] = [];
  const lo = 1.2 + 0.7 * next();
  const hi = 17.5 + 4 * next();
  const step = 0.01 + 0.05 * next();
  let r = lo;
  while (r < hi) {
    path.push(r);
    r *= 1 + step * (0.5 + next());
  }
  while (r > lo) {
    path.push(r);
    r /= 1 + step * (0.5 + next());
  }
  const across = SLOT_ROWS.flatMap((s) => [s * 0.92, s, s * 1.08])[Math.floor(next() * 3 * SLOT_COUNT)]!;
  const amp = 10 ** (-6 + 5.5 * next());
  const m = 40 + Math.floor(120 * next());
  for (let i = 0; i < m; i++) path.push(across * (1 + amp * (next() < 0.5 ? -1 : 1) * (0.1 + 0.9 * next())));
  let tick = Math.floor(100 * next());
  const cadence = next() < 0.5 ? 1 : 2;
  let alert = Math.floor(3 * next());
  let last: number[] | null = null;
  let lastLetter = -1;
  ap.size.n = 0;
  ap.size.nNext = 0;
  for (let k = 0; k < path.length; k++) {
    if (next() < 0.05) alert = Math.floor(3 * next());
    const shown = next() >= 0.03;
    const d = distForRows(w, path[k]!);
    v.x[0] = EYE.x + d * Math.cos(th);
    v.y[0] = EYE.y + d * Math.sin(th);
    v.z[0] = 0;
    v.radius[0] = R;
    v.height[0] = H;
    v.species[0] = sp;
    v.alert[0] = alert;
    v.entity[0] = 1;
    v.warn[0] = 0;
    v.count = shown ? 1 : 0;
    claimActors(ap, w.c, w.g, w.pose, ry, v, passTick(tick));
    const now = shown ? claimed(ap, 1) : null;
    const letter = shown ? letterCell(ap, 1) : -1;
    const at = `run ${seed}, typeset ${k} at tick ${tick}: ${path[k]!.toFixed(7)} rows`;
    if (now !== null && now.length === 0) return `${at}: nothing drawn`;
    if (now !== null && last !== null && tick % SIZE_EPOCH_TICKS >= SIZE_EPOCH_WINDOW) {
      const move = letter - lastLetter;
      const moved = last.map((i) => i + move);
      if (now.join() !== moved.join()) return `${at}: off the epoch, the footprint (${now.length} cells) is not the last one (${last.length} cells) moved with its letter`;
    }
    last = now;
    lastLetter = letter;
    tick += cadence + (next() < 0.03 ? 1 : 0);
  }
  return null;
}

describe('creature art in the frame: the footprint’s epoch property (seeded, 1,000 runs)', () => {
  const w = world({ cols: PROP_COLS, rows: PROP_ROWS, ceil: digits('z', []) });
  render(w, []);
  const sc: PropScene = { w, ap: createActorPass(PROP_COLS, PROP_ROWS), v: createActorView() };

  it('a creature driven across every slot threshold and back, then back and forth across one: off a size epoch its footprint is its last one moved with its letter cell (a size change waits for the epoch)', () => {
    let typesets = 0;
    for (let seed = 0; seed < 1000; seed++) {
      const bad = footprintRun(sc, seed, (t) => {
        typesets++;
        return t;
      });
      if (bad !== null) expect.fail(bad);
    }
    expect(typesets).toBeGreaterThan(100_000);
  }, 180_000);

  it('the whole figure stays on the grid along every path: its footprint is the slot’s art, cell for cell, at the largest slot too', () => {
    const ap = createActorPass(PROP_COLS, PROP_ROWS);
    const ry = renderYawFor(w.proj, simYaw(w.yaw));
    for (const rows of [1.5, 2.2, 3.3, 5.4, 8.7, 12.9, 17.3, 21.5]) {
      const v = view([{ ...at(w, 30, distForRows(w, rows)), ent: 1 }]);
      claimActors(ap, w.c, w.g, w.pose, ry, v, OFF);
      const slot = SLOT_ROWS.filter((s) => rows >= s).length - 1;
      const cells = slot < 0 ? 1 : [...CREATURE_ART[Species.hitscan]![slot]!.glyph.subarray(0, CREATURE_ART[Species.hitscan]![slot]!.h * CREATURE_ART[Species.hitscan]![slot]!.w)].filter((g) => g !== 0).length;
      expect(claimed(ap, 1).length, `${rows} rows`).toBe(cells);
      ap.size.n = 0;
    }
  });

  it('negative control: with the epoch switched off (every typeset passed an epoch tick), the first run reshapes the footprint off the epoch', () => {
    expect(footprintRun(sc, 0, () => 0)).toMatch(/off the epoch/);
  });
});
