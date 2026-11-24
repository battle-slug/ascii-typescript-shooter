// The aim mark: typeset/aim.ts draws two
// overlay cells on the aim row, one either side of the aim cells, never on
// them, in every typeset whose OverlayFrame asks for it. It reads no sim value.

import { describe, expect, it } from 'vitest';
import { createOverlayBuffer, FG, FLAGS, GLYPH, overlayIndex, ROLE, TEXEL_BYTES, writeOverlayCell, type OverlayBuffer } from '../../src/core/cells/buffer.ts';
import { Flag, Role, ROLE_RULES } from '../../src/core/cells/roles.ts';
import { FONT_CELL_H, FONT_CELL_W, FONT_ROWS } from '../../src/core/font/glyphs.gen.ts';
import { LAYOUT_PRESET_IDS, presetLayout } from '../../src/core/layout/presets.ts';
import { DEFAULT_RENDER_OPTIONS, optionBits, withOptions } from '../../src/core/options.ts';
import { createShotView } from '../../src/core/render/contracts.ts';
import { lumaForOptionBits } from '../../src/core/replay/flash-check.ts';
import { FLASH_DELTA } from '../../src/core/tuning.ts';
import { AIM_FG, AIM_FLAGS, AIM_GLYPH_EVEN, AIM_GLYPH_ODD, aimMarkCells, drawAim } from '../../src/core/typeset/aim.ts';
import { isAllowed, RESERVED_GLYPHS } from '../../src/core/typeset/classes.ts';
import { CVD_KINDS, Family, SHADES, THREAT_PRESETS } from '../../src/core/typeset/palette.gen.ts';
import type { OverlayFrame } from '../../src/core/typeset/typesetter.ts';

const glyphOf = (ch: string): number => ch.charCodeAt(0) - 0x20;
const ON: OverlayFrame = { weapon: 1, sinceShot: -1, wait: 0, aim: 1, shots: createShotView(0) };
const OFF: OverlayFrame = { ...ON, aim: 0 };

interface Mark {
  readonly col: number;
  readonly row: number;
  readonly ch: string;
  readonly fg: number;
  readonly role: number;
  readonly flags: number;
}
/** Every non-empty overlay texel. */
function marks(ov: OverlayBuffer): Mark[] {
  const out: Mark[] = [];
  for (let row = 0; row < ov.rows; row++) {
    for (let col = 0; col < ov.cols; col++) {
      const o = overlayIndex(ov.cols, col, row) * TEXEL_BYTES;
      if (ov.gpu[o + ROLE] === Role.empty) continue;
      out.push({ col, row, ch: String.fromCharCode(0x20 + ov.gpu[o + GLYPH]!), fg: ov.gpu[o + FG]!, role: ov.gpu[o + ROLE]!, flags: ov.gpu[o + FLAGS]! });
    }
  }
  return out;
}
const drawn = (cols: number, rows: number, view: OverlayFrame | null = ON): OverlayBuffer => {
  const ov = createOverlayBuffer(cols, rows);
  drawAim(ov, view);
  return ov;
};
/** The aim cells (mapD §1.3): the cells a shot through the view's centre passes, columns (cols−1)>>1..cols>>1 by rows (rows−1)>>1..rows>>1. */
function aimCells(cols: number, rows: number): Set<string> {
  const out = new Set<string>();
  for (let c = (cols - 1) >> 1; c <= cols >> 1; c++) for (let r = (rows - 1) >> 1; r <= rows >> 1; r++) out.add(`${c},${r}`);
  return out;
}
function coverage(g: number): number {
  let n = 0;
  for (let r = 0; r < FONT_CELL_H; r++) for (let b = FONT_ROWS[g * FONT_CELL_H + r] ?? 0; b !== 0; b >>= 1) n += b & 1;
  return n / (FONT_CELL_W * FONT_CELL_H);
}

