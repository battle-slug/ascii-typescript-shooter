// The hit cues in the frame (R9, R6, R4a, R5; plan task 2.2): the actor pass reads the frame's HurtView
// (render/contracts.ts; the Session fills it from its hit record, render/hit-record.ts fillHurtView, before every
// typeset). Here it is scripted, and passed to typesetFrame:
// - a hit creature (its age there is not HURT_NONE) is drawn alerted, uppercase, in its pain pose unless it is
//   attacking, and every cell it claims, its letter included, in the hit tint (HURT_TINT) whatever its light: the
//   light picks only an unhit creature's shade (typeset/visibility.ts), so no light step moves a hit creature's cell;
// - a hit warning keeps its reverse video, its uppercase letter and warnPriority; its ink turns a hit warning's
//   (HURT_WARN), a darker grey in mono (166 to 128), and its body takes the tint around it; it stays the brightest
//   cell on screen;
// - a dying row (a creature killed and still held: it has left the ActorView) is drawn where it fell, at its latched
//   size, uppercase, in its pain pose and the tint, every cell at body priority, its letter included, and its letter
//   never joins the crowd spread: a live letter always wins a cell from it, a live body wins where it is nearer, and
//   it never pushes a live letter aside (R5's threats first).
// Every expectation is computed from the projection, the compiled art (typeset/creature-art.ts) and the palette, not
// read back from the pass. tests/session/hit-red.test.ts takes the same cues through the Session and its replays.

import { describe, expect, it } from 'vitest';
import { cellIndex, createCellBuffer, FG, FLAGS, GLYPH, ROLE, TEXEL_BYTES, type CellBuffer } from '../../src/core/cells/buffer.ts';
import { Flag, Role, ROLE_RULES } from '../../src/core/cells/roles.ts';
import { simYaw } from '../../src/core/math/angle.ts';
import { castFrame, createCaster, type Caster } from '../../src/core/render/caster.ts';
import { AlertState, createActorView, createHurtView, HURT_NONE, Species, type ActorView, type HurtView, type WorldGrid } from '../../src/core/render/contracts.ts';
import { HURT_TICKS } from '../../src/core/render/hit-record.ts';
import { createProjection, renderYawFor, type Projection } from '../../src/core/render/projection.ts';
import { D_CLOSE, CREATURE_HEIGHT, CREATURE_RADIUS, EYE_HEIGHT, L_DARK, MAX_RANGE } from '../../src/core/tuning.ts';
import { SPECIES_LETTERS } from '../../src/core/typeset/classes.ts';
import { CREATURE_ART, LETTER_MARK, Pose as ArtPose, SIZE_EPOCH_TICKS, SLOT_COUNT, SLOT_ROWS, STRIDE, type CreatureArt } from '../../src/core/typeset/creature-art.ts';
import { COLOR_RGB, Family, HURT_TINT, HURT_WARN, MONO_RGB, SHADES, SIGNAL_WHITE } from '../../src/core/typeset/palette.gen.ts';
import { createTypesetter, typesetFrame, type Typesetter } from '../../src/core/typeset/typesetter.ts';
import { creatureVisibility, visShade } from '../../src/core/typeset/visibility.ts';
import { coverage, ROWS, see, VIEWS, type Row } from '../palette/views.ts';
import { level } from '../render/scene.ts';

const FOV = 70;
/** A creature's body, as the sim's: 14/16 of a cell tall, 0.3 in radius. */
const H = CREATURE_HEIGHT / 16;
const R = CREATURE_RADIUS;
const EYE = { x: 2.5, y: 10.5 };
/** A tick off the size epoch: the latch keeps what it has. */
const OFF = 7;
const SPECIES = [Species.hitscan, Species.projectile] as const;
const NAME = ['gunner', 'spitter'] as const;
const FAMILY = [Family.threatA, Family.threatB];
const WARN_PRIO = ROLE_RULES.creatureLetter.warnPriority;
const BODY_PRIO = ROLE_RULES.creatureBody.priority;
const letterOf = (sp: number, upper: boolean): string => {
  const l = sp === Species.hitscan ? SPECIES_LETTERS.hitscan : SPECIES_LETTERS.projectile;
  return upper ? l.toUpperCase() : l;
};

