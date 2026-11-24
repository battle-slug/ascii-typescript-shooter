// The creature art's compiler and its sizes (requirements R4 and R4a; plan
// task 2.2).
//
// - The art (art/creatures/gunner.ts and spitter.ts): per species, six slots
//   (SLOT_ROWS: 2, 3, 5, 8, 12 and 16 rows), each one string of the five poses
//   (Pose: stand, walkA, walkB, attack, pain). Compiled once at module load
//   into CREATURE_ART[species][slot]: per pose, h rows × w columns, each cell a
//   glyph index (ASCII − 0x20; 0, a space, is not part of the creature), and
//   the species' letter as LETTER_MARK on its one cell (letterR, letterC),
//   which every pose shares: the letter is drawn in the creature's case
//   (lowercase unaware, uppercase alerted, R4).
// - Every pose of a slot has the same cells and the same letter cell, and
//   every other cell is one of the ink band (5-12 px of ink), so a pose, a
//   walk frame, the hit tint or a light step never moves a cell by the flash
//   step in place (R14; tests/art/creatures.test.ts).
// - slotFor: the slot of a creature projected so many whole sample rows tall,
//   the largest no taller; under SLOT_ROWS[0], none: the letter alone (R4).
// - The size latch's constants and the walk's stride live here, not in
//   tuning.ts, whose hash heads every session golden.
//
// Module-level `const` only: the art is compiled at load, never per frame.

import { GUNNER_ART } from '../art/creatures/gunner.ts';
import { SPITTER_ART } from '../art/creatures/spitter.ts';
import { SPECIES_LETTERS } from './classes.ts';

/** The five poses, in the art's order: stand (unaware), walkA and walkB (alerted, by stride), attack and pain. */
export const Pose = Object.freeze({ stand: 0, walkA: 1, walkB: 2, attack: 3, pain: 4 } as const);
export type PoseId = (typeof Pose)[keyof typeof Pose];
export const POSE_COUNT = 5;

/** The slots' heights in rows, ascending. A creature under SLOT_ROWS[0] rows is its letter alone (R4). */
export const SLOT_ROWS = Object.freeze([2, 3, 5, 8, 12, 16] as const);
export const SLOT_COUNT = SLOT_ROWS.length;
type SlotArt = { readonly [H in (typeof SLOT_ROWS)[number]]: string };

/** The letter's cell in a compiled glyph plane: no glyph of the font (0-94). */
export const LETTER_MARK = 0xff;

/** One species' figure at one slot, compiled: per pose, h rows × w columns; pose p's cell (r, c) at p·h·w + r·w + c. */
export interface CreatureArt {
  readonly h: number;
  readonly w: number;
  /** Glyph index (ASCII − 0x20) per cell, POSE_COUNT·h·w in all: 0 is not the creature's, LETTER_MARK its letter. */
  readonly glyph: Uint8Array;
  /** The letter's cell, the same in every pose. */
  readonly letterR: number;
  readonly letterC: number;
}

/**
 * Compiles one slot's string (five poses, each h rows of an odd width, pose-major) with `letter` as the species'
 * letter. Throws a RangeError when the string is not that shape, holds a glyph outside printable ASCII, or does not
 * hold the letter exactly once in every pose, on one cell. One check, whose message names the piece:
 * tests/art/creatures.test.ts names the defect, and the R21 size gate counts these bytes.
 */
export function compileCreatureArt(src: string, h: number, letter: string): CreatureArt {
  const cells = src.length / POSE_COUNT;
  const w = cells / h;
  const glyph = new Uint8Array(src.length);
  const code = letter.charCodeAt(0);
  let ok = Number.isInteger(w) && w % 2 === 1;
  let at = -1;
  let n = 0;
  for (let i = 0; i < src.length; i++) {
    const ch = src.charCodeAt(i);
    if (ch === code) {
      if (at < 0) at = i % cells;
      n++;
      glyph[i] = LETTER_MARK;
    } else {
      if (ch < 0x20 || ch > 0x7e) ok = false;
      glyph[i] = ch - 0x20;
    }
  }
  if (n !== POSE_COUNT) ok = false;
  for (let p = 0; p < POSE_COUNT; p++) if (glyph[p * cells + at] !== LETTER_MARK) ok = false;
  if (!ok) throw new RangeError(`bad creature art: ${letter} ${h}`);
  return Object.freeze({ h, w, glyph, letterR: Math.floor(at / w), letterC: at % w });
}

const compileAll = (art: SlotArt, letter: string): readonly CreatureArt[] => Object.freeze(SLOT_ROWS.map((h) => compileCreatureArt(art[h], h, letter)));

/** The compiled art by species id (render/contracts.ts Species: the gunner, hitscan, then the spitter) and slot index (SLOT_ROWS). */
export const CREATURE_ART: readonly (readonly CreatureArt[])[] = Object.freeze([compileAll(GUNNER_ART, SPECIES_LETTERS.hitscan), compileAll(SPITTER_ART, SPECIES_LETTERS.projectile)]);

/** The wider figure's width at each slot. */
export const SLOT_W: readonly number[] = Object.freeze(SLOT_ROWS.map((_, i) => Math.max(...CREATURE_ART.map((pieces) => pieces[i]?.w ?? 0))));

/**
 * The slot (index into SLOT_ROWS) of a creature projected `samples` whole sample rows tall, 4 to a cell row (the
 * caller floors the projection and caps it at the grid's rows): the largest slot no taller, or −1 under SLOT_ROWS[0],
 * where the creature is its letter alone. It takes an integer, so no double crosses the call.
 */
export function slotFor(samples: number): number {
  let s = -1;
  for (let i = 0; i < SLOT_COUNT; i++) if (samples >= 4 * (SLOT_ROWS[i] ?? 0)) s = i;
  return s;
}

/** The size latch's hysteresis: a creature's slot grows when its rows reach the next slot × (1 + SIZE_BAND), and shrinks when they fall under its own × (1 − SIZE_BAND). */
export const SIZE_BAND = 0.08;
/**
 * A size epoch is a tick t with t mod SIZE_EPOCH_TICKS < SIZE_EPOCH_WINDOW: at most 3 a second, and at 30 Hz one
 * typeset in each at either phase. A footprint change that is not motion (a slot change, a killed creature leaving)
 * waits for one.
 */
export const SIZE_EPOCH_TICKS = 20;
export const SIZE_EPOCH_WINDOW = 2;
/** The walk's stride, in cells: an alerted creature shows walkA when (floor(x / STRIDE) + floor(y / STRIDE)) is even, walkB when odd. */
export const STRIDE = 0.4;
