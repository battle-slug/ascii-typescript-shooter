// Test-side views of the palette metadata (tests/palette/palette.meta.gen.ts):
// one row per threat preset, five ways of seeing each entry (normal vision,
// protan, deutan, tritan, and the mono row), and the checks the palette tests
// assert. The checks take plain rows, so each one also runs on a planted bad
// palette (its negative control).
//
// The hurt family's in-place bounds are luminance rules, so they run on the 8
// rows a frame can be drawn with (drawnRows): colour, mono, the deutan, protan
// and tritan presets, and the three `?cvd=` rows, each from the bytes the
// palette texture holds, as replay/flash-check.ts lumaForOptionBits judges a
// frame. drawnRows reads a palette build (tools/gen-palette.ts), so a planted
// spec (plant) goes through the same rows and the same checks.

import { FONT_ROWS } from '../../src/core/font/glyphs.gen.ts';
import { PALETTE_FAMILIES, ROLE_RULES, type PaletteFamily } from '../../src/core/cells/roles.ts';
import type { RenderOptions } from '../../src/core/options.ts';
import { SPECIES_LETTERS } from '../../src/core/typeset/classes.ts';
import { TONE_INK } from '../../src/core/typeset/tone-ramp.gen.ts';
import { buildPalette, monoByte, simulatedBytes, type PaletteBuild, type PaletteEntry } from '../../tools/gen-palette.ts';
import { bytesToLinear, CVD_KINDS, dEglyph, linearToOklab, luminance, redRatio, type Lab, type Rgb } from '../../tools/lib/color.ts';
import { inkCount } from '../../tools/font-import.ts';
import { COLOR_META, PRESET_META, type EntryMeta } from './palette.meta.gen.ts';
import {
  HURT_BORDER_SHADE,
  HURT_TINT_SHADE,
  HURT_WARN_SHADE,
  PALETTE_SPEC,
  SIGNAL_WHITE_FAMILY,
  SIGNAL_WHITE_SHADE,
  THREAT_PRESET_SPEC,
  THREAT_PRESETS,
  type FamilySpec,
  type Shades,
  type ThreatPreset,
} from '../../src/core/typeset/palette.spec.ts';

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

/** Row 2 for a preset: row 0 with the creature entries (the species families and hurt) replaced. */
export function presetRow(preset: ThreatPreset): Row {
  const swap = PRESET_META[preset];
  return COLOR_META.map((e) => swap.find((s) => s.fg === e.fg) ?? e);
}

export const ROWS: readonly (readonly [ThreatPreset, Row])[] = THREAT_PRESETS.map((p) => [p, presetRow(p)] as const);

export const familyId = (f: PaletteFamily): number => PALETTE_FAMILIES.indexOf(f);
export const entry = (row: Row, f: PaletteFamily, shade: number): EntryMeta => row[familyId(f) * SHADES + shade]!;
export const shadesOf = (row: Row, f: PaletteFamily): readonly EntryMeta[] => [0, 1, 2, 3].map((s) => entry(row, f, s));

export const SCENERY: readonly PaletteFamily[] = ['stone', 'metal', 'wood', 'tech', 'floor', 'ceiling', 'splatter'];
export type SpeciesFamily = 'threatA' | 'threatB';
/** The species families, one per creature species (typeset/actor-pass.ts SPECIES_FAMILY): the gunner and the spitter. */
export const SPECIES: readonly SpeciesFamily[] = ['threatA', 'threatB'];
/** The hit cue's family: a hit creature's tint, a hit warning's ink and the frame border's red, one shade each (palette.spec.ts). */
export const HURT: PaletteFamily = 'hurt';
/** Every family a creature cell may draw (cells/roles.ts, the creature roles). */
export const CREATURE: readonly PaletteFamily[] = [...SPECIES, HURT];
export { HURT_BORDER_SHADE, HURT_TINT_SHADE, HURT_WARN_SHADE };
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
/** The most ink a warning glyph carries: the warning cell whose ink weighs most. */
export const WARN_COVERAGE = Math.max(...WARNING_GLYPHS.map(coverage));
/** Each species' alerted letter (typeset/classes.ts SPECIES_LETTERS, uppercase): the gunner's `M`, the spitter's `P`. */
export const ALERTED_LETTER: { readonly [F in SpeciesFamily]: string } = Object.freeze({
  threatA: SPECIES_LETTERS.hitscan.toUpperCase(),
  threatB: SPECIES_LETTERS.projectile.toUpperCase(),
});
/** The ink band creature bodies draw: ten glyphs of 5-12 ink pixels (R3, the creature-body ink band). */
export const INK_BAND = '_-"+|/\\%()';
export const BAND_MIN_COVERAGE = Math.min(...[...INK_BAND].map(coverage));
export const BAND_MAX_COVERAGE = Math.max(...[...INK_BAND].map(coverage));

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