/** A 48 × 21 room (walls around). */
function plan(): string[] {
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
  /** The eye, which a test may move. */
  readonly pose: { x: number; y: number; eyeZ: number };
  readonly cols: number;
  readonly rows: number;
}

/** A room at one static light, its eye at EYE facing +x, on a cols × rows grid. */
function world(opts: { light?: number; cols?: number; rows?: number } = {}): World {
  const cols = opts.cols ?? 48;
  const rows = opts.rows ?? 32;
  const lv = level({ plan: plan(), things: [`player ${EYE.x} ${EYE.y}`] });
  lv.grid.staticLight.fill(opts.light ?? 255);
  const proj = createProjection(cols, rows, FOV);
  const c = createCaster(proj);
  return { g: lv.grid, proj, c, ts: createTypesetter(c), buf: createCellBuffer({ cols, rows, M: proj.M }), pose: { x: EYE.x, y: EYE.y, eyeZ: EYE_HEIGHT / 16 }, cols, rows };
}

interface Spec {
  readonly x: number;
  readonly y: number;
  readonly ent: number;
  readonly species?: number;
  readonly alert?: number;
  readonly warn?: boolean;
}

function view(specs: readonly Spec[]): ActorView {
  const v = createActorView();
  specs.forEach((s, i) => {
    v.x[i] = s.x;
    v.y[i] = s.y;
    v.z[i] = 0;
    v.radius[i] = R;
    v.height[i] = H;
    v.species[i] = s.species ?? Species.hitscan;
    v.alert[i] = s.alert ?? AlertState.alerted;
    v.entity[i] = s.ent;
    v.warn[i] = s.warn === true ? 1 : 0;
  });
  v.count = specs.length;
  return v;
}

/** A HurtView for entities 1..15: `ages` by entity (every other entity HURT_NONE), and `dying` as its dying rows, killed `killAge` ticks ago. */
function hurtView(ages: Readonly<Record<number, number>>, dying: readonly Spec[] = []): HurtView {
  const v = createHurtView(15);
  for (const [e, a] of Object.entries(ages)) v.age[Number(e)] = a;
  dying.forEach((s, k) => {
    v.x[k] = s.x;
    v.y[k] = s.y;
    v.z[k] = 0;
    v.radius[k] = R;
    v.height[k] = H;
    v.species[k] = s.species ?? Species.hitscan;
    v.entity[k] = s.ent;
    v.killAge[k] = 3;
  });
  v.count = dying.length;
  return v;
}

/** One typeset at `tick` (off the epoch by default), through the typesetter, with the frame's hit cues. */
function render(w: World, specs: readonly Spec[], hurt: HurtView | null, tick = OFF): CellBuffer {
  const ry = renderYawFor(w.proj, simYaw(0));
  castFrame(w.c, w.g, w.pose, ry, MAX_RANGE);
  typesetFrame(w.ts, w.c, w.g, w.pose, ry, [], 0, tick, 0, w.buf, 0, 0, view(specs), undefined, undefined, undefined, null, null, hurt);
  return w.buf;
}

interface Cell {
  readonly glyph: string;
  readonly fg: number;
  readonly role: number;
  readonly flags: number;
  readonly depth: number;
  /** The cell's claim priority (the actor pass's claim buffer, which the frame's composite came from). */
  readonly prio: number;
}

