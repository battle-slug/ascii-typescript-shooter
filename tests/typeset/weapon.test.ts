// The first-person weapon pass (requirement R9): typeset/weapon.ts compiles
// the art at module load and draws the selected weapon into the overlay, at
// the bottom centre, sized to the grid, kicked inside its fixed footprint
// after a shot and lowered while the shared cooldown is above its period.
//
// Weapon 3 is the fist (requirement R24's inventory, at the user's request:
// "a melee attack (use a fist, moving during a strike)"), in wood. It moves
// inside its fixed footprint through every strike: at rest a row down, the
// blow at full height for 8 ticks, the recoil 2 rows down for 4, then at rest
// again. The guns rest where they always have, so no frame that draws them
// changes.
//
// Weapon 4 is the bomb (requirements R9 and R24, at the user's request:
// "Design explosive weapon, when thrown it explodes when hits the floor, and
// then it draws a baloon saying BOOM, and all creatures are wiped in a
// reasonable distance"), in stone. It rests a row down as the fist does, and
// its throw is the fist's blow, one table: the whole art, the bomb still in
// the hand, at full height for 8 ticks, 2 rows down for 4, then at rest. It
// fits the guns' size boxes, so no weapon size moves.

import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { BOMB_ART } from '../../src/core/art/weapons/bomb.ts';
import { FIST_ART } from '../../src/core/art/weapons/fist.ts';
import { LAUNCHER_ART } from '../../src/core/art/weapons/launcher.ts';
import { RIFLE_ART } from '../../src/core/art/weapons/rifle.ts';
import { createCellBuffer, createOverlayBuffer, FG, FLAGS, GLYPH, overlayIndex, ROLE, TEXEL_BYTES, writeCell, writeOverlayCell, type OverlayBuffer } from '../../src/core/cells/buffer.ts';
import { Flag, Role, ROLE_RULES } from '../../src/core/cells/roles.ts';
import { toClipboardText } from '../../src/core/cells/text.ts';
import { FONT_CELL_H, FONT_CELL_W, FONT_ROWS } from '../../src/core/font/glyphs.gen.ts';
import { LAYOUT_PRESET_IDS, LAYOUT_PRESETS, presetLayout } from '../../src/core/layout/presets.ts';
import { solveLayout } from '../../src/core/layout/solve.ts';
import { DEFAULT_RENDER_OPTIONS, optionBits, withOptions } from '../../src/core/options.ts';
import { createShotView } from '../../src/core/render/contracts.ts';
import { cellLuminance, lumaForOptionBits, maxSurfaceLuminance } from '../../src/core/replay/flash-check.ts';
import { BOMB_PERIOD_TICKS, FIST_PERIOD_TICKS, FLASH_DELTA, LAUNCHER_PERIOD_TICKS, LAYOUT_HINT_COLS, MAX_TICKS_PER_FRAME, RIFLE_PERIOD_TICKS } from '../../src/core/tuning.ts';
import { EDGE_MARK_FG, EDGE_MARK_FLAGS, EDGE_MARK_LEFT, EDGE_MARK_RIGHT } from '../../src/core/typeset/edge-mark.ts';
import * as barrel from '../../src/core/typeset/index.ts';
import { CVD_KINDS, Family, SHADES, THREAT_PRESETS } from '../../src/core/typeset/palette.gen.ts';
import type { OverlayFrame } from '../../src/core/typeset/typesetter.ts';
import { createWeaponPass, drawWeapon, muzzleRow, WEAPON_FLAGS, WEAPON_KICK, WEAPON_PIECES, WEAPON_REST, WEAPON_SIZES, weaponSize, type WeaponPass, type WeaponPiece } from '../../src/core/typeset/weapon.ts';

const SIZE_NAMES = ['large', 'medium', 'small', 'tiny'] as const;
const LARGE = 0;
const MEDIUM = 1;
const SMALL = 2;
const TINY = 3;
const NONE = -1;
const glyphOf = (ch: string): number => ch.charCodeAt(0) - 0x20;
const ART = [null, RIFLE_ART, LAUNCHER_ART, FIST_ART, BOMB_ART] as const;
/** Each weapon's palette family, by weapon id: the rifle metal, the launcher tech, the fist wood, the bomb stone. */
const FAMILY = [-1, Family.metal, Family.tech, Family.wood, Family.stone] as const;
const WEAPONS = [1, 2, 3, 4] as const;
const FIST = 3;
const BOMB = 4;
/** A grid of each size, largest first (weaponSize: large, medium, small, tiny). */
const GRID_OF_SIZE: readonly (readonly [number, number])[] = [[60, 65], [106, 30], [100, 22], [106, 10]];
/** A size's stored rows (one string, a row a line) padded back to the widest with as many spaces on each side (tests/art/weapons.test.ts holds the art to that rule). */
function artRows(text: string): string[] {
  const rows = text.split('\n');
  const w = Math.max(...rows.map((row) => row.length));
  return rows.map((row) => ' '.repeat((w - row.length) / 2) + row + ' '.repeat((w - row.length) / 2));
}

/**
 * The frozen fixture (tests/fixtures/weapon/pieces.json): every compiled piece of the rifle and the launcher, h, w and
 * its glyph, fg and top planes, taken from the pieces compiled from the art stored as padded rows, before it was stored
 * as one trimmed string a size. A glyph row shows each cell's glyph as its character (ASCII 0x20 + glyph), an fg row
 * each cell's fg as one hex digit (a weapon paints in the scenery families, fg 0-15). It is never regenerated from the
 * code it checks.
 */
interface FixturePiece {
  readonly weapon: number;
  readonly size: string;
  readonly h: number;
  readonly w: number;
  readonly glyph: readonly string[];
  readonly fg: readonly string[];
  readonly top: readonly number[];
}
const FIXTURE: readonly FixturePiece[] = (JSON.parse(readFileSync(new URL('../fixtures/weapon/pieces.json', import.meta.url), 'utf8')) as { pieces: FixturePiece[] }).pieces;

const NO_SHOTS = createShotView(0);
const frame = (weapon: 0 | 1 | 2 | 3 | 4, o: Partial<OverlayFrame> = {}): OverlayFrame => ({ weapon, sinceShot: -1, wait: 0, aim: 0, shots: NO_SHOTS, ...o });

/**
 * The fist's pose by frames since its strike (OverlayFrame.sinceShot), and the bomb's by frames since its throw (the
 * same blow), as the rows the art sits down inside its footprint: the blow at full height for ticks 0-7, the recoil 2
 * rows down for 8-11, at rest 1 row down from 12, and with no strike or throw (−1).
 */
const blowPose = (since: number): number => (since >= 0 && since <= 7 ? 0 : since >= 8 && since <= 11 ? 2 : 1);

/** A piece's at-rest footprint drawn at (c0, r0): in each column, its first ink row down to the bottom row, as "col,row". */
function footprintOf(p: WeaponPiece, c0: number, r0: number, drop = 0): Set<string> {
  const out = new Set<string>();
  for (let c = 0; c < p.w; c++) for (let r = (p.top[c] ?? p.h) + drop; r < p.h; r++) out.add(`${c0 + c},${r0 + r}`);
  return out;
}