describe('the cells and glyphs', () => {
  // Odd row counts draw `-`, even ones `_`.
  it.each([
    [60, 65, '-', [[28, 32], [31, 32]]],
    [106, 30, '_', [[51, 14], [54, 14]]],
    [111, 31, '-', [[54, 15], [56, 15]]],
    [69, 74, '_', [[33, 36], [35, 36]]],
    [100, 22, '_', [[48, 10], [51, 10]]],
  ] as const)('%i×%i: `%s` at %j', (cols, rows, ch, at) => {
    expect(marks(drawn(cols, rows))).toEqual(at.map(([col, row]) => ({ col, row, ch, fg: AIM_FG, role: Role.aim, flags: AIM_FLAGS })));
    expect(aimMarkCells(cols, rows)).toEqual(at);
  });

  const GRIDS: readonly (readonly [number, number])[] = [
    ...LAYOUT_PRESET_IDS.map((id) => [presetLayout(id)!.cols, presetLayout(id)!.rows] as const),
    // 39-41 columns by 9-12 rows, a DPR-1 ultrawide's and a 1440p monitor's, and tiny grids.
    ...[39, 40, 41].flatMap((cols) => [9, 10, 11, 12].map((rows) => [cols, rows] as const)),
    [106, 15], [114, 24], [106, 8], [5, 3], [6, 1], [7, 2],
  ];

  it.each(GRIDS)('%i×%i: row (rows−1)>>1, columns ((cols−1)>>1)−1 and (cols>>1)+1, never an aim cell, never an edge-mark column', (cols, rows) => {
    const m = marks(drawn(cols, rows));
    const row = (rows - 1) >> 1;
    expect(m.map((k) => [k.col, k.row])).toEqual([[((cols - 1) >> 1) - 1, row], [(cols >> 1) + 1, row]]);
    const aim = aimCells(cols, rows);
    for (const k of m) {
      expect(aim.has(`${k.col},${k.row}`), `${k.col},${k.row}`).toBe(false);
      expect(k.col).toBeGreaterThanOrEqual(1);
      expect(k.col).toBeLessThanOrEqual(cols - 2);
      expect(k.col).not.toBe(cols >> 1); // a straight trace's column never meets it
      expect(k.ch).toBe((rows & 1) === 1 ? '-' : '_');
    }
    // One either side, each next to an aim cell.
    expect(aim.has(`${m[0]!.col + 1},${row}`)).toBe(true);
    expect(aim.has(`${m[1]!.col - 1},${row}`)).toBe(true);
  });

  it('a grid too narrow for an arm inside columns 1..cols−2 draws only the arms that fit', () => {
    for (const cols of [1, 2, 3, 4]) expect(marks(drawn(cols, 9)), `${cols} columns`).toEqual([]);
    expect(marks(drawn(5, 9)).map((k) => k.col)).toEqual([1, 3]);
    expect(aimMarkCells(4, 9)).toEqual([]);
  });

  it('the glyphs: `-` (odd rows) and `_` (even rows), the shared strokes R3 gives the aim role; no reserved glyph', () => {
    expect([AIM_GLYPH_ODD, AIM_GLYPH_EVEN]).toEqual([glyphOf('-'), glyphOf('_')]);
    for (const g of [AIM_GLYPH_ODD, AIM_GLYPH_EVEN]) {
      expect(isAllowed(Role.aim, g)).toBe(true);
      expect(RESERVED_GLYPHS.includes(String.fromCharCode(0x20 + g))).toBe(false);
    }
    expect([...ROLE_RULES.aim.glyphs].sort()).toEqual(['-', '_']);
    expect(ROLE_RULES.aim.owns).toBe('');
  });
});

describe('the tone', () => {
  it('the marker family’s brightest shade, the overlay flag, never reverse', () => {
    expect(AIM_FG).toBe(Family.marker * SHADES + SHADES - 1);
    expect(AIM_FLAGS).toBe(Flag.overlay);
    expect(ROLE_RULES.aim.families).toEqual(['marker']);
  });

  it('below FLASH_DELTA in every palette row the checker judges a frame in (L ≤ 0.0694)', () => {
    const rows = [
      lumaForOptionBits(0),
      lumaForOptionBits(optionBits(withOptions(DEFAULT_RENDER_OPTIONS, { mono: true }))),
      ...THREAT_PRESETS.map((t) => lumaForOptionBits(optionBits(withOptions(DEFAULT_RENDER_OPTIONS, { threatPreset: t })))),
      ...CVD_KINDS.map((k) => lumaForOptionBits(optionBits(withOptions(DEFAULT_RENDER_OPTIONS, { cvd: k })))),
    ];
    let peak = 0;
    for (const Y of rows) {
      for (const g of [AIM_GLYPH_ODD, AIM_GLYPH_EVEN]) {
        const L = coverage(g) * (Y[AIM_FG] ?? 0);
        peak = Math.max(peak, L);
        expect(L).toBeLessThan(FLASH_DELTA);
      }
    }
    expect(peak).toBeGreaterThan(0.06);
    expect(peak).toBeLessThanOrEqual(0.0695);
  });
});

describe('when it is drawn', () => {
  it('only with aim 1: no frame or aim 0 draws nothing, and clears a mark drawn before', () => {
    expect(marks(drawn(60, 65, null))).toEqual([]);
    expect(marks(drawn(60, 65, OFF))).toEqual([]);
    for (const next of [OFF, null]) {
      const ov = drawn(60, 65);
      expect(marks(ov)).toHaveLength(2);
      drawAim(ov, next);
      expect(ov.gpu.every((b) => b === 0)).toBe(true);
    }
  });

  it('static: the same bytes whatever the weapon, the kick and the lowering', () => {
    const at = drawn(106, 30).gpu;
    for (const v of [{ ...ON, weapon: 0 }, { ...ON, weapon: 2, sinceShot: 0 }, { ...ON, wait: 30 }] as const) expect(drawn(106, 30, v).gpu).toEqual(at);
    const ov = drawn(106, 30);
    drawAim(ov, ON);
    expect(ov.gpu).toEqual(at);
  });

  it('never touches another overlay texel, and clearing leaves a texel of another role in a mark cell alone', () => {
    const ov = createOverlayBuffer(60, 65);
    writeOverlayCell(ov, 0, 31, glyphOf('<'), 47, Role.marker, Flag.overlay | Flag.debug);
    writeOverlayCell(ov, 30, 60, glyphOf('#'), 5, Role.weapon, Flag.overlay);
    const before = ov.gpu.slice();
    drawAim(ov, ON);
    drawAim(ov, OFF);
    expect(ov.gpu).toEqual(before);
    // A non-aim texel in a mark cell is not the mark's to clear.
    writeOverlayCell(ov, 28, 32, glyphOf('#'), 5, Role.weapon, Flag.overlay);
    const held = ov.gpu.slice();
    drawAim(ov, OFF);
    expect(ov.gpu).toEqual(held);
  });
});
