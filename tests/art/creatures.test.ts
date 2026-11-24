// The creature art (requirements R4 and R4a; plan task 2.2): src/core/art/creatures/*.ts
// hold each species' figure in six slots and five poses, as text, and
// typeset/creature-art.ts compiles them at load. These tests pin the art's rules
// on all 60 frames (2 species × 6 slots × 5 poses), the compile, the slot rule
// and its constants, and the art's cell bound: no change a creature cell makes
// in place (a pose, a walk frame, the hit tint, a light step, in any order)
// moves it by the flash checker's step, in any of the 8 palette rows (R14).
// Each rule is a function over plain frames or glyph sets, so it also runs on a
// planted bad one, its negative control, and names what is wrong.

import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { GUNNER_ART } from '../../src/core/art/creatures/gunner.ts';
import { SPITTER_ART } from '../../src/core/art/creatures/spitter.ts';
import { GLYPH_POOLS } from '../../src/core/cells/roles.ts';
import { Species } from '../../src/core/render/contracts.ts';
import { RESERVED_GLYPHS, SPECIES_LETTERS } from '../../src/core/typeset/classes.ts';
import {
  compileCreatureArt,
  CREATURE_ART,
  LETTER_MARK,
  Pose,
  POSE_COUNT,
  SIZE_BAND,
  SIZE_EPOCH_TICKS,
  SIZE_EPOCH_WINDOW,
  SLOT_COUNT,
  SLOT_ROWS,
  SLOT_W,
  slotFor,
  STRIDE,
  type CreatureArt,
} from '../../src/core/typeset/creature-art.ts';
import * as barrel from '../../src/core/typeset/index.ts';
import { CREATURE_HEIGHT, CREATURE_RADIUS, GUNNER_SPEED, TICK_HZ } from '../../src/core/tuning.ts';
import { coverage, drawnRows, drawnY, HURT_TINT_SHADE, inPlaceSet, INK_BAND, type DrawnRow, type SpeciesFamily } from '../palette/views.ts';

const POSES = ['stand', 'walkA', 'walkB', 'attack', 'pain'] as const;
type SlotArt = Readonly<Record<(typeof SLOT_ROWS)[number], string>>;

/** Each species: its art, its identity letter and its palette family (typeset/actor-pass.ts SPECIES_FAMILY). */
const KINDS: readonly { readonly name: 'gunner' | 'spitter'; readonly id: number; readonly art: SlotArt; readonly letter: string; readonly family: SpeciesFamily }[] = [
  { name: 'gunner', id: Species.hitscan, art: GUNNER_ART, letter: SPECIES_LETTERS.hitscan, family: 'threatA' },
  { name: 'spitter', id: Species.projectile, art: SPITTER_ART, letter: SPECIES_LETTERS.projectile, family: 'threatB' },
];
/** The widths by slot: the same at 2 to 12 rows, the gunner wider at 16. */
const WIDTHS = { gunner: [3, 5, 7, 11, 15, 21], spitter: [3, 5, 7, 11, 15, 19] } as const;
/** Each figure's first leg row (its hips), by slot: the walk frames move the legs alone. */
const LEG_ROW = { gunner: [1, 2, 3, 5, 8, 10], spitter: [1, 2, 3, 5, 7, 9] } as const;
/** A projected creature is 4·radius / height columns per row (a cell is half as wide as it is tall): about 1.371. */
const COLS_PER_ROW = (4 * CREATURE_RADIUS) / (CREATURE_HEIGHT / 16);
/** An in-place change of a creature cell: under the checker's step (0.1), with room for its rounding (R14, as tests/palette/palette.test.ts has it). */
const IN_PLACE_MAX = 0.095;
/** Every shared glyph with ink (cells/roles.ts GLYPH_POOLS, less the space): the set creature bodies drew before the ink band. */
const SHARED_INK = [...new Set(Object.values(GLYPH_POOLS).join(''))].filter((ch) => ch !== ' ').join('');

// ---------------------------------------------------------------------------
// Frames and the rules

type Frame = readonly string[];