interface Texel {
  readonly glyph: number;
  readonly fg: number;
  readonly role: number;
  readonly flags: number;
}
const texel = (ov: OverlayBuffer, c: number, r: number): Texel => {
  const o = overlayIndex(ov.cols, c, r) * TEXEL_BYTES;
  return { glyph: ov.gpu[o + GLYPH]!, fg: ov.gpu[o + FG]!, role: ov.gpu[o + ROLE]!, flags: ov.gpu[o + FLAGS]! };
};
/** The overlay cells holding Role.weapon, as "col,row". */
function weaponCells(ov: OverlayBuffer): Set<string> {
  const out = new Set<string>();
  for (let r = 0; r < ov.rows; r++) for (let c = 0; c < ov.cols; c++) if (texel(ov, c, r).role === Role.weapon) out.add(`${c},${r}`);
  return out;
}
/** Draws one frame into a fresh overlay (and pass) of cols × rows. */
function drawn(cols: number, rows: number, f: OverlayFrame | null): OverlayBuffer {
  const ov = createOverlayBuffer(cols, rows);
  drawWeapon(createWeaponPass(), ov, f);
  return ov;
}
/** Ink coverage (0–1) of glyph index g in the shipped font, as the flash checker measures it. */
function coverage(g: number): number {
  let n = 0;
  for (let r = 0; r < FONT_CELL_H; r++) for (let b = FONT_ROWS[g * FONT_CELL_H + r] ?? 0; b !== 0; b >>= 1) n += b & 1;
  return n / (FONT_CELL_W * FONT_CELL_H);
}
/** Every palette row the flash checker can judge a frame in (lumaForOptionBits): colour, mono, the threat presets, the CVD views. */
const LUMA_ROWS: readonly (readonly [string, Float64Array])[] = [
  ['color', lumaForOptionBits(0)],
  ['mono', lumaForOptionBits(optionBits(withOptions(DEFAULT_RENDER_OPTIONS, { mono: true })))],
  ...THREAT_PRESETS.map((t) => [`threat ${t}`, lumaForOptionBits(optionBits(withOptions(DEFAULT_RENDER_OPTIONS, { threatPreset: t })))] as const),
  ...CVD_KINDS.map((k) => [`cvd ${k}`, lumaForOptionBits(optionBits(withOptions(DEFAULT_RENDER_OPTIONS, { cvd: k })))] as const),
];