/** Entity `ent`'s creature cells (letter and body), "col,row" → its texel. */
function cellsOf(w: World, ent: number): Map<string, Cell> {
  const buf = w.buf;
  const out = new Map<string, Cell>();
  for (let row = 0; row < buf.meta.rows; row++) {
    for (let col = -1; col <= buf.meta.cols; col++) {
      const i = cellIndex(buf.meta.stride, col, row);
      const o = i * TEXEL_BYTES;
      const role = buf.gpu[o + ROLE]!;
      if (buf.entity[i] !== ent || (role !== Role.creatureLetter && role !== Role.creatureBody)) continue;
      out.set(`${col},${row}`, { glyph: String.fromCharCode(0x20 + buf.gpu[o + GLYPH]!), fg: buf.gpu[o + FG]!, role, flags: buf.gpu[o + FLAGS]!, depth: buf.depth[i]!, prio: w.ts.actors.claims.prio[i]! });
    }
  }
  return out;
}
const glyphsOf = (w: World, ent: number): Map<string, string> => new Map([...cellsOf(w, ent)].map(([k, c]) => [k, c.glyph]));
/** Every creature letter cell of the frame, "col,row" → its entity. */
function letterCells(w: World): Map<string, number> {
  const out = new Map<string, number>();
  for (let row = 0; row < w.rows; row++) {
    for (let col = -1; col <= w.cols; col++) {
      const i = cellIndex(w.buf.meta.stride, col, row);
      if (w.buf.gpu[i * TEXEL_BYTES + ROLE] === Role.creatureLetter) out.set(`${col},${row}`, w.buf.entity[i]!);
    }
  }
  return out;
}

/** The world position at the centre of screen column j, d cells away. */
function at(w: World, j: number, d: number): { x: number; y: number } {
  const ry = renderYawFor(w.proj, simYaw(0));
  const th = (2 * Math.PI * (ry.col0 + j + 0.5)) / w.proj.M;
  return { x: EYE.x + d * Math.cos(th), y: EYE.y + d * Math.sin(th) };
}
/** The distance at which a creature stands `rows` cell rows tall. */
const distForRows = (w: World, rows: number): number => (w.proj.Fs * H) / (4 * rows);
/** Slot index `slot`'s rows × 1.03: inside the slot, below the next one; -1: 1.5 rows, the letter alone. */
const inside = (slot: number): number => (slot < 0 ? 1.5 : SLOT_ROWS[slot]! * 1.03);

/** The art's top row and left column for a creature centred on column jc (typeset/actor-pass.ts's placement). */
function placement(w: World, s: Spec, art: CreatureArt, jc: number): { readonly top: number; readonly left: number } {
  const d = Math.hypot(s.x - w.pose.x, s.y - w.pose.y);
  const yTop = w.proj.horizon - (w.proj.Fs * (H - w.pose.eyeZ)) / d;
  const yBot = w.proj.horizon - (w.proj.Fs * -w.pose.eyeZ) / d;
  const foot = (Math.ceil(yBot - 0.5) - 1) >> 2;
  const top = foot < w.rows ? foot - art.h + 1 : Math.max(Math.round(yTop / 4), w.rows - art.h);
  return { top, left: jc - art.letterC };
}

/** The art's cells for `pose` at (top, left), "col,row" → its glyph, the letter as `letter`. */
function artCells(art: CreatureArt, pose: number, top: number, left: number, letter: string): Map<string, string> {
  const out = new Map<string, string>();
  for (let r = 0; r < art.h; r++) {
    for (let c = 0; c < art.w; c++) {
      const g = art.glyph[pose * art.h * art.w + r * art.w + c]!;
      if (g !== 0) out.set(`${left + c},${top + r}`, g === LETTER_MARK ? letter : String.fromCharCode(0x20 + g));
    }
  }
  return out;
}

/** The walk frame a creature at (x, y) takes while alerted. */
const walkOf = (x: number, y: number): number => (((Math.floor(x / STRIDE) + Math.floor(y / STRIDE)) & 1) === 0 ? ArtPose.walkA : ArtPose.walkB);

