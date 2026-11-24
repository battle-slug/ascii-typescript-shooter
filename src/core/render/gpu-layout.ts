// Constants shared by the fragment shader (gl/shader.ts, as #defines) and its
// TS mirror (render/frag-mirror.ts). One source, so the two cannot drift.

import { FG_COUNT, FLAGS, FG, GLYPH, OVERLAY_OVER_ACTOR, ROLE, TEXEL_BYTES } from '../cells/buffer.ts';
import { Flag, Role } from '../cells/roles.ts';
import { FONT_CELL_H, FONT_CELL_W, FONT_GLYPHS, FONT_ROWS } from '../font/glyphs.gen.ts';
import { checkFontRows } from '../font/registry.ts';
import { BORDER_FG as PALETTE_BORDER_FG, SIGNAL_WHITE as PALETTE_SIGNAL_WHITE } from '../typeset/palette.gen.ts';
import { BORDER_FONT_PX } from './pixel-map.ts';

/** Font cell in font pixels; a cell is CELL_W·s × CELL_H·s device pixels. */
export const CELL_W = FONT_CELL_W;
export const CELL_H = FONT_CELL_H;
/** Spare columns on each side of the scene layer (stride = cols + 2·SPARE). */
export const SPARE = 1;
/** Palette texture: PAL_W entries (fg indices) × PAL_ROWS rows, RGBA8. */
export const PAL_W = FG_COUNT;
export const PAL_ROWS = 4;
/** Palette rows. */
export const PaletteRow = Object.freeze({
  color: 0,
  mono: 1,
  threat: 2,
  cvd: 3,
} as const);
export type PaletteRowId = (typeof PaletteRow)[keyof typeof PaletteRow];
/**
 * The palette entry a reverse-video cell (a warning) fills with: the marker
 * family's white. The glyph's ink is drawn in the cell's fg on top of it.
 */
export const SIGNAL_WHITE = PALETTE_SIGNAL_WHITE;
/**
 * The palette entry the frame border paints (hurt's border shade, palette.spec.ts HURT_BORDER_SHADE): while it shows,
 * every pixel of its region (pixel-map.ts inBorder) that would be black, in the frame's palette row. Never a glyph.
 */
export const BORDER_FG = PALETTE_BORDER_FG;
/** Glyph atlas: R8, FONT_GLYPHS cells side by side, ATLAS_W × ATLAS_H; 255 = ink. */
export const ATLAS_W = FONT_GLYPHS * FONT_CELL_W;
export const ATLAS_H = FONT_CELL_H;

/**
 * The composite's exceptions (cells/buffer.ts OVERLAY_OVER_ACTOR) as a GLSL
 * macro over an overlay role and a scene role (both uint): true where the
 * overlay texel beats a scene actor. Generated from the table overlayWins is
 * built from, so the shader and its mirror cannot drift.
 */
function overActorMacro(): string {
  const terms = OVERLAY_OVER_ACTOR.map(([o, s]) => `((o) == ${o}u && (s) == ${s}u)`);
  return `#define OVER_ACTOR(o, s) (${terms.length > 0 ? terms.join(' || ') : 'false'})`;
}

/** The `#define` prelude for the fragment shader, built once at program creation. */
export function glslDefines(): string {
  const defs: readonly (readonly [string, number])[] = [
    ['CELL_W', CELL_W],
    ['CELL_H', CELL_H],
    ['SPARE', SPARE],
    ['PAL_W', PAL_W],
    ['PAL_ROWS', PAL_ROWS],
    ['SIGNAL_WHITE', SIGNAL_WHITE],
    ['BORDER_FG', BORDER_FG],
    ['BORDER_FONT_PX', BORDER_FONT_PX],
    ['FONT_GLYPHS', FONT_GLYPHS],
    ['TEXEL_BYTES', TEXEL_BYTES],
    ['T_GLYPH', GLYPH],
    ['T_FG', FG],
    ['T_ROLE', ROLE],
    ['T_FLAGS', FLAGS],
    ['ROLE_EMPTY', Role.empty],
    ['FLAG_REVERSE', Flag.reverse],
    ['FLAG_ACTOR', Flag.actor],
    ['FLAG_OVERLAY', Flag.overlay],
    ['FLAG_DEBUG', Flag.debug],
  ];
  return [...defs.map(([k, v]) => `#define ${k} ${v}`), overActorMacro()].join('\n');
}

/** Atlas byte of an ink pixel (R8 UNORM: samples as 1.0). */
export const ATLAS_INK = 255;

/**
 * The R8 glyph atlas, ATLAS_W × ATLAS_H bytes, row-major, top row first:
 * glyph n's font pixel (gx, gy) is at gy·ATLAS_W + n·CELL_W + gx. Built once
 * from a font's row bytes (glyphs.gen.ts FONT_ROWS by default; a dev build's
 * `?font=` swap passes another, font/registry.ts); uploaded with UNPACK_ALIGNMENT = 1.
 */
export function buildAtlas(rows: Uint8Array = FONT_ROWS): Uint8Array<ArrayBuffer> {
  const bad = checkFontRows(rows);
  if (bad !== null) throw new RangeError(bad);
  const out = new Uint8Array(ATLAS_W * ATLAS_H);
  for (let n = 0; n < FONT_GLYPHS; n++) {
    for (let gy = 0; gy < CELL_H; gy++) {
      const bits = rows[n * CELL_H + gy] ?? 0;
      for (let gx = 0; gx < CELL_W; gx++) if ((bits >> (7 - gx)) & 1) out[gy * ATLAS_W + n * CELL_W + gx] = ATLAS_INK;
    }
  }
  return out;
}
