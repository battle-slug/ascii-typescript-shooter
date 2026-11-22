// The flash checker's fixtures (task 1.8; plan: "Flash safety" item 8): each
// proves the checker itself, on synthetic cell frames, before it judges a
// replay. Written red first against a stub that always said PASS.
//
// A synthetic flash cell is a reverse-video space: the cell fills with
// SIGNAL_WHITE (L = 1); its dark state is a blank cell (L = 0).

import { describe, expect, it } from 'vitest';
import { createCellBuffer, writeCell, createFrameMeta, type CellBuffer } from '../../src/core/cells/buffer.ts';
import { Flag, Role } from '../../src/core/cells/roles.ts';
import { FONT_CELL_H, FONT_CELL_W, FONT_ROWS } from '../../src/core/font/glyphs.gen.ts';
import { LAYOUT_PRESETS, presetLayout } from '../../src/core/layout/presets.ts';
import { cellLuminance, createFlashCheck, flashReport, maxCssCellArea, N_THR_MIN, observeFlashFrame, runFlashCheck, windowCells, type FlashReport } from '../../src/core/replay/flash-check.ts';
import { COLOR_RGB, SIGNAL_WHITE } from '../../src/core/typeset/palette.gen.ts';
import { FLASH_AREA_CSS_PX2, FLASH_FAIL_TRANSITIONS, FLASH_WARN_TRANSITIONS, FLASH_WINDOW_CSS_H, FLASH_WINDOW_CSS_W, TICK_HZ, WARN_MAX, FLASH_CONCURRENT_TICKS } from '../../src/core/tuning.ts';
import { level, replay } from '../determinism/shared.ts';

const BLANK = 0;
const HASH = '#'.charCodeAt(0) - 0x20;

/** Runs `seconds` of synthetic frames: cell (c, r) is lit at tick t when on(t, c, r). */
function synth(cols: number, rows: number, seconds: number, on: (t: number, c: number, r: number) => boolean): FlashReport {
  const check = createFlashCheck();
  const buf: CellBuffer = createCellBuffer({ cols, rows });
  for (let t = 0; t <= seconds * TICK_HZ; t++) {
    for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) writeCell(buf, c, r, BLANK, 0, Role.empty, on(t, c, r) ? Flag.reverse : 0);
    buf.meta = createFrameMeta({ cols, rows, tick: t });
    observeFlashFrame(check, buf);
  }
  return flashReport(check);
}

/** A square wave of `hz` (a period of TICK_HZ / hz ticks), lit for its first half, starting at `phase` ticks. */
const wave = (hz: number, phase = 0) => (t: number): boolean => {
  const period = TICK_HZ / hz;
  const u = (((t - phase) % period) + period) % period;
  return u < period / 2;
};

const PORTRAIT = presetLayout('pixel4a-portrait')!;
const { cols: COLS, rows: ROWS } = PORTRAIT;

/** The first `n` cells of the grid in reading order inside one 10° window, as a membership test. */
const firstN = (n: number) => {
  const [wc] = windowCells(COLS, ROWS);
  return (c: number, r: number): boolean => c < wc && r * wc + c < n;
};

const lin = (v: number): number => (v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4);
const Y = (fg: number): number => 0.2126 * lin(COLOR_RGB[fg * 3]!) + 0.7152 * lin(COLOR_RGB[fg * 3 + 1]!) + 0.0722 * lin(COLOR_RGB[fg * 3 + 2]!);
const ink = (glyph: number): number => {
  let n = 0;
  for (let r = 0; r < FONT_CELL_H; r++) for (let b = FONT_ROWS[glyph * FONT_CELL_H + r]!; b !== 0; b >>= 1) n += b & 1;
  return n / (FONT_CELL_W * FONT_CELL_H);
};

describe('the threshold', () => {
  it('N_THR_MIN = ceil(FLASH_AREA_CSS_PX2 / the largest CSS cell of any layout preset), about 19 cells', () => {
    // CSS px are at most device px (DPR ≥ 1), so a preset's largest CSS cell is its device cell.
    const largest = Math.max(...Object.keys(LAYOUT_PRESETS).map((id) => presetLayout(id)!.cellW * presetLayout(id)!.cellH));
    expect(maxCssCellArea()).toBe(largest);
    expect(N_THR_MIN).toBe(Math.ceil(FLASH_AREA_CSS_PX2 / largest));
    expect(N_THR_MIN).toBeGreaterThanOrEqual(18);
    expect(N_THR_MIN).toBeLessThanOrEqual(20);
  });

  it('a 10° window is 341 × 256 CSS px in the smallest CSS cell (the font cell at DPR = scale), clipped to the grid', () => {
    expect(windowCells(1000, 1000)).toEqual([Math.ceil(FLASH_WINDOW_CSS_W / FONT_CELL_W), Math.ceil(FLASH_WINDOW_CSS_H / FONT_CELL_H)]);
    expect(windowCells(10, 8)).toEqual([10, 8]);
  });

  it('WARN_MAX hitscan warnings, even in the largest CSS cell, stay under the flash area', () => {
    expect(WARN_MAX * maxCssCellArea()).toBeLessThan(FLASH_AREA_CSS_PX2);
    expect(WARN_MAX).toBeLessThan(N_THR_MIN);
  });
});