describe('the compiled art', () => {
  it('WEAPON_SIZES: large, medium, small and tiny, each (height, the widest weapon’s width), taken over every weapon: unchanged by the fist and the bomb', () => {
    expect(WEAPON_SIZES.map((s) => [s.name, s.h, s.w])).toEqual([
      ['large', 12, 22],
      ['medium', 8, 24],
      ['small', 6, 18],
      ['tiny', 4, 12],
    ]);
    for (const [i, s] of WEAPON_SIZES.entries()) {
      const all = [RIFLE_ART, LAUNCHER_ART, FIST_ART, BOMB_ART].map((art) => artRows(art[SIZE_NAMES[i]!]));
      expect(s.h).toBe(Math.max(...all.map((rows) => rows.length)));
      expect(s.w).toBe(Math.max(...all.map((rows) => rows[0]!.length)));
    }
  });

  it('four weapons, four pieces each, every piece inside its size: its height, no wider', () => {
    expect(WEAPON_PIECES).toHaveLength(5);
    for (const weapon of WEAPONS) {
      expect(WEAPON_PIECES[weapon], `weapon ${weapon}`).toHaveLength(SIZE_NAMES.length);
      for (const [i, p] of WEAPON_PIECES[weapon]!.entries()) {
        expect(p.h, `weapon ${weapon} ${SIZE_NAMES[i]}`).toBe(WEAPON_SIZES[i]!.h);
        expect(p.w, `weapon ${weapon} ${SIZE_NAMES[i]}`).toBeLessThanOrEqual(WEAPON_SIZES[i]!.w);
      }
    }
    // The fist and the bomb, in the fist's hand: 20×12, 16×8, 14×6 and 12×4.
    expect(WEAPON_PIECES[FIST]!.map((p) => [p.w, p.h])).toEqual([[20, 12], [16, 8], [14, 6], [12, 4]]);
    expect(WEAPON_PIECES[BOMB]!.map((p) => [p.w, p.h])).toEqual([[20, 12], [16, 8], [14, 6], [12, 4]]);
  });

  it('the R21 size gate counts the fist and the bomb: the typeset barrel re-exports WEAPON_PIECES, the fist its weapon 3, the bomb its weapon 4', () => {
    expect(barrel.WEAPON_PIECES).toBe(WEAPON_PIECES);
    expect(barrel.WEAPON_SIZES).toBe(WEAPON_SIZES);
    expect(barrel.WEAPON_PIECES[FIST]).toHaveLength(SIZE_NAMES.length);
    expect(barrel.WEAPON_PIECES[BOMB]).toHaveLength(SIZE_NAMES.length);
  });

  it('each piece is its art padded back: glyph = ASCII − 0x20, the paint, and each column’s top ink row', () => {
    expect(WEAPON_PIECES[0]).toEqual([]);
    for (const weapon of WEAPONS) {
      const family = FAMILY[weapon];
      for (const [i, name] of SIZE_NAMES.entries()) {
        const rows = artRows(ART[weapon][name]);
        const p = WEAPON_PIECES[weapon]![i]!;
        expect([p.h, p.w]).toEqual([rows.length, rows[0]!.length]);
        for (let r = 0; r < p.h; r++) {
          for (let c = 0; c < p.w; c++) {
            const ch = rows[r]![c]!;
            expect(p.glyph[r * p.w + c]).toBe(glyphOf(ch));
            // Paint: `: ; #` shade 1, every other glyph shade 3, a blank fg 0.
            expect(p.fg[r * p.w + c], `${weapon} ${name} (${c}, ${r}) ${ch}`).toBe(ch === ' ' ? 0 : family * SHADES + (':;#'.includes(ch) ? 1 : 3));
          }
        }
        for (let c = 0; c < p.w; c++) expect(p.top[c]).toBe(rows.findIndex((row) => row[c] !== ' '));
      }
    }
  });

  it('every piece of the rifle and the launcher equals the frozen fixture: h, w, and its glyph, fg and top planes, byte for byte', () => {
    expect(FIXTURE.map((f) => `${f.weapon} ${f.size}`)).toEqual([1, 2].flatMap((weapon) => SIZE_NAMES.map((name) => `${weapon} ${name}`)));
    for (const f of FIXTURE) {
      const p = WEAPON_PIECES[f.weapon]![SIZE_NAMES.indexOf(f.size as (typeof SIZE_NAMES)[number])]!;
      const at = `weapon ${f.weapon} ${f.size}`;
      expect([p.h, p.w], at).toEqual([f.h, f.w]);
      expect(f.glyph.map((row) => row.length), at).toEqual(Array<number>(f.h).fill(f.w));
      expect(f.fg.map((row) => row.length), at).toEqual(Array<number>(f.h).fill(f.w));
      expect(p.glyph, `${at} glyph`).toEqual(Uint8Array.from(f.glyph.join(''), (ch) => glyphOf(ch)));
      expect(p.fg, `${at} fg`).toEqual(Uint8Array.from(f.fg.join(''), (ch) => parseInt(ch, 16)));
      expect(p.top, `${at} top`).toEqual(Uint8Array.from(f.top));
    }
  });

  it('paints in the scenery families only, never reverse: the rifle metal, the launcher tech, the fist wood, the bomb stone', () => {
    const scenery = new Set(ROLE_RULES.weapon.families);
    expect([...scenery].sort()).toEqual(['metal', 'stone', 'tech', 'wood']);
    for (const weapon of WEAPONS) for (const p of WEAPON_PIECES[weapon]!) for (const fg of p.fg) if (fg !== 0) expect(fg >> 2, `weapon ${weapon}`).toBe(FAMILY[weapon]);
    expect(WEAPON_FLAGS).toBe(Flag.overlay);
  });

  it('the fist’s paint: wood, its sleeve’s seam `;` at shade 1 (fg 9), every other glyph at shade 3 (fg 11), a blank fg 0', () => {
    expect([Family.wood * SHADES + 1, Family.wood * SHADES + SHADES - 1]).toEqual([9, 11]);
    for (const [i, p] of WEAPON_PIECES[FIST]!.entries()) {
      const fgOf = new Map<string, Set<number>>();
      for (let k = 0; k < p.h * p.w; k++) {
        const ch = String.fromCharCode(0x20 + p.glyph[k]!);
        fgOf.set(ch, (fgOf.get(ch) ?? new Set()).add(p.fg[k]!));
      }
      for (const [ch, fgs] of fgOf) expect([...fgs], `${SIZE_NAMES[i]} ${JSON.stringify(ch)}`).toEqual([ch === ' ' ? 0 : ch === ';' ? 9 : 11]);
      // Every size draws the seam and the knuckles, from the fist's glyphs only.
      expect(fgOf.has(';') && fgOf.has('('), SIZE_NAMES[i]).toBe(true);
      for (const ch of fgOf.keys()) expect("(_)/|\\';".includes(ch) || ch === ' ', `${SIZE_NAMES[i]} ${JSON.stringify(ch)}`).toBe(true);
    }
  });

  it('the bomb’s paint: stone, the `;` of its top, its fuse and its sleeve’s seam at shade 1 (fg 1), every other glyph at shade 3 (fg 3), a blank fg 0', () => {
    expect([Family.stone * SHADES + 1, Family.stone * SHADES + SHADES - 1]).toEqual([1, 3]);
    for (const [i, p] of WEAPON_PIECES[BOMB]!.entries()) {
      const fgOf = new Map<string, Set<number>>();
      for (let k = 0; k < p.h * p.w; k++) {
        const ch = String.fromCharCode(0x20 + p.glyph[k]!);
        fgOf.set(ch, (fgOf.get(ch) ?? new Set()).add(p.fg[k]!));
      }
      for (const [ch, fgs] of fgOf) expect([...fgs], `${SIZE_NAMES[i]} ${JSON.stringify(ch)}`).toEqual([ch === ' ' ? 0 : ch === ';' ? 1 : 3]);
      // Every size draws the bomb's top `.-;;-.`, the knuckles and the seam, from the bomb's glyphs only (the fist's,
      // with `.` and `-`).
      expect(['.', '-', '(', ';'].every((ch) => fgOf.has(ch)), SIZE_NAMES[i]).toBe(true);
      for (const ch of fgOf.keys()) expect(".-(_)/|\\';".includes(ch) || ch === ' ', `${SIZE_NAMES[i]} ${JSON.stringify(ch)}`).toBe(true);
    }
  });

  it('at gain 1 no weapon change can be a transition: every painted cell and every surface cell is below FLASH_DELTA', () => {
    for (const palette of ['color', 'mono'] as const) {
      expect(maxSurfaceLuminance(palette), palette).toBeLessThan(FLASH_DELTA);
      for (const weapon of WEAPONS) for (const p of WEAPON_PIECES[weapon]!) for (let i = 0; i < p.h * p.w; i++) expect(cellLuminance(p.glyph[i]!, p.fg[i]!, 0, palette)).toBeLessThan(FLASH_DELTA);
    }
    // In every palette row the checker can judge a frame in (threat presets and CVD views too).
    let brightest = 0;
    for (const [label, Y] of LUMA_ROWS) {
      for (const weapon of WEAPONS) {
        for (const p of WEAPON_PIECES[weapon]!) {
          for (let i = 0; i < p.h * p.w; i++) {
            const L = coverage(p.glyph[i]!) * (Y[p.fg[i]!] ?? 0);
            brightest = Math.max(brightest, L);
            expect(L, label).toBeLessThan(FLASH_DELTA);
          }
        }
      }
    }
    expect(brightest).toBeGreaterThan(0);
  });

  it('the fist is flash-safe by construction: every cell under FLASH_DELTA in every palette row, its brightest 0.0313, `(` under ?cvd=d', () => {
    expect(LUMA_ROWS.map(([label]) => label)).toEqual(['color', 'mono', 'threat default', 'threat deutan', 'threat protan', 'threat tritan', 'cvd p', 'cvd d', 'cvd t']);
    let brightest = { L: 0, at: '' };
    for (const [label, Y] of LUMA_ROWS) {
      for (const [i, p] of WEAPON_PIECES[FIST]!.entries()) {
        expect(lumFailures(`fist ${SIZE_NAMES[i]}`, p, label, Y)).toEqual([]);
        for (let k = 0; k < p.h * p.w; k++) {
          const L = coverage(p.glyph[k]!) * (Y[p.fg[k]!] ?? 0);
          if (L > brightest.L) brightest = { L, at: `${label} ${String.fromCharCode(0x20 + p.glyph[k]!)}` };
        }
      }
    }
    expect(brightest.L).toBeCloseTo(0.0313, 4);
    expect(brightest.at).toBe('cvd d (');
  });

  it('the bomb is flash-safe by construction: every cell under FLASH_DELTA in every palette row, its brightest 0.0311, `(` under ?cvd=p', () => {
    let brightest = { L: 0, at: '' };
    for (const [label, Y] of LUMA_ROWS) {
      for (const [i, p] of WEAPON_PIECES[BOMB]!.entries()) {
        expect(lumFailures(`bomb ${SIZE_NAMES[i]}`, p, label, Y)).toEqual([]);
        for (let k = 0; k < p.h * p.w; k++) {
          const L = coverage(p.glyph[k]!) * (Y[p.fg[k]!] ?? 0);
          if (L > brightest.L) brightest = { L, at: `${label} ${String.fromCharCode(0x20 + p.glyph[k]!)}` };
        }
      }
    }
    expect(brightest.L).toBeCloseTo(0.0311, 4);
    expect(brightest.at).toBe('cvd p (');
  });

  it('negative control: one fist cell painted marker white is over FLASH_DELTA in every palette row, and named', () => {
    const p = WEAPON_PIECES[FIST]![LARGE]!;
    const at = p.glyph.indexOf(glyphOf('('));
    expect([at % p.w, Math.floor(at / p.w)]).toEqual([4, 0]);
    const fg = Uint8Array.from(p.fg);
    fg[at] = Family.marker * SHADES + SHADES - 1;
    const planted: WeaponPiece = { ...p, fg };
    for (const [label, Y] of LUMA_ROWS) {
      const failures = lumFailures('fist large', planted, label, Y);
      expect(failures, label).toHaveLength(1);
      expect(failures[0], label).toMatch(new RegExp(`^fist large \\(4, 0\\) "\\(" fg 47 in ${label}: 0\\.\\d{4}$`));
    }
  });
});

