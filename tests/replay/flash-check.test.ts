// The flash checker's fixtures (task 1.8; plan: "Flash safety" item 8): each
// proves the checker itself, on synthetic cell frames, before it judges a
// replay. Written red first against a stub that always said PASS.
//
// A synthetic flash cell is a reverse-video space: the cell fills with
// SIGNAL_WHITE (L = 1); its dark state is a blank cell (L = 0).
//
// Area (revised in Stage 1 execution): a layout is judged against its own
// threshold, N_thr(L) = ceil(FLASH_AREA_CSS_PX2 / its CSS cell area), over a
// 10° window in its own CSS cells (flashArea). With no area given, the checker
// uses the strict area (STRICT_FLASH_AREA: N_THR_MIN in a 6 × 12 CSS cell's
// window), which the older fixtures below keep.

import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { cellIndex, createCellBuffer, createOverlayBuffer, writeCell, createFrameMeta, FLAGS, GLYPH, ROLE, TEXEL_BYTES, type CellBuffer, type OverlayView } from '../../src/core/cells/buffer.ts';
import { Flag, Role } from '../../src/core/cells/roles.ts';
import { FONT_CELL_H, FONT_CELL_W, FONT_ROWS } from '../../src/core/font/glyphs.gen.ts';
import { LAYOUT_PRESETS, presetDpr, presetLayout } from '../../src/core/layout/presets.ts';
import { flashArea, presetFlashArea, STRICT_FLASH_AREA, windowCellsFor, type FlashArea } from '../../src/core/layout/flash-area.ts';
import { solveLayout } from '../../src/core/layout/solve.ts';
import {
  cellLuminance,
  createFlashCheck,
  flashReport,
  maxCssCellArea,
  N_THR_MIN,
  observeFlashFrame,
  runFlashCheck,
  setFlashArea,
  windowCells,
  worseVerdict,
  type FlashCheck,
  type FlashCheckOptions,
  type FlashReport,
} from '../../src/core/replay/flash-check.ts';
import { DEFAULT_RENDER_OPTIONS, optionBits, optionsFromPairs, withOptions, type RenderOptions } from '../../src/core/options.ts';
import { expandReplay } from '../../src/core/replay/format.ts';
import { createSession } from '../../src/core/session.ts';
import { Species } from '../../src/core/render/contracts.ts';
import { PAL_W, PaletteRow } from '../../src/core/render/gpu-layout.ts';
import { SPECIES_LETTERS } from '../../src/core/typeset/classes.ts';
import { CREATURE_ART, LETTER_MARK, POSE_COUNT, Pose } from '../../src/core/typeset/creature-art.ts';
import { BORDER_FG, COLOR_RGB, CVD_KINDS, Family, HURT_FG0, HURT_TINT, HURT_WARN, SHADES, SIGNAL_WHITE, THREAT_FG0, THREAT_PRESETS } from '../../src/core/typeset/palette.gen.ts';
import { cvdRow, paletteTexture } from '../../src/core/typeset/palette.ts';
import { FLASH_AREA_CSS_PX2, FLASH_DELTA, FLASH_FAIL_TRANSITIONS, FLASH_WARN_TRANSITIONS, FLASH_WINDOW_CSS_H, FLASH_WINDOW_CSS_W, TICK_HZ, WARN_MAX, FLASH_CONCURRENT_TICKS } from '../../src/core/tuning.ts';
import { level, replay } from '../determinism/shared.ts';
import { drawnRows } from '../palette/views.ts';

const BLANK = 0;
const HASH = '#'.charCodeAt(0) - 0x20;

/** Runs `seconds` of synthetic frames: cell (c, r) is lit at tick t when on(t, c, r). `before` runs ahead of each frame (a layout change). */
function synth(cols: number, rows: number, seconds: number, on: (t: number, c: number, r: number) => boolean, area?: FlashArea, before?: (check: FlashCheck, t: number) => readonly [number, number] | void): FlashReport {
  const check = createFlashCheck(area === undefined ? {} : { area });
  for (let t = 0; t <= seconds * TICK_HZ; t++) {
    const [w, h] = before?.(check, t) ?? [cols, rows];
    const buf: CellBuffer = createCellBuffer({ cols: w, rows: h });
    for (let r = 0; r < h; r++) for (let c = 0; c < w; c++) writeCell(buf, c, r, BLANK, 0, Role.empty, on(t, c, r) ? Flag.reverse : 0);
    buf.meta = createFrameMeta({ cols: w, rows: h, tick: t });
    observeFlashFrame(check, buf);
  }
  return flashReport(check);
}

/** Runs a full-view sequence of (glyph, fg) cells, one per tick, repeated for `ticks` ticks. */
function synthCells(cols: number, rows: number, ticks: number, seq: readonly (readonly [number, number])[]): FlashReport {
  const check = createFlashCheck();
  const buf: CellBuffer = createCellBuffer({ cols, rows });
  for (let t = 0; t <= ticks; t++) {
    const [g, fg] = seq[t % seq.length]!;
    for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) writeCell(buf, c, r, g, fg, Role.empty, 0);
    buf.meta = createFrameMeta({ cols, rows, tick: t });
    observeFlashFrame(check, buf);
  }
  return flashReport(check);
}