/** A slot's string as its five frames: pose-major, each h rows of w characters, 5·h·w in all. */
function framesOf(src: string, h: number): Frame[] {
  const w = src.length / (POSE_COUNT * h);
  return Array.from({ length: POSE_COUNT }, (_, p) => Array.from({ length: h }, (_, r) => src.slice((p * h + r) * w, (p * h + r + 1) * w)));
}

/**
 * The art rules for one slot's five frames, each failure named:
 * - the shape: five poses of h rows × w columns, w odd and no wider than the creature projects at h rows;
 * - one footprint: every pose has stand's ink cells;
 * - one letter in each frame, the species' own in lowercase, on stand's letter cell, in the centre column;
 * - every other ink cell in the ink band: no other letter, no digit, no reserved glyph;
 * - each pose differs from stand, and a walk frame only from the leg rows down.
 */
function artFailures(name: string, letter: string, frames: readonly Frame[], legRow: number): string[] {
  const out: string[] = [];
  const stand = frames[0] ?? [];
  const h = stand.length;
  const w = stand[0]?.length ?? 0;
  if (frames.length !== POSE_COUNT) out.push(`${name}: ${frames.length} poses, not ${POSE_COUNT}`);
  if (w % 2 !== 1) out.push(`${name}: ${w} columns, an even width with no centre column`);
  if (w > Math.ceil(COLS_PER_ROW * h)) out.push(`${name}: ${w} columns, wider than a creature ${h} rows tall projects (${Math.ceil(COLS_PER_ROW * h)})`);
  frames.forEach((f, p) => {
    const pose = `${name} ${POSES[p]}`;
    if (f.length !== h || f.some((row) => row.length !== w)) out.push(`${pose}: not ${h} rows of ${w} columns`);
    let letters = 0;
    for (let r = 0; r < h; r++) {
      for (let c = 0; c < w; c++) {
        const ch = f[r]?.[c] ?? ' ';
        const base = stand[r]?.[c] ?? ' ';
        const at = `row ${r}, column ${c}`;
        if ((ch === ' ') !== (base === ' ')) out.push(`${pose}: the footprint differs from stand's at ${at}`);
        if (ch === ' ') continue;
        if (ch === letter) {
          letters++;
          if (base !== letter) out.push(`${pose}: the letter at ${at} is not on stand's letter cell`);
          continue;
        }
        if (/[A-Za-z]/.test(ch)) out.push(`${pose}: another letter, ${JSON.stringify(ch)}, at ${at}`);
        if (/[0-9]/.test(ch)) out.push(`${pose}: a digit, ${JSON.stringify(ch)}, at ${at}`);
        if (RESERVED_GLYPHS.includes(ch)) out.push(`${pose}: a reserved glyph, ${JSON.stringify(ch)}, at ${at}`);
        if (!INK_BAND.includes(ch)) out.push(`${pose}: ${JSON.stringify(ch)} at ${at} is outside the ink band`);
      }
    }
    if (letters !== 1) out.push(`${pose}: ${letters} letters, not one`);
    if (p !== Pose.stand && f.join('') === stand.join('')) out.push(`${pose}: the same frame as stand`);
    if (p === Pose.walkA || p === Pose.walkB) {
      for (let r = 0; r < legRow; r++) if (f[r] !== stand[r]) out.push(`${pose}: row ${r}, above the legs (row ${legRow} down), differs from stand`);
    }
  });
  const lr = stand.findIndex((row) => row.includes(letter));
  const lc = lr < 0 ? -1 : (stand[lr] ?? '').indexOf(letter);
  if (lr >= 0 && lc !== (w - 1) / 2) out.push(`${name}: the letter is in column ${lc}, not the centre column ${(w - 1) / 2}`);
  return out;
}

/** The slots where two species' figures are the same body (their letters set aside), pose by pose. */
function sameBodies(a: SlotArt, b: SlotArt, la: string, lb: string): string[] {
  const out: string[] = [];
  for (const h of SLOT_ROWS) {
    const fa = framesOf(a[h].replaceAll(la, '@'), h);
    const fb = framesOf(b[h].replaceAll(lb, '@'), h);
    fa.forEach((f, p) => {
      if (f.join('\n') === fb[p]?.join('\n')) out.push(`slot ${h} ${POSES[p]}: the two species draw the same body`);
    });
  }
  return out;
}

