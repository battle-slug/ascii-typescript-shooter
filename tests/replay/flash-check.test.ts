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

import { describe, expect, it } from 'vitest';
import { createCellBuffer, createOverlayBuffer, writeCell, createFrameMeta, FLAGS, GLYPH, ROLE, TEXEL_BYTES, type CellBuffer, type OverlayView } from '../../src/core/cells/buffer.ts';
import { Flag, Role } from '../../src/core/cells/roles.ts';
import { FONT_CELL_H, FONT_CELL_W, FONT_ROWS } from '../../src/core/font/glyphs.gen.ts';
import { LAYOUT_PRESETS, presetDpr, presetLayout } from '../../src/core/layout/presets.ts';
import { flashArea, presetFlashArea, STRICT_FLASH_AREA, windowCellsFor, type FlashArea } from '../../src/core/layout/flash-area.ts';
import { cellLuminance, createFlashCheck, flashReport, maxCssCellArea, N_THR_MIN, observeFlashFrame, runFlashCheck, setFlashArea, windowCells, worseVerdict, type FlashCheck, type FlashReport } from '../../src/core/replay/flash-check.ts';
import { DEFAULT_RENDER_OPTIONS, optionBits, optionsFromPairs, withOptions } from '../../src/core/options.ts';
import { expandReplay } from '../../src/core/replay/format.ts';
import { createSession } from '../../src/core/session.ts';
import { PAL_W, PaletteRow } from '../../src/core/render/gpu-layout.ts';
import { COLOR_RGB, CVD_KINDS, SIGNAL_WHITE, THREAT_FG0, THREAT_PRESETS } from '../../src/core/typeset/palette.gen.ts';
import { cvdRow, paletteTexture } from '../../src/core/typeset/palette.ts';
import { FLASH_AREA_CSS_PX2, FLASH_DELTA, FLASH_FAIL_TRANSITIONS, FLASH_WARN_TRANSITIONS, FLASH_WINDOW_CSS_H, FLASH_WINDOW_CSS_W, TICK_HZ, WARN_MAX, FLASH_CONCURRENT_TICKS } from '../../src/core/tuning.ts';
import { level, replay } from '../determinism/shared.ts';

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
    const run = (lit: (t: number, c: number) => boolean, entityOf: (t: number, c: number) => number): FlashReport => {
      const check = createFlashCheck();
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
    };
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