describe('cell luminance', () => {
  it('is c·L_fg + (1 − c)·L_bg in linear light: black ground, or SIGNAL_WHITE for a reverse-video cell', () => {
    expect(cellLuminance(BLANK, 0, 0)).toBe(0);
    expect(cellLuminance(BLANK, 7, Flag.reverse)).toBeCloseTo(Y(SIGNAL_WHITE), 4);
    expect(cellLuminance(HASH, 3, 0)).toBeCloseTo(ink(HASH) * Y(3), 4);
    const m = 'm'.charCodeAt(0) - 0x20;
    expect(cellLuminance(m, 28, Flag.reverse)).toBeCloseTo(ink(m) * Y(28) + (1 - ink(m)) * Y(SIGNAL_WHITE), 4);
    // The mono row is greyer, not the colour row.
    expect(cellLuminance(HASH, 28, 0, 'mono')).not.toBeCloseTo(cellLuminance(HASH, 28, 0, 'color'), 4);
  });
});

describe('synthetic fixtures', () => {
  it('a full-view flash at 4 Hz FAILs', () => {
    const r = synth(COLS, ROWS, 3, wave(4));
    expect(r.verdict).toBe('FAIL');
    expect(r.failPerSecond).toBeGreaterThan(FLASH_FAIL_TRANSITIONS);
  });

  it('a full-view flash at 2.5 Hz passes the gate (5 transitions a second: a WARN, not a FAIL)', () => {
    const r = synth(COLS, ROWS, 3, wave(2.5));
    expect(r.verdict).not.toBe('FAIL');
    expect(r.failPerSecond).toBeLessThanOrEqual(FLASH_FAIL_TRANSITIONS);
    expect(r.maxPerSecond).toBeGreaterThanOrEqual(FLASH_WARN_TRANSITIONS);
    expect(r.verdict).toBe('WARN');
  });

  it('a flash of N_THR_MIN − 1 cells at 10 Hz PASSes; N_THR_MIN cells FAIL (the negative control)', () => {
    const f = wave(10);
    const under = synth(COLS, ROWS, 2, (t, c, r) => firstN(N_THR_MIN - 1)(c, r) && f(t));
    expect(under.verdict).toBe('PASS');
    expect(under.transitions).toBe(0);
    const at = synth(COLS, ROWS, 2, (t, c, r) => firstN(N_THR_MIN)(c, r) && f(t));
    expect(at.verdict).toBe('FAIL');
  });

  it('WARN_MAX reverse-video warning cells blinking at 10 Hz PASS', () => {
    const f = wave(10);
    const r = synth(COLS, ROWS, 2, (t, c, r0) => r0 === 10 && c >= 20 && c < 20 + WARN_MAX && f(t));
    expect(r.verdict).toBe('PASS');
  });

  it('two half-threshold patches add up when their transitions are within ±FLASH_CONCURRENT_TICKS, and not when further apart', () => {
    const half = Math.ceil(N_THR_MIN / 2);
    const a = firstN(half);
    const b = (c: number, r: number): boolean => !a(c, r) && firstN(2 * half)(c, r);
    const patch = (shift: number) => (t: number, c: number, r: number) => (a(c, r) && wave(5)(t)) || (b(c, r) && wave(5, shift)(t));
    expect(synth(COLS, ROWS, 2, patch(FLASH_CONCURRENT_TICKS)).verdict).toBe('FAIL');
    expect(synth(COLS, ROWS, 2, patch(FLASH_CONCURRENT_TICKS + 1)).verdict).toBe('PASS');
  });

  it('a bright block moving across the view (each cell lit once) is not a flash; the same block blinking in place at 5 Hz FAILs', () => {
    const w = 2 * N_THR_MIN;
    const sweep = synth(COLS, ROWS, 2, (t, c, r) => r < 2 && c >= t / 2 - N_THR_MIN && c < t / 2);
    expect(sweep.verdict).toBe('PASS');
    const blink = synth(COLS, ROWS, 2, (t, c, r) => r < 2 && c < w / 2 && wave(5)(t));
    expect(blink.verdict).toBe('FAIL');
  });

  it('a steady frame, or one slow ramp from black to white, is not a flash', () => {
    expect(synth(COLS, ROWS, 1, () => true).verdict).toBe('PASS');
    const ramp = synth(COLS, ROWS, 2, (t) => t >= TICK_HZ);
    expect(ramp.verdict).toBe('PASS');
  });
});

describe('the stress replay', () => {
  const REPLAY = replay('stress-arena');
  const LEVEL = level('stress-arena');

  it('a degrade-step change during the stress replay passes', () => {
    const r = runFlashCheck(REPLAY, LEVEL, {
      cells: 'surfaces',
      onTick: (s, tick) => {
        if (tick === 240) s.setOptions({ degradeStep: 2 });
        if (tick === 480) s.setOptions({ degradeStep: 1 });
      },
    });
    expect(r.real.frames).toBe(REPLAY.ticks + 3);
    expect(r.verdict, JSON.stringify(r)).not.toBe('FAIL');
  }, 60_000);

  it('rotating twice during the stress replay passes: the governor envelope persists across layout changes', () => {
    const r = runFlashCheck(REPLAY, LEVEL, {
      cells: 'surfaces',
      onTick: (s, tick) => {
        if (tick === 100) s.setLayout('pixel4a-landscape');
        if (tick === 300) s.setLayout('pixel4a-portrait');
      },
    });
    expect(r.real.frames).toBe(REPLAY.ticks + 3);
    expect(r.verdict, JSON.stringify(r)).not.toBe('FAIL');
  }, 60_000);
});