/**
 * Two seconds of a full-height actor block on a 60 × 30 grid (in the strict area unless `opts` gives one): at tick t,
 * column c holds body cells of entity entityOf(t, c) (0: empty), lit (reverse video) when lit(t, c).
 */
function actorBlock(opts: FlashCheckOptions, lit: (t: number, c: number) => boolean, entityOf: (t: number, c: number) => number): FlashReport {
  const check = createFlashCheck(opts);
  const buf: CellBuffer = createCellBuffer({ cols: 60, rows: 30 });
  for (let t = 0; t <= 2 * TICK_HZ; t++) {
    for (let r = 0; r < 30; r++) {
      for (let c = 0; c < 60; c++) {
        const e = entityOf(t, c);
        writeCell(buf, c, r, BLANK, 0, e === 0 ? Role.empty : Role.creatureBody, (e === 0 ? 0 : Flag.actor) | (lit(t, c) ? Flag.reverse : 0));
        buf.entity[r * buf.meta.stride + c + 1] = e;
      }
    }
    buf.meta = createFrameMeta({ cols: 60, rows: 30, tick: t });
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
    // A preset's CSS cell is its device cell over its DPR; the largest is desktop-2560's (DPR 1).
    const css = (id: string): number => (presetLayout(id)!.cellW / LAYOUT_PRESETS[id]!.dpr) * (presetLayout(id)!.cellH / LAYOUT_PRESETS[id]!.dpr);
    const largest = Math.max(...Object.keys(LAYOUT_PRESETS).map(css));
    expect(largest).toBe(css('desktop-2560'));
    expect(maxCssCellArea()).toBe(largest);
    expect(N_THR_MIN).toBe(Math.ceil(FLASH_AREA_CSS_PX2 / largest));
    expect(N_THR_MIN).toBeGreaterThanOrEqual(18);
    expect(N_THR_MIN).toBeLessThanOrEqual(20);
  });

  it('the strict window is 341 × 256 CSS px in the smallest CSS cell (the font cell at DPR = scale), clipped to the grid', () => {
    expect(windowCells(1000, 1000)).toEqual([Math.ceil(FLASH_WINDOW_CSS_W / FONT_CELL_W), Math.ceil(FLASH_WINDOW_CSS_H / FONT_CELL_H)]);
    expect(windowCells(10, 8)).toEqual([10, 8]);
    expect(STRICT_FLASH_AREA.nThr).toBe(N_THR_MIN);
    expect(windowCellsFor(STRICT_FLASH_AREA, 1000, 1000)).toEqual(windowCells(1000, 1000));
  });

  it.each(Object.keys(LAYOUT_PRESETS))('%s: its own CSS cell (device cell / DPR), its own 10° window and N_thr = ceil(FLASH_AREA_CSS_PX2 / CSS cell area)', (id) => {
    const L = presetLayout(id)!;
    const { dpr } = LAYOUT_PRESETS[id]!;
    const a = presetFlashArea(id)!;
    expect(a).toEqual(flashArea(L, dpr));
    expect(a.cssCellW).toBeCloseTo(L.cellW / dpr, 9);
    expect(a.cssCellH).toBeCloseTo(L.cellH / dpr, 9);
    expect(a.nThr).toBe(Math.ceil(FLASH_AREA_CSS_PX2 / ((L.cellW / dpr) * (L.cellH / dpr)) - 1e-9));
    const [wc, wr] = windowCellsFor(a, L.cols, L.rows);
    expect(wc).toBe(Math.min(L.cols, Math.ceil(FLASH_WINDOW_CSS_W / (L.cellW / dpr) - 1e-9)));
    expect(wr).toBe(Math.min(L.rows, Math.ceil(FLASH_WINDOW_CSS_H / (L.cellH / dpr) - 1e-9)));
    // A quarter of the window (none of the presets clips it), and never stricter than the lower bound.
    expect(a.nThr).toBeLessThanOrEqual(Math.ceil((wc * wr) / 4));
    expect(a.nThr).toBeGreaterThanOrEqual(N_THR_MIN);
  });

  it('N_THR_MIN is N_thr at the largest CSS cell (desktop-2560); a phone CSS cell (6 × 12) is 16 times stricter under it', () => {
    expect(presetFlashArea('desktop-2560')!.nThr).toBe(N_THR_MIN);
    expect(presetFlashArea('iphone11-landscape')).toMatchObject({ cssCellW: FONT_CELL_W, cssCellH: FONT_CELL_H, nThr: Math.ceil(FLASH_AREA_CSS_PX2 / (FONT_CELL_W * FONT_CELL_H)) });
    expect(presetFlashArea('nope')).toBeUndefined();
  });

  it('WARN_MAX hitscan warnings, even in the largest CSS cell, stay under half the flash area (the plan’s bound)', () => {
    expect(WARN_MAX * maxCssCellArea()).toBeLessThan(0.5 * FLASH_AREA_CSS_PX2);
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

  // Flashes from different parts of one 10° window add up (WCAG counts the
  // window's flashes, not each cell's): strips out of phase, each alone under
  // 3 flashes a second, together over it.
  const strips = (n: number, hz: number, shifts: readonly number[]) => (t: number, c: number): boolean => wave(hz, shifts[Math.min(n - 1, Math.floor((c * n) / 60))]!)(t);
  it.each([
    ['2 strips at 2 Hz, a quarter period apart (8 transitions a second)', 2, 2, [0, 7]],
    ['3 strips at 1.5 Hz, a third apart (9 a second)', 3, 1.5, [0, 13, 27]],
    ['4 strips at 1 Hz, phase-shifted (8 a second)', 4, 1, [0, 7, 15, 22]],
  ] as const)('phase-interleaved strips FAIL: %s', (_, n, hz, shifts) => {
    const r = synth(60, 30, 3, strips(n, hz, shifts));
    expect(r.verdict, JSON.stringify(r)).toBe('FAIL');
    expect(r.failPerSecond).toBeGreaterThan(FLASH_FAIL_TRANSITIONS);
  });

  // A short burst counts from its first flash (an explosion, a damage flash, a lamp burst).
  it.each([4, 5, 6])('a 1 s full-view burst at %s Hz after half a second of dark FAILs', (hz) => {
    const r = synth(60, 30, 3, (t) => t >= 30 && t < 90 && wave(hz, 30)(t));
    expect(r.verdict, JSON.stringify(r)).toBe('FAIL');
    expect(r.firstFail).not.toBeNull();
    expect(r.firstFail!).toBeLessThan(90);
  });

  it('a 10 Hz full-view edge split by small counter-steps still counts, as a clean edge does (extreme to extreme)', () => {
    // Three cell luminances a < b < c with every step of 0, b, a, c, a, b under FLASH_DELTA but the swing 0 to c over it.
    const cells: [number, number, number][] = [];
    for (let g = 0; g < 95; g++) for (let fg = 0; fg < 64; fg++) cells.push([g, fg, cellLuminance(g, fg, 0)]);
    const near = (L: number): [number, number, number] => cells.reduce((best, x) => (Math.abs(x[2] - L) < Math.abs(best[2] - L) ? x : best));
    const hi = near(0.16);
    const b = near(0.09);
    const a = near(0.075);
    const zero: [number, number, number] = [BLANK, 0, 0];
    const seq = [zero, b, a, hi, a, b];
    for (let i = 0; i < seq.length; i++) expect(Math.abs(seq[(i + 1) % seq.length]![2] - seq[i]![2]), `step ${i}`).toBeLessThan(FLASH_DELTA);
    expect(hi[2]).toBeGreaterThanOrEqual(FLASH_DELTA);
    const jittered = synthCells(60, 30, 2 * TICK_HZ, seq.map(([g, fg]) => [g, fg] as const));
    expect(jittered.verdict, JSON.stringify(jittered)).toBe('FAIL');
    const clean = synthCells(60, 30, 2 * TICK_HZ, [zero, zero, zero, hi, hi, hi].map(([g, fg]) => [g, fg] as const));
    expect(clean.verdict).toBe('FAIL');
  });

  it('actor motion is not a flash (an actor came, went or gave way to another); the same actor cells flashing in place at 5 Hz FAIL', () => {
    // A lit, full-height actor block (one entity per column) sliding a column a tick, then the same block blinking where it stands.
    const run = (lit: (t: number, c: number) => boolean, entityOf: (t: number, c: number) => number): FlashReport => actorBlock({}, lit, entityOf);
    const inBlock = (t: number, c: number): boolean => c >= (t % 60) - 10 && c < t % 60;
    const moving = run(inBlock, (t, c) => (inBlock(t, c) ? 1 + ((c - t + 600) % 10) : 0));
    expect(moving.verdict, JSON.stringify(moving)).toBe('PASS');
    expect(moving.transitions).toBe(0);
    const here = (c: number): boolean => c >= 20 && c < 30;
    const blinking = run((t, c) => here(c) && wave(5)(t), (_, c) => (here(c) ? 1 + c : 0));
    expect(blinking.verdict, JSON.stringify(blinking)).toBe('FAIL');
  });

  it('a steady frame, or one slow ramp from black to white, is not a flash', () => {
    expect(synth(COLS, ROWS, 1, () => true).verdict).toBe('PASS');
    const ramp = synth(COLS, ROWS, 2, (t) => t >= TICK_HZ);
    expect(ramp.verdict).toBe('PASS');
  });
});