describe('the hit tint (R9)', () => {
  for (const sp of SPECIES) {
    it(`${NAME[sp]}: hit, at every size from its letter alone up, every cell it claims, its letter included, is in the tint (HURT_TINT) at age 0 and at HURT_TICKS − 1, in bright and in dim light alike; unhit, the same cells take its species' shade 3 or 2`, () => {
      for (const [light, shade] of [[255, 3], [0, 2]] as const) {
        for (let slot = -1; slot < SLOT_COUNT; slot++) {
          const w = world({ light });
          const jc = 24;
          const spec = { ...at(w, jc, distForRows(w, inside(slot))), ent: 3, species: sp };
          const d = Math.hypot(spec.x - EYE.x, spec.y - EYE.y);
          const what = `${NAME[sp]} ${slot < 0 ? 'letter alone' : `${SLOT_ROWS[slot]} rows`}, light ${light}`;
          expect(visShade(creatureVisibility(true, d, light)), `${what}: the light's shade`).toBe(shade);
          render(w, [spec], null);
          const unhit = cellsOf(w, 3);
          expect(unhit.size, what).toBe(slot < 0 ? 1 : [...CREATURE_ART[sp]![slot]!.glyph.subarray(0, CREATURE_ART[sp]![slot]!.h * CREATURE_ART[sp]![slot]!.w)].filter((g) => g !== 0).length);
          for (const [k, c] of unhit) expect(c.fg, `${what}, unhit: ${k}`).toBe(FAMILY[sp]! * SHADES + shade);
          for (const age of [0, HURT_TICKS - 1]) {
            render(w, [spec], hurtView({ 3: age }));
            const hit = cellsOf(w, 3);
            expect([...hit.keys()].sort(), `${what}, age ${age}: the same cells`).toEqual([...unhit.keys()].sort());
            for (const [k, c] of hit) expect(c.fg, `${what}, age ${age}: ${k}`).toBe(HURT_TINT);
            const letter = [...hit.values()].filter((c) => c.role === Role.creatureLetter);
            expect(letter.map((c) => c.glyph), `${what}: one uppercase letter`).toEqual([letterOf(sp, true)]);
          }
          // HURT_NONE, as fillHurtView gives from HURT_TICKS on: unhit again.
          render(w, [spec], hurtView({ 3: HURT_NONE }));
          expect(cellsOf(w, 3), `${what}: HURT_NONE`).toEqual(unhit);
        }
      }
    });
  }

  it('a letter-only creature’s letter turns red: one cell, uppercase, in the tint', () => {
    const w = world();
    const spec = { ...at(w, 20, distForRows(w, 1.2)), ent: 2, species: Species.projectile };
    render(w, [spec], hurtView({ 2: 4 }));
    expect([...cellsOf(w, 2).values()].map((c) => [c.glyph, c.fg, c.role])).toEqual([[letterOf(Species.projectile, true), HURT_TINT, Role.creatureLetter]]);
  });

  it('an unaware creature hit is drawn alerted in the same frame: uppercase, in the tint and its pain pose; in total darkness beyond D_CLOSE, where unaware it is hidden, it shows', () => {
    const w = world({ light: L_DARK - 1 });
    const jc = 22;
    const d = D_CLOSE + 2;
    const spec = { ...at(w, jc, d), ent: 4, alert: AlertState.unaware };
    render(w, [spec], null);
    expect(cellsOf(w, 4).size, 'unaware in the dark beyond D_CLOSE: hidden').toBe(0);
    render(w, [spec], hurtView({ 4: 0 }));
    const rows = (w.proj.Fs * H) / (4 * d);
    const slot = SLOT_ROWS.filter((h) => rows >= h).length - 1;
    expect(slot, 'a figure, not a letter').toBeGreaterThanOrEqual(0);
    const art = CREATURE_ART[Species.hitscan]![slot]!;
    const { top, left } = placement(w, spec, art, jc);
    expect(glyphsOf(w, 4)).toEqual(artCells(art, ArtPose.pain, top, left, letterOf(Species.hitscan, true)));
    for (const c of cellsOf(w, 4).values()) expect(c.fg).toBe(HURT_TINT);
  });
});