/** min(L of `upper`) − max(L of `lower`) in OKLab L, under `view`. */
export function entryGap(lower: readonly EntryMeta[], upper: readonly EntryMeta[], view: View): number {
  return Math.min(...upper.map((e) => see(e, view).lab.L)) - Math.max(...lower.map((e) => see(e, view).lab.L));
}

/** min(lo of `upper`) − max(hi of `lower`) in OKLab L, under `view`. */
export function bandGap(row: Row, lower: readonly PaletteFamily[], upper: readonly PaletteFamily[], view: View): number {
  return entryGap(
    row.filter((e) => lower.includes(e.family)),
    row.filter((e) => upper.includes(e.family)),
    view,
  );
}

/** dEglyph between two entries under a view. */
export const dE = (x: EntryMeta, y: EntryMeta, v: View): number => dEglyph(see(x, v).lab, see(y, v).lab);

// ---------------------------------------------------------------------------
// The rows a frame is drawn with

/** One palette row as a frame shows it: per fg, the texture's sRGB bytes, their luminance, OKLab and linear red ratio. */
export interface DrawnRow {
  readonly name: string;
  /** The render options that draw with this row (options.ts; paletteRowFor picks the row). */
  readonly options: Partial<RenderOptions>;
  readonly rgb8: readonly Rgb[];
  readonly Y: readonly number[];
  readonly lab: readonly Lab[];
  readonly red: readonly number[];
}

function drawn(name: string, options: Partial<RenderOptions>, rgb8: readonly Rgb[]): DrawnRow {
  const lin = rgb8.map((c) => bytesToLinear(c[0], c[1], c[2]));
  return { name, options, rgb8, Y: lin.map(luminance), lab: lin.map(linearToOklab), red: lin.map(redRatio) };
}

const greyOf = (e: PaletteEntry): Rgb => {
  const m = monoByte(e.L);
  return [m, m, m];
};

/**
 * The 8 rows a frame can be drawn with, from a palette build: colour (row 0), mono (row 1), the deutan, protan and
 * tritan presets (row 2) and `?cvd=p|d|t` (row 3: row 0 under simulation, quantized to bytes as the texture holds it).
 */
export function drawnRows(b: PaletteBuild = buildPalette()): readonly DrawnRow[] {
  const preset = (p: ThreatPreset): Rgb[] => b.color.map((e) => (b.presets[p].find((x) => x.fg === e.fg) ?? e).rgb8);
  return [
    drawn('colour', {}, b.color.map((e) => e.rgb8)),
    drawn('mono', { mono: true }, b.color.map(greyOf)),
    ...(['deutan', 'protan', 'tritan'] as const).map((p) => drawn(`${p} preset`, { threatPreset: p }, preset(p))),
    ...CVD_KINDS.map((k) => drawn(`?cvd=${k}`, { cvd: k }, b.color.map((e) => simulatedBytes(e, k)))),
  ];
}

/** True for the `?cvd=` rows: dev views under simulation, judged by the simulation's bounds (0.07, not 0.10), and outside the border's contrast floor. */
export const isCvdRow = (r: DrawnRow): boolean => r.options.cvd !== undefined;

