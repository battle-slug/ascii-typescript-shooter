// The tone ladder (plan: "Typesetter passes", Tone): (glyph, shade) steps of
// the tone ramp and the palette shades, sorted by CIE L*, chosen by light.

import { describe, expect, it } from 'vitest';
import { PALETTE_FAMILIES } from '../../src/core/cells/roles.ts';
import { Family, FAMILY_COUNT, SHADES } from '../../src/core/typeset/palette.gen.ts';
import { TONE_GLYPHS, TONE_INK, TONE_STEPS } from '../../src/core/typeset/tone-ramp.gen.ts';
import { LADDER_GLYPH, LADDER_LSTAR, LADDER_SHADE, LADDER_STEPS, ladderL, toneStep } from '../../src/core/typeset/tone.ts';
import { COLOR_META } from '../palette/palette.meta.gen.ts';

const CELL_PX = 72;
/** CIE L* of a relative luminance (test side: Math.cbrt is fine here). */
const lstar = (y: number): number => (y > 216 / 24389 ? 116 * Math.cbrt(y) - 16 : (24389 / 27) * y);
const stepsOf = (f: number) =>
  Array.from({ length: LADDER_STEPS }, (_, i) => ({ glyph: LADDER_GLYPH[f * LADDER_STEPS + i]!, shade: LADDER_SHADE[f * LADDER_STEPS + i]!, L: LADDER_LSTAR[f * LADDER_STEPS + i]! }));
const SCENERY = [Family.stone, Family.floor, Family.ceiling, Family.metal, Family.wood, Family.tech];

describe('the tone ladder', () => {
  it('has one step per tone glyph plus the darker and brighter steps of the shades', () => {
    expect(LADDER_STEPS).toBe(TONE_STEPS + SHADES - 1);
    expect(LADDER_GLYPH.length).toBe(FAMILY_COUNT * LADDER_STEPS);
  });

  it.each(PALETTE_FAMILIES.map((name, f) => [name, f] as const))('%s: starts at the blank, is sorted by L*, and never thins a glyph or dims a shade', (_name, f) => {
    const s = stepsOf(f);
    expect(s[0]).toMatchObject({ glyph: TONE_GLYPHS[0], L: 0 });
    for (let i = 1; i < s.length; i++) {
      expect(s[i]!.L, `step ${i}`).toBeGreaterThan(s[i - 1]!.L);
      const gi = [...TONE_GLYPHS].indexOf(s[i]!.glyph);
      const gp = [...TONE_GLYPHS].indexOf(s[i - 1]!.glyph);
      expect(gi).toBeGreaterThanOrEqual(gp);
      if (i > 1) expect(s[i]!.shade).toBeGreaterThanOrEqual(s[i - 1]!.shade);
    }
    // Every ramp glyph and every shade is on the ladder; it ends densest and brightest.
    expect(new Set(s.map((x) => x.glyph)).size).toBe(TONE_STEPS);
    expect(new Set(s.slice(1).map((x) => x.shade)).size).toBe(SHADES);
    expect(s[LADDER_STEPS - 1]).toMatchObject({ glyph: TONE_GLYPHS[TONE_STEPS - 1], shade: SHADES - 1 });
  });

  it('a step’s L* is that of its glyph’s coverage times its shade’s luminance on the black ground', () => {
    for (let f = 0; f < FAMILY_COUNT; f++) {
      for (const st of stepsOf(f).slice(1)) {
        const ink = TONE_INK[[...TONE_GLYPHS].indexOf(st.glyph)]! / CELL_PX;
        const y = ink * COLOR_META[f * SHADES + st.shade]!.Y;
        expect(st.L).toBeCloseTo(lstar(y), 1);
      }
    }
  });
});

describe('toneStep', () => {
  it('light 0 is the blank and full light the last step, for every family', () => {
    for (let f = 0; f < FAMILY_COUNT; f++) {
      expect(toneStep(f, 0)).toBe(0);
      expect(toneStep(f, 255)).toBe(LADDER_STEPS - 1);
    }
  });

  it('is monotone in light and reaches every step of a scenery ladder', () => {
    for (const f of SCENERY) {
      const seen = new Set<number>();
      let prev = 0;
      for (let light = 0; light < 256; light++) {
        const s = toneStep(f, light);
        expect(s).toBeGreaterThanOrEqual(prev);
        prev = s;
        seen.add(s);
      }
      expect(seen.size).toBe(LADDER_STEPS);
    }
  });

  it('picks the step whose L* is nearest the light’s share of the ladder’s L* range', () => {
    for (const f of SCENERY) {
      const top = LADDER_LSTAR[f * LADDER_STEPS + LADDER_STEPS - 1]!;
      for (let light = 0; light < 256; light += 17) {
        const want = (light / 255) * top;
        const got = ladderL(f, toneStep(f, light));
        for (let i = 0; i < LADDER_STEPS; i++) expect(Math.abs(got - want)).toBeLessThanOrEqual(Math.abs(ladderL(f, i) - want) + 1e-9);
      }
    }
  });
});