/** The first `n` cells in reading order inside one 10° window of `area` on a cols-wide grid. */
const firstNIn = (area: FlashArea, cols: number, rows: number, n: number) => {
  const [wc] = windowCellsFor(area, cols, rows);
  return (c: number, r: number): boolean => c < wc && r * wc + c < n;
};

describe('per-layout thresholds (revised in Stage 1 execution)', () => {
  // A phone layout with a small CSS cell (6 × 12 CSS px) and the largest CSS cell (desktop-2560).
  it.each(['iphone11-landscape', 'desktop-2560'])('%s: N_thr(L) − 1 cells at 10 Hz PASS; N_thr(L) cells FAIL (the negative control)', (id) => {
    const L = presetLayout(id)!;
    const area = presetFlashArea(id)!;
    const f = wave(10);
    const under = synth(L.cols, L.rows, 2, (t, c, r) => firstNIn(area, L.cols, L.rows, area.nThr - 1)(c, r) && f(t), area);
    expect(under.verdict).toBe('PASS');
    expect(under.transitions).toBe(0);
    const at = synth(L.cols, L.rows, 2, (t, c, r) => firstNIn(area, L.cols, L.rows, area.nThr)(c, r) && f(t), area);
    expect(at.verdict).toBe('FAIL');
  });

  it('the intended change: a near creature body (6 × 8 cells) blinking at 5 Hz FAILs the old single threshold, and PASSes a phone layout under its own; on desktop-2560 it still FAILs', () => {
    const body = (c: number, r: number): boolean => c >= 20 && c < 26 && r >= 8 && r < 16;
    const f = wave(5);
    const phone = presetLayout('iphone11-landscape')!;
    const on = (t: number, c: number, r: number): boolean => body(c, r) && f(t);
    expect(6 * 8).toBeGreaterThanOrEqual(N_THR_MIN);
    expect(6 * 8).toBeLessThan(presetFlashArea('iphone11-landscape')!.nThr);
    expect(synth(phone.cols, phone.rows, 2, on).verdict).toBe('FAIL');
    expect(synth(phone.cols, phone.rows, 2, on, STRICT_FLASH_AREA).verdict).toBe('FAIL');
    expect(synth(phone.cols, phone.rows, 2, on, presetFlashArea('iphone11-landscape')).verdict).toBe('PASS');
    const desk = presetLayout('desktop-2560')!;
    expect(synth(desk.cols, desk.rows, 2, on, presetFlashArea('desktop-2560')).verdict).toBe('FAIL');
  });

  it.each(Object.keys(LAYOUT_PRESETS))('%s: a full-view flash at 4 Hz FAILs under its own threshold; at 2.5 Hz it does not', (id) => {
    const L = presetLayout(id)!;
    const area = presetFlashArea(id)!;
    expect(synth(L.cols, L.rows, 2, wave(4), area).verdict).toBe('FAIL');
    expect(synth(L.cols, L.rows, 2, wave(2.5), area).verdict).not.toBe('FAIL');
  });
});