describe('a hit warning (R6)', () => {
  /** A warning gunner (attacking) drawn as its 5-row figure, and a plain alerted one below it. */
  const scene = (w: World): Spec[] => [
    { ...at(w, 18, distForRows(w, inside(2))), ent: 1, alert: AlertState.attacking, warn: true },
    { ...at(w, 32, distForRows(w, inside(2))), ent: 2 },
  ];
  const reversed = (w: World): string[] => {
    const out: string[] = [];
    for (let row = 0; row < w.rows; row++) for (let col = -1; col <= w.cols; col++) if ((w.buf.gpu[cellIndex(w.buf.meta.stride, col, row) * TEXEL_BYTES + FLAGS]! & Flag.reverse) !== 0) out.push(`${col},${row}`);
    return out;
  };

  it('keeps its reverse video, its uppercase letter and warnPriority; its ink is a hit warning’s (HURT_WARN) while hit, threat shade 0 otherwise; its body turns red around it, in its attack pose', () => {
    const w = world();
    const specs = scene(w);
    const art = CREATURE_ART[Species.hitscan]![2]!;
    const { top, left } = placement(w, specs[0]!, art, 18);
    for (const hit of [false, true]) {
      render(w, specs, hit ? hurtView({ 1: 2, 2: 2 }) : null);
      const cells = cellsOf(w, 1);
      const what = hit ? 'hit' : 'unhit';
      expect(new Map([...cells].map(([k, c]) => [k, c.glyph])), `${what}: the attack pose`).toEqual(artCells(art, ArtPose.attack, top, left, letterOf(Species.hitscan, true)));
      const letter = [...cells].filter(([, c]) => c.role === Role.creatureLetter);
      expect(letter.map(([k]) => k), what).toEqual([`18,${top + art.letterR}`]);
      const [, l] = letter[0]!;
      expect(l.flags & (Flag.reverse | Flag.actor), `${what}: reversed, an actor`).toBe(Flag.reverse | Flag.actor);
      expect(l.prio, `${what}: at warnPriority`).toBe(WARN_PRIO);
      expect(l.fg, `${what}: the warning's ink`).toBe(hit ? HURT_WARN : Family.threatA * SHADES);
      for (const [k, c] of cells) if (c.role === Role.creatureBody) expect(c.fg, `${what}: body ${k}`).toBe(hit ? HURT_TINT : Family.threatA * SHADES + 3);
      // Only the warning's letter cell inverts; the plain creature beside it, hit or not, keeps none.
      expect(reversed(w), what).toEqual([`18,${top + art.letterR}`]);
      for (const c of cellsOf(w, 2).values()) expect(c.flags & Flag.reverse).toBe(0);
    }
  });

  it('its ink bytes change on the hit, in colour and in mono: there its grey goes from 166 to 128', () => {
    const w = world();
    const specs = scene(w);
    const inkOf = (hit: boolean): number => {
      render(w, specs, hit ? hurtView({ 1: 0 }) : null);
      return [...cellsOf(w, 1).values()].find((c) => c.role === Role.creatureLetter)!.fg;
    };
    const [before, after] = [inkOf(false), inkOf(true)];
    const rgb = (t: Uint8Array, fg: number): number[] => [...t.subarray(3 * fg, 3 * fg + 3)];
    expect(rgb(MONO_RGB, before), 'mono, unhit').toEqual([166, 166, 166]);
    expect(rgb(MONO_RGB, after), 'mono, hit').toEqual([128, 128, 128]);
    expect(rgb(COLOR_RGB, after)).not.toEqual(rgb(COLOR_RGB, before));
  });

  it('a hit warning is still the brightest cell on screen by coverage-weighted luminance, in N, P, D, T and mono, on every threat preset', () => {
    const w = world();
    const specs = [...scene(w), { ...at(w, 26, distForRows(w, inside(3))), ent: 3 }, { ...at(w, 10, distForRows(w, inside(1))), ent: 4, species: Species.projectile }];
    render(w, specs, hurtView({ 1: 0, 3: 1, 4: 5 }));
    const all: { glyph: string; fg: number; flags: number }[] = [];
    for (let row = 0; row < w.rows; row++) {
      for (let col = 0; col < w.cols; col++) {
        const o = cellIndex(w.buf.meta.stride, col, row) * TEXEL_BYTES;
        all.push({ glyph: String.fromCharCode(0x20 + w.buf.gpu[o + GLYPH]!), fg: w.buf.gpu[o + FG]!, flags: w.buf.gpu[o + FLAGS]! });
      }
    }
    const warn = all.filter((c) => (c.flags & Flag.reverse) !== 0);
    expect(warn.map((c) => c.fg)).toEqual([HURT_WARN]);
    expect(all.some((c) => c.fg === HURT_TINT), 'tinted cells on screen').toBe(true);
    const lum = (row: Row, v: (typeof VIEWS)[number], c: (typeof all)[number]): number => {
      const cov = coverage(c.glyph);
      const ink = see(row[c.fg]!, v).Y;
      return (c.flags & Flag.reverse) !== 0 ? (1 - cov) * see(row[SIGNAL_WHITE]!, v).Y + cov * ink : cov * ink;
    };
    for (const [preset, row] of ROWS) {
      for (const v of VIEWS) {
        const lw = lum(row, v, warn[0]!);
        const others = Math.max(...all.filter((c) => c !== warn[0]).map((c) => lum(row, v, c)));
        expect(lw, `${preset} ${v}`).toBeGreaterThan(others);
      }
    }
  });
});

