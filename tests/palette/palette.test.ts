// Palette v0 (task 1.2; plan: "Palette", "Lighting and visibility"). The tests
// are the contract; the OKLCH values in typeset/palette.spec.ts are starting
// values that may move as long as these hold. Everything is measured on the
// 8-bit colours the GPU actually samples (tests/palette/palette.meta.gen.ts),
// in normal vision (N), under protan (P), deutan (D) and tritan (T) simulation,
// and in the mono row. Every rule runs on every threat preset's row (row 2).

import { mkdirSync, writeFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { FG_COUNT } from '../../src/core/cells/buffer.ts';
import { PALETTE_FAMILIES } from '../../src/core/cells/roles.ts';
import { PAL_W } from '../../src/core/render/gpu-layout.ts';
import { ALERT_STEP, FLOOR_LEVEL } from '../../src/core/tuning.ts';
import { ALERT_SHADE_OFFSET, FAMILY_COUNT, PALETTE_SPEC, SHADES, SIGNAL_WHITE_FAMILY, SIGNAL_WHITE_SHADE, THREAT_PRESET_SPEC, THREAT_PRESETS, UNAWARE_SHADES } from '../../src/core/typeset/palette.spec.ts';
import { bytesToLinear, chroma, clipChroma, contrastOnBlack, dEglyph, hue, linearToByte, linearToOklab, luminance, simulate, type Rgb } from '../../tools/lib/color.ts';
import {
  bandGap,
  closePairs,
  COLOR_META,
  COVERAGES,
  coverage,
  dE,
  entry,
  lowestShadeAtLeast,
  MAX_COVERAGE,
  RESERVED,
  ROWS,
  saturatedRed,
  SCENERY,
  see,
  shadesOf,
  SIGNAL,
  SIM_VIEWS,
  THREAT,
  VIEWS,
  WARNING_GLYPHS,
  KEYS,
  type Row,
} from './views.ts';

// Thresholds (plan starting values) and band targets. The targets moved from
// the plan's starting values (scenery 0.30/0.42/0.54/0.64, threat about
// 0.70/0.76/0.88/0.93): protan simulation darkens the hot creature hues by
// about 0.07 in L and deutan brightens them, so the scenery band sits lower,
// the unaware pair closer together, and the alerted pair low enough for
// projectiles (L ≥ 0.99) to clear it by lightness.
const SCENERY_L = [0.28, 0.38, 0.48, 0.57] as const;
const THREAT_L = [0.725, 0.745, 0.87, 0.89] as const;
const BAND_TOL = 0.02;
const SCENERY_MAX_C = 0.05;
const THREAT_MIN_C = 0.15;
const SIM_MIN_C = 0.1;
const SIGNAL_MIN_L = 0.97;
const PROJECTILE_MAX_C = 0.04;
const GAP_THREAT_SCENERY = 0.06;
const GAP_SIGNAL_THREAT = 0.04;
const DE_N = 0.1;
const DE_SIM = 0.07;
const CONTRAST_FLOOR = 3; // Y ≥ 0.10
const CONTRAST_SHAPE = 4.5; // Y ≥ 0.175
const RING_MIN_Y = 0.18;
const WARNING_MARGIN = 0.1;
const RED_ANY = 0.8;
const RED_HOT = 0.75;
const KEY_L_GAP = 0.1;
/** The flash checker's transition threshold (plan: "Flash safety", step 2). */
const FLASH_STEP = 0.1;

const minY = (c: number): number => 0.05 * c - 0.05;

describe('palette capacity and layout', () => {
  it('16 families × 4 shades fill exactly one 64-texel palette row', () => {
    expect(FAMILY_COUNT * SHADES).toBeLessThanOrEqual(64);
    expect(FAMILY_COUNT * SHADES).toBe(PAL_W);
    expect(PAL_W).toBe(FG_COUNT);
    expect(PALETTE_SPEC.map((f) => f.family)).toEqual([...PALETTE_FAMILIES]);
    COLOR_META.forEach((e, i) => {
      expect(e.fg).toBe(i);
      expect(e.fg).toBe(PALETTE_FAMILIES.indexOf(e.family) * SHADES + e.shade);
    });
  });

  it('SIGNAL_WHITE is the marker family’s white entry (L = 1.0), so the family count stays 16', () => {
    expect(SIGNAL_WHITE_FAMILY).toBe('marker');
    const w = entry(COLOR_META, SIGNAL_WHITE_FAMILY, SIGNAL_WHITE_SHADE);
    expect(w.rgb8).toEqual([255, 255, 255]);
    expect(w.lab[0]).toBeCloseTo(1, 3);
  });
});

for (const [preset, row] of ROWS) {
  describe(`palette row (threat preset ${preset})`, () => {
    it('lightness bands: scenery and threat within ±0.02 of their targets (N, mono), signal ≥ 0.97 in every view', () => {
      const bad: string[] = [];
      for (const v of VIEWS) {
        for (const f of SIGNAL) for (const e of shadesOf(row, f)) if (see(e, v).lab.L < SIGNAL_MIN_L) bad.push(`${f}.${e.shade} ${v} L=${see(e, v).lab.L.toFixed(3)}`);
        // Under P, D and T the bands are held by their gaps (next test): a hot hue's L moves by up to 0.07 there.
        if (v !== 'N' && v !== 'mono') continue;
        for (const f of SCENERY) shadesOf(row, f).forEach((e, s) => Math.abs(see(e, v).lab.L - SCENERY_L[s]!) > BAND_TOL && bad.push(`${f}.${s} ${v} L=${see(e, v).lab.L.toFixed(3)}`));
        for (const f of THREAT) shadesOf(row, f).forEach((e, s) => Math.abs(see(e, v).lab.L - THREAT_L[s]!) > BAND_TOL && bad.push(`${f}.${s} ${v} L=${see(e, v).lab.L.toFixed(3)}`));
      }
      expect(bad).toEqual([]);
    });

    it('band gaps: threat − scenery ≥ 0.06 and signal − threat ≥ 0.04 in N, P, D, T and mono', () => {
      for (const v of VIEWS) {
        expect(bandGap(row, SCENERY, THREAT, v), `threat − scenery in ${v}`).toBeGreaterThanOrEqual(GAP_THREAT_SCENERY);
        expect(bandGap(row, THREAT, SIGNAL, v), `signal − threat in ${v}`).toBeGreaterThanOrEqual(GAP_SIGNAL_THREAT);
      }
    });

    it('chroma: scenery muted (C ≤ 0.05), projectile near-white (C ≤ 0.04), unaware creatures C ≥ 0.15', () => {
      for (const f of SCENERY) for (const e of shadesOf(row, f)) expect(chroma(see(e, 'N').lab), `${f}.${e.shade}`).toBeLessThanOrEqual(SCENERY_MAX_C + 1e-3);
      for (const e of shadesOf(row, 'projectile')) expect(chroma(see(e, 'N').lab), `projectile.${e.shade}`).toBeLessThanOrEqual(PROJECTILE_MAX_C + 1e-3);
      for (const f of THREAT) for (const s of UNAWARE_SHADES) expect(chroma(see(entry(row, f, s), 'N').lab), `${f}.${s}`).toBeGreaterThanOrEqual(THREAT_MIN_C - 2e-3);
    });

    it('no saturated red: no entry at R/(R+G+B) ≥ 0.8 (warnings use creature shade 0); splatter and the damage ring under 0.75', () => {
      expect(saturatedRed(row, PALETTE_FAMILIES, RED_ANY)).toEqual([]);
      expect(saturatedRed(row, ['splatter'], RED_HOT)).toEqual([]);
    });

    it('FLOOR_LEVEL is the lowest threat shade with ≥ 3:1 against black, the minimum over N, P, D and T', () => {
      expect(lowestShadeAtLeast(row, THREAT, minY(CONTRAST_FLOOR))).toBe(FLOOR_LEVEL);
      expect(UNAWARE_SHADES).toContain(FLOOR_LEVEL); // an unaware creature may sit at the floor
    });

    it('luminance floors for glyphs read by shape, in every view', () => {
      const bad: string[] = [];
      for (const v of VIEWS) {
        for (const f of THREAT) {
          const e = entry(row, f, FLOOR_LEVEL + ALERT_SHADE_OFFSET);
          if (contrastOnBlack(see(e, v).Y) < CONTRAST_SHAPE) bad.push(`alerted ${f}.${e.shade} ${v}`);
        }
        for (const f of RESERVED) if (contrastOnBlack(see(entry(row, f, 0), v).Y) < CONTRAST_SHAPE) bad.push(`dimmest ${f} ${v}`);
        if (see(entry(row, 'splatter', 3), v).Y < RING_MIN_Y) bad.push(`damage ring ${v}`);
      }
      expect(bad).toEqual([]);
    });

    it('ALERT_STEP: Y(unaware + 2) / Y(unaware) ≥ ALERT_STEP for every creature family, in every view', () => {
      expect(ALERT_SHADE_OFFSET).toBe(2);
      for (const v of VIEWS) {
        for (const f of THREAT) {
          for (const s of UNAWARE_SHADES) {
            const r = see(entry(row, f, s + ALERT_SHADE_OFFSET), v).Y / see(entry(row, f, s), v).Y;
            expect(r, `${f} ${s}→${s + ALERT_SHADE_OFFSET} in ${v}`).toBeGreaterThanOrEqual(ALERT_STEP);
          }
        }
      }
    });

    it('the warning cell (SIGNAL_WHITE ground, threat shade-0 ink) outshines every other cell by 0.1', () => {
      const cWarn = Math.max(...WARNING_GLYPHS.map(coverage)); // most ink = darkest warning
      for (const v of VIEWS) {
        const bg = see(entry(row, SIGNAL_WHITE_FAMILY, SIGNAL_WHITE_SHADE), v).Y;
        const brightest = MAX_COVERAGE * Math.max(...row.map((e) => see(e, v).Y));
        for (const f of THREAT) {
          const ink = see(entry(row, f, 0), v).Y;
          expect((1 - cWarn) * bg + cWarn * ink, `${f} warning in ${v}`).toBeGreaterThanOrEqual(brightest + WARNING_MARGIN);
        }
      }
    });

    it('must-distinguish pairs pass dEglyph ≥ 0.10 in N and ≥ 0.07 under P, D and T', () => {
      const threatLit = THREAT.flatMap((f) => shadesOf(row, f).filter((e) => e.shade >= FLOOR_LEVEL));
      const scenery = SCENERY.flatMap((f) => shadesOf(row, f));
      const fails = [
        ...closePairs({ name: 'threat vs scenery', a: threatLit, b: scenery }, DE_N, DE_SIM),
        ...closePairs({ name: 'projectile vs threat and scenery', a: shadesOf(row, 'projectile'), b: [...THREAT.flatMap((f) => shadesOf(row, f)), ...scenery] }, DE_N, DE_SIM),
        ...closePairs({ name: 'splatter vs threat', a: shadesOf(row, 'splatter'), b: threatLit }, DE_N, DE_SIM),
      ];
      for (const f of THREAT) {
        for (const s of UNAWARE_SHADES) {
          fails.push(...closePairs({ name: 'ALERT_STEP pair', a: [entry(row, f, s)], b: [entry(row, f, s + ALERT_SHADE_OFFSET)] }, DE_N, DE_SIM));
        }
      }
      expect(fails).toEqual([]);
    });

    it('one-shade light steps move a cell by less than the flash threshold at every glyph coverage', () => {
      let worst = 0;
      for (const v of VIEWS) {
        for (const f of PALETTE_FAMILIES) {
          for (let s = 0; s + 1 < SHADES; s++) {
            if (THREAT.includes(f) && s + 1 === ALERT_SHADE_OFFSET) continue; // 1 → 2 is the alert step, not a light step
            const dY = Math.abs(see(entry(row, f, s + 1), v).Y - see(entry(row, f, s), v).Y);
            for (const c of COVERAGES) worst = Math.max(worst, c * dY);
          }
        }
      }
      expect(worst).toBeLessThan(FLASH_STEP);
    });
  });
}

describe('glyph-backed pairs (reported, never failing)', () => {
  it('creature families among themselves are told apart by glyph; their closest pairs go to tests/.out/palette-report.txt', () => {
    const report: string[] = [];
    for (const [preset, row] of ROWS) {
      for (const v of SIM_VIEWS) {
        let m = Infinity;
        for (let i = 0; i < THREAT.length; i++) for (let j = i + 1; j < THREAT.length; j++) for (const s of UNAWARE_SHADES) m = Math.min(m, dE(entry(row, THREAT[i]!, s), entry(row, THREAT[j]!, s), v));
        report.push(`${preset} ${v}: creature min dE ${m.toFixed(3)}`);
      }
    }
    expect(report.length).toBe(ROWS.length * SIM_VIEWS.length);
    const out = new URL('../.out/', import.meta.url);
    mkdirSync(out, { recursive: true });
    writeFileSync(new URL('palette-report.txt', out), `${report.join('\n')}\n`);
  });
});

describe('hue rules (default palette)', () => {
  const row: Row = COLOR_META;
  const spec = (f: string) => PALETTE_SPEC.find((x) => x.family === f)!;
  const h = (f: string, s = 0): number => hue({ L: 0, a: see(entry(row, f as never, s), 'N').lab.a, b: see(entry(row, f as never, s), 'N').lab.b });

  it('threatA is orange (h 50–65°) and keeps C ≥ 0.10 at its unaware shades under P, D and T', () => {
    for (const s of UNAWARE_SHADES) {
      expect(h('threatA', s)).toBeGreaterThanOrEqual(50);
      expect(h('threatA', s)).toBeLessThanOrEqual(65);
      for (const v of SIM_VIEWS) expect(chroma(see(entry(row, 'threatA', s), v).lab), `threatA.${s} ${v}`).toBeGreaterThanOrEqual(SIM_MIN_C);
    }
  });

  it('threatB is magenta or rose (h 340–10°) with R/(R+G+B) < 0.75', () => {
    for (const e of shadesOf(row, 'threatB')) {
      const hb = h('threatB', e.shade);
      expect(hb >= 340 || hb <= 10, `threatB.${e.shade} h=${hb.toFixed(1)}`).toBe(true);
      expect(e.red).toBeLessThan(RED_HOT);
    }
  });

  it('threatC is the hue the CVD test picks: the worst-case distance from threatA and threatB, maximised', () => {
    const q = (rgb: Rgb): Rgb => {
      const b = rgb.map(linearToByte);
      return bytesToLinear(b[0]!, b[1]!, b[2]!);
    };
    const L = spec('threatC').L[0];
    const C = spec('threatC').C as number;
    const lab = (rgb: Rgb, v: string) => linearToOklab(v === 'N' ? rgb : simulate(v.toLowerCase() as 'p', rgb));
    const a = q(clipChroma(spec('threatA').L[0], spec('threatA').C as number, spec('threatA').h as number).rgb);
    const b = q(clipChroma(spec('threatB').L[0], spec('threatB').C as number, spec('threatB').h as number).rgb);
    const score = (hc: number): number => {
      const c = q(clipChroma(L, C, hc).rgb);
      return Math.min(...SIM_VIEWS.map((v) => Math.min(dEglyph(lab(c, v), lab(a, v)), dEglyph(lab(c, v), lab(b, v)))));
    };
    // A candidate holds the creature rules on its own: C ≥ 0.15 at both unaware
    // shades, and ALERT_STEP under every simulation.
    const Ls = spec('threatC').L;
    const Y = (rgb: Rgb, v: string): number => luminance(v === 'N' ? rgb : simulate(v.toLowerCase() as 'p', rgb));
    const holds = (hc: number): boolean =>
      UNAWARE_SHADES.every((s) => {
        const lo = clipChroma(Ls[s]!, C, hc);
        const hi = q(clipChroma(Ls[s + ALERT_SHADE_OFFSET]!, C, hc).rgb);
        return lo.C >= THREAT_MIN_C - 1e-6 && SIM_VIEWS.every((v) => Y(hi, v) / Y(q(lo.rgb), v) >= ALERT_STEP);
      });
    // Not yellow near the projectile's white (h 80–115°).
    const candidates = Array.from({ length: 72 }, (_, i) => i * 5).filter((x) => (x < 80 || x > 115) && holds(x));
    expect(candidates.length).toBeGreaterThan(10);
    const best = Math.max(...candidates.map(score));
    expect(score(spec('threatC').h as number)).toBeGreaterThanOrEqual(best - 0.002);
    expect(spec('threatC').h as number < 80 || (spec('threatC').h as number) > 115).toBe(true);
  });

  it('keys: blue, cyan and lavender, kept light, ≥ 0.10 apart in L at every shade', () => {
    const keyHue = { keyA: [230, 270], keyB: [180, 215], keyC: [280, 320] } as const;
    for (const k of KEYS) for (const e of shadesOf(row, k)) {
      const hk = h(k, e.shade);
      expect(hk, `${k}.${e.shade}`).toBeGreaterThanOrEqual(keyHue[k as keyof typeof keyHue][0]);
      expect(hk, `${k}.${e.shade}`).toBeLessThanOrEqual(keyHue[k as keyof typeof keyHue][1]);
    }
    for (let s = 0; s < SHADES; s++) {
      const Ls = KEYS.map((k) => see(entry(row, k, s), 'N').lab.L).sort((x, y) => x - y);
      for (let i = 1; i < Ls.length; i++) expect(Ls[i]! - Ls[i - 1]!, `shade ${s}`).toBeGreaterThanOrEqual(KEY_L_GAP - 1e-3);
    }
    expect(see(entry(row, 'keyA', 0), 'N').lab.L).toBeGreaterThanOrEqual(0.58); // never a saturated #0000FF-like blue (L 0.45)
  });

  it('pickups are green; splatter’s top shade is orange-hued (h 45–60°) for the damage ring', () => {
    for (const e of shadesOf(row, 'pickup')) expect(h('pickup', e.shade)).toBeGreaterThanOrEqual(120), expect(h('pickup', e.shade)).toBeLessThanOrEqual(160);
    expect(h('splatter', 3)).toBeGreaterThanOrEqual(45);
    expect(h('splatter', 3)).toBeLessThanOrEqual(60);
  });
});

describe('threat presets', () => {
  it('are default, deutan, protan and tritan; default is row 0 and each replaces only the 3 creature families', () => {
    expect([...THREAT_PRESETS]).toEqual(['default', 'deutan', 'protan', 'tritan']);
    const byPreset = new Map(ROWS);
    expect(byPreset.get('default')).toEqual(COLOR_META);
    for (const [preset, row] of ROWS) {
      expect(THREAT_PRESET_SPEC[preset].map((f) => f.family), preset).toEqual([...THREAT]);
      row.forEach((e, i) => {
        if (!THREAT.includes(e.family)) expect(e, `${preset} fg ${i}`).toBe(COLOR_META[i]);
      });
    }
  });

  it('each CVD preset separates the creature families better than the default under its simulation', () => {
    const minPair = (row: Row, v: 'P' | 'D' | 'T'): number => {
      let m = Infinity;
      for (let i = 0; i < 3; i++) for (let j = i + 1; j < 3; j++) for (const s of UNAWARE_SHADES) m = Math.min(m, dE(entry(row, THREAT[i]!, s), entry(row, THREAT[j]!, s), v));
      return m;
    };
    const rows = new Map(ROWS);
    for (const [preset, v] of [['protan', 'P'], ['deutan', 'D'], ['tritan', 'T']] as const) {
      expect(minPair(rows.get(preset)!, v), preset).toBeGreaterThan(minPair(rows.get('default')!, v));
    }
  });
});

describe('palette checks: negative controls', () => {
  const red = { ...COLOR_META[24]!, red: 0.81 };
  const planted: Row = COLOR_META.map((e) => (e.fg === 24 ? red : e));

  it('the red lint FAILS a planted saturated red', () => {
    expect(saturatedRed(planted, PALETTE_FAMILIES, RED_ANY)).toEqual([`${red.family}.${red.shade} red=0.810`]);
  });

  it('the pair check FAILS a threat shade equal to a scenery shade', () => {
    const stone = entry(COLOR_META, 'stone', 3);
    const fails = closePairs({ name: 'planted', a: [{ ...entry(COLOR_META, 'threatA', 0), lab: stone.lab, p: stone.p, d: stone.d, t: stone.t }], b: [stone] }, DE_N, DE_SIM);
    expect(fails.length).toBe(SIM_VIEWS.length);
  });

  it('FLOOR_LEVEL moves up when shade 0 is too dark', () => {
    const dark = COLOR_META.map((e) => (THREAT.includes(e.family) && e.shade === 0 ? { ...e, Y: 0.05, p: [0.05, ...e.p.slice(1)] as unknown as typeof e.p } : e));
    expect(lowestShadeAtLeast(dark, THREAT, minY(CONTRAST_FLOOR))).toBe(1);
  });
});