// The shot trace on DPR-1 monitors: the trace and impact marks are below
// FLASH_DELTA as drawn (tests/typeset/shots.test.ts), so they never make a
// gain-1 transition however small the flash threshold, with no area or
// actor-identity argument. A layout that is not a preset is taken at DPR 1, so
// these run the stress replay at monitor sizes whose N_thr is 9, 3 and 1, each
// frame observed as presented and, the negative control, with every shot cell
// rewritten to a bright, full-coverage `#` in reverse video. The presented
// runs keep the verdict, maximum and transition count the replay had before
// the trace (measured on 8586aec's export: 0, 0 and 76 transitions).
// runFlashCheck takes only a preset, so each drives its own session.
describe('the shot trace on DPR-1 monitors', () => {
  const STRESS = replay('stress-arena');
  const STRESS_TEXT = level('stress-arena');
  const SHOT_ROLES = new Set<number>([Role.shotTrace, Role.shotImpact]);

  it.each([
    [3840, 2160, 9, 0, 0, 7],
    [7680, 4320, 3, 0, 0, 12],
    [15360, 8640, 1, 2, 76, 16],
  ] as const)('%i×%i at DPR 1 (N_thr %i): the stress replay with its traces PASSes at gain 1 (%i/s, %i transitions); with each shot cell a reverse-video `#` it FAILs (%i/s)', (devW, devH, nThr, perSecond, transitions, brightPerSecond) => {
    const opts = optionsFromPairs(STRESS.header.options);
    if (!opts.ok) throw new Error(opts.reason);
    const s = createSession({ level: STRESS_TEXT, seed: STRESS.header.seed, name: 'stress-arena', options: opts.options, layout: { devW, devH } });
    expect(s.layoutName).toBe('custom');
    const area = flashArea(s.layout, presetDpr(s.layoutName));
    expect(area.nThr).toBe(nThr);
    const real = createFlashCheck({ palette: 'frame', area });
    const bright = createFlashCheck({ palette: 'frame', area });
    const twin = createOverlayBuffer(s.layout.cols, s.layout.rows);
    let shotCells = 0;
    const observe = (ov: OverlayView): void => {
      const v = s.frame('cells');
      observeFlashFrame(real, v, ov);
      twin.gpu.set(ov.gpu);
      for (let o = 0; o < twin.gpu.length; o += TEXEL_BYTES) {
        if (!SHOT_ROLES.has(twin.gpu[o + ROLE]!)) continue;
        shotCells++;
        twin.gpu[o + GLYPH] = HASH;
        twin.gpu[o + FLAGS] = twin.gpu[o + FLAGS]! | Flag.reverse;
      }
      observeFlashFrame(bright, v, twin);
    };
    observe(s.overlay);
    for (const x of expandReplay(STRESS)) {
      s.step(x, { render: 'every' });
      observe(s.overlay);
    }
    const r = flashReport(real);
    const b = flashReport(bright);
    expect(r.frames).toBe(STRESS.ticks + 1);
    expect(shotCells).toBeGreaterThan(1000);
    expect(r.verdict, JSON.stringify(r)).toBe('PASS');
    expect(r.maxPerSecond, JSON.stringify(r)).toBe(perSecond);
    expect(r.transitions, JSON.stringify(r)).toBe(transitions);
    expect(b.verdict, JSON.stringify(b)).toBe('FAIL');
    expect(b.maxPerSecond).toBeGreaterThan(FLASH_FAIL_TRANSITIONS);
    expect(b.maxPerSecond).toBe(brightPerSecond);
  }, 120_000);
});