export type ShadePatch = { readonly [shade: number]: Partial<{ readonly L: number; readonly C: number; readonly h: number }> };

const at = (v: number | Shades, s: number): number => (typeof v === 'number' ? v : v[s]!);

/** The palette with some shades of one family re-authored, in row 0 and in every preset that lists the family. */
export function plant(family: PaletteFamily, patch: ShadePatch): PaletteBuild {
  const base = PALETTE_SPEC.find((f) => f.family === family)!;
  const shade = [0, 1, 2, 3].map((s) => ({ L: base.L[s]!, C: at(base.C, s), h: at(base.h, s), ...patch[s] }));
  const four = (k: 'L' | 'C' | 'h'): Shades => [shade[0]![k], shade[1]![k], shade[2]![k], shade[3]![k]];
  const spec: FamilySpec = Object.freeze({ family, L: four('L'), C: four('C'), h: four('h') });
  const swap = (fs: readonly FamilySpec[]): readonly FamilySpec[] => fs.map((f) => (f.family === family ? spec : f));
  return buildPalette(swap(PALETTE_SPEC), {
    default: swap(THREAT_PRESET_SPEC.default),
    deutan: swap(THREAT_PRESET_SPEC.deutan),
    protan: swap(THREAT_PRESET_SPEC.protan),
    tritan: swap(THREAT_PRESET_SPEC.tritan),
  });
}

/** The palette with one entry's bytes replaced, in row 0 and in every preset. */
export function plantBytes(b: PaletteBuild, fg: number, rgb8: Rgb): PaletteBuild {
  const swap = (es: readonly PaletteEntry[]): readonly PaletteEntry[] => es.map((e) => (e.fg === fg ? { ...e, rgb8 } : e));
  return { color: swap(b.color), presets: { default: swap(b.presets.default), deutan: swap(b.presets.deutan), protan: swap(b.presets.protan), tritan: swap(b.presets.tritan) }, warnings: b.warnings };
}

/** Y of family f, shade s, in a drawn row. */
export const drawnY = (r: DrawnRow, f: PaletteFamily, s: number): number => r.Y[familyId(f) * SHADES + s]!;

/**
 * An alerted creature cell's in-place set: the light picks species shade 2 or 3 (typeset/visibility.ts), and a hit draws
 * each tint shade, in any order (the checker follows a run from extreme to extreme), so its bound covers all of them.
 */
export const inPlaceSet = (r: DrawnRow, f: SpeciesFamily, tint: readonly number[]): number[] => [drawnY(r, f, 2), drawnY(r, f, 3), ...tint.map((t) => drawnY(r, HURT, t))];

const spanOf = (ys: readonly number[]): number => Math.max(...ys) - Math.min(...ys);

/** The tint on an alerted letter: its coverage times the in-place set's span of Y, at most `max`. */
export function letterBound(r: DrawnRow, max: number, tint: readonly number[] = [HURT_TINT_SHADE]): string[] {
  const out: string[] = [];
  for (const f of SPECIES) {
    const span = coverage(ALERTED_LETTER[f]) * spanOf(inPlaceSet(r, f, tint));
    if (span > max) out.push(`${r.name}: ${f}'s letter ${ALERTED_LETTER[f]} spans ${span.toFixed(4)} > ${max}`);
  }
  return out;
}

/** The tint on a body cell, whose band glyph may change at the same time: densest × max − sparsest × min of the set's Y, at most `max`. */
export function bodyBand(r: DrawnRow, max: number, tint: readonly number[] = [HURT_TINT_SHADE]): string[] {
  const out: string[] = [];
  for (const f of SPECIES) {
    const ys = inPlaceSet(r, f, tint);
    const span = BAND_MAX_COVERAGE * Math.max(...ys) - BAND_MIN_COVERAGE * Math.min(...ys);
    if (span > max) out.push(`${r.name}: ${f}'s body band spans ${span.toFixed(4)} > ${max}`);
  }
  return out;
}

