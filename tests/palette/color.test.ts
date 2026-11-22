// The colour science under the palette (tools/lib/color.ts): OKLab and OKLCH,
// sRGB transfer, gamut clipping by chroma reduction, and the CVD simulations
// (Viénot 1999 for protan and deutan, Brettel 1997 for tritan, in linear RGB,
// with the libDaltonLens matrices). Checked against published reference values,
// so the palette tests do not merely agree with the generator that made them.

import { describe, expect, it } from 'vitest';
import {
  BRETTEL_TRITAN,
  clipChroma,
  dEglyph,
  inGamut,
  linearToOklab,
  linearToSrgb,
  luminance,
  oklabToLinear,
  oklchToOklab,
  redRatio,
  simulate,
  srgbToLinear,
  uvPrime,
  VIENOT_DEUTAN,
  VIENOT_PROTAN,
} from '../../tools/lib/color.ts';

const close = (a: number, b: number, eps = 1e-4): boolean => Math.abs(a - b) <= eps;

describe('OKLab', () => {
  it('matches Ottosson reference values for sRGB primaries and white', () => {
    const red = linearToOklab([1, 0, 0]);
    expect(red.L).toBeCloseTo(0.62796, 4);
    expect(red.a).toBeCloseTo(0.22486, 4);
    expect(red.b).toBeCloseTo(0.12585, 4);
    const blue = linearToOklab([0, 0, 1]);
    expect(blue.L).toBeCloseTo(0.45201, 4);
    expect(blue.b).toBeCloseTo(-0.31153, 4);
    const white = linearToOklab([1, 1, 1]);
    expect(white.L).toBeCloseTo(1, 4);
    expect(Math.abs(white.a) + Math.abs(white.b)).toBeLessThan(1e-4);
  });

  it('round-trips through linear RGB', () => {
    for (const rgb of [[0.2, 0.5, 0.9], [1, 0.3, 0], [0.01, 0.01, 0.01]] as const) {
      const back = oklabToLinear(linearToOklab(rgb));
      for (let i = 0; i < 3; i++) expect(back[i]).toBeCloseTo(rgb[i]!, 6);
    }
  });

  it('a grey of OKLab L has linear value L³', () => {
    const g = oklabToLinear({ L: 0.6, a: 0, b: 0 });
    for (const v of g) expect(v).toBeCloseTo(0.216, 4);
  });
});

describe('sRGB and luminance', () => {
  it('uses the piecewise sRGB transfer', () => {
    expect(srgbToLinear(0.5)).toBeCloseTo(0.21404, 4);
    expect(srgbToLinear(0.04)).toBeCloseTo(0.04 / 12.92, 6);
    expect(linearToSrgb(srgbToLinear(0.7))).toBeCloseTo(0.7, 6);
  });

  it('Y is the Rec. 709 luminance; u′v′ of white is D65', () => {
    expect(luminance([1, 0, 0])).toBeCloseTo(0.2126, 4);
    expect(luminance([1, 1, 1])).toBeCloseTo(1, 4);
    const [u, v] = uvPrime([1, 1, 1]);
    expect(u).toBeCloseTo(0.1978, 3);
    expect(v).toBeCloseTo(0.4683, 3);
  });

  it('the red ratio is linear R/(R+G+B)', () => {
    expect(redRatio([1, 0, 0])).toBe(1);
    expect(redRatio([0.5, 0.25, 0.25])).toBeCloseTo(0.5, 6);
    expect(redRatio([0, 0, 0])).toBe(0);
  });
});

describe('gamut clipping', () => {
  it('keeps an in-gamut colour unchanged', () => {
    const r = clipChroma(0.6, 0.05, 250);
    expect(r.C).toBeCloseTo(0.05, 6);
    expect(inGamut(r.rgb)).toBe(true);
  });

  it('reduces chroma at constant L and h until the colour is in sRGB', () => {
    const r = clipChroma(0.93, 0.25, 55);
    expect(r.C).toBeLessThan(0.25);
    expect(inGamut(r.rgb)).toBe(true);
    expect(inGamut(oklabToLinear(oklchToOklab(0.93, r.C + 0.002, 55)))).toBe(false);
    const lab = linearToOklab(r.rgb);
    expect(lab.L).toBeCloseTo(0.93, 5);
    expect(((Math.atan2(lab.b, lab.a) * 180) / Math.PI + 360) % 360).toBeCloseTo(55, 3);
  });
});

describe('CVD simulation', () => {
  it('uses the libDaltonLens matrices', () => {
    expect(VIENOT_PROTAN).toEqual([0.11238, 0.88762, 0, 0.11238, 0.88762, 0, 0.00401, -0.00401, 1]);
    expect(VIENOT_DEUTAN).toEqual([0.29275, 0.70725, 0, 0.29275, 0.70725, 0, -0.02234, 0.02234, 1]);
    expect(BRETTEL_TRITAN.n).toEqual([0.03901, -0.02788, -0.01113]);
  });

  it('leaves greys grey under every simulation', () => {
    for (const k of ['p', 'd', 't'] as const) {
      const s = simulate(k, [0.4, 0.4, 0.4]);
      for (const v of s) expect(close(v, 0.4, 2e-3), `${k}: ${s.join(',')}`).toBe(true);
    }
  });

  it('protan and deutan confuse red and green; tritan confuses blue and green', () => {
    const red = simulate('p', [1, 0, 0]);
    expect(red[0]).toBeCloseTo(red[1], 6); // R and G collapse
    const p = simulate('d', [0, 1, 0]);
    expect(p[0]).toBeCloseTo(p[1], 6);
    // Brettel picks a half-plane by the sign of n·rgb.
    expect(simulate('t', [0, 0, 1])).toEqual([0, 0, 1].map((_, i) => Math.min(1, Math.max(0, BRETTEL_TRITAN.h2[i * 3 + 2]!))));
  });

  it('dEglyph weights a and b down by 1.5 and 2.2', () => {
    expect(dEglyph({ L: 0.5, a: 0, b: 0 }, { L: 0.5, a: 0.15, b: 0 })).toBeCloseTo(0.1, 6);
    expect(dEglyph({ L: 0.5, a: 0, b: 0 }, { L: 0.5, a: 0, b: 0.22 })).toBeCloseTo(0.1, 6);
    expect(dEglyph({ L: 0.5, a: 0, b: 0 }, { L: 0.6, a: 0, b: 0 })).toBeCloseTo(0.1, 6);
  });
});