// The identity option (test-only). The motion rule restarts a cell's run where
// another actor shows than on the last frame (its entity and role): that is what
// lets actors move without counting as flashes, and also what would let an
// actor's cells pass a change in place as motion wherever their identity
// changes. A fixture that proves cells cannot flash in place judges them with
// identity 'none' too, every cell's identity 0, so every change counts. The
// gate keeps the default, 'actor'.
describe('the identity option (test-only)', () => {
  const inBlock = (t: number, c: number): boolean => c >= (t % 60) - 10 && c < t % 60;
  const moving = (t: number, c: number): number => (inBlock(t, c) ? 1 + ((c - t + 600) % 10) : 0);
  const here = (c: number): boolean => c >= 20 && c < 30;
  const standing = (_: number, c: number): number => (here(c) ? 1 + c : 0);

  it("an actor block moving across the view makes no transition under the identity rule (the default, 'actor'), and its transitions count with identity 'none'", () => {
    const byDefault = actorBlock({}, inBlock, moving);
    expect(byDefault.verdict, JSON.stringify(byDefault)).toBe('PASS');
    expect(byDefault.transitions).toBe(0);
    expect(actorBlock({ identity: 'actor' }, inBlock, moving)).toEqual(byDefault);
    const none = actorBlock({ identity: 'none' }, inBlock, moving);
    expect(none.transitions, JSON.stringify(none)).toBeGreaterThan(0);
    expect(none.verdict, JSON.stringify(none)).toBe('FAIL');
  });

  it("an actor block blinking in place FAILs alike under the default, 'actor' and 'none'", () => {
    const blink = (t: number, c: number): boolean => here(c) && wave(5)(t);
    const byDefault = actorBlock({}, blink, standing);
    expect(byDefault.verdict).toBe('FAIL');
    expect(actorBlock({ identity: 'actor' }, blink, standing)).toEqual(byDefault);
    expect(actorBlock({ identity: 'none' }, blink, standing)).toEqual(byDefault);
  });

  it('the gate never turns the rule off: no createFlashCheck call in src/ or tools/ passes an identity', () => {
    const root = fileURLToPath(new URL('../../', import.meta.url));
    const calls: string[] = [];
    const scan = (dir: string): void => {
      for (const e of readdirSync(join(root, dir), { withFileTypes: true })) {
        const rel = join(dir, e.name);
        if (e.isDirectory()) scan(rel);
        if (!e.isFile() || !rel.endsWith('.ts')) continue;
        const text = readFileSync(join(root, rel), 'utf8');
        for (let i = text.indexOf('createFlashCheck('); i >= 0; i = text.indexOf('createFlashCheck(', i + 1)) {
          let depth = 0;
          let j = i + 'createFlashCheck'.length;
          do {
            if (text[j] === '(') depth++;
            else if (text[j] === ')') depth--;
            j++;
          } while (depth > 0 && j < text.length);
          calls.push(`${rel}: ${text.slice(i, j).replace(/\s+/g, ' ')}`);
        }
      }
    };
    scan('src');
    scan('tools');
    // The definition, and runFlashCheck's three checks (real, headroom, strict), which the gate (tools/flash-check.ts) runs.
    expect(calls.filter((c) => c.startsWith('src/core/replay/flash-check.ts: ')), calls.join('\n')).toHaveLength(4);
    expect(calls.filter((c) => c.includes('identity'))).toEqual([]);
  });
});

