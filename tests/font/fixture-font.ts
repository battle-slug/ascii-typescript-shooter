// A test-only second font for the ?font= swap (task 0.3): every Spleen pixel
// inverted, so every glyph differs from the shipped one at every pixel. It
// lives under tests/, so no build ever bundles it; the swap is proved with it
// before Tamzen or misc-fixed are ever imported.

import { FONT_CELL_W, FONT_ROWS } from '../../src/core/font/glyphs.gen.ts';
import type { FontSource } from '../../src/core/font/registry.ts';

/** The ink bits of a 6-px row byte (bits 7..2). */
const CELL_MASK = (0xff << (8 - FONT_CELL_W)) & 0xff;

export const FIXTURE_FONT: FontSource = Object.freeze({ id: 'test-inverse-6x12', rows: FONT_ROWS.map((b) => ~b & CELL_MASK) });