/** One slot's frames with the cell (r, c) of one pose replaced by `ch`. */
function plant(kind: (typeof KINDS)[number], slot: number, pose: number, r: number, c: number, ch: string): Frame[] {
  const h = SLOT_ROWS[slot]!;
  return framesOf(kind.art[SLOT_ROWS[slot]!], h).map((f, p) => (p === pose ? f.map((row, k) => (k === r ? row.slice(0, c) + ch + row.slice(c + 1) : row)) : f));
}
const failuresOf = (kind: (typeof KINDS)[number], slot: number, frames: readonly Frame[]): string[] => artFailures(`${kind.name} ${SLOT_ROWS[slot]}`, kind.letter, frames, LEG_ROW[kind.name][slot]!);

const PIECES = KINDS.flatMap((kind) => SLOT_ROWS.map((h, slot) => [`${kind.name} ${h}`, kind, slot] as const));
const [GUNNER, SPITTER] = KINDS as readonly [(typeof KINDS)[number], (typeof KINDS)[number]];

describe('the creature art', () => {
  it('has the six slots, 2, 3, 5, 8, 12 and 16 rows, for both species, each frozen', () => {
    for (const kind of KINDS) {
      expect(Object.keys(kind.art), kind.name).toEqual(['2', '3', '5', '8', '12', '16']);
      expect(Object.isFrozen(kind.art), kind.name).toBe(true);
    }
  });

  it.each(PIECES)('%s: five poses of h rows, its width, the letter in its top row on the centre column', (_name, kind, slot) => {
    const h = SLOT_ROWS[slot]!;
    const w = WIDTHS[kind.name][slot]!;
    expect(kind.art[h]).toHaveLength(POSE_COUNT * h * w);
    for (const f of framesOf(kind.art[h], h)) expect(f[0]!.indexOf(kind.letter), f[0]).toBe((w - 1) / 2);
  });

  it.each(PIECES)('%s: every rule holds on all five frames', (_name, kind, slot) => {
    expect(failuresOf(kind, slot, framesOf(kind.art[SLOT_ROWS[slot]!], SLOT_ROWS[slot]!))).toEqual([]);
  });

  it('the rules ran on all 60 frames: 2 species × 6 slots × 5 poses', () => {
    expect(PIECES.reduce((n, [, kind, slot]) => n + framesOf(kind.art[SLOT_ROWS[slot]!], SLOT_ROWS[slot]!).length, 0)).toBe(60);
  });

  it('the widths: 3, 5, 7, 11 and 15 columns for both at 2 to 12 rows; at 16 the gunner 21 and the spitter 19; never wider than a creature projects (about 1.371 columns a row)', () => {
    expect(COLS_PER_ROW).toBeCloseTo(1.371, 3);
    for (const kind of KINDS) expect(SLOT_ROWS.map((h) => kind.art[h].length / (POSE_COUNT * h))).toEqual([...WIDTHS[kind.name]]);
  });

  it('the leg rows lie in the lower half of every figure', () => {
    for (const kind of KINDS) SLOT_ROWS.forEach((h, slot) => expect(LEG_ROW[kind.name][slot]!, `${kind.name} ${h}`).toBeGreaterThanOrEqual(Math.floor(h / 2)));
  });

  it('the two species differ at every slot and pose, their letters set aside', () => {
    expect(sameBodies(GUNNER_ART, SPITTER_ART, 'm', 'p')).toEqual([]);
  });

  it.each(['gunner', 'spitter'])('art/creatures/%s.ts opens with its originality note, imports nothing and names no other game', (name) => {
    const text = readFileSync(new URL(`../../src/core/art/creatures/${name}.ts`, import.meta.url), 'utf8');
    const head = text.slice(0, text.indexOf('\n\n')).replace(/\n\/\/ ?/g, ' ');
    expect(head).toContain("an original design traced from no game's sprites");
    expect(text).not.toMatch(/^\s*import\b/m);
    expect(text.toLowerCase()).not.toContain('doom');
  });
});