// Creature cells in place, from data (R4, R14). The compiled creature art
// (typeset/creature-art.ts CREATURE_ART) and the generated palette, written as
// creature texels into a cell buffer by this test (no production code draws
// them): every slot of both species, and a warning cell for each, on the real
// checker at 15360 × 8640 at DPR 1 (102 × 28 cells; N_thr 1, so one cell is a
// flash area), in the 8 palette rows a frame can be drawn with. Every tick each
// figure takes the next pose of an order that makes every change between two
// poses, and the next colour of a sequence that runs through every order of
// the in-place set {species shade 2, species shade 3, the tint}: the light's
// step while tinted, and every other path between them. Each warning cell's
// ink alternates between species shade 0 and a hit warning's (R6). With the
// identity rule on (the gate's) and off ('none'), no cell makes a transition.
// The controls each FAIL: the two-shade tint (hurt shade 2 in dim light) under
// ?cvd=p; the tint in hurt shade 0; body glyphs swapped with `#` and `.` every
// tick; and, with the identity rule off, a pose drawn as its letter alone (a
// footprint of its own), which the rule would pass as motion.
describe('creature cells cannot flash in place, from data', () => {
  const MONITOR = solveLayout({ devW: 15360, devH: 8640 });
  const AREA = flashArea(MONITOR, 1);
  const { cols: MCOLS, rows: MROWS } = MONITOR;
  const DRAWN = drawnRows();
  const TICKS = 360;
  /** Each species' palette family (typeset/actor-pass.ts SPECIES_FAMILY) and its uppercase letter: alerted, hit or warning. */
  const FAMILY = [Family.threatA, Family.threatB];
  const UPPER = [SPECIES_LETTERS.hitscan, SPECIES_LETTERS.projectile].map((l) => l.toUpperCase().charCodeAt(0) - 0x20);
  /** The poses in an order that makes every change between two of them once (cyclic): steps of 1, 2, 3 and 4, mod 5. */
  const POSE_ORDER: readonly number[] = [1, 2, 3, 4].flatMap((s) => Array.from({ length: POSE_COUNT }, (_, k) => (k * s) % POSE_COUNT));

  const permutations = <T,>(xs: readonly T[]): T[][] => (xs.length <= 1 ? [[...xs]] : xs.flatMap((x, i) => permutations([...xs.slice(0, i), ...xs.slice(i + 1)]).map((p) => [x, ...p])));
  /** Every order of a list: its permutations, one after another (n!·n entries). */
  const everyOrder = <T,>(xs: readonly T[]): T[] => permutations(xs).flat();

  /** Every slot of both species: the 16-, 12- and 8-row slots side by side along the top, the 5-, 3- and 2-row slots below them. */
  const FIGURES = (() => {
    const out: { species: number; slot: number; x: number; y: number; entity: number }[] = [];
    for (const [slots, y] of [[[5, 4, 3], 0], [[2, 1, 0], 17]] as const) {
      let x = 1;
      for (const slot of slots) {
        for (const species of [Species.hitscan, Species.projectile]) {
          out.push({ species, slot, x, y, entity: out.length + 1 });
          x += CREATURE_ART[species]![slot]!.w + 1;
        }
      }
    }
    return out;
  })();
  const WARNINGS = [Species.hitscan, Species.projectile].map((species, k) => ({ species, x: 40 + 2 * k, y: 25, entity: FIGURES.length + 1 + k }));

  interface InPlace {
    /** The fgs a figure of family f takes, cycled in every order. */
    readonly colours: (f: number) => readonly number[];
    /** A control: a body cell's glyph at tick t. */
    readonly body?: (g: number, t: number) => number;
    /** A control: this pose drawn as its letter alone. */
    readonly bare?: number;
  }
  const IN_PLACE: InPlace = { colours: (f) => [f * SHADES + 2, f * SHADES + 3, HURT_TINT] };
  const glyphOf = (ch: string): number => ch.charCodeAt(0) - 0x20;

  /** Runs TICKS + 1 frames of the fixture in one palette row; the report, the largest swing any cell made, and the (pose, colour) pairs shown. */
  function inPlace(run: InPlace, options: Partial<RenderOptions>, identity: 'actor' | 'none'): { readonly report: FlashReport; readonly swing: number; readonly pairs: number } {
    const check = createFlashCheck({ palette: 'frame', area: AREA, identity });
    const buf = createCellBuffer({ cols: MCOLS, rows: MROWS });
    const bits = optionBits(withOptions(DEFAULT_RENDER_OPTIONS, options));
    const sets = FAMILY.map((f) => run.colours(f));
    const orders = sets.map((s) => everyOrder(s));
    const lo = new Float64Array(MCOLS * MROWS).fill(Infinity);
    const hi = new Float64Array(MCOLS * MROWS).fill(-Infinity);
    const pairs = new Set<string>();
    for (let t = 0; t <= TICKS; t++) {
      buf.gpu.fill(0);
      buf.entity.fill(0);
      const pose = POSE_ORDER[t % POSE_ORDER.length]!;
      for (const fig of FIGURES) {
        const { h, w, glyph } = CREATURE_ART[fig.species]![fig.slot]!;
        const order = orders[fig.species]!;
        const fg = order[t % order.length]!;
        pairs.add(`${pose} ${sets[fig.species]!.indexOf(fg)}`);
        for (let r = 0; r < h; r++) {
          for (let c = 0; c < w; c++) {
            const g = glyph[pose * h * w + r * w + c]!;
            if (g === 0) continue;
            const letter = g === LETTER_MARK;
            if (!letter && run.bare === pose) continue;
            writeCell(buf, fig.x + c, fig.y + r, letter ? UPPER[fig.species]! : (run.body?.(g, t) ?? g), fg, letter ? Role.creatureLetter : Role.creatureBody, Flag.actor);
            buf.entity[cellIndex(buf.meta.stride, fig.x + c, fig.y + r)] = fig.entity;
          }
        }
      }
      for (const wc of WARNINGS) {
        writeCell(buf, wc.x, wc.y, UPPER[wc.species]!, t % 2 === 0 ? FAMILY[wc.species]! * SHADES : HURT_WARN, Role.creatureLetter, Flag.actor | Flag.reverse);
        buf.entity[cellIndex(buf.meta.stride, wc.x, wc.y)] = wc.entity;
      }
      buf.meta = createFrameMeta({ cols: MCOLS, rows: MROWS, tick: t, options: bits });
      observeFlashFrame(check, buf);
      for (let i = 0; i < MCOLS * MROWS; i++) {
        const L = check.L[i]!;
        if (L < lo[i]!) lo[i] = L;
        if (L > hi[i]!) hi[i] = L;
      }
    }
    let swing = 0;
    for (let i = 0; i < MCOLS * MROWS; i++) swing = Math.max(swing, hi[i]! - lo[i]!);
    return { report: flashReport(check), swing, pairs: pairs.size };
  }
  const IDENTITIES = ['actor', 'none'] as const;

  it('the fixture: a 102 × 28 grid at N_thr 1 holding all 12 figures and 2 warning cells; every change between two poses, every order of the colours, every pose in every colour', () => {
    expect([MCOLS, MROWS, AREA.nThr]).toEqual([102, 28, 1]);
    for (const fig of FIGURES) {
      const p = CREATURE_ART[fig.species]![fig.slot]!;
      expect(fig.x + p.w, `${fig.species} ${fig.slot}`).toBeLessThanOrEqual(MCOLS);
      expect(fig.y + p.h).toBeLessThanOrEqual(WARNINGS[0]!.y);
    }
    expect(new Set(FIGURES.map((f) => `${f.species} ${f.slot}`)).size).toBe(12);
    const changes = new Set(POSE_ORDER.map((p, i) => `${p}>${POSE_ORDER[(i + 1) % POSE_ORDER.length]}`));
    expect(changes.size).toBe(POSE_COUNT * (POSE_COUNT - 1));
    for (const [a, b] of [[Pose.walkA, Pose.walkB], [Pose.walkB, Pose.walkA], [Pose.attack, Pose.pain], [Pose.pain, Pose.stand]]) expect(changes.has(`${a}>${b}`)).toBe(true);
    const order = everyOrder(['2', '3', 'tint']);
    expect(order).toHaveLength(18);
    for (const p of permutations(['2', '3', 'tint'])) expect(Array.from({ length: 6 }, (_, k) => order.slice(3 * k, 3 * k + 3).join()), p.join()).toContain(p.join());
    expect(TICKS + 1).toBeGreaterThan(order.length * POSE_ORDER.length);
    expect(inPlace(IN_PLACE, {}, 'actor').pairs).toBe(POSE_COUNT * 3);
  });

  for (const row of DRAWN) {
    it.each(IDENTITIES)(`${row.name}, identity %s: PASS with no transition; no cell swings by FLASH_DELTA`, (identity) => {
      const { report, swing } = inPlace(IN_PLACE, row.options, identity);
      expect(report.frames).toBe(TICKS + 1);
      expect(report.verdict, JSON.stringify(report)).toBe('PASS');
      expect(report.transitions, JSON.stringify(report)).toBe(0);
      expect(swing).toBeLessThan(FLASH_DELTA);
      // The cells did swing: the alerted letter by most of the bound.
      expect(swing).toBeGreaterThan(0.05);
    });
  }

  it("the control: the two-shade tint (hurt shade 2 in dim light, every order of the four colours) FAILs under ?cvd=p, with the rule on or off", () => {
    const twoShade: InPlace = { colours: (f) => [f * SHADES + 2, f * SHADES + 3, HURT_FG0 + 2, HURT_TINT] };
    const cvdP = DRAWN.find((r) => r.name === '?cvd=p')!;
    for (const identity of IDENTITIES) {
      const { report, swing } = inPlace(twoShade, cvdP.options, identity);
      expect(report.verdict, JSON.stringify(report)).toBe('FAIL');
      expect(report.maxPerSecond).toBeGreaterThan(FLASH_FAIL_TRANSITIONS);
      expect(swing).toBeGreaterThanOrEqual(FLASH_DELTA);
    }
  });

  it.each(DRAWN.map((r) => [r.name, r] as const))('the control: the tint in hurt shade 0 (#813939) FAILs in the %s row', (_name, row) => {
    const report = inPlace({ colours: (f) => [f * SHADES + 2, f * SHADES + 3, BORDER_FG] }, row.options, 'actor').report;
    expect(report.verdict, JSON.stringify(report)).toBe('FAIL');
    expect(report.maxPerSecond).toBeGreaterThan(FLASH_FAIL_TRANSITIONS);
  });

  it.each(DRAWN.map((r) => [r.name, r] as const))('the control: body glyphs swapped with `#` and `.` every tick FAIL in the %s row', (_name, row) => {
    const report = inPlace({ ...IN_PLACE, body: (_g, t) => glyphOf(t % 2 === 0 ? '#' : '.') }, row.options, 'actor').report;
    expect(report.verdict, JSON.stringify(report)).toBe('FAIL');
    expect(report.maxPerSecond).toBeGreaterThan(FLASH_FAIL_TRANSITIONS);
  });

  it.each(DRAWN.map((r) => [r.name, r] as const))("the control: a pain pose drawn as its letter alone passes as motion under the rule, and FAILs with identity 'none' in the %s row", (_name, row) => {
    const bare: InPlace = { ...IN_PLACE, bare: Pose.pain };
    const byRule = inPlace(bare, row.options, 'actor').report;
    expect(byRule.verdict, JSON.stringify(byRule)).toBe('PASS');
    const none = inPlace(bare, row.options, 'none').report;
    expect(none.verdict, JSON.stringify(none)).toBe('FAIL');
  });
});

