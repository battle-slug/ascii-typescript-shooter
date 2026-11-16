// Import patches (tools/font-patches.ts): each reserved glyph must keep a
// distinguishing feature against its shared look-alike. These run on the
// shipped glyphs (src/core/font/glyphs.gen.ts).

import { describe, expect, it } from 'vitest';
import { FONT_PATCHES } from '../../tools/font-patches.ts';
import { hamming, isMirror, view, type GlyphView } from './view.ts';

/** The column with the most ink rows (the spine of a bracket). */
function spine(g: GlyphView): number {
  const counts = [0, 1, 2, 3, 4, 5].map((x) => g.rows().filter((y) => g.ink(x, y)).length);
  return counts.indexOf(Math.max(...counts));
}

describe('font patch data', () => {
  it('every patch is a full 12×6 cell drawn with . and #', () => {
    for (const p of FONT_PATCHES) {
      expect(p.char.length, p.char).toBe(1);
      expect(p.rows.length, p.char).toBe(12);
      for (const r of p.rows) expect(r, p.char).toMatch(/^[.#]{6}$/);
      expect(p.why.length, p.char).toBeGreaterThan(0);
    }
  });

  it('patches each glyph at most once', () => {
    const chars = FONT_PATCHES.map((p) => p.char);
    expect(new Set(chars).size).toBe(chars.length);
  });
});

describe('{ } against ( )', () => {
  it("'{' has a straight spine with a 2-px-deep nub at mid-height", () => {
    const g = view('{');
    const s = spine(g);
    const rows = g.rows();
    const mid = rows.filter((y) => !g.ink(s, y) && g.xs(y).length > 0 && y > rows[0]! && y < rows.at(-1)!);
    expect(mid.length).toBeGreaterThanOrEqual(1);
    for (const y of mid) expect(Math.min(...g.xs(y)), `{ y=${y}`).toBe(s - 2);
    // Straight spine runs of at least 3 rows above and below the nub.
    const above = rows.filter((y) => y < mid[0]! && g.ink(s, y)).length;
    const below = rows.filter((y) => y > mid.at(-1)! && g.ink(s, y)).length;
    expect(above).toBeGreaterThanOrEqual(3);
    expect(below).toBeGreaterThanOrEqual(3);
  });

  it("'}' is the mirror of '{'", () => {
    expect(isMirror(view('{'), view('}'))).toBe(true);
  });

  it("'(' has no nub: no ink 2 px outside its spine", () => {
    const g = view('(');
    const s = spine(g);
    for (const y of g.rows()) expect(Math.min(...g.xs(y)), `( y=${y}`).toBeGreaterThan(s - 2);
  });

  it("'{' and '(' differ in at least 6 pixels", () => {
    expect(hamming(view('{'), view('('))).toBeGreaterThanOrEqual(6);
  });
});

describe('! against |', () => {
  it("'!' has a stem, a gap of at least 2 empty rows, then a 1-row dot", () => {
    const g = view('!');
    const rows = g.rows();
    const dot = rows.at(-1)!;
    const stemEnd = rows.at(-2)!;
    expect(g.xs(dot).length).toBe(1);
    expect(dot - stemEnd - 1).toBeGreaterThanOrEqual(2);
    expect(stemEnd - rows[0]! + 1).toBeGreaterThanOrEqual(4); // stem is one unbroken run
    expect(rows.length).toBe(stemEnd - rows[0]! + 2);
  });

  it("'|' has no gap", () => {
    const rows = view('|').rows();
    expect(rows.at(-1)! - rows[0]! + 1).toBe(rows.length);
  });
});

describe('= against +', () => {
  it("'=' is two horizontal bars 3 rows apart and nothing else", () => {
    const g = view('=');
    const rows = g.rows();
    expect(rows.length).toBe(2);
    expect(rows[1]! - rows[0]!).toBe(3);
    for (const y of rows) expect(g.xs(y).length, `= y=${y}`).toBeGreaterThanOrEqual(4);
    expect(g.xs(rows[0]!)).toEqual(g.xs(rows[1]!));
  });

  it("'+' has a vertical stroke crossing its bar", () => {
    const g = view('+');
    expect(g.rows().length).toBeGreaterThanOrEqual(3);
  });
});

describe('^ against "', () => {
  it("'^' is 3 rows tall with a 1-px apex, widening each row", () => {
    const g = view('^');
    const rows = g.rows();
    expect(rows.length).toBe(3);
    expect(rows[2]! - rows[0]!).toBe(2);
    expect(g.xs(rows[0]!).length).toBe(1);
    const span = (y: number): number => Math.max(...g.xs(y)) - Math.min(...g.xs(y));
    expect(span(rows[1]!)).toBeGreaterThan(span(rows[0]!));
    expect(span(rows[2]!)).toBeGreaterThan(span(rows[1]!));
  });

  it("'\"' is two parallel ticks (every row the same)", () => {
    const g = view('"');
    const rows = g.rows();
    for (const y of rows) expect(g.xs(y)).toEqual(g.xs(rows[0]!));
    expect(g.xs(rows[0]!).length).toBe(2);
  });
});

describe('~ against -', () => {
  it("'~' is a 3-row wave: one pixel per column, rising then falling", () => {
    const g = view('~');
    const rows = g.rows();
    expect(rows.length).toBe(3);
    expect(rows[2]! - rows[0]!).toBe(2);
    const cols = [0, 1, 2, 3, 4, 5].filter((x) => rows.some((y) => g.ink(x, y)));
    expect(cols.length).toBeGreaterThanOrEqual(5);
    const heights = cols.map((x) => {
      const ys = rows.filter((y) => g.ink(x, y));
      expect(ys.length, `~ x=${x}`).toBe(1);
      return ys[0]!;
    });
    expect(heights).toContain(rows[0]);
    expect(heights).toContain(rows[2]);
    expect(heights.indexOf(rows[0]!)).toBeLessThan(heights.indexOf(rows[2]!)); // crest before trough
  });

  it("'-' is one row", () => {
    expect(view('-').rows().length).toBe(1);
  });
});