describe('the art rules name each planted defect (negative controls)', () => {
  it('a planted `#`: outside the ink band', () => {
    expect(failuresOf(GUNNER, 3, plant(GUNNER, 3, Pose.attack, 3, 4, '#'))).toEqual(['gunner 8 attack: "#" at row 3, column 4 is outside the ink band']);
  });

  it("a planted `'`: outside the ink band", () => {
    expect(failuresOf(SPITTER, 2, plant(SPITTER, 2, Pose.pain, 2, 3, "'"))).toEqual(['spitter 5 pain: "\'" at row 2, column 3 is outside the ink band']);
  });

  it('a letter moved in one pose: off stand\'s letter cell', () => {
    // ` (m) ` becomes ` m() `: the same cells, the letter one column left.
    const frames = framesOf(GUNNER_ART[3], 3).map((f, p) => (p === Pose.walkB ? [' m() ', ...f.slice(1)] : f));
    expect(failuresOf(GUNNER, 1, frames)).toEqual(["gunner 3 walkB: the letter at row 0, column 1 is not on stand's letter cell", 'gunner 3 walkB: row 0, above the legs (row 2 down), differs from stand']);
  });

  it('a footprint cell blank in one pose: the footprint differs', () => {
    expect(failuresOf(SPITTER, 4, plant(SPITTER, 4, Pose.attack, 5, 1, ' '))).toEqual(["spitter 12 attack: the footprint differs from stand's at row 5, column 1"]);
  });

  it('a second letter: two letters in the frame, one off the letter cell', () => {
    expect(failuresOf(GUNNER, 5, plant(GUNNER, 5, Pose.pain, 6, 10, 'm'))).toEqual(["gunner 16 pain: the letter at row 6, column 10 is not on stand's letter cell", 'gunner 16 pain: 2 letters, not one']);
  });

  it('another letter, a digit and a reserved glyph are each named', () => {
    expect(failuresOf(GUNNER, 2, plant(GUNNER, 2, Pose.stand, 2, 2, 'M'))).toContain('gunner 5 stand: another letter, "M", at row 2, column 2');
    expect(failuresOf(GUNNER, 2, plant(GUNNER, 2, Pose.stand, 2, 2, '0'))).toContain('gunner 5 stand: a digit, "0", at row 2, column 2');
    expect(failuresOf(SPITTER, 3, plant(SPITTER, 3, Pose.walkA, 2, 4, '*'))).toContain('spitter 8 walkA: a reserved glyph, "*", at row 2, column 4');
  });

  it('a walk frame that moves more than the legs, and a pose drawn as stand, are named', () => {
    expect(failuresOf(GUNNER, 4, plant(GUNNER, 4, Pose.walkA, 3, 1, '\\'))).toEqual(['gunner 12 walkA: row 3, above the legs (row 8 down), differs from stand']);
    const asStand = framesOf(SPITTER_ART[3], 3).map((f, p, all) => (p === Pose.attack ? all[Pose.stand]! : f));
    expect(failuresOf(SPITTER, 1, asStand)).toEqual(['spitter 3 attack: the same frame as stand']);
  });

  it('an even width and a figure wider than it projects are named', () => {
    const even = framesOf(GUNNER_ART[2], 2).map((f) => f.map((row) => `${row} `));
    expect(failuresOf(GUNNER, 0, even)).toContain('gunner 2: 4 columns, an even width with no centre column');
    const wide = framesOf(GUNNER_ART[2], 2).map((f) => f.map((row) => `  ${row}  `));
    expect(failuresOf(GUNNER, 0, wide)).toContain('gunner 2: 7 columns, wider than a creature 2 rows tall projects (3)');
  });

  it('the same body for both species is named at every slot and pose', () => {
    expect(sameBodies(GUNNER_ART, GUNNER_ART, 'm', 'm')).toHaveLength(SLOT_COUNT * POSE_COUNT);
  });
});

// ---------------------------------------------------------------------------
// The compile

