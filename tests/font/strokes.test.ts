// Stroke glyphs against EDGE_LUT's geometry. A cell has 2×4 samples; sample
// column 0 covers pixels x 0–2 and column 1 covers x 3–5, so a vertical mask
// boundary lies between x = 2 and x = 3. EDGE_LUT maps vertical masks to '|' and
// pairs '/' with '\' (and '(' with ')', '[' with ']') under the mirror x → 5 − x.

import { describe, expect, it } from 'vitest';
import { isMirror, view } from './view.ts';

describe('stroke glyphs', () => {
  it("'|' is one straight column of ink at x ∈ {2, 3}, on the sample boundary", () => {
    const bar = view('|');
    const cols = new Set(bar.rows().flatMap((y) => bar.xs(y)));
    expect(cols.size).toBe(1);
    const [x] = [...cols];
    expect([2, 3]).toContain(x);
    const rows = bar.rows();
    expect(rows.length).toBeGreaterThanOrEqual(8);
    expect(rows.at(-1)! - rows[0]! + 1).toBe(rows.length); // one unbroken run
  });

  it("'/' and '\\' are mirror images about the cell's vertical axis", () => {
    expect(isMirror(view('/'), view('\\'))).toBe(true);
  });

  it("'/' and '\\' are centred on the cell (mean ink x = 2.5)", () => {
    for (const ch of ['/', '\\']) {
      const g = view(ch);
      const xs = g.rows().flatMap((y) => g.xs(y));
      expect(xs.reduce((a, b) => a + b, 0) / xs.length, ch).toBe(2.5);
    }
  });

  it("'/' rises left to right and '\\' falls, one pixel per row", () => {
    const slash = view('/');
    const rows = slash.rows();
    for (const y of rows) expect(slash.xs(y).length, `/ y=${y}`).toBe(1);
    for (let i = 1; i < rows.length; i++) expect(slash.xs(rows[i]!)[0]!).toBeLessThanOrEqual(slash.xs(rows[i - 1]!)[0]!);
    expect(slash.xs(rows[0]!)[0]!).toBeGreaterThan(slash.xs(rows.at(-1)!)[0]!);
  });

  it("'(' / ')' and '[' / ']' are mirror pairs", () => {
    expect(isMirror(view('('), view(')'))).toBe(true);
    expect(isMirror(view('['), view(']'))).toBe(true);
  });
});