describe('the pain pose (R4a)', () => {
  it('a hit creature is in its pain pose over stand and its walk frames; attacking beats it (a hit never cancels a wind-up), at every slot of both species', () => {
    for (const sp of SPECIES) {
      for (let slot = 0; slot < SLOT_COUNT; slot++) {
        const art = CREATURE_ART[sp]![slot]!;
        for (const [alert, unhit, hit] of [
          [AlertState.unaware, ArtPose.stand, ArtPose.pain],
          [AlertState.alerted, -1, ArtPose.pain],
          [AlertState.attacking, ArtPose.attack, ArtPose.attack],
        ] as const) {
          const w = world();
          const spec = { ...at(w, 24, distForRows(w, inside(slot))), ent: 5, species: sp, alert };
          const { top, left } = placement(w, spec, art, 24);
          const what = `${NAME[sp]} ${art.h} rows, alert ${alert}`;
          render(w, [spec], null);
          const want = unhit >= 0 ? unhit : walkOf(spec.x, spec.y);
          expect(glyphsOf(w, 5), `${what}, unhit`).toEqual(artCells(art, want, top, left, letterOf(sp, alert !== AlertState.unaware)));
          render(w, [spec], hurtView({ 5: 1 }));
          expect(glyphsOf(w, 5), `${what}, hit`).toEqual(artCells(art, hit, top, left, letterOf(sp, true)));
        }
      }
    }
  });
});

