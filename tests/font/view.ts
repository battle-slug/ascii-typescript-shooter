// Read-only views over packed 6×12 glyph rows, shared by the font tests.
// Rows are 12 bytes per glyph, glyph index = char code − 0x20, bit (7 − x) = pixel x.

import { FONT_ROWS } from '../../src/core/font/glyphs.gen.ts';
import { inkAt } from '../../tools/font-import.ts';

export const W = 6;
export const H = 12;

export type GlyphView = {
  /** Ink at (x, y); x in [0, 6), y in [0, 12), y = 0 at the top of the cell. */
  readonly ink: (x: number, y: number) => boolean;
  /** Ink x positions of row y, ascending. */
  readonly xs: (y: number) => number[];
  /** Rows that carry any ink, ascending. */
  readonly rows: () => number[];
  /** Ink pixel count. */
  readonly count: () => number;
};

export function view(ch: string, rows: Uint8Array = FONT_ROWS): GlyphView {
  const ink = (x: number, y: number): boolean => inkAt(rows, ch, x, y);
  const xs = (y: number): number[] => [0, 1, 2, 3, 4, 5].filter((x) => ink(x, y));
  const rowsWithInk = (): number[] => Array.from({ length: H }, (_, y) => y).filter((y) => xs(y).length > 0);
  const count = (): number => rowsWithInk().reduce((n, y) => n + xs(y).length, 0);
  return { ink, xs, rows: rowsWithInk, count };
}

/** Pixels that differ between two glyphs. */
export function hamming(a: GlyphView, b: GlyphView): number {
  let n = 0;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (a.ink(x, y) !== b.ink(x, y)) n++;
  return n;
}

/** True when b is a's mirror image about the cell's vertical axis (x → 5 − x). */
export function isMirror(a: GlyphView, b: GlyphView): boolean {
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (a.ink(x, y) !== b.ink(W - 1 - x, y)) return false;
  return true;
}
