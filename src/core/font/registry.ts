// The font registry (task 0.3): the imported 6x12 fonts a dev or preview build
// can draw with, by id. `?font=<id>` (core/url-params.ts, dev and preview only)
// picks one for the GPU sink's glyph atlas (render/gpu-layout.ts buildAtlas);
// the CPU frame is glyph codes, so a swap changes pixels only, never a frame,
// a hash or the sim.
//
// Only the production font ships: TRIAL_FONTS is empty until Tamzen 6x12 or
// misc-fixed 6x12 are imported (each through tools/font-import.ts, as its own
// generated file), and src/web/main.ts reads the registry only behind
// __DEV_TOOLS__, so a production build bundles the shipped font alone. The R21
// size gate measures the typeset barrel (typeset/index.ts), which exports the
// production font and not this registry. tests/font/fixture-font.ts is the
// test-only second font that proves the swap.

import { FONT_CELL_H, FONT_CELL_W, FONT_GLYPHS, FONT_ROWS } from './glyphs.gen.ts';

/** An imported font: FONT_GLYPHS × FONT_CELL_H row bytes, laid out like glyphs.gen.ts FONT_ROWS. */
export interface FontSource {
  readonly id: string;
  readonly rows: Uint8Array;
}

/** The shipped font (glyphs.gen.ts): the default, and the only one production can draw. */
export const PRODUCTION_FONT: FontSource = Object.freeze({ id: 'spleen-6x12', rows: FONT_ROWS });

/** Fonts imported for the acceptance trials only (none yet: Spleen is the only candidate until it fails). */
export const TRIAL_FONTS: readonly FontSource[] = Object.freeze([]);

/** Every font a dev or preview build can swap in, the production font first. */
export const FONT_REGISTRY: readonly FontSource[] = Object.freeze([PRODUCTION_FONT, ...TRIAL_FONTS]);

/** The registry's ids: `?font=`'s allowlist. */
export const FONT_IDS: readonly string[] = Object.freeze(FONT_REGISTRY.map((f) => f.id));

/** The font with this id in `registry`, else the production font (null or an unknown id). */
export function fontFor(id: string | null, registry: readonly FontSource[] = FONT_REGISTRY): FontSource {
  if (id === null) return PRODUCTION_FONT;
  for (const f of registry) if (f.id === id) return f;
  return PRODUCTION_FONT;
}

/** The ink bits of a row byte: bits 7..(8 − FONT_CELL_W). */
const CELL_MASK = (0xff << (8 - FONT_CELL_W)) & 0xff;

/** Null when `rows` is a FONT_GLYPHS-glyph font in the FONT_CELL_W × FONT_CELL_H cell; else what is wrong. */
export function checkFontRows(rows: Uint8Array): string | null {
  const n = FONT_GLYPHS * FONT_CELL_H;
  if (rows.length !== n) return `a font has ${n} row bytes, got ${rows.length}`;
  for (let i = 0; i < n; i++) {
    if (((rows[i] ?? 0) & ~CELL_MASK) !== 0) return `glyph ${Math.floor(i / FONT_CELL_H)} row ${i % FONT_CELL_H} has ink outside the ${FONT_CELL_W}-px cell`;
  }
  return null;
}