describe('a dying row (R9: a kill, held where it fell)', () => {
  it('at every size of both species: drawn though not in the ActorView, uppercase, in its pain pose and the tint, with its entity and depth; every cell at body priority, its letter included, and its letter not among the frame’s letters', () => {
    for (const sp of SPECIES) {
      for (let slot = -1; slot < SLOT_COUNT; slot++) {
        const w = world({ light: 0 });
        const jc = 24;
        const spec = { ...at(w, jc, distForRows(w, inside(slot))), ent: 6, species: sp };
        const d = Math.hypot(spec.x - EYE.x, spec.y - EYE.y);
        const what = `${NAME[sp]} ${slot < 0 ? 'letter alone' : `${SLOT_ROWS[slot]} rows`}`;
        render(w, [], hurtView({}, [spec]));
        const cells = cellsOf(w, 6);
        if (slot >= 0) {
          const art = CREATURE_ART[sp]![slot]!;
          const { top, left } = placement(w, spec, art, jc);
          expect(glyphsOf(w, 6), what).toEqual(artCells(art, ArtPose.pain, top, left, letterOf(sp, true)));
        } else expect([...cells.values()].map((c) => c.glyph), what).toEqual([letterOf(sp, true)]);
        for (const [k, c] of cells) {
          expect([c.fg, c.prio, c.depth, c.flags & Flag.actor], `${what}: ${k}`).toEqual([HURT_TINT, BODY_PRIO, Math.round(d * 256), Flag.actor]);
        }
        expect([...cells.values()].filter((c) => c.role === Role.creatureLetter), `${what}: one letter cell`).toHaveLength(1);
        expect(w.ts.actors.nLetters, `${what}: no letter in the crowd spread`).toBe(0);
        // Its size is latched, as a live creature's: the snapshot carries it, and a size change waits for an epoch.
        const size = w.ts.actors.size;
        expect([...size.ent.subarray(0, size.n)], what).toEqual([6]);
        expect(size.on[0], what).toBe(slot + 1);
      }
    }
  });

  it('it keeps its latched size across the kill: drawn on the kill’s typeset at its last live size although the eye came closer, and at its new one from the next size epoch', () => {
    const w = world();
    const jc = 24;
    const spec = { ...at(w, jc, distForRows(w, inside(2))), ent: 7, alert: AlertState.alerted };
    const [five, eight] = [CREATURE_ART[Species.hitscan]![2]!, CREATURE_ART[Species.hitscan]![3]!];
    render(w, [spec], null, OFF);
    let p = placement(w, spec, five, jc);
    expect(glyphsOf(w, 7), 'alive: the 5-row figure').toEqual(artCells(five, walkOf(spec.x, spec.y), p.top, p.left, letterOf(Species.hitscan, true)));
    // The kill's typeset (off the epoch): a dying row now, and the eye has stepped along its bearing to 9 rows, past
    // the 8-row slot's band (8 × 1.08).
    const d0 = Math.hypot(spec.x - w.pose.x, spec.y - w.pose.y);
    const d1 = distForRows(w, 9);
    w.pose.x = spec.x - ((spec.x - EYE.x) * d1) / d0;
    w.pose.y = spec.y - ((spec.y - EYE.y) * d1) / d0;
    render(w, [], hurtView({}, [spec]), OFF + 1);
    p = placement(w, spec, five, jc);
    expect(glyphsOf(w, 7), 'dying, off the epoch: still the 5-row figure, in pain').toEqual(artCells(five, ArtPose.pain, p.top, p.left, letterOf(Species.hitscan, true)));
    render(w, [], hurtView({}, [spec]), SIZE_EPOCH_TICKS);
    p = placement(w, spec, eight, jc);
    expect(glyphsOf(w, 7), 'on the size epoch: the 8-row figure').toEqual(artCells(eight, ArtPose.pain, p.top, p.left, letterOf(Species.hitscan, true)));
  });
});