/** A piece's cells at or over FLASH_DELTA in palette row Y (gain 1: ink coverage × the fg's luminance), each named; none when the bound holds. */
function lumFailures(name: string, p: WeaponPiece, label: string, Y: Float64Array): string[] {
  const out: string[] = [];
  for (let k = 0; k < p.h * p.w; k++) {
    const L = coverage(p.glyph[k]!) * (Y[p.fg[k]!] ?? 0);
    if (L >= FLASH_DELTA) out.push(`${name} (${k % p.w}, ${Math.floor(k / p.w)}) ${JSON.stringify(String.fromCharCode(0x20 + p.glyph[k]!))} fg ${p.fg[k]} in ${label}: ${L.toFixed(4)}`);
  }
  return out;
}

describe('the size', () => {
  it('the first of large, medium, small and tiny within a third of the rows and 2/5 of the columns', () => {
    expect(weaponSize(106, 36)).toBe(LARGE);
    expect(weaponSize(106, 35)).toBe(MEDIUM); // large needs 36 rows
    expect(weaponSize(60, 36)).toBe(LARGE);
    expect(weaponSize(55, 36)).toBe(LARGE);
    expect(weaponSize(54, 36)).toBe(SMALL); // large 22 > 21; medium 24 > 21; small 18
    expect(weaponSize(60, 35)).toBe(MEDIUM);
    expect(weaponSize(60, 24)).toBe(MEDIUM);
    expect(weaponSize(59, 24)).toBe(SMALL);
    expect(weaponSize(60, 23)).toBe(SMALL);
    expect(weaponSize(45, 18)).toBe(SMALL);
    expect(weaponSize(44, 18)).toBe(TINY);
    expect(weaponSize(106, 17)).toBe(TINY);
    expect(weaponSize(106, 12)).toBe(TINY);
    for (const [cols, rows] of [[106, 36], [60, 65], [149, 34], [100, 22]] as const) {
      const s = WEAPON_SIZES[weaponSize(cols, rows)]!;
      expect(s.h).toBeLessThanOrEqual(Math.floor(rows / 3));
      expect(s.w).toBeLessThanOrEqual(Math.floor((2 * cols) / 5));
    }
  });

  it('short grids: tiny on 9–11 rows, its top row below the aim cells; none under 9 rows', () => {
    for (const rows of [9, 10, 11]) {
      expect(weaponSize(106, rows), `${rows} rows`).toBe(TINY);
      expect(rows - WEAPON_SIZES[TINY]!.h).toBeGreaterThan(rows >> 1);
    }
    for (const rows of [1, 2, 7, 8]) expect(weaponSize(106, rows), `${rows} rows`).toBe(NONE);
  });

  it(`none under #hint: fewer than LAYOUT_HINT_COLS (${LAYOUT_HINT_COLS}) columns`, () => {
    expect(LAYOUT_HINT_COLS).toBe(40);
    for (const rows of [9, 12, 30, 74]) {
      expect(weaponSize(39, rows), `39×${rows}`).toBe(NONE);
      expect(weaponSize(40, rows), `40×${rows}`).toBe(TINY);
      expect(weaponSize(41, rows), `41×${rows}`).toBe(TINY);
    }
    expect(weaponSize(1, 1)).toBe(NONE);
  });

  it('at the odd sizes: 8, 9, 11, 12, 17, 18, 23, 24, 35 and 36 rows', () => {
    const at = (cols: number): number[] => [8, 9, 11, 12, 17, 18, 23, 24, 35, 36].map((rows) => weaponSize(cols, rows));
    expect(at(106)).toEqual([NONE, TINY, TINY, TINY, TINY, SMALL, SMALL, MEDIUM, MEDIUM, LARGE]);
    expect(at(60)).toEqual([NONE, TINY, TINY, TINY, TINY, SMALL, SMALL, MEDIUM, MEDIUM, LARGE]);
    expect(at(40)).toEqual([NONE, TINY, TINY, TINY, TINY, TINY, TINY, TINY, TINY, TINY]);
  });

  it('every preset: the six portraits large, every landscape phone and desktop medium, a51-landscape small', () => {
    const got = Object.fromEntries(LAYOUT_PRESET_IDS.map((id) => {
      const L = presetLayout(id)!;
      return [id, SIZE_NAMES[weaponSize(L.cols, L.rows)] ?? 'none'];
    }));
    expect(got).toEqual({
      'iphone11-portrait': 'large',
      'iphone11-landscape': 'medium',
      'iphone11-landscape-safe': 'medium',
      'iphonese2-portrait': 'large',
      'iphonese2-landscape': 'medium',
      'pixel4a-portrait': 'large',
      'pixel4a-landscape': 'medium',
      'a51-portrait': 'large',
      'a51-landscape': 'small',
      'a51-landscape-nav': 'medium',
      'motog7play-portrait': 'large',
      'motog7play-landscape': 'medium',
      'a10-portrait': 'large',
      'a10-landscape': 'medium',
      'desktop-1366': 'medium',
      'desktop-1920': 'medium',
      'desktop-2560': 'medium',
    });
  });

  it('each landscape preset’s live grid, less a 56 CSS px toolbar and the 36 px key strip: medium or small, and a51-landscape tiny', () => {
    const live: Record<string, string> = {};
    for (const id of LAYOUT_PRESET_IDS) {
      const p = LAYOUT_PRESETS[id]!;
      if (p.devW < p.devH) continue;
      const L = solveLayout({ devW: p.devW, devH: Math.floor(p.devH - (56 + 36) * p.dpr) });
      live[id] = `${L.cols}x${L.rows} ${SIZE_NAMES[weaponSize(L.cols, L.rows)] ?? 'none'}`;
    }
    expect(live).toEqual({
      'iphone11-landscape': '149x26 medium',
      'iphone11-landscape-safe': '133x26 medium',
      'iphonese2-landscape': '111x23 small',
      'pixel4a-landscape': '130x22 small',
      'a51-landscape': '100x17 tiny',
      'a51-landscape-nav': '133x23 small',
      'motog7play-landscape': '126x22 small',
      'a10-landscape': '126x22 small',
      'desktop-1366': '113x28 medium',
      'desktop-1920': '106x27 medium',
      'desktop-2560': '106x28 medium',
    });
  });
});