/** A compiled piece back to its source string: LETTER_MARK to the species' letter, glyph 0 to a space. */
const sourceOf = (piece: CreatureArt, letter: string): string => Array.from(piece.glyph, (g) => (g === LETTER_MARK ? letter : String.fromCharCode(0x20 + g))).join('');

describe('the compiled art (typeset/creature-art.ts)', () => {
  it('CREATURE_ART[species][slot]: the gunner (hitscan) and the spitter (projectile), six slots each, frozen', () => {
    expect(CREATURE_ART).toHaveLength(2);
    expect(Object.isFrozen(CREATURE_ART)).toBe(true);
    for (const kind of KINDS) {
      const pieces = CREATURE_ART[kind.id]!;
      expect(pieces, kind.name).toHaveLength(SLOT_COUNT);
      expect(Object.isFrozen(pieces), kind.name).toBe(true);
      for (const piece of pieces) expect(Object.isFrozen(piece), kind.name).toBe(true);
    }
  });

  it.each(PIECES)('%s: the round trip gives back every glyph, the letter as LETTER_MARK on (letterR, letterC) in every pose', (_name, kind, slot) => {
    const piece = CREATURE_ART[kind.id]![slot]!;
    const h = SLOT_ROWS[slot]!;
    expect([piece.h, piece.w]).toEqual([h, WIDTHS[kind.name][slot]]);
    expect(piece.glyph).toHaveLength(POSE_COUNT * h * piece.w);
    expect(sourceOf(piece, kind.letter)).toBe(kind.art[h]);
    expect([piece.letterR, piece.letterC]).toEqual([0, (piece.w - 1) / 2]);
    const marks = [...piece.glyph.keys()].filter((i) => piece.glyph[i] === LETTER_MARK);
    expect(marks).toEqual(POSES.map((_, p) => p * h * piece.w + piece.letterR * piece.w + piece.letterC));
  });

  it('the compile refuses a string of the wrong shape, a glyph outside printable ASCII, and a letter missing from a pose or off its cell', () => {
    const src = GUNNER_ART[2];
    const bad = (s: string, letter = 'm'): (() => CreatureArt) => () => compileCreatureArt(s, 2, letter);
    // 31 characters: no whole number of columns.
    expect(bad(`${src} `)).toThrow(new RangeError('bad creature art: m 2'));
    // Five poses of 2 rows, 4 columns wide, the letter on one cell: an even width, with no centre column.
    expect(bad('/m\\ / \\ '.repeat(POSE_COUNT))).toThrow(new RangeError('bad creature art: m 2'));
    // A broken bar (U+00A6) for `|`.
    expect(bad(src.replace('|', '¦'))).toThrow(new RangeError('bad creature art: m 2'));
    // attack without its letter; walkA's letter a column left; a second letter in stand; the other species' letter.
    expect(bad(src.replace('-m-', '---'))).toThrow(new RangeError('bad creature art: m 2'));
    expect(bad(`${src.slice(0, 6)}m/${src.slice(8)}`)).toThrow(new RangeError('bad creature art: m 2'));
    expect(bad(`${src.slice(0, 4)}m${src.slice(5)}`)).toThrow(new RangeError('bad creature art: m 2'));
    expect(bad(src, 'p')).toThrow(new RangeError('bad creature art: p 2'));
    expect(compileCreatureArt(src, 2, 'm')).toEqual(CREATURE_ART[Species.hitscan]![0]);
  });

  it('LETTER_MARK is no glyph of the font (glyph indices are 0-94); a blank cell is glyph 0', () => {
    expect(LETTER_MARK).toBeGreaterThan(94);
    // The gunner's 2-row stand, `/m\` over `/ \`: row 1, column 1 is a space.
    expect(CREATURE_ART[Species.hitscan]![0]!.glyph[1 * 3 + 1]).toBe(' '.charCodeAt(0) - 0x20);
  });

  it('Pose numbers the five poses in the art\'s order, and POSE_COUNT is five', () => {
    expect(POSES.map((p) => Pose[p])).toEqual([0, 1, 2, 3, 4]);
    expect(POSE_COUNT).toBe(POSES.length);
  });

  it('the R21 size gate counts the art: the typeset barrel re-exports CREATURE_ART and SLOT_ROWS, as it does WEAPON_PIECES', () => {
    expect(barrel.CREATURE_ART).toBe(CREATURE_ART);
    expect(barrel.SLOT_ROWS).toBe(SLOT_ROWS);
  });
});