/** A warning cell's change when its creature is hit: its ink goes from species shade 0 to hurt's warning shade, at most `max`. */
export function warnInkChange(r: DrawnRow, max: number): string[] {
  const out: string[] = [];
  for (const f of SPECIES) {
    const d = WARN_COVERAGE * Math.abs(drawnY(r, f, 0) - drawnY(r, HURT, HURT_WARN_SHADE));
    if (d > max) out.push(`${r.name}: ${f}'s warning cell changes by ${d.toFixed(4)} > ${max}`);
  }
  return out;
}

/** The border's colour (hurt's border shade) at most `maxY`: it lifts black pixels, never by a flash's step. */
export function borderY(r: DrawnRow, maxY: number): string[] {
  const y = drawnY(r, HURT, HURT_BORDER_SHADE);
  return y > maxY ? [`${r.name}: the border (hurt.${HURT_BORDER_SHADE}) has Y ${y.toFixed(4)} > ${maxY}`] : [];
}

/** The border's contrast against black, at least `min`:1. */
export function borderContrast(r: DrawnRow, min: number): string[] {
  const c = (drawnY(r, HURT, HURT_BORDER_SHADE) + 0.05) / 0.05;
  return c < min ? [`${r.name}: the border (hurt.${HURT_BORDER_SHADE}) is ${c.toFixed(2)}:1 against black < ${min}:1`] : [];
}

/** Hurt's entries in a drawn row at a red ratio of `limit` or more. */
export function hurtRed(r: DrawnRow, limit: number): string[] {
  const out: string[] = [];
  for (let s = 0; s < SHADES; s++) {
    const red = r.red[familyId(HURT) * SHADES + s]!;
    if (red >= limit) out.push(`${r.name}: hurt.${s} red=${red.toFixed(3)} ≥ ${limit}`);
  }
  return out;
}

/** OKLab L of family f, shade s, in a drawn row. */
export const drawnL = (r: DrawnRow, f: PaletteFamily, s: number): number => r.lab[familyId(f) * SHADES + s]!.L;

/** A hit warning's ink at least `step` below each species' shade 0 in L (the mono row's rule: the warning's grey changes on a hit). */
export function warnInkStep(r: DrawnRow, step: number): string[] {
  const out: string[] = [];
  for (const f of SPECIES) {
    const d = drawnL(r, f, 0) - drawnL(r, HURT, HURT_WARN_SHADE);
    if (d < step) out.push(`${r.name}: hurt.${HURT_WARN_SHADE} is ${d.toFixed(3)} below ${f}.0 in L < ${step}`);
  }
  return out;
}

/** Hurt's L by shade in a drawn row, where it fails to increase strictly. */
export function hurtLadder(r: DrawnRow): string[] {
  const out: string[] = [];
  for (let s = 1; s < SHADES; s++) {
    const lo = drawnL(r, HURT, s - 1);
    const hi = drawnL(r, HURT, s);
    if (!(hi > lo)) out.push(`${r.name}: hurt.${s} L ${hi.toFixed(4)} ≤ hurt.${s - 1} L ${lo.toFixed(4)}`);
  }
  return out;
}

const familyFgs = (fs: readonly PaletteFamily[]): number[] => fs.flatMap((f) => [0, 1, 2, 3].map((s) => familyId(f) * SHADES + s));
const SCENERY_FGS = familyFgs(SCENERY);
const tintFg = (): number => familyId(HURT) * SHADES + HURT_TINT_SHADE;

/** The tint's L gap over every scenery entry (at least `minOver`) and under every signal entry (at least `minUnder`). */
export function tintGaps(r: DrawnRow, minOver: number, minUnder: number): string[] {
  const out: string[] = [];
  const t = r.lab[tintFg()]!.L;
  const over = t - Math.max(...SCENERY_FGS.map((i) => r.lab[i]!.L));
  const under = Math.min(...familyFgs(SIGNAL).map((i) => r.lab[i]!.L)) - t;
  if (over < minOver) out.push(`${r.name}: the tint clears scenery by ${over.toFixed(3)} in L < ${minOver}`);
  if (under < minUnder) out.push(`${r.name}: the tint sits ${under.toFixed(3)} under signal in L < ${minUnder}`);
  return out;
}

