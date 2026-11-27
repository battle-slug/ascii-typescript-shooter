// Palette v0 (task 1.2; plan: "Palette", "Lighting and visibility"). The tests
// are the contract; the OKLCH values in typeset/palette.spec.ts are starting
// values that may move as long as these hold. Everything is measured on the
// 8-bit colours the GPU actually samples (tests/palette/palette.meta.gen.ts),
// in normal vision (N), under protan (P), deutan (D) and tritan (T) simulation,
// and in the mono row. Every rule runs on every threat preset's row (row 2).
//
// The hurt family (fg 36-39; R6, R9, R10) has one job per shade: the tint on
// a hit creature (shade 3), a hit warning's ink (shade 1) and the frame
// border's dark red (shade 0). Its in-place bounds (R14) are luminance rules,
// run per drawn row (views.ts drawnRows): colour, mono, the three presets and
// the three `?cvd=` rows, as the flash checker judges a frame.

import { mkdirSync, writeFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { FG_COUNT } from '../../src/core/cells/buffer.ts';
import { PALETTE_FAMILIES, type PaletteFamily } from '../../src/core/cells/roles.ts';
import { DEFAULT_RENDER_OPTIONS, optionBits, withOptions } from '../../src/core/options.ts';
import { LINTEL, POST_LEFT, POST_RIGHT, SIGN_FG, SIGN_GLYPH } from '../../src/core/render/door-look.ts';
import { PAL_W } from '../../src/core/render/gpu-layout.ts';
import { headroomGain, lumaForOptionBits, maxSurfaceLuminance } from '../../src/core/replay/flash-check.ts';
import { ALERT_STEP, FLOOR_LEVEL } from '../../src/core/tuning.ts';
import { BORDER_FG, COLOR_RGB, COLOR_Y16, CVD_KINDS, CVD_RGB, Family, HURT_FG0, HURT_TINT, HURT_WARN, MONO_RGB } from '../../src/core/typeset/palette.gen.ts';
import { cvdRow, paletteRowFor, paletteTexture } from '../../src/core/typeset/palette.ts';
import { ALERT_SHADE_OFFSET, FAMILY_COUNT, PALETTE_SPEC, SHADES, SIGNAL_WHITE_FAMILY, SIGNAL_WHITE_SHADE, THREAT_PRESET_SPEC, THREAT_PRESETS, UNAWARE_SHADES } from '../../src/core/typeset/palette.spec.ts';
import { buildPalette } from '../../tools/gen-palette.ts';
import { bytesToLinear, chroma, contrastOnBlack, hue, redRatio, type Rgb } from '../../tools/lib/color.ts';
import {
  ALERTED_LETTER,
  BAND_MAX_COVERAGE,
  BAND_MIN_COVERAGE,
  bandGap,
  bodyBand,
  borderContrast,
  borderY,
  closePairs,
  COLOR_META,
  COVERAGES,
  coverage,
  CREATURE,
  dE,
  drawnRows,
  drawnY,
  entry,
  entryGap,
  familyId,
  headroomPins,
  HURT,
  HURT_BORDER_SHADE,
  HURT_TINT_SHADE,
  HURT_WARN_SHADE,
  hurtLadder,
  hurtRed,
  INK_BAND,
  isCvdRow,
  letterBound,
  lowestShadeAtLeast,
  MAX_COVERAGE,
  maxSurfaceOf,
  plant,
  plantBytes,
  RESERVED,
  ROWS,
  saturatedRed,
  SCENERY,
  tintGaps,
  tintVsScenery,
  tintVsSpecies,
  warningMargin,
  see,
  shadesOf,
  SIGNAL,
  SIM_VIEWS,
  SPECIES,
  VIEWS,
  WARN_COVERAGE,
  WARNING_GLYPHS,
  warnInkChange,
  warnInkStep,
  KEYS,
  type DrawnRow,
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
/** Fresh splatter (splatter's top shade) stays bright enough to read in every view (plan task 2.6). */
const FRESH_SPLATTER_MIN_Y = 0.18;
const WARNING_MARGIN = 0.1;
const RED_ANY = 0.8;
const RED_HOT = 0.75;
const KEY_L_GAP = 0.1;
/** The flash checker's transition threshold (plan: "Flash safety", step 2). */
const FLASH_STEP = 0.1;
/**
 * The creature cells' in-place margin (R14): a creature cell changes in place at a hit's or a light step's rate, so
 * its change stays under FLASH_STEP with room to spare. It is theirs alone: door cells, which change in place once
 * per opening, are held to FLASH_STEP itself (the door cells' row model below).
 */
const IN_PLACE_MAX = 0.095;
/** The border's luminance: under FLASH_STEP, so lifting a black pixel to it never makes a transition (R14). */
const BORDER_MAX_Y = 0.095;
/** The border's visibility floor against black, in the colour, mono and preset rows (R9). */
const BORDER_CONTRAST = 2.5;
const BORDER_HUE = [15, 35] as const;
/** Hurt's hue at shades 1-3, around sRGB red's 29°. */
const HURT_HUE = [20, 35] as const;
/** A hit warning's ink sits this far below species shade 0 in mono L, so the warning's grey changes on a hit (R6, R11). */
const MONO_WARN_STEP = 0.1;
/** The colours the user approved (2026-11-24): the tint #ff9181 (#b4b4b4 in mono), the border #813939; and the warning ink. */
const HURT_COLOURS = { tint: ['ff9181', 'b4b4b4'], warn: ['b96559', '808080'], border: ['813939', '525252'] } as const;
/** The headroom gain's pins: the brightest surface cell and the gain, from splatter's top shade (flash-check.ts headroomGain). */
const HEADROOM_PINS = { colour: [0.0552, 18.13], mono: [0.056, 17.86] } as const;

const minY = (c: number): number => 0.05 * c - 0.05;
const DRAWN = drawnRows();
const hex = (rgb: ArrayLike<number>): string => Array.from(rgb, (v) => v.toString(16).padStart(2, '0')).join('');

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
    it('lightness bands: scenery and the species within ±0.02 of their targets (N, mono), signal ≥ 0.97 in every view', () => {
      const bad: string[] = [];
      for (const v of VIEWS) {
        for (const f of SIGNAL) for (const e of shadesOf(row, f)) if (see(e, v).lab.L < SIGNAL_MIN_L) bad.push(`${f}.${e.shade} ${v} L=${see(e, v).lab.L.toFixed(3)}`);
        // Under P, D and T the bands are held by their gaps (next test): a hot hue's L moves by up to 0.07 there.
        if (v !== 'N' && v !== 'mono') continue;
        for (const f of SCENERY) shadesOf(row, f).forEach((e, s) => Math.abs(see(e, v).lab.L - SCENERY_L[s]!) > BAND_TOL && bad.push(`${f}.${s} ${v} L=${see(e, v).lab.L.toFixed(3)}`));
        for (const f of SPECIES) shadesOf(row, f).forEach((e, s) => Math.abs(see(e, v).lab.L - THREAT_L[s]!) > BAND_TOL && bad.push(`${f}.${s} ${v} L=${see(e, v).lab.L.toFixed(3)}`));
      }
      expect(bad).toEqual([]);
    });

    it('band gaps: species − scenery ≥ 0.06 and signal − species ≥ 0.04 in N, P, D, T and mono', () => {
      for (const v of VIEWS) {
        expect(bandGap(row, SCENERY, SPECIES, v), `species − scenery in ${v}`).toBeGreaterThanOrEqual(GAP_THREAT_SCENERY);
        expect(bandGap(row, SPECIES, SIGNAL, v), `signal − species in ${v}`).toBeGreaterThanOrEqual(GAP_SIGNAL_THREAT);
      }
    });

    it('chroma: scenery muted (C ≤ 0.05), projectile near-white (C ≤ 0.04), unaware creatures C ≥ 0.15', () => {
      for (const f of SCENERY) for (const e of shadesOf(row, f)) expect(chroma(see(e, 'N').lab), `${f}.${e.shade}`).toBeLessThanOrEqual(SCENERY_MAX_C + 1e-3);
      for (const e of shadesOf(row, 'projectile')) expect(chroma(see(e, 'N').lab), `projectile.${e.shade}`).toBeLessThanOrEqual(PROJECTILE_MAX_C + 1e-3);
      for (const f of SPECIES) for (const s of UNAWARE_SHADES) expect(chroma(see(entry(row, f, s), 'N').lab), `${f}.${s}`).toBeGreaterThanOrEqual(THREAT_MIN_C - 2e-3);
    });

    it('no saturated red: no entry at R/(R+G+B) ≥ 0.8; splatter and hurt (the hit cues and the border) under 0.75', () => {
      expect(saturatedRed(row, PALETTE_FAMILIES, RED_ANY)).toEqual([]);
      expect(saturatedRed(row, ['splatter', HURT], RED_HOT)).toEqual([]);
    });

    it('FLOOR_LEVEL is the lowest species shade with ≥ 3:1 against black, the minimum over N, P, D and T', () => {
      expect(lowestShadeAtLeast(row, SPECIES, minY(CONTRAST_FLOOR))).toBe(FLOOR_LEVEL);
      expect(UNAWARE_SHADES).toContain(FLOOR_LEVEL); // an unaware creature may sit at the floor
    });

    it('luminance floors for glyphs read by shape, in every view', () => {
      const bad: string[] = [];
      for (const v of VIEWS) {
        for (const f of SPECIES) {
          const e = entry(row, f, FLOOR_LEVEL + ALERT_SHADE_OFFSET);
          if (contrastOnBlack(see(e, v).Y) < CONTRAST_SHAPE) bad.push(`alerted ${f}.${e.shade} ${v}`);
        }
        for (const f of RESERVED) if (contrastOnBlack(see(entry(row, f, 0), v).Y) < CONTRAST_SHAPE) bad.push(`dimmest ${f} ${v}`);
        if (see(entry(row, 'splatter', 3), v).Y < FRESH_SPLATTER_MIN_Y) bad.push(`fresh splatter ${v}`);
      }
      expect(bad).toEqual([]);
    });

    it('ALERT_STEP: Y(unaware + 2) / Y(unaware) ≥ ALERT_STEP for every species family, in every view', () => {
      expect(ALERT_SHADE_OFFSET).toBe(2);
      for (const v of VIEWS) {
        for (const f of SPECIES) {
          for (const s of UNAWARE_SHADES) {
            const r = see(entry(row, f, s + ALERT_SHADE_OFFSET), v).Y / see(entry(row, f, s), v).Y;
            expect(r, `${f} ${s}→${s + ALERT_SHADE_OFFSET} in ${v}`).toBeGreaterThanOrEqual(ALERT_STEP);
          }
        }
      }
    });

    it('the warning cell (SIGNAL_WHITE ground; species shade-0 ink, or hurt’s warning ink while hit) outshines every other cell by 0.1', () => {
      const cWarn = Math.max(...WARNING_GLYPHS.map(coverage)); // most ink = darkest warning
      for (const v of VIEWS) {
        const bg = see(entry(row, SIGNAL_WHITE_FAMILY, SIGNAL_WHITE_SHADE), v).Y;
        const brightest = MAX_COVERAGE * Math.max(...row.map((e) => see(e, v).Y));
        for (const ink of [...SPECIES.map((f) => entry(row, f, 0)), entry(row, HURT, HURT_WARN_SHADE)]) {
          expect((1 - cWarn) * bg + cWarn * see(ink, v).Y, `${ink.family}.${ink.shade} warning in ${v}`).toBeGreaterThanOrEqual(brightest + WARNING_MARGIN);
        }
      }
    });

    it('must-distinguish pairs pass dEglyph ≥ 0.10 in N and ≥ 0.07 under P, D and T', () => {
      const speciesLit = SPECIES.flatMap((f) => shadesOf(row, f).filter((e) => e.shade >= FLOOR_LEVEL));
      const scenery = SCENERY.flatMap((f) => shadesOf(row, f));
      const fails = [
        ...closePairs({ name: 'species vs scenery', a: speciesLit, b: scenery }, DE_N, DE_SIM),
        ...closePairs({ name: 'projectile vs creature colours and scenery', a: shadesOf(row, 'projectile'), b: [...CREATURE.flatMap((f) => shadesOf(row, f)), ...scenery] }, DE_N, DE_SIM),
        ...closePairs({ name: 'splatter vs species', a: shadesOf(row, 'splatter'), b: speciesLit }, DE_N, DE_SIM),
      ];
      for (const f of SPECIES) {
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
            if ((SPECIES as readonly string[]).includes(f) && s + 1 === ALERT_SHADE_OFFSET) continue; // 1 → 2 is the alert step, not a light step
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
  it('the species are told apart by glyph, and the tint from an unaware creature by case and pose; their closest pairs go to tests/.out/palette-report.txt', () => {
    const report: string[] = [];
    for (const [preset, row] of ROWS) {
      for (const v of SIM_VIEWS) {
        let m = Infinity;
        for (let i = 0; i < SPECIES.length; i++) for (let j = i + 1; j < SPECIES.length; j++) for (const s of UNAWARE_SHADES) m = Math.min(m, dE(entry(row, SPECIES[i]!, s), entry(row, SPECIES[j]!, s), v));
        report.push(`${preset} ${v}: creature min dE ${m.toFixed(3)}`);
      }
      for (const v of VIEWS) {
        const tint = entry(row, HURT, HURT_TINT_SHADE);
        const m = Math.min(...SPECIES.flatMap((f) => UNAWARE_SHADES.map((s) => dE(tint, entry(row, f, s), v))));
        report.push(`${preset} ${v}: tint vs unaware species min dE ${m.toFixed(3)}`);
      }
    }
    expect(report.length).toBe(ROWS.length * (SIM_VIEWS.length + VIEWS.length));
    const out = new URL('../.out/', import.meta.url);
    mkdirSync(out, { recursive: true });
    writeFileSync(new URL('palette-report.txt', out), `${report.join('\n')}\n`);
  });
});

describe('hue rules (default palette)', () => {
  const row: Row = COLOR_META;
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

  it('pickups are green; splatter’s top shade is orange-hued (h 45–60°), fresh splatter', () => {
    for (const e of shadesOf(row, 'pickup')) expect(h('pickup', e.shade)).toBeGreaterThanOrEqual(120), expect(h('pickup', e.shade)).toBeLessThanOrEqual(160);
    expect(h('splatter', 3)).toBeGreaterThanOrEqual(45);
    expect(h('splatter', 3)).toBeLessThanOrEqual(60);
  });
});

describe('threat presets', () => {
  it('are default, deutan, protan and tritan; default is row 0 and each replaces only the creature entries', () => {
    expect([...THREAT_PRESETS]).toEqual(['default', 'deutan', 'protan', 'tritan']);
    const byPreset = new Map(ROWS);
    expect(byPreset.get('default')).toEqual(COLOR_META);
    for (const [preset, row] of ROWS) {
      expect(THREAT_PRESET_SPEC[preset].map((f) => f.family), preset).toEqual([...CREATURE]);
      row.forEach((e, i) => {
        if (!CREATURE.includes(e.family)) expect(e, `${preset} fg ${i}`).toBe(COLOR_META[i]);
      });
    }
  });

  it('every preset lists hurt as row 0 does, so a preset never changes a hit cue or the border', () => {
    const hurt = PALETTE_SPEC.find((f) => f.family === HURT);
    for (const [preset, row] of ROWS) {
      expect(THREAT_PRESET_SPEC[preset].find((f) => f.family === HURT), preset).toEqual(hurt);
      expect(shadesOf(row, HURT).map((e) => e.rgb8), preset).toEqual(shadesOf(COLOR_META, HURT).map((e) => e.rgb8));
    }
  });

  it('each CVD preset separates the species better than the default under its simulation', () => {
    const minPair = (row: Row, v: 'P' | 'D' | 'T'): number => {
      let m = Infinity;
      for (let i = 0; i < SPECIES.length; i++) for (let j = i + 1; j < SPECIES.length; j++) for (const s of UNAWARE_SHADES) m = Math.min(m, dE(entry(row, SPECIES[i]!, s), entry(row, SPECIES[j]!, s), v));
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
    const dark = COLOR_META.map((e) => ((SPECIES as readonly string[]).includes(e.family) && e.shade === 0 ? { ...e, Y: 0.05, p: [0.05, ...e.p.slice(1)] as unknown as typeof e.p } : e));
    expect(lowestShadeAtLeast(dark, SPECIES, minY(CONTRAST_FLOOR))).toBe(1);
  });
});

// ---------------------------------------------------------------------------
// The hurt family

describe('the hurt family: one job per shade', () => {
  it('names its jobs in the spec: the border shade 0, a hit warning’s ink shade 1, the tint shade 3; shade 2 has none', () => {
    expect(PALETTE_FAMILIES[familyId(HURT)]).toBe('hurt');
    expect(familyId(HURT)).toBe(familyId('threatB') + 1); // family 9, the creature entries' last
    expect([HURT_BORDER_SHADE, HURT_WARN_SHADE, HURT_TINT_SHADE]).toEqual([0, 1, 3]);
  });

  it('derives its fg values from the jobs (palette.gen.ts): HURT_FG0 + shade', () => {
    expect(HURT_FG0).toBe(Family.hurt * SHADES);
    expect(BORDER_FG).toBe(HURT_FG0 + HURT_BORDER_SHADE);
    expect(HURT_WARN).toBe(HURT_FG0 + HURT_WARN_SHADE);
    expect(HURT_TINT).toBe(HURT_FG0 + HURT_TINT_SHADE);
    expect([HURT_FG0, BORDER_FG, HURT_WARN, HURT_TINT]).toEqual([36, 36, 37, 39]);
  });

  it('draws the colours the user approved, in colour and in mono', () => {
    const at = (fg: number): [string, string] => [hex(COLOR_RGB.subarray(fg * 3, fg * 3 + 3)), hex(MONO_RGB.subarray(fg * 3, fg * 3 + 3))];
    expect({ tint: at(HURT_TINT), warn: at(HURT_WARN), border: at(BORDER_FG) }).toEqual(HURT_COLOURS);
  });

  it('reads its bounds’ coverages from the font: M 22/72, P 17/72, the ink band 5–12/72, the densest warning glyph 22/72', () => {
    expect([coverage(ALERTED_LETTER.threatA), coverage(ALERTED_LETTER.threatB)].map((c) => c * 72)).toEqual([22, 17]);
    expect([ALERTED_LETTER.threatA, ALERTED_LETTER.threatB]).toEqual(['M', 'P']);
    expect([BAND_MIN_COVERAGE * 72, BAND_MAX_COVERAGE * 72]).toEqual([5, 12]);
    expect(INK_BAND).toHaveLength(10);
    expect(WARN_COVERAGE * 72).toBe(22);
  });
});

describe('the rows a frame is drawn with', () => {
  it('are the texture rows paletteTexture uploads, judged with the flash checker’s luminance (lumaForOptionBits)', () => {
    expect(DRAWN.map((r) => r.name)).toEqual(['colour', 'mono', 'deutan preset', 'protan preset', 'tritan preset', '?cvd=p', '?cvd=d', '?cvd=t']);
    for (const r of DRAWN) {
      const o = withOptions(DEFAULT_RENDER_OPTIONS, r.options);
      const tex = paletteTexture(o.threatPreset, o.cvd === null ? null : cvdRow(o.cvd));
      const row = paletteRowFor(o);
      const Y = lumaForOptionBits(optionBits(o));
      for (let fg = 0; fg < PAL_W; fg++) {
        const o4 = (row * PAL_W + fg) * 4;
        expect([...tex.subarray(o4, o4 + 3)], `${r.name} fg ${fg}`).toEqual([...r.rgb8[fg]!]);
        expect(r.Y[fg]!, `${r.name} fg ${fg}`).toBeCloseTo(Y[fg]!, 9);
      }
    }
  });
});

for (const r of DRAWN) {
  describe(`hurt in the ${r.name} row`, () => {
    it('the tint (hurt shade 3): an alerted letter spans at most 0.095 over {species shade 2, species shade 3, the tint}, through any light step', () => {
      expect(letterBound(r, IN_PLACE_MAX)).toEqual([]);
    });

    it('the tint: a body cell spans at most 0.095 over the same set, its band glyph changing too (densest × max − sparsest × min)', () => {
      expect(bodyBand(r, IN_PLACE_MAX)).toEqual([]);
    });

    it('a hit warning’s ink (hurt shade 1): the warning cell changes by at most 0.095', () => {
      expect(warnInkChange(r, IN_PLACE_MAX)).toEqual([]);
    });

    it('the border (hurt shade 0): Y at most 0.095, so it lifts a black pixel by less than a flash’s step', () => {
      expect(borderY(r, BORDER_MAX_Y)).toEqual([]);
    });

    if (!isCvdRow(r)) {
      it('the border: at least 2.5:1 against black', () => {
        expect(borderContrast(r, BORDER_CONTRAST)).toEqual([]);
      });
    }

    if (r.name === 'mono') {
      it('a hit warning’s ink is at least 0.1 below species shade 0 in L, so the warning’s grey changes on a hit', () => {
        expect(warnInkStep(r, MONO_WARN_STEP)).toEqual([]);
      });
    }

    // In every row, not only colour and mono (whose order the mono row and the tone ladder read): a simulation can
    // darken one shade past the next (the negative control below breaks it under ?cvd=p alone).
    it('hurt’s L increases strictly by shade, as this row draws it (the mono row and the tone ladder order shades by it)', () => {
      expect(hurtLadder(r)).toEqual([]);
    });

    it('every hurt shade stays under RED_HOT (0.75)', () => {
      expect(hurtRed(r, RED_HOT)).toEqual([]);
    });

    it('the tint clears scenery by 0.06 in L and sits 0.04 under signal', () => {
      expect(tintGaps(r, GAP_THREAT_SCENERY, GAP_SIGNAL_THREAT)).toEqual([]);
    });

    it(`the tint is ≥ ${isCvdRow(r) ? DE_SIM : DE_N} from every scenery entry by dEglyph`, () => {
      expect(tintVsScenery(r, isCvdRow(r) ? DE_SIM : DE_N)).toEqual([]);
    });

    if (!isCvdRow(r) && r.name !== 'mono') {
      it('the tint is ≥ 0.10 from its species at shades 2–3 by dEglyph: a hit visibly changes an alerted creature', () => {
        expect(tintVsSpecies(r, DE_N)).toEqual([]);
      });
    }

    it('the warning cell outshines every other cell by 0.1, with species shade-0 ink and with hurt’s warning ink', () => {
      expect(warningMargin(r, WARNING_MARGIN)).toEqual([]);
    });
  });
}

for (const [preset, row] of ROWS) {
  describe(`hurt in the threat preset ${preset} row’s views`, () => {
    const tint = entry(row, HURT, HURT_TINT_SHADE);
    const scenery = SCENERY.flatMap((f) => shadesOf(row, f));

    it('the tint clears scenery by 0.06 in L and sits 0.04 under signal, in N, P, D, T and mono', () => {
      for (const v of VIEWS) {
        expect(entryGap(scenery, [tint], v), `tint − scenery in ${v}`).toBeGreaterThanOrEqual(GAP_THREAT_SCENERY);
        expect(entryGap([tint], SIGNAL.flatMap((f) => shadesOf(row, f)), v), `signal − tint in ${v}`).toBeGreaterThanOrEqual(GAP_SIGNAL_THREAT);
      }
    });

    it('the tint is ≥ 0.10 (N) and ≥ 0.07 (P, D, T) from every scenery entry by dEglyph, and ≥ 0.10 (N) from its species at shades 2–3', () => {
      const fails = closePairs({ name: 'tint vs scenery', a: [tint], b: scenery }, DE_N, DE_SIM);
      for (const f of SPECIES) {
        for (const s of [2, 3]) {
          const d = dE(tint, entry(row, f, s), 'N');
          if (d < DE_N) fails.push(`tint vs ${f}.${s} in N: dE=${d.toFixed(3)} < ${DE_N}`);
        }
      }
      expect(fails).toEqual([]);
    });

    it('hue: shades 1–3 at 20–35°, the border at 15–35°', () => {
      const h = (s: number): number => hue({ L: 0, a: see(entry(row, HURT, s), 'N').lab.a, b: see(entry(row, HURT, s), 'N').lab.b });
      for (const s of [1, 2, 3]) {
        expect(h(s), `hurt.${s}`).toBeGreaterThanOrEqual(HURT_HUE[0]);
        expect(h(s), `hurt.${s}`).toBeLessThanOrEqual(HURT_HUE[1]);
      }
      expect(h(HURT_BORDER_SHADE), 'the border').toBeGreaterThanOrEqual(BORDER_HUE[0]);
      expect(h(HURT_BORDER_SHADE), 'the border').toBeLessThanOrEqual(BORDER_HUE[1]);
    });
  });
}

describe('splatter and the headroom gain (hurt draws the border, so neither moves)', () => {
  const at = (bytes: Uint8Array | Uint16Array, fg0: number, per: number): number[] => [...bytes.subarray(fg0 * per, (fg0 + SHADES) * per)];
  const SPLATTER = familyId('splatter') * SHADES;

  it('splatter’s entries are unchanged, byte for byte: its spec, colour, mono, Y and ?cvd= bytes', () => {
    expect(PALETTE_SPEC.find((f) => f.family === 'splatter')).toEqual({ family: 'splatter', h: [35, 40, 45, 58], C: [0.05, 0.05, 0.05, 0.045], L: [0.28, 0.38, 0.48, 0.585] });
    expect(at(COLOR_RGB, SPLATTER, 3)).toEqual([62, 31, 23, 89, 57, 46, 118, 85, 70, 145, 118, 98]);
    expect(at(MONO_RGB, SPLATTER, 3)).toEqual([41, 41, 41, 66, 66, 66, 93, 93, 93, 124, 124, 124]);
    expect(at(COLOR_Y16, SPLATTER, 1)).toEqual([1354, 3439, 7072, 13014]);
    const cvd = (k: (typeof CVD_KINDS)[number]): number[] => at(CVD_RGB, CVD_KINDS.indexOf(k) * PAL_W + SPLATTER, 3);
    expect(cvd('p')).toEqual([36, 36, 23, 62, 62, 46, 89, 89, 70, 121, 121, 98]);
    expect(cvd('d')).toEqual([43, 43, 22, 68, 68, 45, 96, 96, 69, 127, 127, 97]);
    expect(cvd('t')).toEqual([63, 29, 34, 90, 55, 59, 120, 83, 86, 147, 115, 118]);
  });

  it('maxSurfaceLuminance and headroomGain stay pinned: 0.0552 and 18.13 in colour, 0.0560 and 17.86 in mono', () => {
    // The pins' check measures as the checker does (tied here), so a planted row runs through it too.
    for (const [name, palette] of [['colour', 'color'], ['mono', 'mono']] as const) {
      expect(maxSurfaceOf(DRAWN.find((r) => r.name === name)!), `${name}: the pins' measure is the checker's`).toBeCloseTo(maxSurfaceLuminance(palette), 9);
    }
    expect(headroomPins(DRAWN, HEADROOM_PINS)).toEqual([]);
    expect(maxSurfaceLuminance('color'), 'colour: brightest surface cell').toBeCloseTo(HEADROOM_PINS.colour[0], 4);
    expect(headroomGain('color'), 'colour: headroom gain').toBeCloseTo(HEADROOM_PINS.colour[1], 2);
    expect(maxSurfaceLuminance('mono'), 'mono: brightest surface cell').toBeCloseTo(HEADROOM_PINS.mono[0], 4);
    expect(headroomGain('mono'), 'mono: headroom gain').toBeCloseTo(HEADROOM_PINS.mono[1], 2);
  });
});

describe('hurt rules: negative controls', () => {
  it('the two-shade tint (hurt 2 drawn in dim light) FAILS the letter bound under ?cvd=p (0.1086) and in the deutan preset', () => {
    expect(DRAWN.flatMap((r) => letterBound(r, IN_PLACE_MAX, [2, HURT_TINT_SHADE]))).toEqual([
      "deutan preset: threatA's letter M spans 0.0959 > 0.095",
      "?cvd=p: threatA's letter M spans 0.1086 > 0.095",
    ]);
  });

  it('hurt.3 planted at L 0.62 FAILS the letter bound, in every row', () => {
    const fails = drawnRows(plant(HURT, { 3: { L: 0.62 } })).flatMap((r) => letterBound(r, IN_PLACE_MAX));
    expect(fails).toHaveLength(DRAWN.length * SPECIES.length);
    expect(fails).toContain("colour: threatA's letter M spans 0.1457 > 0.095");
    expect(fails).toContain("?cvd=p: threatA's letter M spans 0.1526 > 0.095");
  });

  it('hurt.3 planted at L 0.70 FAILS the body band in the protan preset (and the tritan, whose species are the same)', () => {
    expect(drawnRows(plant(HURT, { 3: { L: 0.7 } })).flatMap((r) => bodyBand(r, IN_PLACE_MAX))).toEqual([
      "protan preset: threatB's body band spans 0.0981 > 0.095",
      "tritan preset: threatB's body band spans 0.0981 > 0.095",
    ]);
  });

  it('hurt.2 planted grey (C 0) at its L FAILS the ladder under ?cvd=p alone: colour, mono and the presets still rise, protan darkens the tint below it', () => {
    expect(drawnRows(plant(HURT, { 2: { C: 0 } })).flatMap((r) => hurtLadder(r))).toEqual(['?cvd=p: hurt.3 L 0.7037 ≤ hurt.2 L 0.7444']);
  });

  it('hurt.1 planted at species shade 0’s L (0.725) FAILS the mono warning rule', () => {
    const mono = drawnRows(plant(HURT, { [HURT_WARN_SHADE]: { L: 0.725 } })).find((r) => r.name === 'mono')!;
    expect(warnInkStep(mono, MONO_WARN_STEP)).toEqual(['mono: hurt.1 is 0.000 below threatA.0 in L < 0.1', 'mono: hurt.1 is 0.000 below threatB.0 in L < 0.1']);
  });

  it('a hurt entry of #ff2a2a FAILS RED_ANY and RED_HOT', () => {
    const fg = HURT_TINT;
    const bytes: Rgb = [0xff, 0x2a, 0x2a];
    const lint = COLOR_META.map((e) => (e.fg === fg ? { ...e, rgb8: bytes, red: redRatio(bytesToLinear(...bytes)) } : e));
    expect(saturatedRed(lint, PALETTE_FAMILIES, RED_ANY)).toEqual(['hurt.3 red=0.956']);
    expect(saturatedRed(lint, ['splatter', HURT], RED_HOT)).toEqual(['hurt.3 red=0.956']);
    const rows = drawnRows(plantBytes(buildPalette(), fg, bytes));
    expect(rows.flatMap((r) => hurtRed(r, RED_ANY))).toContain('colour: hurt.3 red=0.956 ≥ 0.8');
    expect(rows.flatMap((r) => hurtRed(r, RED_HOT))).toContain('protan preset: hurt.3 red=0.956 ≥ 0.75');
  });

  it('a border (hurt.0) of today’s splatter.2 (#765546, Y 0.108) FAILS the border’s Y rule', () => {
    const s = PALETTE_SPEC.find((f) => f.family === 'splatter')!;
    const rows = drawnRows(plant(HURT, { [HURT_BORDER_SHADE]: { L: s.L[2], C: (s.C as readonly number[])[2]!, h: (s.h as readonly number[])[2]! } }));
    expect(hex(rows[0]!.rgb8[BORDER_FG]!)).toBe('765546');
    expect(rows.flatMap((r) => borderY(r, BORDER_MAX_Y))).toContain('colour: the border (hurt.0) has Y 0.1079 > 0.095');
  });

  it('the tint planted at fresh splatter’s colour FAILS its gap and distance from scenery; at the gunner’s alerted colour, its distance from the species', () => {
    const s = PALETTE_SPEC.find((f) => f.family === 'splatter')!;
    const dull = drawnRows(plant(HURT, { [HURT_TINT_SHADE]: { L: s.L[3], C: (s.C as readonly number[])[3]!, h: (s.h as readonly number[])[3]! } })).find((r) => r.name === 'colour')!;
    expect(tintGaps(dull, GAP_THREAT_SCENERY, GAP_SIGNAL_THREAT)).toEqual(['colour: the tint clears scenery by 0.000 in L < 0.06']);
    expect(tintVsScenery(dull, DE_N)).toContain('colour: the tint vs splatter.3: dE=0.000 < 0.1');
    const a = PALETTE_SPEC.find((f) => f.family === 'threatA')!;
    const orange = drawnRows(plant(HURT, { [HURT_TINT_SHADE]: { L: a.L[3], C: a.C as number, h: a.h as number } })).find((r) => r.name === 'colour')!;
    expect(tintVsSpecies(orange, DE_N)).toContain('colour: the tint vs threatA.3: dE=0.000 < 0.1');
  });

  it('a planted splatter.3 change moves the pinned headroom gain', () => {
    expect(headroomPins(drawnRows(plant('splatter', { 3: { L: 0.62 } })), HEADROOM_PINS)).toEqual([
      'colour: brightest surface cell 0.0652, pinned 0.0552',
      'colour: headroom gain 15.33, pinned 18.13',
      'mono: brightest surface cell 0.0662, pinned 0.0560',
      'mono: headroom gain 15.10, pinned 17.86',
    ]);
  });
});

describe('door cells (render/door-look.ts): under FLASH_STEP in every drawn row', () => {
  /**
   * Every cell the door look draws, as [glyph, family, shades]: a plain door's sign `=`, a switch's `^` in tech and a
   * lift's `~` in metal, the posts `[ ]` and the lintel `_` in wood, each at every shade (they follow the light), and
   * each key's sign at its one entry in every light.
   */
  type DoorCell = readonly [glyph: string, family: PaletteFamily, shades: readonly number[]];
  const ch = (g: number): string => String.fromCharCode(0x20 + g);
  const ALL_SHADES = [0, 1, 2, 3] as const;
  const doorCells = (signFg: readonly number[]): DoorCell[] => [
    [ch(SIGN_GLYPH[0]!), PALETTE_FAMILIES[signFg[0]! >> 2]!, ALL_SHADES],
    ...[1, 2, 3].map((k): DoorCell => [ch(SIGN_GLYPH[k]!), PALETTE_FAMILIES[signFg[k]! >> 2]!, [signFg[k]! & 3]]),
    ...[4, 5].map((k): DoorCell => [ch(SIGN_GLYPH[k]!), PALETTE_FAMILIES[signFg[k]! >> 2]!, ALL_SHADES]),
    ...[POST_LEFT, POST_RIGHT, LINTEL].map((g): DoorCell => [ch(g), 'wood', ALL_SHADES]),
  ];
  /** The brightest door cell of a drawn row (coverage × Y, the flash checker's cell model) and every cell at or over FLASH_STEP, or with no luminance. */
  function brightest(r: DrawnRow, cs: readonly DoorCell[]): { name: string; L: number; over: string[] } {
    let best = { name: '', L: -1 };
    const over: string[] = [];
    for (const [g, f, shades] of cs) {
      for (const s of shades) {
        const L = coverage(g) * drawnY(r, f, s);
        if (L > best.L) best = { name: `${g} ${f}.${s}`, L };
        if (!(L < FLASH_STEP)) over.push(`${r.name}: ${g} ${f}.${s} ${L.toFixed(4)}`);
      }
    }
    return { ...best, over };
  }

  it('the posts and the lintel are wood, the plain sign wood, the keys’ signs their keys’ families, a switch’s tech and a lift’s metal: the cells the model covers', () => {
    expect(SIGN_FG.map((fg: number) => PALETTE_FAMILIES[fg >> 2])).toEqual(['wood', 'keyA', 'keyB', 'keyC', 'tech', 'metal']);
    expect(SIGN_GLYPH.map(ch).join('')).toBe('=!?&^~');
    for (const k of [0, 4, 5]) expect(SIGN_FG[k]! & 3, `${ch(SIGN_GLYPH[k]!)}: shade 0, the light adding its shade`).toBe(0);
    expect(doorCells(SIGN_FG).map(([g, f]) => `${g}${f}`)).toEqual(['=wood', '!keyA', '?keyB', '&keyC', '^tech', '~metal', '[wood', ']wood', '_wood']);
  });

  // The bound is FLASH_STEP itself, not IN_PLACE_MAX (the creature cells' margin): a door cell changes in place once
  // per opening, onto what stands behind the door, never three times a second, and the flash checker computes a
  // cell's luminance in Float64 from these same 8-bit rows (replay/flash-check.ts), so it has no rounding to leave
  // room for. The margin of each row goes to tests/.out/door-cells-report.txt.
  it('every door cell stays under FLASH_STEP (0.1) in all 8 drawn rows: the brightest, `&` at keyC 0 in mono, 0.0980', () => {
    const report: string[] = [];
    let worst = { name: '', L: 0, row: '' };
    for (const r of DRAWN) {
      const b = brightest(r, doorCells(SIGN_FG));
      expect(b.over).toEqual([]);
      report.push(`${r.name}: brightest door cell ${b.name} ${b.L.toFixed(4)}, ${(FLASH_STEP - b.L).toFixed(4)} under FLASH_STEP`);
      if (b.L > worst.L) worst = { ...b, row: r.name };
    }
    // And each cell at its brightest over the 8 rows: the signs `! ? &` at their entries, `=`, the posts and the lintel at
    // wood 3, `^` at tech 3 and `~` at metal 3.
    for (const [g, f, shades] of doorCells(SIGN_FG)) {
      const s = shades[shades.length - 1]!;
      const rows = DRAWN.map((r) => [r.name, coverage(g) * drawnY(r, f, s)] as const).sort((a, b) => b[1] - a[1]);
      report.push(`${g} ${f}.${s}: at most ${rows[0]![1].toFixed(4)} (${rows[0]![0]})`);
    }
    expect(DRAWN).toHaveLength(8);
    expect(worst.name).toBe('& keyC.0');
    expect(worst.row).toBe('mono');
    expect(worst.L).toBeCloseTo(0.098, 4);
    // A switch's `^` and a lift's `~` at their brightest (tech 3 and metal 3, under ?cvd=p): far under the step.
    const most = (g: string, f: PaletteFamily): number => Math.max(...DRAWN.map((r) => coverage(g) * drawnY(r, f, 3)));
    expect(most('^', 'tech')).toBeCloseTo(0.0137, 4);
    expect(most('~', 'metal')).toBeCloseTo(0.0133, 4);
    const out = new URL('../.out/', import.meta.url);
    mkdirSync(out, { recursive: true });
    writeFileSync(new URL('door-cells-report.txt', out), `${report.join('\n')}\n`);
  });

  it('the control: `?` at keyB shade 1 (0.1006 at its brightest) fails', () => {
    const planted = [...SIGN_FG];
    planted[2] = Family.keyB * 4 + 1;
    const over = DRAWN.flatMap((r) => brightest(r, doorCells(planted)).over);
    expect(over.length).toBeGreaterThan(0);
    expect(over.every((s) => s.includes('? keyB.1'))).toBe(true);
    expect(Math.max(...over.map((s) => Number(s.split(' ').pop())))).toBeCloseTo(0.1006, 4);
  });
});