// ---------------------------------------------------------------------------
// The slot rule and its constants

/** Whole sample rows (4 to a cell row) of a creature projected `rows` tall, as the caller hands slotFor them. */
const samples = (rows: number): number => Math.floor(rows * 4);

describe('the slots', () => {
  it('SLOT_ROWS ascends from 2: under 2 rows a creature is its letter alone (R4)', () => {
    expect([...SLOT_ROWS]).toEqual([2, 3, 5, 8, 12, 16]);
    expect(SLOT_ROWS[0]).toBe(2);
    for (let i = 1; i < SLOT_ROWS.length; i++) expect(SLOT_ROWS[i]!).toBeGreaterThan(SLOT_ROWS[i - 1]!);
    expect(SLOT_COUNT).toBe(SLOT_ROWS.length);
    expect(Object.isFrozen(SLOT_ROWS)).toBe(true);
  });

  it('SLOT_W is the wider figure at each slot', () => {
    expect([...SLOT_W]).toEqual([3, 5, 7, 11, 15, 21]);
    expect([...SLOT_W]).toEqual(SLOT_ROWS.map((_, i) => Math.max(...KINDS.map((k) => CREATURE_ART[k.id]![i]!.w))));
  });

  it.each([
    [1.9, -1],
    [2, 0],
    [2.9, 0],
    [3, 1],
    [4.9, 1],
    [5, 2],
    [7.9, 2],
    [8, 3],
    [11.9, 3],
    [12, 4],
    [15.9, 4],
    [16, 5],
    [40, 5],
  ] as const)('slotFor at %f rows: slot %i (−1, the letter alone)', (rows, slot) => {
    expect(slotFor(samples(rows))).toBe(slot);
  });

  it('slotFor is the largest slot no taller than the height, in whole samples; −1 under SLOT_ROWS[0]', () => {
    for (let s = -8; s <= 4 * 40; s++) {
      let want = -1;
      SLOT_ROWS.forEach((h, i) => {
        if (4 * h <= s) want = i;
      });
      expect(slotFor(s), `${s} samples`).toBe(want);
    }
  });

  it('a size epoch is a tick t with t mod SIZE_EPOCH_TICKS (20) < SIZE_EPOCH_WINDOW (2): at most 3 a second, and at 30 Hz one typeset in each at either phase', () => {
    expect([SIZE_EPOCH_TICKS, SIZE_EPOCH_WINDOW]).toEqual([20, 2]);
    expect(TICK_HZ / SIZE_EPOCH_TICKS).toBe(3);
    for (const phase of [0, 1]) {
      for (let k = 0; k < 10; k++) {
        let n = 0;
        for (let t = k * SIZE_EPOCH_TICKS; t < (k + 1) * SIZE_EPOCH_TICKS; t++) if (t % 2 === phase && t % SIZE_EPOCH_TICKS < SIZE_EPOCH_WINDOW) n++;
        expect(n, `phase ${phase}, epoch ${k}`).toBe(1);
      }
    }
  });

  it('SIZE_BAND is 0.08 (the latch\'s hysteresis), and STRIDE 0.4 cells: a gunner walking at its speed crosses 6 stride lines a second', () => {
    expect(SIZE_BAND).toBe(0.08);
    expect(STRIDE).toBe(0.4);
    expect((GUNNER_SPEED * TICK_HZ) / STRIDE).toBeCloseTo(6, 9);
  });
});

// ---------------------------------------------------------------------------
// The art's cell bound, in the 8 rows a frame can be drawn with

const DRAWN = drawnRows();

/** The glyphs a species' compiled art draws on its body cells: every slot and pose, the letter's cell excepted. */
function bodyGlyphs(id: number): string[] {
  const set = new Set<string>();
  for (const piece of CREATURE_ART[id] ?? []) for (const g of piece.glyph) if (g !== 0 && g !== LETTER_MARK) set.add(String.fromCharCode(0x20 + g));
  return [...set].sort();
}

