// The runtime palette (task 1.2): typeset/palette.ts builds the GPU palette
// texture (PAL_W × PAL_ROWS, RGBA8) from typeset/palette.gen.ts; the rows are
// 0 colour, 1 mono, 2 the threat preset, 3 the `?cvd=` debug view. Also the
// generator's drift-free outputs and its chroma-loss warnings.

import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { PAL_ROWS, PAL_W, PaletteRow, SIGNAL_WHITE, glslDefines } from '../../src/core/render/gpu-layout.ts';
import { COLOR_RGB, CVD_RGB, Family, MONO_RGB, SIGNAL_WHITE as GEN_SIGNAL_WHITE } from '../../src/core/typeset/palette.gen.ts';
import { cvdRow, paletteRowFor, paletteTexture, parseCvd } from '../../src/core/typeset/palette.ts';
import { PALETTE_SPEC, THREAT_PRESETS } from '../../src/core/typeset/palette.spec.ts';
import { buildFamily, buildPalette, CHROMA_WARN, generatePalette } from '../../tools/gen-palette.ts';
import { linearToByte, simulate } from '../../tools/lib/color.ts';
import { RUNTIME_GEN_HASH } from './palette.meta.gen.ts';
import { COLOR_META, PRESET_META } from './views.ts';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const texel = (tex: Uint8Array, row: number, fg: number): number[] => [...tex.subarray((row * PAL_W + fg) * 4, (row * PAL_W + fg) * 4 + 4)];

describe('paletteTexture', () => {
  const tex = paletteTexture();

  it('is PAL_W × PAL_ROWS opaque RGBA8; row 0 is the colour palette', () => {
    expect(tex.length).toBe(PAL_W * PAL_ROWS * 4);
    for (let i = 0; i < PAL_W * PAL_ROWS; i++) expect(tex[i * 4 + 3]).toBe(255);
    for (const e of COLOR_META) expect(texel(tex, PaletteRow.color, e.fg)).toEqual([...e.rgb8, 255]);
  });

  it("row 1 is mono: a grey with each entry's L, brighter by shade within a family", () => {
    for (const e of COLOR_META) {
      const [r, g, b] = texel(tex, PaletteRow.mono, e.fg);
      expect(r).toBe(g);
      expect(g).toBe(b);
      expect(e.mono[1]).toBeCloseTo(e.lab[0], 2);
      if (e.shade > 0) expect(r).toBeGreaterThan(texel(tex, PaletteRow.mono, e.fg - 1)[0]!);
    }
  });

  it('rows 2 and 3 are copies of row 0 by default (default preset, no ?cvd=)', () => {
    for (let fg = 0; fg < PAL_W; fg++) {
      expect(texel(tex, PaletteRow.threat, fg)).toEqual(texel(tex, PaletteRow.color, fg));
      expect(texel(tex, PaletteRow.cvd, fg)).toEqual(texel(tex, PaletteRow.color, fg));
    }
  });

  it('row 2 carries a threat preset: only its creature entries differ from row 0', () => {
    for (const preset of THREAT_PRESETS) {
      const t = paletteTexture(preset);
      const swapped = new Map(PRESET_META[preset].map((e) => [e.fg, e.rgb8]));
      for (let fg = 0; fg < PAL_W; fg++) {
        const want = swapped.get(fg) ?? COLOR_META[fg]!.rgb8;
        expect(texel(t, PaletteRow.threat, fg), `${preset} fg ${fg}`).toEqual([...want, 255]);
        expect(texel(t, PaletteRow.color, fg)).toEqual(texel(tex, PaletteRow.color, fg));
      }
    }
  });

  it('row 3 carries the ?cvd= view: row 0 under the simulation', () => {
    for (const k of ['p', 'd', 't'] as const) {
      const t = paletteTexture('default', cvdRow(k));
      for (const e of COLOR_META) {
        const want = simulate(k, e.lin).map(linearToByte);
        expect(texel(t, PaletteRow.cvd, e.fg), `${k} fg ${e.fg}`).toEqual([...want, 255]);
      }
    }
    expect(CVD_RGB.length).toBe(3 * PAL_W * 3);
  });

  it('rejects an unknown preset or a short cvd row', () => {
    expect(() => paletteTexture('nope' as never)).toThrow(/preset/);
    expect(() => paletteTexture('default', new Uint8Array(5))).toThrow(/cvd/);
  });
});

describe('palette row selection', () => {
  it('?cvd= wins, then mono, then a non-default threat preset, else colour', () => {
    expect(paletteRowFor({ mono: false })).toBe(PaletteRow.color);
    expect(paletteRowFor({ mono: true })).toBe(PaletteRow.mono);
    expect(paletteRowFor({ mono: false, threatPreset: 'deutan' })).toBe(PaletteRow.threat);
    expect(paletteRowFor({ mono: false, threatPreset: 'default' })).toBe(PaletteRow.color);
    expect(paletteRowFor({ mono: true, threatPreset: 'deutan' })).toBe(PaletteRow.mono);
    expect(paletteRowFor({ mono: true, cvd: 'd' })).toBe(PaletteRow.cvd);
  });

  it('parseCvd accepts p, d and t only', () => {
    expect(parseCvd('p')).toBe('p');
    expect(parseCvd('d')).toBe('d');
    expect(parseCvd('t')).toBe('t');
    for (const bad of [null, '', 'x', 'pd', 'P', ' p']) expect(parseCvd(bad)).toBeNull();
  });
});

describe('SIGNAL_WHITE', () => {
  it("is the marker family's white entry, exported through gpu-layout.ts and the shader prelude", () => {
    expect(SIGNAL_WHITE).toBe(GEN_SIGNAL_WHITE);
    expect(SIGNAL_WHITE).toBe(Family.marker * 4 + 3);
    expect([...COLOR_RGB.subarray(SIGNAL_WHITE * 3, SIGNAL_WHITE * 3 + 3)]).toEqual([255, 255, 255]);
    expect([...MONO_RGB.subarray(SIGNAL_WHITE * 3, SIGNAL_WHITE * 3 + 3)]).toEqual([255, 255, 255]);
    expect(glslDefines()).toContain(`#define SIGNAL_WHITE ${SIGNAL_WHITE}`);
  });
});

describe('tools/gen-palette.ts', () => {
  it('writes both outputs from one build; the metadata names the runtime GEN_HASH', () => {
    const g = generatePalette(ROOT);
    expect(g.runtimeHash).toBe(RUNTIME_GEN_HASH);
    expect(g.meta).toContain(`RUNTIME_GEN_HASH = '${g.runtimeHash}'`);
  });

  it('gamut-clips by chroma at constant L and h, and warns beyond CHROMA_WARN', () => {
    const warnings: string[] = [];
    const fam = buildFamily({ family: 'threatA', h: 57, C: [0.15, 0.15, 0.4, 0.05], L: [0.7, 0.72, 0.9, 0.6] }, warnings);
    expect(fam[2]!.keptC).toBeLessThan(0.4 - CHROMA_WARN);
    expect(fam[3]!.keptC).toBe(0.05);
    expect(warnings).toEqual([expect.stringMatching(/^threatA\.2: chroma 0\.400 → 0\.0\d\d \(L 0\.9, h 57\)$/)]);
  });

  it('rejects a spec out of family order or a preset without the creature families', () => {
    expect(() => buildPalette([...PALETTE_SPEC].reverse())).toThrow(/order/);
    expect(() => buildPalette(PALETTE_SPEC, { default: [], deutan: [], protan: [], tritan: [] })).toThrow(/preset/);
  });
});