describe('layout changes keep the count', () => {
  const desk = presetFlashArea('desktop-2560')!;
  it('a 4 Hz full-view strobe FAILs although the flash area changes every 30 ticks', () => {
    expect(synth(60, 30, 4, wave(4)).verdict).toBe('FAIL');
    const flipped = synth(60, 30, 4, wave(4), undefined, (check, t) => {
      if (t > 0 && t % 30 === 0) setFlashArea(check, (t / 30) % 2 === 1 ? desk : STRICT_FLASH_AREA);
    });
    expect(flipped.verdict, JSON.stringify(flipped)).toBe('FAIL');
  });

  it('a 4 Hz full-view strobe FAILs although the grid rotates every 30 ticks (between its transitions)', () => {
    // A rotation's first frame has no per-cell history to compare with, so the rotations fall between transitions.
    const rotated = synth(60, 30, 4, wave(4), undefined, (_, t) => (Math.floor((t - 4) / 30) % 2 === 0 ? [60, 30] : [30, 60]));
    expect(rotated.verdict, JSON.stringify(rotated)).toBe('FAIL');
  });
});

describe('runFlashCheck: the strict verdict is advisory', () => {
  const REPLAY = replay('stress-arena');
  const LEVEL = level('stress-arena');

  it('judges each frame against its layout preset\'s own threshold, reports the strict verdict too, and never lets the strict verdict decide', () => {
    const r = runFlashCheck(REPLAY, LEVEL, { layout: 'iphone11-landscape' });
    expect(r.area).toEqual(presetFlashArea('iphone11-landscape'));
    expect(r.strict.frames).toBe(r.real.frames);
    // The crowd's motion is not a flash under either threshold (the motion rule); the strict area is checked
    // stricter than the layout's own on synthetic frames above (the 6 × 8 body). The verdict is the two gains' only.
    expect(r.real.verdict, JSON.stringify(r.real)).not.toBe('FAIL');
    expect(r.strict.verdict, JSON.stringify(r.strict)).not.toBe('FAIL');
    expect(r.verdict).toBe(worseVerdict(r.real.verdict, r.headroom.verdict));
  }, 60_000);
});

