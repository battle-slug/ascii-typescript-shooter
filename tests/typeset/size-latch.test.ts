// The size latch (R4: creature size slots without popping; plan task 2.2): render state the actor pass keeps between
// typesets (typeset/actor-pass.ts claimActors and ActorPass.size, its constants in typeset/creature-art.ts). Per
// creature entity it holds 0 for the letter alone or a slot index + 1 (SLOT_ROWS: 2, 3, 5, 8, 12 and 16 rows), in
// typed arrays sized when the pass is made and double-buffered by typeset, like the BANDS latches.
// - An entry is written for every creature that passes the visibility rule and projects, whether or not any of its
//   cells shows (behind a wall, off the view), so a creature coming out from cover keeps its size.
// - With no entry from the last typeset, a creature takes the stateless choice at once (an appearance is motion): the
//   largest slot no taller than its projected rows and the grid's rows.
// - With one, it keeps it, except on a size epoch: a typeset at a tick t with t mod SIZE_EPOCH_TICKS (20) <
//   SIZE_EPOCH_WINDOW (2). There it grows only once its projected rows reach the next slot × 1.08 (from the letter
//   alone, 2 × 1.08), and shrinks only once they fall under its own slot × 0.92, each time to the stateless choice.
//   The band reads the projected rows before the grid's cap, so a creature still grows into a short grid's tallest
//   slot, as a fresh one takes it at once.
// So a size change, which moves a creature's head and letter in place, falls on at most 3 typesets a second for the
// whole frame (R14), one typeset at either 30 Hz phase, and a size lags its projection by at most one epoch (20
// ticks). The typesetter passes the frame's tick on, and the actor pass draws each creature's art at its latched size
// (tests/typeset/creature-placement.test.ts). The snapshot's side (the bytes in a session, a restore, a layout
// change) is in tests/session/snapshot.test.ts.

import { describe, expect, it } from 'vitest';
import { createCellBuffer, type CellBuffer } from '../../src/core/cells/buffer.ts';
import { simYaw, type RenderYaw } from '../../src/core/math/angle.ts';
import { castFrame, createCaster, type Caster } from '../../src/core/render/caster.ts';
import { AlertState, createActorView, MAX_ACTORS, Species, SPECIES_COUNT, type ActorView, type Pose, type WorldGrid } from '../../src/core/render/contracts.ts';
import { createProjection, renderYawFor, type Projection } from '../../src/core/render/projection.ts';
import { claimActors, createActorPass, decodeActorRender, encodeActorRender, type ActorPass } from '../../src/core/typeset/actor-pass.ts';
import { SIZE_EPOCH_TICKS, SIZE_EPOCH_WINDOW, SLOT_COUNT, SLOT_ROWS } from '../../src/core/typeset/creature-art.ts';
import { createTypesetter, typesetFrame, type Typesetter } from '../../src/core/typeset/typesetter.ts';
import { D_CLOSE, EYE_HEIGHT, L_DARK, MAX_RANGE } from '../../src/core/tuning.ts';
import { level } from '../render/scene.ts';

const N = 40;
const FOV = 70;
/** A creature's body: 14/16 of a cell tall, 0.25 in radius. */
const H = 14 / 16;
const R = 0.25;
/** The eye, in the middle of the room's west half, facing east. */
const EYE = { x: 20.5, y: 10.5 };
/** The band's factors, written out (R4's hysteresis), so a change to SIZE_BAND shows here. */
const GROW = 1.08;
const SHRINK = 0.92;
/** Just off a threshold, either side (relative). */
const EPS = 1e-4;
/** A tick off the size epoch. */
const OFF = 7;

interface Scene {
  readonly proj: Projection;
  readonly c: Caster;
  readonly g: WorldGrid;
  readonly pose: Pose;
  readonly ry: RenderYaw;
}