describe('placement', () => {
  const GRIDS: readonly (readonly [number, number])[] = [[60, 65], [69, 74], [106, 30], [111, 31], [100, 22], [100, 17], [149, 34], [40, 9], [41, 11], [106, 12], [55, 36]];

  it.each(GRIDS)('%i×%i: the bottom rows, centred (the barrel on the aim column), never in an edge-mark column, below the aim cells', (cols, rows) => {
    for (const weapon of [1, 2] as const) {
      const ov = drawn(cols, rows, frame(weapon));
      const size = weaponSize(cols, rows);
      const p = WEAPON_PIECES[weapon]![size]!;
      const r0 = rows - p.h;
      const c0 = (cols - p.w) >> 1;
      const cells = weaponCells(ov);
      const expected = new Set<string>();
      for (let c = 0; c < p.w; c++) for (let r = p.top[c]!; r < p.h; r++) expected.add(`${c0 + c},${r0 + r}`);
      expect(cells).toEqual(expected);
      for (let r = 0; r < p.h; r++) for (let c = 0; c < p.w; c++) {
        if (r < p.top[c]!) continue;
        expect(texel(ov, c0 + c, r0 + r)).toEqual({ glyph: p.glyph[r * p.w + c], fg: p.fg[r * p.w + c], role: Role.weapon, flags: Flag.overlay });
      }
      // The muzzle (the art's top in the centre column) is in the aim column cols >> 1.
      expect(texel(ov, cols >> 1, r0).role).toBe(Role.weapon);
      expect(texel(ov, cols >> 1, r0).glyph).not.toBe(0);
      expect(texel(ov, cols >> 1, r0 - 1).role).toBe(Role.empty);
      for (const k of cells) {
        const [c, r] = k.split(',').map(Number) as [number, number];
        expect(c).toBeGreaterThan(0);
        expect(c).toBeLessThan(cols - 1);
        expect(r).toBeGreaterThan(rows >> 1); // below both aim rows and the aim mark's row
      }
      // The top row: at least ceil(2·rows/3), or rows − 4 on 9–11 rows.
      expect(r0).toBeGreaterThanOrEqual(rows >= 9 && rows <= 11 ? rows - 4 : Math.ceil((2 * rows) / 3));
    }
  });

  it('draws nothing without a frame, with weapon 0 (the bakeoff), on a grid under #hint or under 9 rows', () => {
    expect(weaponCells(drawn(60, 65, null)).size).toBe(0);
    expect(weaponCells(drawn(60, 65, frame(0))).size).toBe(0);
    expect(weaponCells(drawn(39, 65, frame(1))).size).toBe(0);
    expect(weaponCells(drawn(106, 8, frame(2))).size).toBe(0);
    expect(drawn(60, 65, frame(0)).gpu.every((b) => b === 0)).toBe(true);
  });

  it('negative control: the same check sees the weapon’s cells', () => {
    expect(weaponCells(drawn(60, 65, frame(1))).size).toBeGreaterThan(100);
  });

  /** Every preset's grid, and the short grids 106×9, 113×9 and 113×10. */
  const FIST_GRIDS: readonly (readonly [string, number, number])[] = [
    ...LAYOUT_PRESET_IDS.map((id) => {
      const L = presetLayout(id)!;
      return [id, L.cols, L.rows] as const;
    }),
    ['106x9', 106, 9],
    ['113x9', 113, 9],
    ['113x10', 113, 10],
  ];

  it.each(FIST_GRIDS)('the fist and the bomb on %s (%i×%i), at rest, in the blow and in the recoil: the at-rest footprint, centred, below the aim cells, never in an edge-mark column', (_id, cols, rows) => {
    const size = weaponSize(cols, rows);
    expect(size).toBeGreaterThanOrEqual(0);
    for (const [weapon, period] of [[FIST, FIST_PERIOD_TICKS], [BOMB, BOMB_PERIOD_TICKS]] as const) {
      const p = WEAPON_PIECES[weapon]![size]!;
      const r0 = rows - p.h;
      const c0 = (cols - p.w) >> 1;
      const footprint = footprintOf(p, c0, r0);
      for (const since of [-1, 0, 7, 8, 11, 12, period - 1]) {
        const ov = drawn(cols, rows, frame(weapon, { sinceShot: since }));
        const cells = weaponCells(ov);
        expect(cells, `weapon ${weapon} since ${since}`).toEqual(footprint);
        for (const k of cells) {
          const [c, r] = k.split(',').map(Number) as [number, number];
          expect(c).toBeGreaterThan(0);
          expect(c).toBeLessThan(cols - 1);
          expect(r).toBeGreaterThan(rows >> 1); // below both aim rows and the aim mark's row
        }
        // The art's top row (the fist's knuckles, the bomb's fuse) on the aim column cols >> 1: on the footprint's top
        // row in the blow, a row below it otherwise.
        const top = r0 + blowPose(since);
        expect(texel(ov, cols >> 1, top).glyph, `weapon ${weapon} since ${since}`).not.toBe(0);
        expect(texel(ov, cols >> 1, r0 - 1).role).toBe(Role.empty);
      }
      // The top row: at least ceil(2·rows/3), or rows − 4 on 9–11 rows.
      expect(r0).toBeGreaterThanOrEqual(rows >= 9 && rows <= 11 ? rows - 4 : Math.ceil((2 * rows) / 3));
    }
  });

  it('the fist’s and the bomb’s placement covers the sizes: the 17 presets large, medium and small, the short grids tiny', () => {
    const sizes = FIST_GRIDS.map(([id, cols, rows]) => `${id} ${SIZE_NAMES[weaponSize(cols, rows)] ?? 'none'}`);
    expect(sizes.filter((s) => s.endsWith('large'))).toHaveLength(6);
    expect(sizes.filter((s) => s.endsWith('medium'))).toHaveLength(10);
    expect(sizes.filter((s) => s.endsWith('small'))).toEqual(['a51-landscape small']);
    expect(sizes.filter((s) => s.endsWith('tiny'))).toEqual(['106x9 tiny', '113x9 tiny', '113x10 tiny']);
  });
});

/** The pass state across frames: one overlay and one pass, drawn frame after frame. */
function sequence(cols: number, rows: number): { ov: OverlayBuffer; wp: WeaponPass; draw: (f: OverlayFrame | null) => Set<string> } {
  const ov = createOverlayBuffer(cols, rows);
  const wp = createWeaponPass();
  return { ov, wp, draw: (f) => (drawWeapon(wp, ov, f), weaponCells(ov)) };
}

/**
 * The kick and rest rows of one weapon that its pieces cannot take inside their fixed footprint, each named (none when
 * they fit): below 0 the art would rise past the footprint's top, and deeper than h − 2 of its shortest piece (tiny,
 * 4 rows) fewer than its top 2 rows would show.
 */
function kickFailures(name: string, kick: ArrayLike<number>, rest: number, h: number): string[] {
  const out: string[] = [];
  const rows = [...Array.from(kick, (k, since): [string, number] => [`since ${since}`, k]), ['at rest', rest] as [string, number]];
  for (const [at, k] of rows) {
    if (k < 0) out.push(`${name} ${at}: ${k} rows, rising past its footprint's top`);
    else if (k > h - 2) out.push(`${name} ${at}: ${k} rows, more than ${h - 2}: fewer than its top 2 rows show`);
  }
  return out;
}

