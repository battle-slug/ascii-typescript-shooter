// The font registry and the atlas swap (task 0.3: `?font=<id>` in dev builds).
// Only the production font ships; a second font is proved with a test-only
// fixture (tests/font/fixture-font.ts). The R21 size gate's barrel
// (typeset/index.ts) still carries the production font alone.

import { describe, expect, it } from 'vitest';
import { FONT_CELL_H, FONT_CELL_W, FONT_GLYPHS, FONT_ROWS } from '../../src/core/font/glyphs.gen.ts';
import { checkFontRows, FONT_IDS, FONT_REGISTRY, fontFor, PRODUCTION_FONT } from '../../src/core/font/registry.ts';
import { ATLAS_INK, ATLAS_W, buildAtlas } from '../../src/core/render/gpu-layout.ts';
import * as barrel from '../../src/core/typeset/index.ts';
import { FIXTURE_FONT } from './fixture-font.ts';

const REGISTRY = [...FONT_REGISTRY, FIXTURE_FONT];

describe('the font registry', () => {
  it('ships the production font only: spleen-6x12, the generated FONT_ROWS', () => {
    expect(PRODUCTION_FONT.id).toBe('spleen-6x12');
    expect(PRODUCTION_FONT.rows).toBe(FONT_ROWS);
    expect(FONT_REGISTRY).toEqual([PRODUCTION_FONT]);
    expect(FONT_IDS).toEqual(['spleen-6x12']);
  });

  it('the size gate measures the production font: the typeset barrel exports FONT_ROWS and no registry', () => {
    expect(barrel.font.FONT_ROWS).toBe(FONT_ROWS);
    expect(Object.keys(barrel)).not.toContain('FONT_REGISTRY');
    expect(Object.values(barrel).some((v) => v === FIXTURE_FONT.rows)).toBe(false);
  });

  it('fontFor picks a registered id, and falls back to the production font for null or an unknown id', () => {
    expect(fontFor(FIXTURE_FONT.id, REGISTRY)).toBe(FIXTURE_FONT);
    expect(fontFor('spleen-6x12', REGISTRY)).toBe(PRODUCTION_FONT);
    expect(fontFor(null, REGISTRY)).toBe(PRODUCTION_FONT);
    expect(fontFor('tamzen-6x12', REGISTRY)).toBe(PRODUCTION_FONT);
    expect(fontFor('__proto__', REGISTRY)).toBe(PRODUCTION_FONT);
    // Without the fixture in the registry, its id is unknown.
    expect(fontFor(FIXTURE_FONT.id)).toBe(PRODUCTION_FONT);
  });

  it('checkFontRows accepts a 95-glyph 6x12 font and names what is wrong with a bad one', () => {
    expect(checkFontRows(FONT_ROWS)).toBeNull();
    expect(checkFontRows(FIXTURE_FONT.rows)).toBeNull();
    expect(checkFontRows(FONT_ROWS.subarray(1))).toMatch(/1140 row bytes/);
    const wide = FONT_ROWS.slice();
    wide[13] = 0x01;
    expect(checkFontRows(wide)).toMatch(/glyph 1 row 1/);
  });
});

describe('buildAtlas(rows)', () => {
  /** The ink of glyph n's pixel (gx, gy) in an atlas. */
  const ink = (atlas: Uint8Array, n: number, gx: number, gy: number): boolean => atlas[gy * ATLAS_W + n * FONT_CELL_W + gx] === ATLAS_INK;
  const bit = (rows: Uint8Array, n: number, gx: number, gy: number): boolean => ((rows[n * FONT_CELL_H + gy]! >> (7 - gx)) & 1) === 1;

  it('builds the swapped font\'s atlas from its rows, pixel for pixel', () => {
    const atlas = buildAtlas(FIXTURE_FONT.rows);
    for (let n = 0; n < FONT_GLYPHS; n++)
      for (let gy = 0; gy < FONT_CELL_H; gy++) for (let gx = 0; gx < FONT_CELL_W; gx++) expect(ink(atlas, n, gx, gy)).toBe(bit(FIXTURE_FONT.rows, n, gx, gy));
  });

  it('negative control: the default atlas is the production font, and differs from the fixture at every pixel', () => {
    const prod = buildAtlas();
    expect(prod).toEqual(buildAtlas(FONT_ROWS));
    const fix = buildAtlas(FIXTURE_FONT.rows);
    for (let i = 0; i < prod.length; i++) expect(prod[i] === fix[i], `atlas byte ${i}`).toBe(false);
  });

  it('rejects rows that are not a 6x12 font', () => {
    expect(() => buildAtlas(new Uint8Array(10))).toThrow(RangeError);
  });
});