const extremes = (xs: readonly number[]): readonly [number, number] => [Math.min(...xs), Math.max(...xs)];

/**
 * A creature cell's in-place span in one drawn row, each over-the-bound one named: a body cell can show any of `glyphs`
 * (the pose or the walk frame changes) in any of the colours `ys` (the light's shades and the tint, in any order), so it
 * spans the densest glyph at the brightest Y minus the sparsest at the dimmest; the letter cell keeps its glyph, so it
 * spans its coverage times the colours' span.
 */
function cellBound(row: DrawnRow, family: SpeciesFamily, glyphs: readonly string[], letter: string, ys: readonly number[], max: number): string[] {
  const [cLo, cHi] = extremes(glyphs.map(coverage));
  const [yLo, yHi] = extremes(ys);
  const out: string[] = [];
  const body = cHi * yHi - cLo * yLo;
  if (body > max) out.push(`${row.name}: ${family}'s body cells span ${body.toFixed(4)} > ${max}`);
  const l = coverage(letter) * (yHi - yLo);
  if (l > max) out.push(`${row.name}: ${family}'s letter ${letter} spans ${l.toFixed(4)} > ${max}`);
  return out;
}

/** An alerted creature's in-place colours: its species' shades 2 and 3 (the light picks one), and the tint. */
const alertedYs = (row: DrawnRow, f: SpeciesFamily): number[] => inPlaceSet(row, f, [HURT_TINT_SHADE]);
/** An unaware creature's: shades 0 and 1 (a hit that does not kill alerts it, so it is never tinted). */
const unawareYs = (row: DrawnRow, f: SpeciesFamily): number[] => [drawnY(row, f, 0), drawnY(row, f, 1)];

describe("the art's cell bound (R14)", () => {
  it('the bodies draw the ink band only: the spitter all ten glyphs, the gunner all but `+`', () => {
    expect(bodyGlyphs(Species.projectile)).toEqual([...INK_BAND].sort());
    expect(bodyGlyphs(Species.hitscan)).toEqual([...INK_BAND].filter((ch) => ch !== '+').sort());
  });

  for (const row of DRAWN) {
    it(`${row.name}: an alerted body cell and letter span at most 0.095 over {species shade 2, species shade 3, the tint}, each species`, () => {
      for (const kind of KINDS) expect(cellBound(row, kind.family, bodyGlyphs(kind.id), kind.letter.toUpperCase(), alertedYs(row, kind.family), IN_PLACE_MAX)).toEqual([]);
    });

    it(`${row.name}: an unaware body cell and letter span at most 0.095 over species shades 0 and 1`, () => {
      for (const kind of KINDS) expect(cellBound(row, kind.family, bodyGlyphs(kind.id), kind.letter, unawareYs(row, kind.family), IN_PLACE_MAX)).toEqual([]);
    });
  }

  it('the negative control: bodies drawn from every shared ink glyph fail in every row, by up to 0.19', () => {
    const fails = DRAWN.flatMap((row) => KINDS.flatMap((kind) => cellBound(row, kind.family, [...SHARED_INK], kind.letter.toUpperCase(), alertedYs(row, kind.family), IN_PLACE_MAX)));
    expect(fails).toHaveLength(DRAWN.length * KINDS.length);
    for (const f of fails) expect(f).toMatch(/body cells span 0\.\d{4} > 0\.095$/);
    expect(Math.max(...fails.map((f) => Number(/span (0\.\d{4})/.exec(f)![1])))).toBeCloseTo(0.19, 2);
  });

  it('the negative control: `#` added to the art\'s glyphs fails in every row, for both species', () => {
    const fails = DRAWN.flatMap((row) => KINDS.flatMap((kind) => cellBound(row, kind.family, [...bodyGlyphs(kind.id), '#'], kind.letter.toUpperCase(), alertedYs(row, kind.family), IN_PLACE_MAX)));
    expect(fails).toHaveLength(DRAWN.length * KINDS.length);
    for (const f of fails) expect(f).toMatch(/body cells span 0\.\d{4} > 0\.095$/);
  });
});