describe('the kick: inside the fixed footprint', () => {
  it('the tables: the rifle 1 row for 2 frames, the launcher 2 rows for 2 frames then 1 row for 2, the fist and the bomb at full height for 8 (the blow, the throw) then 2 rows for 4 (the recoil); at rest the guns 0 rows, the fist and the bomb 1', () => {
    const blow = [0, 0, 0, 0, 0, 0, 0, 0, 2, 2, 2, 2];
    expect(WEAPON_KICK.map((k) => [...k])).toEqual([[], [1, 1], [2, 2, 1, 1], blow, blow]);
    expect([...WEAPON_REST]).toEqual([0, 0, 0, 1, 1]);
    // The guns rest where they always have, so no frame that draws them (no golden) changes.
    expect([WEAPON_REST[1], WEAPON_REST[2]]).toEqual([0, 0]);
    // The bomb's throw is the fist's blow, one table, so the two cannot drift apart.
    expect(WEAPON_KICK[BOMB]).toBe(WEAPON_KICK[FIST]);
  });

  it('every kick and rest stays inside the footprint: 0 to h − 2 rows of the shortest piece, never a rise past its top', () => {
    for (const weapon of WEAPONS) {
      const h = Math.min(...WEAPON_PIECES[weapon]!.map((p) => p.h));
      expect(h).toBe(4);
      expect(kickFailures(`weapon ${weapon}`, WEAPON_KICK[weapon]!, WEAPON_REST[weapon]!, h)).toEqual([]);
    }
    // Negative controls: a negative kick (the blow a row above the rest at the footprint's top) and one too deep.
    expect(kickFailures('weapon 3', Int8Array.of(-1, -1, 0), 0, 4)).toEqual(["weapon 3 since 0: -1 rows, rising past its footprint's top", "weapon 3 since 1: -1 rows, rising past its footprint's top"]);
    expect(kickFailures('weapon 3', Uint8Array.of(0, 3), 1, 4)).toEqual(['weapon 3 since 1: 3 rows, more than 2: fewer than its top 2 rows show']);
  });

  it.each([[1, RIFLE_PERIOD_TICKS], [2, LAUNCHER_PERIOD_TICKS], [3, FIST_PERIOD_TICKS], [4, BOMB_PERIOD_TICKS]] as const)('weapon %i: every frame since its shot, strike or throw has the at-rest footprint, the art moved down by the kick, blanks on top', (weapon, period) => {
    for (const [cols, rows] of GRID_OF_SIZE) {
      const s = sequence(cols, rows);
      const rest = s.draw(frame(weapon));
      const restTexels = [...rest].map((k) => k.split(',').map(Number) as [number, number]).map(([c, r]) => texel(s.ov, c, r));
      const p = WEAPON_PIECES[weapon]![weaponSize(cols, rows)]!;
      const r0 = rows - p.h;
      const c0 = (cols - p.w) >> 1;
      expect(rest).toEqual(footprintOf(p, c0, r0));
      for (let since = -1; since < period; since++) {
        const cells = s.draw(frame(weapon, { sinceShot: since }));
        expect(cells, `${cols}×${rows} since ${since}`).toEqual(rest);
        const k = WEAPON_KICK[weapon]![since] ?? WEAPON_REST[weapon]!;
        for (let c = 0; c < p.w; c++) {
          for (let r = p.top[c]!; r < p.h; r++) {
            const src = r - k;
            const t = texel(s.ov, c0 + c, r0 + r);
            expect(t.role).toBe(Role.weapon);
            expect([t.glyph, t.fg], `${cols}×${rows} since ${since} (${c}, ${r})`).toEqual(src >= p.top[c]! ? [p.glyph[src * p.w + c], p.fg[src * p.w + c]] : [0, 0]);
          }
        }
      }
      // Back at rest: the at-rest art again.
      s.draw(frame(weapon));
      expect([...rest].map((key) => key.split(',').map(Number) as [number, number]).map(([c, r]) => texel(s.ov, c, r))).toEqual(restTexels);
    }
  });

  it('a kick shows: the muzzle cell turns blank and the art moves down', () => {
    const at = drawn(60, 65, frame(1));
    const kicked = drawn(60, 65, frame(1, { sinceShot: 0 }));
    expect(kicked.gpu).not.toEqual(at.gpu);
    const r0 = 65 - 12;
    expect(texel(kicked, 30, r0)).toMatchObject({ glyph: 0, fg: 0, role: Role.weapon });
    expect(texel(kicked, 30, r0 + 1).glyph).toBe(texel(at, 30, r0).glyph);
  });

  it.each([['fist', FIST, FIST_PERIOD_TICKS], ['bomb', BOMB, BOMB_PERIOD_TICKS]] as const)('the %s’s poses by sinceShot, at every size: the blow at full height 0-7, the recoil 2 rows down 8-11, at rest 1 row down from 12 and at −1; one footprint throughout', (_name, weapon, period) => {
    const sinces = [-1, ...Array.from({ length: period + 21 }, (_, i) => i), 100, 255];
    for (const [cols, rows] of GRID_OF_SIZE) {
      const p = WEAPON_PIECES[weapon]![weaponSize(cols, rows)]!;
      const r0 = rows - p.h;
      const c0 = (cols - p.w) >> 1;
      const footprint = footprintOf(p, c0, r0);
      for (const since of sinces) {
        const ov = drawn(cols, rows, frame(weapon, { sinceShot: since }));
        const at = `${cols}×${rows} since ${since}`;
        expect(weaponCells(ov), at).toEqual(footprint);
        const k = blowPose(since);
        for (let c = 0; c < p.w; c++) {
          for (let r = p.top[c]!; r < p.h; r++) {
            const src = r - k;
            const t = texel(ov, c0 + c, r0 + r);
            expect([t.glyph, t.fg, t.role, t.flags], `${at} (${c}, ${r})`).toEqual(src >= p.top[c]! ? [p.glyph[src * p.w + c], p.fg[src * p.w + c], Role.weapon, WEAPON_FLAGS] : [0, 0, Role.weapon, WEAPON_FLAGS]);
          }
        }
      }
    }
  });

  it('the blow shows the whole fist; at rest each column’s top footprint cell is an opaque blank, a dark rim above the knuckles', () => {
    for (const [cols, rows] of GRID_OF_SIZE) {
      const p = WEAPON_PIECES[FIST]![weaponSize(cols, rows)]!;
      const r0 = rows - p.h;
      const c0 = (cols - p.w) >> 1;
      const blow = drawn(cols, rows, frame(FIST, { sinceShot: 0 }));
      const rest = drawn(cols, rows, frame(FIST));
      for (let c = 0; c < p.w; c++) {
        for (let r = p.top[c]!; r < p.h; r++) expect(texel(blow, c0 + c, r0 + r).glyph, `${cols}×${rows} blow (${c}, ${r})`).toBe(p.glyph[r * p.w + c]);
        expect(texel(rest, c0 + c, r0 + p.top[c]!), `${cols}×${rows} rest, column ${c}`).toEqual({ glyph: 0, fg: 0, role: Role.weapon, flags: WEAPON_FLAGS });
      }
      // The knuckles a row up in the blow, two rows down in the recoil.
      const recoil = drawn(cols, rows, frame(FIST, { sinceShot: 8 }));
      const mid = cols >> 1;
      // In the blow the aim column's top cell is a knuckle, `(` or `)` (the muzzle cell: its centre column's top ink).
      expect([glyphOf('('), glyphOf(')')]).toContain(texel(blow, mid, r0).glyph);
      expect(texel(blow, mid, r0).glyph).toBe(p.glyph[p.w >> 1]);
      expect(texel(rest, mid, r0 + 1).glyph).toBe(texel(blow, mid, r0).glyph);
      expect(texel(recoil, mid, r0 + 2).glyph).toBe(texel(blow, mid, r0).glyph);
      expect([texel(rest, mid, r0).glyph, texel(recoil, mid, r0).glyph, texel(recoil, mid, r0 + 1).glyph]).toEqual([0, 0, 0]);
    }
  });

  it(`each fist pose lasts more than MAX_TICKS_PER_FRAME (${MAX_TICKS_PER_FRAME}) ticks of the strike’s ${FIST_PERIOD_TICKS}, so a strike shows all three at 60 Hz, at 30 Hz and at a 3-tick catch-up`, () => {
    const runs: [pose: number, ticks: number][] = [];
    for (let since = 0; since < FIST_PERIOD_TICKS; since++) {
      const k = WEAPON_KICK[FIST]![since] ?? WEAPON_REST[FIST]!;
      const last = runs[runs.length - 1];
      if (last !== undefined && last[0] === k) last[1]++;
      else runs.push([k, 1]);
    }
    expect(runs).toEqual([[0, 8], [2, 4], [1, 8]]);
    for (const [, ticks] of runs) expect(ticks).toBeGreaterThan(MAX_TICKS_PER_FRAME);
  });

  it('the throw shows the whole bomb, the bomb still in the hand; at rest each column’s top footprint cell is an opaque blank, a dark rim above the fuse', () => {
    for (const [cols, rows] of GRID_OF_SIZE) {
      const p = WEAPON_PIECES[BOMB]![weaponSize(cols, rows)]!;
      const r0 = rows - p.h;
      const c0 = (cols - p.w) >> 1;
      const thrown = drawn(cols, rows, frame(BOMB, { sinceShot: 0 }));
      const rest = drawn(cols, rows, frame(BOMB));
      for (let c = 0; c < p.w; c++) {
        for (let r = p.top[c]!; r < p.h; r++) expect(texel(thrown, c0 + c, r0 + r).glyph, `${cols}×${rows} throw (${c}, ${r})`).toBe(p.glyph[r * p.w + c]);
        expect(texel(rest, c0 + c, r0 + p.top[c]!), `${cols}×${rows} rest, column ${c}`).toEqual({ glyph: 0, fg: 0, role: Role.weapon, flags: WEAPON_FLAGS });
      }
      // In the throw the aim column's top cell (the muzzle cell) is the fuse's `'`, or at the tiny size, which has no
      // fuse, the `;` of the bomb's top; a row down at rest, two in the recoil.
      const recoil = drawn(cols, rows, frame(BOMB, { sinceShot: 8 }));
      const mid = cols >> 1;
      expect(texel(thrown, mid, r0).glyph, `${cols}×${rows}`).toBe(glyphOf(p.h === 4 ? ';' : "'"));
      expect(texel(thrown, mid, r0).glyph).toBe(p.glyph[p.w >> 1]);
      expect(texel(rest, mid, r0 + 1).glyph).toBe(texel(thrown, mid, r0).glyph);
      expect(texel(recoil, mid, r0 + 2).glyph).toBe(texel(thrown, mid, r0).glyph);
      expect([texel(rest, mid, r0).glyph, texel(recoil, mid, r0).glyph, texel(recoil, mid, r0 + 1).glyph]).toEqual([0, 0, 0]);
    }
  });

  it(`each pose of the bomb’s throw lasts more than MAX_TICKS_PER_FRAME (${MAX_TICKS_PER_FRAME}) ticks of its ${BOMB_PERIOD_TICKS}, so a throw shows all three at 60 Hz, at 30 Hz and at a 3-tick catch-up`, () => {
    const runs: [pose: number, ticks: number][] = [];
    for (let since = 0; since < BOMB_PERIOD_TICKS; since++) {
      const k = WEAPON_KICK[BOMB]![since] ?? WEAPON_REST[BOMB]!;
      const last = runs[runs.length - 1];
      if (last !== undefined && last[0] === k) last[1]++;
      else runs.push([k, 1]);
    }
    expect(runs).toEqual([[0, 8], [2, 4], [1, BOMB_PERIOD_TICKS - 12]]);
    for (const [, ticks] of runs) expect(ticks).toBeGreaterThan(MAX_TICKS_PER_FRAME);
  });
});

