// Test-side views of the palette metadata (tests/palette/palette.meta.gen.ts):
// one row per threat preset, five ways of seeing each entry (normal vision,
// protan, deutan, tritan, and the mono row), and the checks the palette tests
// assert. The checks take plain rows, so each one also runs on a planted bad
// palette (its negative control).

import { FONT_ROWS } from '../../src/core/font/glyphs.gen.ts';
import { PALETTE_FAMILIES, ROLE_RULES, type PaletteFamily } from '../../src/core/cells/roles.ts';
import { dEglyph, type Lab } from '../../tools/lib/color.ts';
import { inkCount } from '../../tools/font-import.ts';
import { COLOR_META, PRESET_META, type EntryMeta } from './palette.meta.gen.ts';
import { THREAT_PRESETS, type ThreatPreset } from '../../src/core/typeset/palette.spec.ts';

export const SHADES = 4;
export type View = 'N' | 'P' | 'D' | 'T' | 'mono';
export const VIEWS: readonly View[] = ['N', 'P', 'D', 'T', 'mono'];
export const SIM_VIEWS: readonly View[] = ['N', 'P', 'D', 'T'];

export interface Seen {
  readonly Y: number;
  readonly lab: Lab;
}

/** What `view` shows of entry `e` (mono: the mono row's grey, a = b = 0). */
export function see(e: EntryMeta, view: View): Seen {
  const v = view === 'N' ? [e.Y, ...e.lab] : view === 'P' ? e.p : view === 'D' ? e.d : view === 'T' ? e.t : [e.mono[0], e.mono[1], 0, 0];
  return { Y: v[0] ?? 0, lab: { L: v[1] ?? 0, a: v[2] ?? 0, b: v[3] ?? 0 } };
}

export type Row = readonly EntryMeta[];

/** Row 2 for a preset: row 0 with the 3 creature families replaced. */
export function presetRow(preset: ThreatPreset): Row {
  const swap = PRESET_META[preset];
  return COLOR_META.map((e) => swap.find((s) => s.fg === e.fg) ?? e);
}

export const ROWS: readonly (readonly [ThreatPreset, Row])[] = THREAT_PRESETS.map((p) => [p, presetRow(p)] as const);

export const familyId = (f: PaletteFamily): number => PALETTE_FAMILIES.indexOf(f);
export const entry = (row: Row, f: PaletteFamily, shade: number): EntryMeta => row[familyId(f) * SHADES + shade]!;
export const shadesOf = (row: Row, f: PaletteFamily): readonly EntryMeta[] => [0, 1, 2, 3].map((s) => entry(row, f, s));

export const SCENERY: readonly PaletteFamily[] = ['stone', 'metal', 'wood', 'tech', 'floor', 'ceiling', 'splatter'];
export const THREAT: readonly PaletteFamily[] = ['threatA', 'threatB', 'threatC'];
export const SIGNAL: readonly PaletteFamily[] = ['projectile', 'marker'];
export const KEYS: readonly PaletteFamily[] = ['keyA', 'keyB', 'keyC'];
/** Reserved families read by shape: their dimmest shade has a 4.5:1 floor. */
export const RESERVED: readonly PaletteFamily[] = ['projectile', 'pickup', 'marker', ...KEYS];

// ---------------------------------------------------------------------------
// Glyph coverage (ink pixels / 72 on the shipped font)

const CELL_PX = 6 * 12;
export const coverage = (ch: string): number => inkCount(FONT_ROWS, ch.charCodeAt(0) - 0x20) / CELL_PX;
const ALL_GLYPHS = Array.from({ length: 95 }, (_, i) => String.fromCharCode(0x20 + i));
/** The most ink any glyph of the font carries. */
export const MAX_COVERAGE = Math.max(...ALL_GLYPHS.map(coverage));
/** Every distinct coverage of the font, 0 included. */
export const COVERAGES: readonly number[] = [...new Set(ALL_GLYPHS.map(coverage))].sort((a, b) => a - b);
/** Glyphs a warning (a reverse-video creature letter) can show. */
export const WARNING_GLYPHS: readonly string[] = [...ROLE_RULES.creatureLetter.glyphs];

// ---------------------------------------------------------------------------
// Checks. Each returns the failures as strings; [] passes.

/** Linear R/(R+G+B) at or over `limit`, for the given families. */
export function saturatedRed(row: Row, families: readonly PaletteFamily[], limit: number): string[] {
  return row.filter((e) => families.includes(e.family) && e.red >= limit).map((e) => `${e.family}.${e.shade} red=${e.red.toFixed(3)}`);
}

export interface PairRule {
  readonly name: string;
  readonly a: readonly EntryMeta[];
  readonly b: readonly EntryMeta[];
}

/** Pairs closer than `minN` (normal vision) or `minSim` (P, D, T) by dEglyph. */
export function closePairs(rule: PairRule, minN: number, minSim: number): string[] {
  const out: string[] = [];
  for (const x of rule.a) {
    for (const y of rule.b) {
      if (x.fg === y.fg) continue;
      for (const v of SIM_VIEWS) {
        const d = dEglyph(see(x, v).lab, see(y, v).lab);
        const min = v === 'N' ? minN : minSim;
        if (d < min) out.push(`${rule.name}: ${x.family}.${x.shade} vs ${y.family}.${y.shade} in ${v}: dE=${d.toFixed(3)} < ${min}`);
      }
    }
  }
  return out;
}

/** The lowest shade whose ink is ≥ minY for every family listed, in every simulation (N, P, D, T); SHADES if none. */
export function lowestShadeAtLeast(row: Row, families: readonly PaletteFamily[], minY: number): number {
  for (let s = 0; s < SHADES; s++) if (families.every((f) => SIM_VIEWS.every((v) => see(entry(row, f, s), v).Y >= minY))) return s;
  return SHADES;
}

/** min(lo of `upper`) − max(hi of `lower`) in OKLab L, under `view`. */
export function bandGap(row: Row, lower: readonly PaletteFamily[], upper: readonly PaletteFamily[], view: View): number {
  const Ls = (fs: readonly PaletteFamily[]): number[] => row.filter((e) => fs.includes(e.family)).map((e) => see(e, view).lab.L);
  return Math.min(...Ls(upper)) - Math.max(...Ls(lower));
}

/** dEglyph between two entries under a view. */
export const dE = (x: EntryMeta, y: EntryMeta, v: View): number => dEglyph(see(x, v).lab, see(y, v).lab);

export { COLOR_META, PRESET_META, type EntryMeta };