describe('a dying row is behind every live creature (R5, R5a)', () => {
  /** A penned crowd: n live letters in one far cell, entities 2..n + 1, and a dying letter-only creature (entity 1) nearer on the same cell. */
  function pen(w: World, n: number): { readonly crowd: Spec[]; readonly dying: Spec; readonly source: string } {
    const far = 20;
    const p = at(w, 20, far);
    const crowd = Array.from({ length: n }, (_, k) => ({ ...p, ent: k + 2 }));
    const q = at(w, 20, far - 0.6);
    const dying = { ...q, ent: 1 };
    render(w, [crowd[0]!], null);
    const source = [...letterCells(w).keys()][0]!;
    render(w, [], hurtView({}, [dying]));
    expect([...letterCells(w).keys()], 'the dying creature alone takes the crowd’s cell').toEqual([source]);
    return { crowd, dying, source };
  }

  it('a dying creature in front of a penned crowd of 9 in one cell: every live creature keeps exactly one letter cell, as it does without the dying one; a live letter wins the dying letter’s cell', () => {
    const w = world();
    const { crowd, dying, source } = pen(w, 9);
    render(w, crowd, null);
    const without = letterCells(w);
    expect([...without.values()].sort((a, b) => a - b), 'the source and its 8 neighbours').toEqual(crowd.map((c) => c.ent));
    render(w, crowd, hurtView({}, [dying]));
    const withDying = letterCells(w);
    expect(withDying, 'every live letter where it was without the dying one').toEqual(without);
    expect(withDying.get(source), 'a live letter holds the dying one’s cell').toBe(2);
    expect([...withDying.values()]).not.toContain(1);
    // Hit too, the live crowd keeps its letters (its letters' claims do not change priority).
    render(w, crowd, hurtView(Object.fromEntries(crowd.map((c) => [c.ent, 0])), [dying]));
    expect(letterCells(w)).toEqual(without);
  });

  it('a live body behind a dying figure loses only the cells the dying one claims; a live letter keeps its cell under the dying body; a dying figure behind a live one loses every cell they share', () => {
    const w = world();
    const art = CREATURE_ART[Species.hitscan]![3]!;
    const d = distForRows(w, inside(3));
    const live = { ...at(w, 24, d), ent: 2 };
    render(w, [live], null);
    const alone = cellsOf(w, 2);
    const liveLetter = [...alone].find(([, c]) => c.role === Role.creatureLetter)![0];
    // A dying figure a little nearer, moved over until one of its cells covers the live letter's cell.
    let found: { spec: Spec; cells: Map<string, Cell> } | null = null;
    for (let dc = 1; dc <= 8 && found === null; dc++) {
      for (const sign of [1, -1]) {
        const spec = { ...at(w, 24 + sign * dc, d * 0.97), ent: 1 };
        render(w, [], hurtView({}, [spec]));
        const cells = cellsOf(w, 1);
        if (found === null && cells.has(liveLetter) && cells.get(liveLetter)!.role === Role.creatureBody) found = { spec, cells };
      }
    }
    expect(found, 'a dying figure over the live letter').not.toBeNull();
    const { spec: near, cells: nearAlone } = found!;
    render(w, [live], hurtView({}, [near]));
    const liveNow = cellsOf(w, 2);
    const dyingNow = cellsOf(w, 1);
    // The live creature: its letter kept, its body lost exactly where the dying figure (nearer) has a cell.
    expect(liveNow.get(liveLetter)?.role, 'the live letter keeps its cell').toBe(Role.creatureLetter);
    const lost = [...alone.keys()].filter((k) => !liveNow.has(k));
    expect(lost.length, 'some live body cells are lost').toBeGreaterThan(0);
    expect(lost.sort()).toEqual([...alone.keys()].filter((k) => k !== liveLetter && nearAlone.has(k)).sort());
    for (const k of liveNow.keys()) expect(liveNow.get(k), k).toEqual(alone.get(k));
    // The dying figure: all its cells but the live letter's.
    expect([...dyingNow.keys()].sort()).toEqual([...nearAlone.keys()].filter((k) => k !== liveLetter).sort());
    // Behind the live one instead (on the same bearing, a little farther): it loses every cell they share, and the
    // live creature is as it is alone.
    const far = { ...near, x: EYE.x + (near.x - EYE.x) * (1.02 / 0.97), y: EYE.y + (near.y - EYE.y) * (1.02 / 0.97) };
    render(w, [], hurtView({}, [far]));
    const farAlone = cellsOf(w, 1);
    render(w, [live], hurtView({}, [far]));
    expect(cellsOf(w, 2), 'the live creature, in front, as it is alone').toEqual(alone);
    const farNow = cellsOf(w, 1);
    expect([...farNow.keys()].sort()).toEqual([...farAlone.keys()].filter((k) => !alone.has(k)).sort());
    expect(farNow.size, 'the dying one still shows where they do not overlap').toBeGreaterThan(0);
  });
});