describe('the lower and raise: a subset of the footprint, at least the top 2 rows showing', () => {
  it.each([1, 2] as const)('weapon %i lowered by min(h − 2, wait): the art moved down, the scene above it', (weapon) => {
    for (const [cols, rows] of [[60, 65], [106, 30], [100, 22], [106, 10]] as const) {
      const s = sequence(cols, rows);
      const rest = s.draw(frame(weapon));
      const p = WEAPON_PIECES[weapon]![weaponSize(cols, rows)]!;
      const r0 = rows - p.h;
      const c0 = (cols - p.w) >> 1;
      let last = rest.size + 1;
      for (let wait = 0; wait <= LAUNCHER_PERIOD_TICKS; wait++) {
        const cells = s.draw(frame(weapon, { wait }));
        const d = Math.min(p.h - 2, wait);
        for (const k of cells) expect(rest.has(k), `${cols}×${rows} wait ${wait}: ${k} outside the footprint`).toBe(true);
        expect(cells.size).toBeLessThanOrEqual(last);
        last = cells.size;
        const expected = new Set<string>();
        for (let c = 0; c < p.w; c++) {
          for (let r = p.top[c]! + d; r < p.h; r++) {
            expected.add(`${c0 + c},${r0 + r}`);
            const t = texel(s.ov, c0 + c, r0 + r);
            expect([t.glyph, t.fg]).toEqual([p.glyph[(r - d) * p.w + c], p.fg[(r - d) * p.w + c]]);
          }
        }
        expect(cells).toEqual(expected);
        // At least the art's top 2 rows show: its top row (the muzzle) is never below the second last row.
        expect(r0 + p.top[p.w >> 1]! + d).toBeLessThanOrEqual(rows - 2);
      }
    }
  });

  // The Session never lowers the bomb (no cooldown runs above its period, the longest: tests/session/bomb-view.test.ts),
  // but the pass lowers whatever weapon its frame holds a wait for, the bomb as the fist.
  it.each([['fist', FIST, 'the knuckles'], ['bomb', BOMB, 'its top row']] as const)('the %s lowered by min(h − 2, wait) keeps its rest pose: the footprint moved down, the art a row below its top, %s always shown', (_name, weapon, _top) => {
    for (const [cols, rows] of GRID_OF_SIZE) {
      const s = sequence(cols, rows);
      const rest = s.draw(frame(weapon));
      const p = WEAPON_PIECES[weapon]![weaponSize(cols, rows)]!;
      const r0 = rows - p.h;
      const c0 = (cols - p.w) >> 1;
      const k = WEAPON_REST[weapon]!;
      let last = rest.size + 1;
      for (let wait = 0; wait <= LAUNCHER_PERIOD_TICKS; wait++) {
        const cells = s.draw(frame(weapon, { wait }));
        const d = Math.min(p.h - 2, wait);
        for (const key of cells) expect(rest.has(key), `${cols}×${rows} wait ${wait}: ${key} outside the footprint`).toBe(true);
        expect(cells.size).toBeLessThanOrEqual(last);
        last = cells.size;
        expect(cells).toEqual(footprintOf(p, c0, r0, d));
        for (let c = 0; c < p.w; c++) {
          for (let r = p.top[c]! + d; r < p.h; r++) {
            const src = r - k - d;
            const t = texel(s.ov, c0 + c, r0 + r);
            expect([t.glyph, t.fg], `${cols}×${rows} wait ${wait} (${c}, ${r})`).toEqual(src >= p.top[c]! ? [p.glyph[src * p.w + c], p.fg[src * p.w + c]] : [0, 0]);
          }
        }
        // The art's top row in the aim column (the fist's knuckles, the bomb's fuse) is drawn, at most on the bottom row.
        expect(r0 + k + d).toBeLessThanOrEqual(rows - 1);
        expect(texel(s.ov, cols >> 1, r0 + k + d).glyph).toBe(p.glyph[p.w >> 1]);
      }
    }
  });
});

