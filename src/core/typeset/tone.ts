// The tone path (plan: "Typesetter passes", pass 2 Tone): a (glyph, shade)
// ladder per palette family, sorted by CIE L*, from the tone ramp
// (tone-ramp.gen.ts) and the palette shades (palette.gen.ts COLOR_Y16).
//
// - A step's luminance on the black ground is its glyph's ink coverage times
//   its shade's Y, so its L* follows.
// - The ladder is the blank, then a monotone path through the ramp × shade
//   grid from (the first inked glyph, shade 0) to (the densest glyph, shade 3):
//   each step adds ink or brightens the shade, never undoes either, so it is
//   sorted by L* by construction, and a brighter light never thins a glyph.
//   Shades change only at the ends of the ramp: darker steps are the sparsest
//   glyph in the lower shades, brighter steps the densest glyph in the upper
//   ones, and every glyph between keeps one shade, so the ramp's glyphs carry
//   the middle of the range (and survive copy as text). Of the SHADES such
//   paths it takes the one with the most even L* steps (the smallest largest
//   step, then the smallest sum of squares).
// - toneStep(family, light) picks the step whose L* is nearest light/255 of the
//   ladder's L* range (light already carries fog and dynamic light).
// Everything is built once at load, with plain arithmetic (no Math.cbrt in
// src/core: a Newton cube root, exact IEEE operations, the same in every engine).
// The frame path reads TONE_GLYPH and TONE_FG: one lookup each per cell.

import { COLOR_Y16, FAMILY_COUNT, SHADES } from './palette.gen.ts';
import { TONE_GLYPHS, TONE_INK, TONE_STEPS } from './tone-ramp.gen.ts';

/** The blank, then one step per inked glyph and per shade past the first. */
export const LADDER_STEPS = TONE_STEPS + SHADES - 1;
/** Light levels: a sample's light is 0–255. */
const LEVELS = 256;
const CELL_PX = 72;
const Y16_ONE = 65535;

/** Cube root by Newton's method (x ≥ 0). */
function cbrt(x: number): number {
  if (x <= 0) return 0;
  let y = x > 1 ? x : 1;
  for (let i = 0; i < 80; i++) y = (2 * y + x / (y * y)) / 3;
  return y;
}

/** CIE L* (0–100) of a relative luminance. */
export const lstarOf = (y: number): number => (y > 216 / 24389 ? 116 * cbrt(y) - 16 : (24389 / 27) * y);

/** L* of ramp step g (glyph index into TONE_GLYPHS) in palette entry fg, on black. */
const stepL = (g: number, fg: number): number => lstarOf(((TONE_INK[g] ?? 0) / CELL_PX) * ((COLOR_Y16[fg] ?? 0) / Y16_ONE));

interface Ladders {
  readonly glyph: Uint8Array;
  readonly shade: Uint8Array;
  readonly L: Float64Array;
  readonly step: Uint8Array;
  readonly toneGlyph: Uint8Array;
  readonly toneFg: Uint8Array;
}

/**
 * The ladder of family f with `low` shade steps on the sparsest glyph: the
 * blank, (1, 0) … (1, low), then glyphs 2 … TONE_STEPS − 1 at shade low, then
 * the densest glyph at shades low + 1 … SHADES − 1.
 */
function fillPath(pathG: Uint8Array, pathS: Uint8Array, pathL: Float64Array, f: number, low: number): void {
  let i = 0;
  const put = (g: number, s: number): void => {
    pathG[i] = g;
    pathS[i] = s;
    pathL[i] = g === 0 ? 0 : stepL(g, f * SHADES + s);
    i++;
  };
  put(0, 0);
  for (let s = 0; s <= low; s++) put(1, s);
  for (let g = 2; g < TONE_STEPS; g++) put(g, low);
  for (let s = low + 1; s < SHADES; s++) put(TONE_STEPS - 1, s);
}

function buildLadders(): Ladders {
  const n = FAMILY_COUNT * LADDER_STEPS;
  const out: Ladders = {
    glyph: new Uint8Array(n),
    shade: new Uint8Array(n),
    L: new Float64Array(n),
    step: new Uint8Array(FAMILY_COUNT * LEVELS),
    toneGlyph: new Uint8Array(FAMILY_COUNT * LEVELS),
    toneFg: new Uint8Array(FAMILY_COUNT * LEVELS),
  };
  const pathG = new Uint8Array(LADDER_STEPS);
  const pathS = new Uint8Array(LADDER_STEPS);
  const pathL = new Float64Array(LADDER_STEPS);
  for (let f = 0; f < FAMILY_COUNT; f++) {
    let bestMax = Infinity;
    let bestSq = Infinity;
    let bestLow = 0;
    // `low` shade moves at the sparse end, the rest at the dense end.
    for (let low = 0; low < SHADES; low++) {
      fillPath(pathG, pathS, pathL, f, low);
      let max = 0;
      let sq = 0;
      for (let i = 1; i < LADDER_STEPS; i++) {
        const d = (pathL[i] ?? 0) - (pathL[i - 1] ?? 0);
        if (d > max) max = d;
        sq += d * d;
      }
      if (max < bestMax || (max === bestMax && sq < bestSq)) {
        bestMax = max;
        bestSq = sq;
        bestLow = low;
      }
    }
    fillPath(pathG, pathS, pathL, f, bestLow);
    for (let i = 0; i < LADDER_STEPS; i++) {
      out.glyph[f * LADDER_STEPS + i] = TONE_GLYPHS[pathG[i] ?? 0] ?? 0;
      out.shade[f * LADDER_STEPS + i] = pathS[i] ?? 0;
      out.L[f * LADDER_STEPS + i] = pathL[i] ?? 0;
    }
    const top = pathL[LADDER_STEPS - 1] ?? 0;
    let k = 0;
    for (let light = 0; light < LEVELS; light++) {
      const want = (light / (LEVELS - 1)) * top;
      while (k + 1 < LADDER_STEPS && Math.abs((pathL[k + 1] ?? 0) - want) < Math.abs((pathL[k] ?? 0) - want)) k++;
      out.step[f * LEVELS + light] = k;
      out.toneGlyph[f * LEVELS + light] = out.glyph[f * LADDER_STEPS + k] ?? 0;
      out.toneFg[f * LEVELS + light] = f * SHADES + (out.shade[f * LADDER_STEPS + k] ?? 0);
    }
  }
  return out;
}

const LADDERS = buildLadders();

/** Per family, LADDER_STEPS entries each: the step's glyph index, shade and L*. */
export const LADDER_GLYPH: Uint8Array = LADDERS.glyph;
export const LADDER_SHADE: Uint8Array = LADDERS.shade;
export const LADDER_LSTAR: Float64Array = LADDERS.L;
/** Per family, 256 light levels each: the chosen step, and its glyph and fg. */
export const TONE_LUT: Uint8Array = LADDERS.step;
export const TONE_GLYPH: Uint8Array = LADDERS.toneGlyph;
export const TONE_FG: Uint8Array = LADDERS.toneFg;

/** The ladder step for a light level 0–255 in a family. */
export const toneStep = (family: number, light: number): number => TONE_LUT[family * LEVELS + light] ?? 0;
/** The L* of a family's ladder step. */
export const ladderL = (family: number, step: number): number => LADDER_LSTAR[family * LADDER_STEPS + step] ?? 0;