/** A lit 48 × 21 room (walls around, `solid` cells inside), cast from EYE facing east on an N × rows grid. */
function scene(rows: number, solid: readonly (readonly [number, number])[] = []): Scene {
  const plan = ['#'.repeat(48)];
  for (let y = 1; y < 20; y++) plan.push(`#${'.'.repeat(46)}#`);
  plan.push('#'.repeat(48));
  for (const [x, y] of solid) plan[y] = plan[y]!.slice(0, x) + '#' + plan[y]!.slice(x + 1);
  const lv = level({ plan, things: [`player ${EYE.x} ${EYE.y}`] });
  lv.grid.staticLight.fill(255);
  const proj = createProjection(N, rows, FOV);
  const c = createCaster(proj);
  const pose = { x: EYE.x, y: EYE.y, eyeZ: EYE_HEIGHT / 16 };
  const ry = renderYawFor(proj, simYaw(0));
  castFrame(c, lv.grid, pose, ry, MAX_RANGE);
  return { proj, c, g: lv.grid, pose, ry };
}

interface Spec {
  readonly ent: number;
  /** Projected height, in cell rows: it sets the distance. */
  readonly rows: number;
  /** The screen column of its bearing (the centre by default); or `east`: due east of the eye. */
  readonly col?: number | 'east';
  readonly z?: number;
  readonly alert?: number;
  readonly species?: number;
}

/** The distance at which the body stands `rows` cell rows tall. */
const distFor = (sc: Scene, rows: number): number => (sc.proj.Fs * H) / (4 * rows);