/** The tint's dEglyph from every scenery entry, at least `min`. */
export function tintVsScenery(r: DrawnRow, min: number): string[] {
  const out: string[] = [];
  for (const i of SCENERY_FGS) {
    const d = dEglyph(r.lab[tintFg()]!, r.lab[i]!);
    if (d < min) out.push(`${r.name}: the tint vs ${PALETTE_FAMILIES[Math.floor(i / SHADES)]}.${i % SHADES}: dE=${d.toFixed(3)} < ${min}`);
  }
  return out;
}

/** The tint's dEglyph from each species at its alerted shades 2 and 3, at least `min`: a visible change on a hit. */
export function tintVsSpecies(r: DrawnRow, min: number): string[] {
  const out: string[] = [];
  for (const f of SPECIES) {
    for (const s of [2, 3]) {
      const d = dEglyph(r.lab[tintFg()]!, r.lab[familyId(f) * SHADES + s]!);
      if (d < min) out.push(`${r.name}: the tint vs ${f}.${s}: dE=${d.toFixed(3)} < ${min}`);
    }
  }
  return out;
}

/** The warning cell (SIGNAL_WHITE's ground) with each ink, species shade 0 or hurt's warning ink, outshines every other cell by `margin`. */
export function warningMargin(r: DrawnRow, margin: number): string[] {
  const out: string[] = [];
  const ground = drawnY(r, SIGNAL_WHITE_FAMILY, SIGNAL_WHITE_SHADE);
  const brightest = MAX_COVERAGE * Math.max(...r.Y);
  const inks: (readonly [PaletteFamily, number])[] = [...SPECIES.map((f) => [f, 0] as const), [HURT, HURT_WARN_SHADE]];
  for (const [f, s] of inks) {
    const cell = (1 - WARN_COVERAGE) * ground + WARN_COVERAGE * drawnY(r, f, s);
    if (cell < brightest + margin) out.push(`${r.name}: the warning cell with ${f}.${s} ink is ${cell.toFixed(3)} < ${(brightest + margin).toFixed(3)}`);
  }
  return out;
}

/** The densest tone glyph's coverage: the most ink a surface cell draws (typeset/tone-ramp.gen.ts). */
const DENSEST_SURFACE = (TONE_INK[TONE_INK.length - 1] ?? 0) / CELL_PX;

/** The brightest surface cell a drawn row can show: the densest tone glyph in the brightest scenery shade (replay/flash-check.ts maxSurfaceLuminance). */
export const maxSurfaceOf = (r: DrawnRow): number => DENSEST_SURFACE * Math.max(...SCENERY.flatMap((f) => [0, 1, 2, 3].map((s) => drawnY(r, f, s))));

/** The headroom gain's pins: a row's brightest surface cell (4 decimals) and its headroom gain (2 decimals). */
export function headroomPins(rows: readonly DrawnRow[], pins: { readonly [row: string]: readonly [surface: number, gain: number] }): string[] {
  const out: string[] = [];
  for (const [name, [surface, gain]] of Object.entries(pins)) {
    const r = rows.find((x) => x.name === name)!;
    const m = maxSurfaceOf(r);
    if (Number(m.toFixed(4)) !== surface) out.push(`${name}: brightest surface cell ${m.toFixed(4)}, pinned ${surface.toFixed(4)}`);
    if (Number((1 / m).toFixed(2)) !== gain) out.push(`${name}: headroom gain ${(1 / m).toFixed(2)}, pinned ${gain.toFixed(2)}`);
  }
  return out;
}

export { COLOR_META, PRESET_META, type EntryMeta };