describe('muzzleRow: where a shot leaves the drawn art (the shot pass’s muzzle)', () => {
  /** The first row of column cols >> 1 that holds a weapon texel, or rows. */
  const footprintTop = (ov: OverlayBuffer): number => {
    for (let r = 0; r < ov.rows; r++) if (texel(ov, ov.cols >> 1, r).role === Role.weapon) return r;
    return ov.rows;
  };

  it('the art’s top in the centre column, rows − h + min(h − 2, wait): at rest, kicked (its blank top cell) and lowered; the fist at rest and in the recoil too', () => {
    for (const [cols, rows] of [[60, 65], [69, 74], [106, 30], [111, 31], [100, 22], [41, 10], [40, 9]] as const) {
      for (const weapon of WEAPONS) {
        const p = WEAPON_PIECES[weapon]![weaponSize(cols, rows)]!;
        for (const wait of [0, 1, 5, p.h - 3, p.h - 2, p.h - 1, 39]) {
          for (const sinceShot of wait === 0 ? [-1, 0, 1, 2, 3, 7, 8, 11, 12] : [-1]) {
            const f = frame(weapon, { wait, sinceShot });
            const m = muzzleRow(cols, rows, f);
            expect(m, `${cols}×${rows} weapon ${weapon} wait ${wait} since ${sinceShot}`).toBe(rows - p.h + Math.min(p.h - 2, wait));
            expect(footprintTop(drawn(cols, rows, f)), `${cols}×${rows} weapon ${weapon} wait ${wait} since ${sinceShot}`).toBe(m);
          }
        }
      }
    }
  });

  it('the bottom edge, rows, with no art: no frame, weapon 0, under #hint, under 9 rows', () => {
    expect(muzzleRow(60, 65, null)).toBe(65);
    expect(muzzleRow(60, 65, frame(0))).toBe(65);
    expect(muzzleRow(LAYOUT_HINT_COLS - 1, 30, frame(1))).toBe(30);
    expect(muzzleRow(106, 8, frame(2, { wait: 5 }))).toBe(8);
    expect(footprintTop(drawn(106, 8, frame(2)))).toBe(8);
  });
});

describe('across frames', () => {
  it('the swap: the previous weapon’s art is cleared, only the new one’s texels remain', () => {
    const s = sequence(60, 65);
    const rifle = s.draw(frame(1));
    const launcher = s.draw(frame(2));
    expect(launcher).toEqual(weaponCells(drawn(60, 65, frame(2))));
    expect(s.ov.gpu).toEqual(drawn(60, 65, frame(2)).gpu);
    expect(s.draw(frame(1))).toEqual(rifle);
    expect(s.ov.gpu).toEqual(drawn(60, 65, frame(1)).gpu);
    // To the fist, the bomb and back, through a blow and a throw: each frame only the weapon in hand.
    for (const f of [frame(FIST), frame(FIST, { sinceShot: 0 }), frame(2, { sinceShot: 0 }), frame(FIST, { sinceShot: 9 }), frame(BOMB), frame(BOMB, { sinceShot: 0 }), frame(FIST), frame(BOMB, { sinceShot: 9 }), frame(1)]) {
      expect(s.draw(f), `weapon ${f.weapon} since ${f.sinceShot}`).toEqual(footprintOf(WEAPON_PIECES[f.weapon]![LARGE]!, (60 - WEAPON_PIECES[f.weapon]![LARGE]!.w) >> 1, 65 - 12));
      expect(s.ov.gpu, `weapon ${f.weapon} since ${f.sinceShot}`).toEqual(drawn(60, 65, f).gpu);
    }
  });

  it('hidden: weapon 0 or no frame after a drawn one clears the art', () => {
    for (const next of [frame(0), null]) {
      for (const before of [frame(2, { sinceShot: 0 }), frame(FIST, { sinceShot: 0 }), frame(FIST), frame(BOMB, { sinceShot: 0 }), frame(BOMB)]) {
        const s = sequence(106, 30);
        expect(s.draw(before).size, `weapon ${before.weapon}`).toBeGreaterThan(0);
        expect(s.draw(next).size).toBe(0);
        expect(s.ov.gpu.every((b) => b === 0)).toBe(true);
      }
    }
  });

  it('never touches another overlay texel: the edge marks (and any non-weapon texel) are left as they are', () => {
    const cols = 60;
    const rows = 65;
    const s = sequence(cols, rows);
    const mid = (rows - 3) >> 1;
    writeOverlayCell(s.ov, 0, mid, EDGE_MARK_LEFT, EDGE_MARK_FG, Role.marker, EDGE_MARK_FLAGS);
    writeOverlayCell(s.ov, cols - 1, mid + 1, EDGE_MARK_RIGHT, EDGE_MARK_FG, Role.marker, EDGE_MARK_FLAGS);
    // A non-weapon texel inside last frame's rectangle survives the clear.
    const p = WEAPON_PIECES[1]![LARGE]!;
    const c0 = (cols - p.w) >> 1;
    const r0 = rows - p.h;
    writeOverlayCell(s.ov, c0, r0, glyphOf('<'), EDGE_MARK_FG, Role.marker, EDGE_MARK_FLAGS);
    const before = [texel(s.ov, 0, mid), texel(s.ov, cols - 1, mid + 1), texel(s.ov, c0, r0)];
    for (const f of [frame(1), frame(1, { sinceShot: 0 }), frame(2), frame(1, { wait: 30 }), frame(FIST), frame(FIST, { sinceShot: 0 }), frame(FIST, { sinceShot: 8 }), frame(FIST, { wait: 30 }), frame(BOMB), frame(BOMB, { sinceShot: 0 }), frame(BOMB, { sinceShot: 8 }), frame(0), null]) {
      s.draw(f);
      expect([texel(s.ov, 0, mid), texel(s.ov, cols - 1, mid + 1), texel(s.ov, c0, r0)]).toEqual(before);
    }
  });

  it('a smaller overlay than last frame’s rectangle is cleared within its bounds only', () => {
    const wp = createWeaponPass();
    drawWeapon(wp, createOverlayBuffer(60, 65), frame(1));
    const small = createOverlayBuffer(40, 9);
    expect(() => drawWeapon(wp, small, frame(1))).not.toThrow();
    expect(weaponCells(small)).toEqual(weaponCells(drawn(40, 9, frame(1))));
  });
});

describe('actors show through the weapon art (R5a: bodies 6 and pickups 7 above weapon art 8)', () => {
  // Each scene actor role, with the actor flag, on a weapon cell: the composite (copy, goldens, plane hashes) shows the actor.
  it.each([
    ['a creature letter', Role.creatureLetter, 'm', 0],
    ['a warning', Role.creatureLetter, 'M', Flag.reverse],
    ['a creature body', Role.creatureBody, '#', 0],
    ['a projectile head', Role.projectileHead, '*', 0],
    ['a projectile trail', Role.projectileTrail, '/', 0],
    ['the lock-on marker', Role.marker, '>', 0],
    ['a pickup', Role.pickup, '$', 0],
  ] as const)('%s', (_name, role, ch, flags) => {
    const cols = 60;
    const rows = 65;
    const ov = drawn(cols, rows, frame(1));
    const buf = createCellBuffer({ cols, rows });
    const at = { c: 30, r: rows - 6 };
    expect(texel(ov, at.c, at.r).role).toBe(Role.weapon);
    writeCell(buf, at.c, at.r, glyphOf(ch), 40, role, Flag.actor | flags);
    const line = toClipboardText(buf, ov).split('\n')[at.r]!;
    expect(line[at.c]).toBe(ch);
    // The rest of the row is the weapon's.
    expect(line[at.c - 1]).toBe(String.fromCharCode(0x20 + texel(ov, at.c - 1, at.r).glyph));
  });
});