/** Writes the creatures into `v` (rows in order). */
function fill(v: ActorView, sc: Scene, specs: readonly Spec[]): ActorView {
  specs.forEach((s, i) => {
    const d = distFor(sc, s.rows);
    const th = s.col === 'east' ? 0 : (2 * Math.PI * (sc.ry.col0 + (s.col ?? N / 2) + 0.5)) / sc.proj.M;
    v.x[i] = EYE.x + d * Math.cos(th);
    v.y[i] = EYE.y + d * Math.sin(th);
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

/** The latch after a typeset: entity → size. */
const sizes = (ap: ActorPass): Map<number, number> => new Map(Array.from({ length: ap.size.n }, (_, k) => [ap.size.ent[k]!, ap.size.on[k]!]));

/** One claim pass of `specs` at `tick` (the actor pass's first stage, which keeps the latch); the latch after it. */
function typeset(ap: ActorPass, sc: Scene, specs: readonly Spec[], tick: number, v: ActorView = createActorView()): Map<number, number> {
  claimActors(ap, sc.c, sc.g, sc.pose, sc.ry, fill(v, sc, specs), tick);
  return sizes(ap);
}

/** The whole typeset of `specs` at `tick` through the typesetter. */
function frame(ts: Typesetter, sc: Scene, specs: readonly Spec[], tick: number, buf: CellBuffer): CellBuffer {
  typesetFrame(ts, sc.c, sc.g, sc.pose, sc.ry, [], 0, tick, 0, buf, 0, 0, fill(createActorView(), sc, specs));
  return buf;
}

const bufFor = (sc: Scene): CellBuffer => createCellBuffer({ cols: N, rows: sc.proj.rows, M: sc.proj.M });

describe('the size latch: one entry for every creature that passes the visibility rule and projects', () => {
  it('a fresh entity takes the stateless choice at once, off the epoch too: the largest slot no taller than its projected rows (0 the letter alone)', () => {
    const sc = scene(24);
    // [projected rows, size]: under 2 rows the letter alone; from SLOT_ROWS[i] rows slot i (size i + 1).
    const table: readonly (readonly [number, number])[] = [
      [1, 0], [1.9, 0], [2 * (1 - EPS), 0], [2 * (1 + EPS), 1], [2.9, 1], [3 * (1 - EPS), 1], [3 * (1 + EPS), 2], [4.9, 2],
      [5 * (1 - EPS), 2], [5 * (1 + EPS), 3], [7.9, 3], [8 * (1 - EPS), 3], [8 * (1 + EPS), 4], [11.9, 4], [12 * (1 - EPS), 4],
      [12 * (1 + EPS), 5], [15.9, 5], [16 * (1 - EPS), 5], [16 * (1 + EPS), 6], [20, 6],
    ];
    for (const [rows, size] of table) {
      const ap = createActorPass(N, 24);
      expect(typeset(ap, sc, [{ ent: 5, rows }], OFF), `${rows} rows`).toEqual(new Map([[5, size]]));
    }
  });

  it('capped at the grid’s rows: a creature projected 20 rows tall takes the letter alone on a 1-row grid, slot 2 on 2 rows, slot 8 on 8 or 9, slot 12 on 12, and slot 16 on 16 or more', () => {
    for (const [rows, size] of [[1, 0], [2, 1], [4, 2], [8, 4], [9, 4], [12, 5], [16, 6], [17, 6], [24, 6]] as const) {
      const ap = createActorPass(N, rows);
      expect(typeset(ap, scene(rows), [{ ent: 3, rows: 20 }], OFF).get(3), `a ${rows}-row grid`).toBe(size);
    }
  });

  it('every creature that passes the visibility rule and projects has one, a cell of it shown or not; a hidden creature, one whose projection misses the screen, one at the eye, entity 0 and an unknown species have none', () => {
    // A pillar 3.5 cells due east of the eye.
    const sc = scene(24, [[24, 10]]);
    const ts = createTypesetter(sc.c);
    const dark = { ent: 4, rows: 2.5, col: 30 };
    const d = fill(createActorView(), sc, [dark]);
    sc.g.staticLight[Math.floor(d.y[0]!) * sc.g.w + Math.floor(d.x[0]!)] = L_DARK - 1;
    expect(distFor(sc, dark.rows)).toBeGreaterThan(D_CLOSE);
    const specs: Spec[] = [
      { ent: 1, rows: 4, col: 8 }, // in view
      { ent: 2, rows: 2.4, col: 'east' }, // behind the pillar
      { ent: 3, rows: 3.5, col: N / 2 + sc.proj.M / 2 }, // behind the eye
      dark, // unaware in the dark beyond D_CLOSE: hidden
      { ent: 5, rows: 4, col: 26, z: 30 }, // far above the view
      { ent: 6, rows: 1000, col: 12 }, // at the eye
      { ent: 0, rows: 4, col: 14 },
      { ent: 7, rows: 4, col: 16, species: SPECIES_COUNT },
    ];
    const buf = frame(ts, sc, specs, OFF, bufFor(sc));
    expect(sizes(ts.actors)).toEqual(
      new Map([
        [1, 2],
        [2, 1],
        [3, 2],
      ]),
    );
    const drawn = new Set(buf.entity);
    expect(drawn.has(1)).toBe(true);
    for (const ent of [2, 3, 4, 5, 6, 7]) expect(drawn.has(ent), `entity ${ent} draws no cell`).toBe(false);
    // The render state's last list: u16 n = 3, then 3 × (u16 entity, u8 size).
    expect([...encodeActorRender(ts.actors).subarray(-11)]).toEqual([3, 0, 1, 0, 2, 2, 0, 1, 3, 0, 2]);
  });

  it('a creature coming out from cover keeps its size: behind a wall past the band, its entry stays; out again before the epoch, it is unchanged, and the epoch moves it (dropped from the typesets instead, it would come back fresh)', () => {
    const sc = scene(24, [[24, 10]]);
    const ap = createActorPass(N, 24);
    const gone = createActorPass(N, 24);
    expect(typeset(ap, sc, [{ ent: 9, rows: 1.8, col: 8 }], 3).get(9)).toBe(0);
    typeset(gone, sc, [{ ent: 9, rows: 1.8, col: 8 }], 3);
    const buf = bufFor(sc);
    for (let t = 4; t <= 9; t++) {
      const rows = 1.8 + (t - 3) * 0.15; // past 2 × 1.08 from tick 6
      expect(typeset(ap, sc, [{ ent: 9, rows, col: 'east' }], t).get(9), `tick ${t}: behind the pillar`).toBe(0);
      typeset(gone, sc, [], t);
      expect(frame(createTypesetter(sc.c), sc, [{ ent: 9, rows, col: 'east' }], t, buf).entity.includes(9), `tick ${t}: no cell shows`).toBe(false);
    }
    expect(typeset(ap, sc, [{ ent: 9, rows: 2.7, col: 8 }], 10).get(9), 'out from cover, off the epoch').toBe(0);
    expect(typeset(gone, sc, [{ ent: 9, rows: 2.7, col: 8 }], 10).get(9), 'back after no typeset: fresh').toBe(1);
    expect(typeset(ap, sc, [{ ent: 9, rows: 2.7, col: 8 }], 20).get(9), 'the epoch').toBe(1);
  });

  it('another creature’s arrival or departure leaves an entry as it was, whatever the rows’ order; one absent from a typeset is fresh when it comes back', () => {
    const sc = scene(24);
    const ap = createActorPass(N, 24);
    const v = createActorView();
    expect(typeset(ap, sc, [{ ent: 1, rows: 4.9, col: 10 }, { ent: 2, rows: 7.9, col: 30 }], 2, v)).toEqual(
      new Map([
        [1, 2],
        [2, 3],
      ]),
    );
    // Off the epoch: entity 1 past its band keeps its size; 2 leaves; 3 arrives and takes its own at once.
    expect(typeset(ap, sc, [{ ent: 3, rows: 12.5, col: 20 }, { ent: 1, rows: 5.5, col: 10 }], 5, v)).toEqual(
      new Map([
        [3, 5],
        [1, 2],
      ]),
    );
    // Entity 2 comes back past its old size's band: fresh, so its own size at once; 1 and 3 keep theirs.
    expect(typeset(ap, sc, [{ ent: 2, rows: 8.5, col: 30 }, { ent: 1, rows: 5.5, col: 10 }, { ent: 3, rows: 4, col: 20 }], 6, v)).toEqual(
      new Map([
        [2, 4],
        [1, 2],
        [3, 5],
      ]),
    );
  });
});

describe('the size latch: the hysteresis band, on an epoch typeset', () => {
  const sc = scene(24);
  /** A projection inside slot index v − 1 (size v), or under 2 rows for size 0. */
  const inside = (v: number): number => (v === 0 ? 1.5 : SLOT_ROWS[v - 1]! * 1.02);

  it('it grows only once the rows reach the next slot × 1.08 (the letter alone: 2 × 1.08), to the stateless choice', () => {
    for (let v = 0; v < SLOT_COUNT; v++) {
      const ap = createActorPass(N, 24);
      expect(typeset(ap, sc, [{ ent: 9, rows: inside(v) }], 0).get(9)).toBe(v);
      const next = SLOT_ROWS[v]!;
      // Just under the band: its stateless size is already v + 1.
      expect(typeset(ap, sc, [{ ent: 9, rows: next * GROW * (1 - EPS) }], 20).get(9), `size ${v}: under ${next} × 1.08 rows`).toBe(v);
      expect(typeset(ap, sc, [{ ent: 9, rows: next * GROW * (1 + EPS) }], 40).get(9), `size ${v}: at ${next} × 1.08 rows`).toBe(v + 1);
    }
  });

  it('it shrinks only once the rows fall under its own slot × 0.92, to the stateless choice', () => {
    for (let v = 1; v <= SLOT_COUNT; v++) {
      const ap = createActorPass(N, 24);
      expect(typeset(ap, sc, [{ ent: 9, rows: inside(v) }], 0).get(9)).toBe(v);
      const own = SLOT_ROWS[v - 1]!;
      // Just above the band: its stateless size is already v − 1.
      expect(typeset(ap, sc, [{ ent: 9, rows: own * SHRINK * (1 + EPS) }], 20).get(9), `size ${v}: at ${own} × 0.92 rows`).toBe(v);
      expect(typeset(ap, sc, [{ ent: 9, rows: own * SHRINK * (1 - EPS) }], 40).get(9), `size ${v}: under ${own} × 0.92 rows`).toBe(v - 1);
    }
  });

  it('past the band it goes straight to the stateless choice: slot 2 to slot 16, and slot 16 to the letter alone, on one epoch typeset', () => {
    const ap = createActorPass(N, 24);
    expect(typeset(ap, sc, [{ ent: 9, rows: 2.5 }], 0).get(9)).toBe(1);
    expect(typeset(ap, sc, [{ ent: 9, rows: 20 }], 20).get(9)).toBe(SLOT_COUNT);
    expect(typeset(ap, sc, [{ ent: 9, rows: 1 }], 40).get(9)).toBe(0);
  });

  it('the band reads the projected rows before the grid’s cap: on grids of 8, 12, 16 and 17 rows a creature latched one slot under the tallest the grid holds grows into it at that slot × 1.08, as a fresh one takes it at once', () => {
    // [grid rows, the tallest slot's size there]
    for (const [rows, top] of [[8, 4], [12, 5], [16, 6], [17, 6]] as const) {
      const g = scene(rows);
      const tall = SLOT_ROWS[top - 1]!;
      expect(typeset(createActorPass(N, rows), g, [{ ent: 9, rows: tall * (1 + EPS) }], OFF).get(9), `${rows} rows: fresh`).toBe(top);
      const ap = createActorPass(N, rows);
      expect(typeset(ap, g, [{ ent: 9, rows: inside(top - 1) }], 0).get(9)).toBe(top - 1);
      expect(typeset(ap, g, [{ ent: 9, rows: tall * GROW * (1 - EPS) }], 20).get(9), `${rows} rows: under ${tall} × 1.08`).toBe(top - 1);
      expect(typeset(ap, g, [{ ent: 9, rows: tall * GROW * (1 + EPS) }], 40).get(9), `${rows} rows: at ${tall} × 1.08`).toBe(top);
      expect(typeset(ap, g, [{ ent: 9, rows: 40 }], 60).get(9), `${rows} rows: kept at 40 rows`).toBe(top);
    }
  });
});

describe('the size latch: the epochs', () => {
  const sc = scene(24);
  const isEpoch = (t: number): boolean => t % SIZE_EPOCH_TICKS < SIZE_EPOCH_WINDOW;

  it(`a latched size changes only on a typeset at a tick t with t mod ${SIZE_EPOCH_TICKS} < ${SIZE_EPOCH_WINDOW}: at 60 Hz, kept from tick 2 to 19 and changed at 20, kept from 22 to 39 and changed at 40`, () => {
    expect([SIZE_EPOCH_TICKS, SIZE_EPOCH_WINDOW]).toEqual([20, 2]);
    const ap = createActorPass(N, 24);
    expect(typeset(ap, sc, [{ ent: 9, rows: 3.5 }], 2).get(9)).toBe(2);
    for (let t = 3; t <= 19; t++) expect(typeset(ap, sc, [{ ent: 9, rows: 20 }], t).get(9), `tick ${t}`).toBe(2);
    expect(typeset(ap, sc, [{ ent: 9, rows: 20 }], 20).get(9), 'tick 20').toBe(SLOT_COUNT);
    for (let t = 22; t <= 39; t++) expect(typeset(ap, sc, [{ ent: 9, rows: 1 }], t).get(9), `tick ${t}`).toBe(SLOT_COUNT);
    expect(typeset(ap, sc, [{ ent: 9, rows: 1 }], 40).get(9), 'tick 40').toBe(0);
    // The window's second tick is an epoch too.
    expect(typeset(ap, sc, [{ ent: 9, rows: 6 }], 41).get(9), 'tick 41').toBe(3);
  });

  it('at 30 Hz each epoch window holds one typeset at either phase, and the size changes there: at 20 on the even ticks, at 21 on the odd ones', () => {
    for (const phase of [0, 1]) {
      for (let k = 0; k < 50; k++) {
        let n = 0;
        for (let t = phase; t < 1000; t += 2) if (t >= 20 * k && t < 20 * k + 20 && isEpoch(t)) n++;
        expect(n, `phase ${phase}, window ${k}`).toBe(1);
      }
      const ap = createActorPass(N, 24);
      expect(typeset(ap, sc, [{ ent: 9, rows: 3.5 }], 2 + phase).get(9)).toBe(2);
      for (let t = 4 + phase; t < 20; t += 2) expect(typeset(ap, sc, [{ ent: 9, rows: 20 }], t).get(9), `phase ${phase}, tick ${t}`).toBe(2);
      expect(typeset(ap, sc, [{ ent: 9, rows: 20 }], 20 + phase).get(9), `phase ${phase}, tick ${20 + phase}`).toBe(SLOT_COUNT);
    }
  });

  it('the typesetter passes the frame’s tick on: typesetFrame keeps the size at tick 25 and changes it at 40', () => {
    const ts = createTypesetter(sc.c);
    const buf = bufFor(sc);
    frame(ts, sc, [{ ent: 9, rows: 3.5 }], 22, buf);
    expect(sizes(ts.actors).get(9)).toBe(2);
    frame(ts, sc, [{ ent: 9, rows: 20 }], 25, buf);
    expect(sizes(ts.actors).get(9), 'tick 25').toBe(2);
    frame(ts, sc, [{ ent: 9, rows: 20 }], 40, buf);
    expect(sizes(ts.actors).get(9), 'tick 40').toBe(SLOT_COUNT);
  });

  it('the latched size is what is drawn: a creature whose projection has outgrown its latched size is drawn at that size off the epoch, not at the stateless one a fresh typesetter draws, and at the new size from the epoch', () => {
    const held = createTypesetter(sc.c);
    const a = bufFor(sc);
    frame(held, sc, [{ ent: 9, rows: 4.9 }], 2, a);
    frame(held, sc, [{ ent: 9, rows: 5.3 }], 5, a);
    const b = frame(createTypesetter(sc.c), sc, [{ ent: 9, rows: 5.3 }], 5, bufFor(sc));
    expect([sizes(held.actors).get(9), stateSize(5.3)], 'held under its band, against the stateless size').toEqual([2, 3]);
    // The gunner's 3-row figure has 10 cells and its 5-row figure 19 (tests/art/creatures.test.ts).
    const cells = (buf: CellBuffer): number => buf.entity.filter((e) => e === 9).length;
    expect([cells(a), cells(b)], 'the held 3-row figure against the fresh 5-row one').toEqual([10, 19]);
    // On the epoch, past its band (5 × 1.08 rows), the held creature takes its stateless size, and is drawn as the fresh one is.
    frame(held, sc, [{ ent: 9, rows: 5.6 }], 20, a);
    frame(createTypesetter(sc.c), sc, [{ ent: 9, rows: 5.6 }], 20, b);
    expect(sizes(held.actors).get(9), 'tick 20').toBe(3);
    expect(Buffer.from(a.gpu).equals(Buffer.from(b.gpu))).toBe(true);
    expect([...a.entity]).toEqual([...b.entity]);
    expect([...a.depth]).toEqual([...b.depth]);
  });
});

/** The stateless size on the 24-row grid (its value for a fresh entity). */
const stateSize = (rows: number): number => {
  let s = 0;
  for (let i = 0; i < SLOT_COUNT; i++) if (Math.min(rows, 24) >= SLOT_ROWS[i]!) s = i + 1;
  return s;
};

describe('the size latch: its arrays and its bytes', () => {
  it('its arrays are sized when the pass is made, for the views it draws: a typeset only swaps them, so a frame never grows them', () => {
    const sc = scene(24);
    const ap = createActorPass(N, 24, MAX_ACTORS);
    expect(ap.size.ent.length).toBeGreaterThanOrEqual(MAX_ACTORS);
    expect(ap.size.nextEnt.length).toBeGreaterThanOrEqual(MAX_ACTORS);
    const arrays = new Set([ap.size.ent, ap.size.on, ap.size.nextEnt, ap.size.nextOn]);
    const crowd: Spec[] = Array.from({ length: MAX_ACTORS }, (_, i) => ({ ent: i + 1, rows: 1 + (i % 20), col: i % N }));
    const v = createActorView(MAX_ACTORS);
    for (let t = 0; t < 200; t++) {
      typeset(ap, sc, crowd, t, v);
      for (const a of [ap.size.ent, ap.size.on, ap.size.nextEnt, ap.size.nextOn]) expect(arrays.has(a), `tick ${t}`).toBe(true);
    }
    expect(ap.size.n).toBe(MAX_ACTORS);
  });

  it('the list the pass filled round-trips through encodeActorRender and decodeActorRender, and the restored pass latches on as its source does; a pass without it does not', () => {
    const sc = scene(24);
    const src = createActorPass(N, 24);
    typeset(src, sc, [{ ent: 1, rows: 4.9, col: 10 }, { ent: 2, rows: 12.2, col: 20 }, { ent: 3, rows: 1.5, col: 30 }], 0);
    // Off the epoch: 1 and 3 past their bands, held.
    const held = typeset(src, sc, [{ ent: 1, rows: 5.6, col: 10 }, { ent: 2, rows: 12.4, col: 20 }, { ent: 3, rows: 2.3, col: 30 }], 5);
    expect(held).toEqual(
      new Map([
        [1, 2],
        [2, 5],
        [3, 0],
      ]),
    );
    const bytes = encodeActorRender(src);
    // After the empty sticky offsets and latches: u16 n = 3, then 3 × (u16 entity, u8 size).
    expect([...bytes]).toEqual([0, 0, 0, 0, 0, 0, 3, 0, 1, 0, 2, 2, 0, 5, 3, 0, 0]);
    const dst = createActorPass(N, 24);
    expect(decodeActorRender(dst, bytes)).toBe(true);
    expect(encodeActorRender(dst)).toEqual(bytes);
    const later: Spec[] = [{ ent: 1, rows: 5.7, col: 10 }, { ent: 2, rows: 12.5, col: 20 }, { ent: 3, rows: 2.4, col: 30 }];
    const cold = createActorPass(N, 24);
    expect(typeset(dst, sc, later, 6), 'restored').toEqual(typeset(src, sc, later, 6));
    expect(typeset(cold, sc, later, 6), 'without it: the stateless sizes').toEqual(
      new Map([
        [1, 3],
        [2, 5],
        [3, 1],
      ]),
    );
  });
});

// ---------------------------------------------------------------------------
// The latch's epoch property (seeded, 1,000 runs).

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

/** Grid heights: the tallest slot each holds (8, 8, 12, 16, 16, 16) and where its band meets the cap differ. */
const GRIDS = [8, 9, 12, 16, 17, 24];
const SCENES = new Map<number, Scene>();
const sceneFor = (rows: number): Scene => {
  let s = SCENES.get(rows);
  if (s === undefined) SCENES.set(rows, (s = scene(rows)));
  return s;
};
/** Every threshold of the band and of the stateless choice, in rows. */
const THRESHOLDS = SLOT_ROWS.flatMap((h) => [h * SHRINK, h, h * GROW]);
/** Size v's band, in projected rows: it grows at growAt(v), and shrinks under shrinkUnder(v). */
const growAt = (v: number): number => (v < SLOT_COUNT ? SLOT_ROWS[v]! * GROW : Infinity);
const shrinkUnder = (v: number): number => (v > 0 ? SLOT_ROWS[v - 1]! * SHRINK : -Infinity);
/** The stateless choice on a grid of gridRows rows. */
const statelessOn = (rows: number, gridRows: number): number => {
  let s = 0;
  for (let i = 0; i < SLOT_COUNT; i++) if (Math.min(rows, gridRows) >= SLOT_ROWS[i]!) s = i + 1;
  return s;
};

interface Violation {
  /** missing: no entry; fresh: a new entry not the stateless choice; epoch: changed off the epoch; band: an epoch's size neither the stateless choice nor inside its band. */
  readonly kind: 'missing' | 'fresh' | 'epoch' | 'band';
  readonly what: string;
}

/**
 * One run: creature A's projected height goes up across every slot threshold and back down, then back and forth
 * across one threshold (a slot's height, or its band's either end) by 10^−6 to 0.3 of it; creature B wanders between
 * 1 and 22 rows beside it. Each is on screen in a fifth of the runs and off the view in the rest (an entry is written
 * either way, and the footprint's cost is the on-screen runs'). Either is left out of a typeset now and then (it comes
 * back fresh), the rows' order flips, the grid is one of GRIDS, the cadence 60 or 30 Hz with an odd catch-up now and
 * then, from a random tick. The pass sees the tick `passTick` gives; the checks below, the real one. The first
 * violation, or null.
 */
function propertyRun(seed: number, passTick: (tick: number) => number): Violation | null {
  const next = rng(seed);
  const gridRows = GRIDS[Math.floor(next() * GRIDS.length)]!;
  const sc = sceneFor(gridRows);
  const ap = createActorPass(N, gridRows);
  const v = createActorView();
  const path: number[] = [];
  const lo = 1 + 0.7 * next();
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
  const across = THRESHOLDS[Math.floor(next() * THRESHOLDS.length)]!;
  const amp = 10 ** (-6 + 5.5 * next());
  const m = 40 + Math.floor(120 * next());
  for (let i = 0; i < m; i++) path.push(across * (1 + amp * (next() < 0.5 ? -1 : 1) * (0.1 + 0.9 * next())));
  const a = 1 + Math.floor(next() * 30000);
  const b = a + 1 + Math.floor(next() * 30000);
  const colA = next() < 0.2 ? 20 : -60;
  const colB = next() < 0.2 ? 8 : -70;
  let br = 1 + 21 * next();
  let tick = Math.floor(100 * next());
  const cadence = next() < 0.5 ? 1 : 2;
  let prev = new Map<number, number>();
  for (let k = 0; k < path.length; k++) {
    br = Math.min(22, Math.max(1, br * (1 + 0.1 * (next() - 0.5))));
    const specs: Spec[] = [];
    if (next() >= 0.03) specs.push({ ent: a, rows: path[k]!, col: colA });
    if (next() >= 0.03) specs.push({ ent: b, rows: br, col: colB });
    if (next() < 0.5) specs.reverse();
    const now = typeset(ap, sc, specs, passTick(tick), v);
    for (const s of specs) {
      const size = now.get(s.ent);
      const was = prev.get(s.ent);
      const want = statelessOn(s.rows, gridRows);
      const at = `run ${seed} (${gridRows} rows), typeset ${k} at tick ${tick}: entity ${s.ent} at ${s.rows.toFixed(7)} rows, size ${was} then ${size}`;
      if (size === undefined) return { kind: 'missing', what: at };
      if (was === undefined) {
        if (size !== want) return { kind: 'fresh', what: `${at}, not its stateless ${want}` };
      } else if (tick % SIZE_EPOCH_TICKS >= SIZE_EPOCH_WINDOW) {
        if (size !== was) return { kind: 'epoch', what: `${at}, off the epoch` };
      } else if (size !== want && !(size === was && (want <= size || s.rows < growAt(size)) && (want >= size || s.rows >= shrinkUnder(size)))) {
        return { kind: 'band', what: `${at}: neither its stateless ${want} nor inside its band` };
      }
    }
    prev = now;
    tick += cadence + (next() < 0.03 ? 1 : 0);
  }
  return null;
}

describe('the size latch’s epoch property (seeded, 1,000 runs)', () => {
  it('a projected height driven across every slot threshold and back, then back and forth across one: the latched size changes only on an epoch typeset or with a fresh entry, a fresh entry is the stateless choice, and after an epoch typeset the size is the stateless choice or its band holds it', () => {
    let typesets = 0;
    for (let seed = 0; seed < 1000; seed++) {
      const bad = propertyRun(seed, (t) => {
        typesets++;
        return t;
      });
      if (bad !== null) expect.fail(`${bad.kind}: ${bad.what}`);
    }
    expect(typesets).toBeGreaterThan(100_000);
  }, 120_000);

  it('negative control: with the epoch switched off (every typeset passed an epoch tick), the first run changes a size off the epoch', () => {
    expect(propertyRun(0, () => 0)?.kind).toBe('epoch');
  });
});