describe('the stress replay', () => {
  const REPLAY = replay('stress-arena');
  const LEVEL = level('stress-arena');

  it('a degrade-step change during the stress replay passes', () => {
    const r = runFlashCheck(REPLAY, LEVEL, {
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
      onTick: (s, tick) => {
        if (tick === 100) s.setLayout('pixel4a-landscape');
        if (tick === 300) s.setLayout('pixel4a-portrait');
      },
    });
    expect(r.real.frames).toBe(REPLAY.ticks + 3);
    expect(r.verdict, JSON.stringify(r)).not.toBe('FAIL');
  }, 60_000);
});

describe('the palette row each frame is drawn with (task 1.9)', () => {
  // A frame-following check (palette 'frame', what runFlashCheck uses) reads the
  // row from the frame's option bits, so toggling mono, the threat preset or
  // the cvd view mid-run is judged with the colours actually shown.
  const one = (bits: number, glyph: number, fg: number): number => {
    const check = createFlashCheck({ palette: 'frame' });
    const buf = createCellBuffer({ cols: 1, rows: 1 });
    writeCell(buf, 0, 0, glyph, fg, Role.creatureLetter, 0);
    buf.meta = createFrameMeta({ cols: 1, rows: 1, tick: 0, options: bits });
    observeFlashFrame(check, buf);
    return check.L[0]!;
  };
  const creature = THREAT_FG0;

  it('mono bits: the mono row; no bits: the colour row', () => {
    expect(one(0, HASH, creature)).toBe(cellLuminance(HASH, creature, 0, 'color'));
    expect(one(optionBits(withOptions(DEFAULT_RENDER_OPTIONS, { mono: true })), HASH, creature)).toBe(cellLuminance(HASH, creature, 0, 'mono'));
  });

  it('a threat preset and a cvd view: their own rows (each differs from colour on a creature entry)', () => {
    const colour = one(0, HASH, creature);
    for (const preset of THREAT_PRESETS.slice(1)) {
      const L = one(optionBits(withOptions(DEFAULT_RENDER_OPTIONS, { threatPreset: preset })), HASH, creature);
      const tex = paletteTexture(preset);
      const o = (PaletteRow.threat * PAL_W + creature) * 4;
      expect(L, preset).toBeCloseTo(ink(HASH) * (0.2126 * lin(tex[o]!) + 0.7152 * lin(tex[o + 1]!) + 0.0722 * lin(tex[o + 2]!)), 9);
      expect(L, preset).not.toBe(colour);
    }
    for (const kind of CVD_KINDS) {
      const L = one(optionBits(withOptions(DEFAULT_RENDER_OPTIONS, { cvd: kind })), HASH, creature);
      const row = cvdRow(kind);
      expect(L, kind).toBeCloseTo(ink(HASH) * (0.2126 * lin(row[creature * 3]!) + 0.7152 * lin(row[creature * 3 + 1]!) + 0.0722 * lin(row[creature * 3 + 2]!)), 9);
    }
  });

  it('a fixed-palette check ignores the bits (the synthetic fixtures above)', () => {
    const check = createFlashCheck({ palette: 'color' });
    const buf = createCellBuffer({ cols: 1, rows: 1 });
    writeCell(buf, 0, 0, HASH, creature, Role.creatureLetter, 0);
    buf.meta = createFrameMeta({ cols: 1, rows: 1, tick: 0, options: optionBits(withOptions(DEFAULT_RENDER_OPTIONS, { mono: true })) });
    observeFlashFrame(check, buf);
    expect(check.L[0]).toBe(cellLuminance(HASH, creature, 0, 'color'));
  });
});
