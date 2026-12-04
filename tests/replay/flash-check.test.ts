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
//
// The map in the view's lower-right corner (render/map-plate.ts, at the user's
// request, before Stage 2) is composited as the sink draws it: its fixtures, at
// the end, hold the checker's model of it, the plate's cell mean with the
// identity of the scene cell under it, to a warning, a projectile head, every
// scene role and flag set, a crowd at N_thr 1 and the gate's own runs.

import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { cellIndex, createCellBuffer, createOverlayBuffer, writeCell, writeOverlayCell, createFrameMeta, FG, FLAGS, GLYPH, ROLE, setFrameMeta, TEXEL_BYTES, type CellBuffer, type OverlayView } from '../../src/core/cells/buffer.ts';
import { Flag, Role } from '../../src/core/cells/roles.ts';
import { FONT_CELL_H, FONT_CELL_W, FONT_ROWS } from '../../src/core/font/glyphs.gen.ts';
import { LAYOUT_PRESETS, presetDpr, presetLayout } from '../../src/core/layout/presets.ts';
import { flashArea, presetFlashArea, STRICT_FLASH_AREA, windowCellsFor, type FlashArea } from '../../src/core/layout/flash-area.ts';
import { fovFor, solveLayout } from '../../src/core/layout/solve.ts';
import {
  cellLuminance,
  createFlashCheck,
  flashReport,
  headroomGain,
  lumaForOptionBits,
  maxCssCellArea,
  N_THR_MIN,
  observeFlashFrame,
  runFlashCheck,
  setFlashArea,
  windowCells,
  worseVerdict,
  type FlashCheck,
  type FlashCheckOptions,
  type FlashMap,
  type FlashReport,
} from '../../src/core/replay/flash-check.ts';
import { DEFAULT_RENDER_OPTIONS, optionBits, optionsFromPairs, withOptions, type RenderOptions } from '../../src/core/options.ts';
import { expandReplay, parseReplay, type Replay } from '../../src/core/replay/format.ts';
import { sessionForReplay } from '../../src/core/replay/run.ts';
import { createSession } from '../../src/core/session.ts';
import { createSim, stepSim } from '../../src/core/sim/state.ts';
import { parseLevel } from '../../src/core/level/format.ts';
import { createMapPlate, createMapRect, drawMap, MAP_CREATURE, MAP_MAX, MAP_PLAYER, MAP_RIM, MAP_WALL, mapRect } from '../../src/core/render/map-plate.ts';
import { MAP_PIERCE, mapPierces } from '../../src/core/render/map-pierce.ts';
import { roomKinds } from '../../src/core/render/map-rooms.ts';
import { createWorld } from '../../src/core/sim/world.ts';
import { WEAPON_SIZES, weaponSize } from '../../src/core/typeset/weapon.ts';
import { simYaw } from '../../src/core/math/angle.ts';
import { castFrame, createCaster } from '../../src/core/render/caster.ts';
import { AlertState, createActorView, createHurtView, createPickupView, createShotView, HURT_NONE, Species, type WorldGrid } from '../../src/core/render/contracts.ts';
import { HURT_TICKS } from '../../src/core/render/hit-record.ts';
import { createProjection, renderYawFor } from '../../src/core/render/projection.ts';
import { PAL_W, PaletteRow } from '../../src/core/render/gpu-layout.ts';
import { SPECIES_LETTERS } from '../../src/core/typeset/classes.ts';
import { CREATURE_ART, LETTER_MARK, POSE_COUNT, Pose, SLOT_ROWS, STRIDE, type CreatureArt } from '../../src/core/typeset/creature-art.ts';
import { BORDER_FG, COLOR_RGB, CVD_KINDS, Family, HURT_FG0, HURT_TINT, HURT_WARN, SHADES, SIGNAL_WHITE, THREAT_FG0, THREAT_PRESETS } from '../../src/core/typeset/palette.gen.ts';
import { cvdRow, paletteTexture } from '../../src/core/typeset/palette.ts';
import { createTypesetter, typesetFrame, type OverlayFrame } from '../../src/core/typeset/typesetter.ts';
import {
  BOMB_RADIUS,
  CREATURE_BRIGHT_LIGHT,
  CREATURE_HEIGHT,
  CREATURE_RADIUS,
  EYE_HEIGHT,
  FIST_PERIOD_TICKS,
  FIST_REACH,
  FLASH_AREA_CSS_PX2,
  FLASH_DELTA,
  FLASH_FAIL_TRANSITIONS,
  FLASH_WARN_TRANSITIONS,
  FLASH_WINDOW_CSS_H,
  FLASH_WINDOW_CSS_W,
  FOG_STEPS_PER_CELL,
  MAX_RANGE,
  PLAYER_RADIUS,
  TICK_HZ,
  WARN_MAX,
  FLASH_CONCURRENT_TICKS,
} from '../../src/core/tuning.ts';
import { creatureVisibility, foggedLight, visShade } from '../../src/core/typeset/visibility.ts';
import { level, replay } from '../determinism/shared.ts';
import { drawnRows } from '../palette/views.ts';
import { yawOfDeg } from '../render/map-checks.ts';
import { level as roomLevel } from '../render/scene.ts';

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
// the trace (measured on 8586aec's export: 0, 0 and 76 transitions), but at
// 15360 × 8640, where the creature art (R4) took the count from 76 to 39:
// the Stage 1 placeholder's body cells made 36 in-place transitions there
// (40 with them blanked), and the art's bodies make none (39 either way).
// The kills' drops (origin R24) leave every presented run as it was, and move
// only the control at 7680 × 4320, from 12/s to 11/s: a drop is an actor, which
// the composite draws over the overlay's shot cells (cells/buffer.ts
// overlayWins), so the control's `#` is hidden in the shot cells a drop covers.
// runFlashCheck takes only a preset, so each drives its own session.
//
// Every frame is observed with the map in the lower-right corner as the page
// draws it (render/map-plate.ts, at the user's request, before Stage 2;
// Session.map), and it moves no count here: each run equals the one observed
// without the map, and no shot cell lies under its square at these sizes (an
// 18 × 9 square of the 106 × 30 grids, 16 × 8 of 102 × 28), so the control
// keeps every `#`. The map's own control is its white twin: the drawn plate
// with every changing pixel (all but black, the rim and the arrowhead) turned
// white after the raster, so its cap does not apply. It FAILs at N_thr 1 on
// every replay, so the checker does see the map, and only the cap keeps it
// under the step.

/**
 * `name` at a devW × devH stage at DPR 1, observed every frame at gain 1 in the frame's palette row: as presented,
 * the map included (`real`); without the map (`blind`); with each shot cell a reverse-video `#`, the map included
 * (`bright`); and with the map's white twin (`white`). `covered` counts the shot cells under the map's square.
 */
function monitorRun(name: string, devW: number, devH: number) {
  const rp = replay(name);
  const opts = optionsFromPairs(rp.header.options);
  if (!opts.ok) throw new Error(opts.reason);
  const s = createSession({ level: level(rp.header.level), seed: rp.header.seed, name, options: opts.options, layout: { devW, devH } });
  expect(s.layoutName).toBe('custom');
  const area = flashArea(s.layout, presetDpr(s.layoutName));
  const check = (): FlashCheck => createFlashCheck({ palette: 'frame', area });
  const real = check();
  const blind = check();
  const bright = check();
  const white = check();
  const shotRoles = new Set<number>([Role.shotTrace, Role.shotImpact]);
  const twin = createOverlayBuffer(s.layout.cols, s.layout.rows);
  const whitePx = new Uint8Array(s.map.plate.px.length);
  const whiteMap: FlashMap = { plate: { get size() { return s.map.plate.size; }, px: whitePx }, rect: s.map.rect };
  let shotCells = 0;
  let covered = 0;
  const observe = (): void => {
    const v = s.frame('cells');
    const ov = s.overlay;
    observeFlashFrame(real, v, ov, s.map);
    observeFlashFrame(blind, v, ov);
    twin.gpu.set(ov.gpu);
    const { c0, r0, h } = s.map.rect;
    for (let o = 0; o < twin.gpu.length; o += TEXEL_BYTES) {
      if (!shotRoles.has(twin.gpu[o + ROLE]!)) continue;
      shotCells++;
      const i = o / TEXEL_BYTES;
      if (h > 0 && i % s.layout.cols >= c0 && Math.floor(i / s.layout.cols) >= r0) covered++;
      twin.gpu[o + GLYPH] = HASH;
      twin.gpu[o + FLAGS] = twin.gpu[o + FLAGS]! | Flag.reverse;
    }
    observeFlashFrame(bright, v, twin, s.map);
    const p = s.map.plate;
    for (let j = 0; j < p.size * p.size; j++) {
      const x = p.px[j]!;
      whitePx[j] = x === 0 || x === MAP_RIM || x === MAP_PLAYER ? x : MAP_PLAYER;
    }
    observeFlashFrame(white, v, ov, whiteMap);
  };
  observe();
  for (const x of expandReplay(rp)) {
    s.step(x, { render: 'every' });
    observe();
  }
  return { ticks: rp.ticks, nThr: area.nThr, square: { ...s.map.rect }, real: flashReport(real), blind: flashReport(blind), bright: flashReport(bright), white: flashReport(white), shotCells, covered };
}

describe('the shot trace on DPR-1 monitors', () => {
  it.each([
    [3840, 2160, 9, 0, 0, 7, 'PASS', 1],
    [7680, 4320, 3, 0, 0, 11, 'FAIL', 8],
    [15360, 8640, 1, 2, 39, 16, 'FAIL', 16],
  ] as const)('%i×%i at DPR 1 (N_thr %i): the stress replay with its traces PASSes at gain 1 (%i/s, %i transitions), the map adding none; with each shot cell a reverse-video `#` it FAILs (%i/s); the map’s white twin is a %s (%i/s)', (devW, devH, nThr, perSecond, transitions, brightPerSecond, whiteVerdict, whitePerSecond) => {
    const m = monitorRun('stress-arena', devW, devH);
    const r = m.real;
    const b = m.bright;
    expect(m.nThr).toBe(nThr);
    expect(m.square.h).toBeGreaterThan(0);
    expect(r.frames).toBe(m.ticks + 1);
    expect(m.shotCells).toBeGreaterThan(1000);
    expect(r.verdict, JSON.stringify(r)).toBe('PASS');
    expect(r.maxPerSecond, JSON.stringify(r)).toBe(perSecond);
    expect(r.transitions, JSON.stringify(r)).toBe(transitions);
    expect(m.blind, 'the map adds no transition').toEqual(r);
    expect(b.verdict, JSON.stringify(b)).toBe('FAIL');
    expect(b.maxPerSecond).toBeGreaterThan(FLASH_FAIL_TRANSITIONS);
    expect(b.maxPerSecond).toBe(brightPerSecond);
    expect(m.covered, 'no shot cell under the map: the control keeps every `#`').toBe(0);
    expect([m.white.verdict, m.white.maxPerSecond], JSON.stringify(m.white)).toEqual([whiteVerdict, whitePerSecond]);
  }, 120_000);
});

// The dry run (tools/bots/dry-run.ts; origin R24, at the user's request: drops, the rifle taking over the launcher,
// the refill, a fist) on the same monitors, at gain 1, the gain the gate judges it at (npm run flash: its swaps move
// the weapon art's footprint, which only the headroom gain counts, and the gate takes that gain on the stress replay
// alone). Its swaps, the fist's strikes, its kills' drops and their take, its shells and the refill's shots PASS at
// N_thr 9, 3 and 1 within the stress replay's per-second bound there. Observed with each shot cell a reverse-video
// `#`, as above, the same frames count more (a FAIL at N_thr 1): its traces and impacts are in the judged frames. The
// map, as above, moves no count, and its white twin FAILs at N_thr 1.
describe('the dry run on DPR-1 monitors', () => {
  it.each([
    [3840, 2160, 9, 0, 0, 'PASS', 2, 'PASS', 3],
    [7680, 4320, 3, 0, 0, 'WARN', 4, 'WARN', 6],
    [15360, 8640, 1, 2, 44, 'FAIL', 16, 'FAIL', 11],
  ] as const)('%i×%i at DPR 1 (N_thr %i): the dry run PASSes at gain 1 (%i/s, %i transitions), the map adding none; with each shot cell a reverse-video `#` it is a %s (%i/s); the map’s white twin is a %s (%i/s)', (devW, devH, nThr, perSecond, transitions, brightVerdict, brightPerSecond, whiteVerdict, whitePerSecond) => {
    const m = monitorRun('dry-run', devW, devH);
    const r = m.real;
    const b = m.bright;
    expect(m.nThr).toBe(nThr);
    expect(m.square.h).toBeGreaterThan(0);
    expect(r.frames).toBe(m.ticks + 1);
    expect(m.shotCells).toBeGreaterThan(1000);
    expect(r.verdict, JSON.stringify(r)).toBe('PASS');
    expect(r.maxPerSecond, JSON.stringify(r)).toBe(perSecond);
    expect(r.transitions, JSON.stringify(r)).toBe(transitions);
    expect(m.blind, 'the map adds no transition').toEqual(r);
    expect(b.verdict, JSON.stringify(b)).toBe(brightVerdict);
    expect(b.maxPerSecond).toBe(brightPerSecond);
    expect(b.maxPerSecond).toBeGreaterThan(r.maxPerSecond);
    expect(m.covered, 'no shot cell under the map: the control keeps every `#`').toBe(0);
    expect([m.white.verdict, m.white.maxPerSecond], JSON.stringify(m.white)).toEqual([whiteVerdict, whitePerSecond]);
  }, 120_000);
});

// The map on the same monitors where it moves most: crowd-alert, the pen's crowd in its square while the player
// stands over it, and turn-sweep, a whole turn each way and four quarter turns in a tick each. At N_thr 9, 3 and 1 the
// map adds no transition (each run equals the one without it), and its white twin FAILs at N_thr 1.
describe('the map on DPR-1 monitors', () => {
  it.each([
    ['crowd-alert', 3840, 2160, 9, 0, 0, 'WARN', 5],
    ['crowd-alert', 7680, 4320, 3, 0, 0, 'WARN', 4],
    ['crowd-alert', 15360, 8640, 1, 2, 41, 'FAIL', 8],
    ['turn-sweep', 3840, 2160, 9, 0, 0, 'WARN', 4],
    ['turn-sweep', 7680, 4320, 3, 0, 0, 'WARN', 5],
    ['turn-sweep', 15360, 8640, 1, 1, 9, 'FAIL', 13],
  ] as const)('%s at %i×%i at DPR 1 (N_thr %i): %i/s and %i transitions at gain 1 with the map, as without it; the map’s white twin is a %s (%i/s)', (name, devW, devH, nThr, perSecond, transitions, whiteVerdict, whitePerSecond) => {
    const m = monitorRun(name, devW, devH);
    expect(m.nThr).toBe(nThr);
    expect(m.square.h).toBeGreaterThan(0);
    expect(m.real.frames).toBe(m.ticks + 1);
    expect([m.real.verdict, m.real.maxPerSecond, m.real.transitions], JSON.stringify(m.real)).toEqual(['PASS', perSecond, transitions]);
    expect(m.blind, 'the map adds no transition').toEqual(m.real);
    expect([m.white.verdict, m.white.maxPerSecond], JSON.stringify(m.white)).toEqual([whiteVerdict, whitePerSecond]);
  }, 120_000);
});

// The doors on the same monitors (origin R7 and R1's door frames, at the user's request, before Stage 2;
// render/door-look.ts): door-use's plain door, its switch and the lift, lift-ride's lift, and the key-doors run
// (tools/bots/key-doors.ts) with the three locked doors, a key taken, a refused use and the `?` door opening, open from
// then on (a door, once opened, stays open: origin R24, at the user's request), at gain 1, the gain the gate judges
// them at. Every door cell is under FLASH_DELTA as drawn (tests/palette/palette.test.ts), so each run PASSes at N_thr
// 9, 3 and 1, the map adding none, and no door cell changes by FLASH_DELTA in place. The counts are the same frames'
// with the doors off (`doors: false`, the typeset frame) but door-use's at N_thr 1, 26 against 25: on tick 238 at cell
// (0, 12) the lift's top `~` (metal), darker than the wall's `%` it replaces there, completes a fall from the extreme a
// warning's edge mark `<` left on that cell (typeset/edge-mark.ts, from tick 58), which the wall alone never completes;
// the verdict and the maximum are the doors-off run's. The control, as the shot trace's: with each door cell a
// reverse-video `#`, the key-doors run FAILs at all three monitors (door-use's only WARNs at N_thr 3 and 1, so the
// control runs on key-doors); at N_thr 1 at 14 a second, on tick 1635 of the last sweep, where the `?` doorway, open
// for good, crosses the view as its posts and lintel (12 a second, on tick 1545, when that door shut again after its
// wait).

const DOOR_ROLES: ReadonlySet<number> = new Set([Role.door, Role.switch, Role.lift, Role.keyDoor]);

/**
 * `name` at a devW × devH stage at DPR 1, observed every frame at gain 1 in the frame's palette row, the map included,
 * as monitorRun observes it (`real`); without the map (`blind`); its twin Session with the doors off (`off`); and the
 * frames with each door cell a reverse-video `#` (`bright`). `differ` lists the cells whose run emitted a transition
 * on a tick in one of `real` and `off` and not the other; `moved` the door cells whose luminance moved by FLASH_DELTA
 * in place (a door role at that cell on this frame and the last), of `inPlace` such cell-frames. `probe` sees each
 * frame of both Sessions with both checkers.
 */
function doorMonitorRun(name: string, devW: number, devH: number, probe?: (tick: number, s: ReturnType<typeof createSession>, off: ReturnType<typeof createSession>, real: FlashCheck, offCheck: FlashCheck) => void, to = Infinity) {
  const rp = replay(name);
  const opts = optionsFromPairs(rp.header.options);
  if (!opts.ok) throw new Error(opts.reason);
  const cfg = { level: level(rp.header.level), seed: rp.header.seed, name, options: opts.options, layout: { devW, devH } };
  const s = createSession(cfg);
  const off = createSession({ ...cfg, doors: false });
  expect(s.layoutName).toBe('custom');
  const area = flashArea(s.layout, presetDpr(s.layoutName));
  const check = (): FlashCheck => createFlashCheck({ palette: 'frame', area });
  const real = check();
  const blind = check();
  const offCheck = check();
  const bright = check();
  const differ: string[] = [];
  let doorCells = 0;
  let inPlace = 0;
  let moved = 0;
  let lastL = new Float64Array(0);
  let lastRole = new Uint8Array(0);
  const observe = (): void => {
    const v = s.frame('cells');
    const { cols, rows, stride, tick } = v.meta;
    observeFlashFrame(real, v, s.overlay, s.map);
    observeFlashFrame(blind, v, s.overlay);
    observeFlashFrame(offCheck, off.frame('cells'), off.overlay, off.map);
    const gpu = v.gpu.slice();
    const L = new Float64Array(cols * rows);
    const role = new Uint8Array(cols * rows);
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const o = cellIndex(stride, c, r) * TEXEL_BYTES;
        const i = r * cols + c;
        role[i] = gpu[o + ROLE]!;
        L[i] = cellLuminance(gpu[o + GLYPH]!, gpu[o + FG]!, gpu[o + FLAGS]!);
        if (!DOOR_ROLES.has(role[i]!)) continue;
        doorCells++;
        if (lastRole.length === role.length && DOOR_ROLES.has(lastRole[i]!)) {
          inPlace++;
          if (Math.abs(L[i]! - lastL[i]!) >= FLASH_DELTA) moved++;
        }
        gpu[o + GLYPH] = HASH;
        gpu[o + FLAGS] = gpu[o + FLAGS]! | Flag.reverse;
      }
    }
    [lastL, lastRole] = [L, role];
    observeFlashFrame(bright, { gpu, entity: v.entity, depth: v.depth, meta: v.meta }, s.overlay, s.map);
    for (let i = 0; i < cols * rows; i++) {
      const a = real.lastTick[i] === tick;
      if (a !== (offCheck.lastTick[i] === tick)) differ.push(`t${tick} (${i % cols}, ${Math.floor(i / cols)}) ${a ? 'the pass' : 'the doors off'}`);
    }
    probe?.(tick, s, off, real, offCheck);
  };
  observe();
  for (const x of expandReplay(rp)) {
    if (s.tick >= to) break;
    s.step(x, { render: 'every' });
    off.step(x, { render: 'every' });
    observe();
  }
  return { ticks: Math.min(rp.ticks, to), nThr: area.nThr, real: flashReport(real), blind: flashReport(blind), off: flashReport(offCheck), bright: flashReport(bright), differ, doorCells, inPlace, moved };
}

describe('the doors on DPR-1 monitors', () => {
  it.each([
    ['door-use', 3840, 2160, 9, 0, 0, 0, 'FAIL', 7],
    ['door-use', 7680, 4320, 3, 0, 0, 0, 'WARN', 6],
    ['door-use', 15360, 8640, 1, 2, 26, 25, 'WARN', 6],
    ['lift-ride', 3840, 2160, 9, 0, 0, 0, 'FAIL', 9],
    ['lift-ride', 7680, 4320, 3, 0, 0, 0, 'FAIL', 9],
    ['lift-ride', 15360, 8640, 1, 2, 11, 11, 'FAIL', 8],
    ['key-doors', 3840, 2160, 9, 0, 0, 0, 'FAIL', 12],
    ['key-doors', 7680, 4320, 3, 0, 0, 0, 'FAIL', 12],
    ['key-doors', 15360, 8640, 1, 2, 64, 64, 'FAIL', 14],
  ] as const)('%s at %i×%i at DPR 1 (N_thr %i): PASS at gain 1 (%i/s, %i transitions; %i with the doors off), the map adding none and no door cell moving by FLASH_DELTA in place; with each door cell a reverse-video `#` it is a %s (%i/s)', (name, devW, devH, nThr, perSecond, transitions, offTransitions, brightVerdict, brightPerSecond) => {
    const m = doorMonitorRun(name, devW, devH);
    expect(m.nThr).toBe(nThr);
    expect(m.real.frames).toBe(m.ticks + 1);
    expect(m.doorCells, 'door cells drawn').toBeGreaterThan(100_000);
    expect([m.real.verdict, m.real.maxPerSecond, m.real.transitions], JSON.stringify(m.real)).toEqual(['PASS', perSecond, transitions]);
    expect(m.blind, 'the map adds no transition').toEqual(m.real);
    expect([m.off.verdict, m.off.maxPerSecond, m.off.transitions], JSON.stringify(m.off)).toEqual(['PASS', perSecond, offTransitions]);
    expect(m.inPlace, 'door cells in place').toBeGreaterThan(10_000);
    expect(m.moved, 'door cells moving by FLASH_DELTA in place').toBe(0);
    expect([m.bright.verdict, m.bright.maxPerSecond], JSON.stringify(m.bright)).toEqual([brightVerdict, brightPerSecond]);
    expect(m.bright.maxPerSecond).toBeGreaterThan(m.real.maxPerSecond);
  }, 120_000);

  it('door-use at 15360×8640 (N_thr 1): its one transition more than with the doors off is tick 238’s at cell (0, 12), where the lift’s top `~`, darker than the wall’s `%` it replaces, completes a fall from the extreme a warning’s edge mark left on that cell from tick 58; the wall alone does not complete it', () => {
    const at: Record<number, { pass: number[]; off: number[]; overlay: number[]; run: number[]; offRun: number[] }> = {};
    const m = doorMonitorRun('door-use', 15360, 8640, (tick, s, off, real, offCheck) => {
      if (tick !== 58 && tick !== 237 && tick !== 238) return;
      const v = s.frame('cells');
      const o = cellIndex(v.meta.stride, 0, 12) * TEXEL_BYTES;
      const w = off.frame('cells');
      const ov = s.overlay;
      const oo = 12 * ov.cols * TEXEL_BYTES;
      const i = 12 * v.meta.cols;
      at[tick] = {
        pass: [v.gpu[o + GLYPH]!, v.gpu[o + FG]! >> 2, v.gpu[o + ROLE]!],
        off: [w.gpu[o + GLYPH]!, w.gpu[o + FG]! >> 2, w.gpu[o + ROLE]!],
        overlay: [ov.gpu[oo + GLYPH]!, ov.gpu[oo + ROLE]!],
        run: [real.L[i]!, real.base[i]!, real.ext[i]!, real.dir[i]!],
        offRun: [offCheck.L[i]!, offCheck.base[i]!, offCheck.ext[i]!, offCheck.dir[i]!],
      };
    }, 238);
    expect(m.differ).toEqual(['t238 (0, 12) the pass']);
    // Tick 58: the warning's edge mark `<` (the marker role) in the overlay at (0, 12), over the wall's tone.
    expect(at[58]!.overlay).toEqual(['<'.charCodeAt(0) - 0x20, Role.marker]);
    const mark = at[58]!.run[0]!;
    expect(mark).toBeGreaterThan(0.1);
    // Tick 238: the pass draws the lift's top `~` in metal there, the twin the wall's `%` in stone, and neither run has
    // started (dir 0) on 237, its extreme the mark's.
    expect(at[238]!.pass).toEqual(['~'.charCodeAt(0) - 0x20, Family.metal, Role.lift]);
    expect(at[238]!.off).toEqual(['%'.charCodeAt(0) - 0x20, Family.stone, Role.architecture]);
    expect([at[237]!.run[2], at[237]!.run[3], at[237]!.offRun[2], at[237]!.offRun[3]]).toEqual([mark, 0, mark, 0]);
    // The `~` completes a fall of FLASH_DELTA from the mark's extreme: a run starts, down, from that extreme.
    const [L, base, , dir] = at[238]!.run;
    expect([base, dir]).toEqual([mark, -1]);
    expect(mark - L!).toBeGreaterThanOrEqual(FLASH_DELTA);
    // The wall's `%` does not: no run.
    expect(at[238]!.offRun[3]).toBe(0);
    expect(mark - at[238]!.offRun[0]!).toBeLessThan(FLASH_DELTA);
  }, 120_000);
});

// The BOOM balloon on the same monitors (render/boom-look.ts; R9 and R14, at the user's request: "Design explosive
// weapon, when thrown it explodes when hits the floor, and then it draws a baloon saying BOOM, and all creatures are
// wiped in a reasonable distance"), drawn for a second over a bomb's burst, with no light, flash or shake of its own.
// Each of its cells is under FLASH_DELTA as drawn in every palette row a frame can be drawn with, so it never makes a
// gain-1 transition however small the threshold. Two throws, at their header preset (pixel4a-landscape, N_thr 255) and
// at N_thr 9, 3 and 1: bomb-throw (tests/replays: two bursts 7.9 cells out, a pair killed by each) and point-blank
// (tests/fixtures/flash/point-blank.replay.txt: at the page's seed, turned round and walked into the lit room's west
// wall, a bomb thrown at its foot bursts a fifth of a cell from the eye, the balloon whole at the top centre over the
// lit wall). Each PASSes at gain 1, the map adding none, and counts what its twin counts with every balloon cell taken
// out of the overlay, on the same ticks: the balloon adds no transition, and the few at N_thr 1 are the scene's. The
// controls: with each balloon cell a reverse-video `#` the checker counts hundreds of transitions the presented frames
// do not, but stays a PASS, as a balloon that shows once for a second is one flash; that `#` blinking at 7.5 Hz while
// the balloon shows FAILs at N_thr 9, 3 and 1. At the phone preset neither counts: the balloon's 118 cells are under
// its flash area.

/** tests/fixtures/flash/<name>.replay.txt, parsed. */
function flashFixture(name: string): Replay {
  const r = parseReplay(readFileSync(fileURLToPath(new URL(`../fixtures/flash/${name}.replay.txt`, import.meta.url)), 'utf8'));
  if (!r.ok) throw new Error(`${name}.replay.txt:${r.line}: ${r.reason}`);
  return r.replay;
}

/**
 * `rp` at `stage` (a preset id, or `<devW>x<devH>` at DPR 1), observed every frame at gain 1 in the frame's palette
 * row, the map included, as monitorRun observes it (`real`); without the map (`blind`); with every balloon cell taken
 * out of the overlay (`none`); with each balloon cell a reverse-video `#` (`bright`); and with that `#` on the ticks
 * whose fourth bit is clear and the cell taken out on the others, a 7.5 Hz blink (`blink`). `differ` lists the ticks
 * on which a cell's transition is in one of `real` and `none` and not the other; `cells` counts the balloon's cells
 * over the run, `frames` the frames that draw one, `covered` those under the map's square.
 */
function boomRun(rp: Replay, stage: string) {
  const opts = optionsFromPairs(rp.header.options);
  if (!opts.ok) throw new Error(opts.reason);
  const dev = /^(\d+)x(\d+)$/.exec(stage);
  const layout = dev === null ? stage : { devW: Number(dev[1]), devH: Number(dev[2]) };
  const s = createSession({ level: level(rp.header.level), seed: rp.header.seed, options: opts.options, layout });
  expect(s.layoutName).toBe(dev === null ? stage : 'custom');
  const area = flashArea(s.layout, presetDpr(s.layoutName));
  const check = (): FlashCheck => createFlashCheck({ palette: 'frame', area });
  const real = check();
  const blind = check();
  const none = check();
  const bright = check();
  const blink = check();
  const { cols, rows } = s.layout;
  const gone = createOverlayBuffer(cols, rows);
  const hash = createOverlayBuffer(cols, rows);
  const blinking = createOverlayBuffer(cols, rows);
  const differ: number[] = [];
  let cells = 0;
  let frames = 0;
  let covered = 0;
  const observe = (): void => {
    const v = s.frame('cells');
    const ov = s.overlay;
    const { c0, r0, h } = s.map.rect;
    gone.gpu.set(ov.gpu);
    hash.gpu.set(ov.gpu);
    blinking.gpu.set(ov.gpu);
    const off = (v.meta.tick & 4) !== 0;
    let n = 0;
    for (let o = 0; o < ov.gpu.length; o += TEXEL_BYTES) {
      if (ov.gpu[o + ROLE] !== Role.boom) continue;
      n++;
      const i = o / TEXEL_BYTES;
      if (h > 0 && i % cols >= c0 && Math.floor(i / cols) >= r0) covered++;
      gone.gpu[o + ROLE] = Role.empty;
      for (const b of off ? [hash] : [hash, blinking]) {
        b.gpu[o + GLYPH] = HASH;
        b.gpu[o + FLAGS] = b.gpu[o + FLAGS]! | Flag.reverse;
      }
      if (off) blinking.gpu[o + ROLE] = Role.empty;
    }
    cells += n;
    if (n > 0) frames++;
    observeFlashFrame(real, v, ov, s.map);
    observeFlashFrame(blind, v, ov);
    observeFlashFrame(none, v, gone, s.map);
    observeFlashFrame(bright, v, hash, s.map);
    observeFlashFrame(blink, v, blinking, s.map);
    const t = v.meta.tick;
    for (let i = 0; i < cols * rows; i++) {
      if ((real.lastTick[i] === t) === (none.lastTick[i] === t)) continue;
      differ.push(t);
      break;
    }
  };
  observe();
  for (const x of expandReplay(rp)) {
    s.step(x, { render: 'every' });
    observe();
  }
  return { ticks: rp.ticks, nThr: area.nThr, real: flashReport(real), blind: flashReport(blind), none: flashReport(none), bright: flashReport(bright), blink: flashReport(blink), differ, cells, frames, covered };
}

describe('the BOOM balloon under the flash step', () => {
  const BOMB_THROW = replay('bomb-throw');
  const POINT_BLANK = flashFixture('point-blank');

  it('as drawn, each of its 118 cells under FLASH_DELTA in each of the 8 palette rows a frame can be drawn with: `.`, `-`, `\'` and its blanks in the marker white, its strokes in splatter’s orange; the brightest the white `-` (0.0694, in colour), the orange at most 0.0343 (`(` under ?cvd=d)', () => {
    // The balloon of bomb-throw's first burst, 4 ticks on, as session.ts render() draws it into the overlay.
    const s = createSession({ level: level(BOMB_THROW.header.level), seed: BOMB_THROW.header.seed, layout: BOMB_THROW.header.layout });
    for (const x of expandReplay(BOMB_THROW).slice(0, 45)) s.step(x, { render: 'every' });
    const ov = s.overlay;
    const drawn: [number, number][] = [];
    for (let o = 0; o < ov.gpu.length; o += TEXEL_BYTES) {
      if (ov.gpu[o + ROLE] !== Role.boom) continue;
      drawn.push([ov.gpu[o + GLYPH]!, ov.gpu[o + FG]!]);
      // The overlay flag alone, never reverse video: a cell's light at gain 1 is its ink times its fg's.
      expect(ov.gpu[o + FLAGS]).toBe(Flag.overlay);
    }
    expect(drawn).toHaveLength(118);
    const WHITE = Family.marker * SHADES + SHADES - 1;
    const ORANGE = Family.splatter * SHADES + SHADES - 1;
    for (const [g, fg] of drawn) expect([String.fromCharCode(0x20 + g), fg]).toEqual([expect.any(String), ".-' ".includes(String.fromCharCode(0x20 + g)) ? WHITE : ORANGE]);
    const rowBits = [...new Set([0, optionBits(withOptions(DEFAULT_RENDER_OPTIONS, { mono: true })), ...THREAT_PRESETS.map((t) => optionBits(withOptions(DEFAULT_RENDER_OPTIONS, { threatPreset: t }))), ...CVD_KINDS.map((k) => optionBits(withOptions(DEFAULT_RENDER_OPTIONS, { cvd: k })))])];
    expect(rowBits).toHaveLength(8);
    const brightest = { white: { L: 0, at: '' }, orange: { L: 0, at: '' } };
    for (const bits of rowBits) {
      const Y = lumaForOptionBits(bits);
      for (const [g, fg] of drawn) {
        const L = ink(g) * (Y[fg] ?? 0);
        expect(L, `${JSON.stringify(String.fromCharCode(0x20 + g))} fg ${fg}, options ${bits}`).toBeLessThan(FLASH_DELTA);
        const b = fg === WHITE ? brightest.white : brightest.orange;
        if (L > b.L) Object.assign(b, { L, at: `${bits} ${String.fromCharCode(0x20 + g)}` });
      }
    }
    expect(brightest.white.L).toBeCloseTo(0.0694, 4);
    expect(brightest.white.at).toBe('0 -');
    expect(brightest.orange.L).toBeCloseTo(0.0343, 4);
    expect(brightest.orange.at).toBe(`${optionBits(withOptions(DEFAULT_RENDER_OPTIONS, { cvd: 'd' }))} (`);
  });

  it('point-blank: at the page’s seed, turned round and walked into the lit room’s west wall, 4 and Space on ticks 71 and 72; the bomb bursts on tick 111 at the wall’s foot, a fifth of a cell from the eye (within PLAYER_RADIUS), with no creature within BOMB_RADIUS; its balloon, whole, at the top centre on the 60 frames from the burst and gone on the 61st', () => {
    expect([POINT_BLANK.header.level, POINT_BLANK.header.seed, POINT_BLANK.header.layout, POINT_BLANK.ticks]).toEqual(['typesetter-test', 0, 'pixel4a-landscape', 181]);
    const xs = expandReplay(POINT_BLANK);
    expect(xs.flatMap((x, i) => (x.weapon !== 0 || x.fire !== 0 ? [[i + 1, x.weapon, x.fire]] : []))).toEqual([
      [71, 4, 0],
      [72, 0, 1],
    ]);
    const lv = parseLevel(level(POINT_BLANK.header.level));
    if (!lv.ok) throw new Error(lv.reason);
    const sim = createSim(lv.level, POINT_BLANK.header.seed);
    const a = sim.act;
    const s = createSession({ level: level(POINT_BLANK.header.level), seed: POINT_BLANK.header.seed, layout: POINT_BLANK.header.layout });
    const { cols } = s.layout;
    const bursts: [number, number][] = [];
    const balloon: string[] = [];
    for (const x of xs) {
      const live = [...a.cState];
      stepSim(sim, x);
      s.step(x, { render: 'every' });
      for (let k = 0; k < a.endN; k++) {
        if (a.pFromPlayer[a.endSlot[k]!] !== 2) continue;
        const [bx, by] = [a.endAt[3 * k]!, a.endAt[3 * k + 1]!];
        bursts.push([sim.tick, Math.hypot(bx - sim.player.body.x, by - sim.player.body.y)]);
        for (let i = 0; i < a.n; i++) if (live[i] !== 3) expect(Math.hypot(a.cBody[i]!.x - bx, a.cBody[i]!.y - by), `creature ${i}`).toBeGreaterThan(BOMB_RADIUS);
      }
      // Per frame: its balloon cells, their top row, and the column of the bottom row's last cell (the tail's tip).
      const ov = s.overlay;
      let n = 0;
      let top = Infinity;
      let tip = -1;
      let bottom = -1;
      for (let o = 0; o < ov.gpu.length; o += TEXEL_BYTES) {
        if (ov.gpu[o + ROLE] !== Role.boom) continue;
        const i = o / TEXEL_BYTES;
        const r = Math.floor(i / cols);
        n++;
        top = Math.min(top, r);
        if (r > bottom) [bottom, tip] = [r, i % cols];
        else if (r === bottom) tip = Math.max(tip, i % cols);
      }
      balloon[s.tick] = n === 0 ? '' : `${n} ${top} ${tip}`;
    }
    expect(bursts.map(([t]) => t)).toEqual([111]);
    expect(bursts[0]![1]).toBeCloseTo(0.2, 6);
    expect(bursts[0]![1]).toBeLessThan(PLAYER_RADIUS);
    expect(a.cState.filter((st) => st === 3)).toHaveLength(0);
    for (let t = 1; t <= 181; t++) expect(balloon[t], `tick ${t}`).toBe(t >= 111 && t < 171 ? `118 0 ${cols >> 1}` : '');
  });

  it.each([
    ['bomb-throw', 'pixel4a-landscape', 255, 0, 0, 0, 'PASS', 0],
    ['bomb-throw', '3840x2160', 9, 0, 0, 773, 'FAIL', 16],
    ['bomb-throw', '7680x4320', 3, 0, 0, 592, 'FAIL', 16],
    ['bomb-throw', '15360x8640', 1, 2, 15, 535, 'FAIL', 16],
    ['point-blank', 'pixel4a-landscape', 255, 0, 0, 0, 'PASS', 0],
    ['point-blank', '3840x2160', 9, 0, 0, 252, 'FAIL', 16],
    ['point-blank', '7680x4320', 3, 0, 0, 252, 'FAIL', 16],
    ['point-blank', '15360x8640', 1, 1, 2, 262, 'FAIL', 16],
  ] as const)('%s at %s (N_thr %i): PASS at gain 1 (%i/s, %i transitions), as with no balloon and on the same ticks, the map adding none; each balloon cell a reverse-video `#`: %i transitions, still a PASS; blinking at 7.5 Hz, a %s (%i/s)', (name, stage, nThr, perSecond, transitions, brightTransitions, blinkVerdict, blinkPerSecond) => {
    const m = boomRun(name === 'bomb-throw' ? BOMB_THROW : POINT_BLANK, stage);
    expect(m.nThr).toBe(nThr);
    expect(m.real.frames).toBe(m.ticks + 1);
    expect([m.cells, m.frames], 'the balloon: 118 cells on each of its 60 frames a burst').toEqual(name === 'bomb-throw' ? [14_160, 120] : [7080, 60]);
    expect(m.covered, 'no balloon cell under the map').toBe(0);
    expect([m.real.verdict, m.real.maxPerSecond, m.real.transitions], JSON.stringify(m.real)).toEqual(['PASS', perSecond, transitions]);
    expect(m.blind, 'the map adds no transition').toEqual(m.real);
    expect(m.none, 'the balloon adds no transition').toEqual(m.real);
    expect(m.differ, 'ticks whose transitions differ without the balloon').toEqual([]);
    expect([m.bright.verdict, m.bright.transitions], JSON.stringify(m.bright)).toEqual(['PASS', brightTransitions]);
    expect([m.blink.verdict, m.blink.maxPerSecond], JSON.stringify(m.blink)).toEqual([blinkVerdict, blinkPerSecond]);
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
        // With '/', as on Windows too, where node:path writes '\'.
        const rel = `${dir}/${e.name}`;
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

// Creature cells in place, end to end (R4, R14): the same promise as above, through the typesetter from real inputs
// only. A lit room is cast at the 15360 × 8640 monitor's grid (102 × 28 cells at DPR 1, N_thr 1: one cell is a
// flash area) and its creatures, rows of an ActorView, are typeset by typesetFrame at the frame's tick (so with their
// size latch and its epochs) and judged by the real checker in the 8 palette rows, with the identity rule on (the
// gate's) and off ('none'). Each species stands at every slot, its six figures side by side, each still:
// - the walk: alerted, its x on a stride line, it wiggles ±0.005 cells along its view ray every tick, so walkA and
//   walkB flip at the same centre ray and feet row, in the same cells (STRIDE, typeset/creature-art.ts);
// - the states: unaware for 3 ticks, then alerted and attacking in turn every 3 ticks (a creature never goes back
//   to unaware, sim/actors.ts): stand, then a walk frame and attack.
// On every frame each figure shows its slot's art, cell for cell, in the pose its state picks. No cell makes a
// transition, but the letter's alert step, once per creature (R4: the gunner's `m` to `M` is about 0.12): from the
// first alerted frame on, PASS with 0 transitions. The control: a walkB planted with a footprint of its own (the
// letter alone), which the identity rule passes as motion and identity 'none' FAILs in every row.
describe('creature cells cannot flash in place, end to end', () => {
  const MONITOR = solveLayout({ devW: 15360, devH: 8640 });
  const AREA = flashArea(MONITOR, 1);
  const { cols: MCOLS, rows: MROWS } = MONITOR;
  const PROJ = createProjection(MCOLS, MROWS, fovFor(MONITOR));
  const DRAWN = drawnRows();
  const IDENTITIES = ['actor', 'none'] as const;
  const TICKS = 240;
  const EYE = { x: 2.5, y: 10.5 };
  const POSE_EYE = { x: EYE.x, y: EYE.y, eyeZ: EYE_HEIGHT / 16 };
  const BODY_H = CREATURE_HEIGHT / 16;
  /** The walk's wiggle along the view ray, in cells. */
  const WIGGLE = 0.005;
  /** Per figure: its slot (index into SLOT_ROWS), its centre column, the rows it is projected near. */
  const PLACES = [[5, 14, 17], [4, 38, 13.8], [3, 57, 9.6], [2, 71, 6.2], [1, 82, 3.8], [0, 92, 2.4]] as const;

  const plan = ['#'.repeat(48)];
  for (let y = 1; y < 20; y++) plan.push(`#${'.'.repeat(46)}#`);
  plan.push('#'.repeat(48));
  const LV = roomLevel({ plan, things: [`player ${EYE.x} ${EYE.y}`] });
  LV.grid.staticLight.fill(255);
  const CASTER = createCaster(PROJ);
  const RY = renderYawFor(PROJ, simYaw(0));
  castFrame(CASTER, LV.grid, POSE_EYE, RY, MAX_RANGE);
  const rowsAt = (d: number): number => (PROJ.Fs * BODY_H) / (4 * d);
  const feetRow = (d: number): number => (Math.ceil(PROJ.horizon + (PROJ.Fs * POSE_EYE.eyeZ) / d - 0.5) - 1) >> 2;
  const slotOf = (rows: number): number => SLOT_ROWS.filter((h) => rows >= h).length - 1;
  const parity = (x: number, y: number): number => (Math.floor(x / STRIDE) + Math.floor(y / STRIDE)) & 1;

  /** Each figure's bearing and distance: x exactly on a stride line, y off one, slot and feet row the same at d ± WIGGLE. */
  const FIGURES = PLACES.map(([slot, col, rows]) => {
    const th = (2 * Math.PI * (RY.col0 + col + 0.5)) / PROJ.M;
    const d0 = (PROJ.Fs * BODY_H) / (4 * rows);
    const k0 = Math.round((EYE.x + d0 * Math.cos(th)) / STRIDE);
    for (let i = 0; i < 40; i++) {
      const k = k0 + ((i + 1) >> 1) * (i % 2 === 0 ? 1 : -1);
      const d = (k * STRIDE - EYE.x) / Math.cos(th);
      const y = EYE.y + d * Math.sin(th);
      const ok = [d - WIGGLE, d, d + WIGGLE].every((dd) => slotOf(rowsAt(dd)) === slot && feetRow(dd) === feetRow(d)) && feetRow(d) < MROWS;
      const yOff = Math.abs(y / STRIDE - Math.round(y / STRIDE)) * STRIDE > 2 * WIGGLE;
      if (ok && yOff) return { slot, col, th, d };
    }
    throw new Error(`no stride line for slot ${slot}`);
  });

  interface Run {
    /** The checkers, per palette row and identity, and the first frame each observes. */
    readonly reports: Map<string, FlashReport>;
    /** Per palette row: the cells (logical indices) that swung by FLASH_DELTA or more. */
    readonly swung: Map<string, number[]>;
    /** Per row: the logical cells that held a letter on some frame. */
    readonly letterCells: Set<number>;
    /** The first frame a figure did not show its art in the pose its state picks, or ''. */
    readonly absent: string;
  }

  /** Typesets one species' figures for TICKS + 1 frames, `state(t)` their alert state and `wiggle(t)` their offset along the ray, observed from frame `from`. */
  function run(species: number, state: (t: number) => number, wiggle: (t: number) => number, from = 0): Run {
    const ts = createTypesetter(CASTER);
    const buf = createCellBuffer({ cols: MCOLS, rows: MROWS, M: PROJ.M });
    const v = createActorView();
    const checks = new Map<string, FlashCheck>();
    for (const row of DRAWN) for (const id of IDENTITIES) checks.set(`${row.name} ${id}`, createFlashCheck({ palette: 'frame', area: AREA, identity: id }));
    const lo = new Map(DRAWN.map((r) => [r.name, new Float64Array(MCOLS * MROWS).fill(Infinity)]));
    const hi = new Map(DRAWN.map((r) => [r.name, new Float64Array(MCOLS * MROWS).fill(-Infinity)]));
    const letterCells = new Set<number>();
    let absent = '';
    for (let t = 0; t <= TICKS; t++) {
      FIGURES.forEach((f, i) => {
        const d = f.d + wiggle(t);
        v.x[i] = EYE.x + d * Math.cos(f.th);
        v.y[i] = EYE.y + d * Math.sin(f.th);
        v.z[i] = 0;
        v.radius[i] = CREATURE_RADIUS;
        v.height[i] = BODY_H;
        v.species[i] = species;
        v.alert[i] = state(t);
        v.entity[i] = i + 1;
        v.warn[i] = 0;
      });
      v.count = FIGURES.length;
      typesetFrame(ts, CASTER, LV.grid, POSE_EYE, RY, [], 0, t, 0, buf, 0, 0, v);
      FIGURES.forEach((f, i) => {
        const alert = state(t);
        const pose = alert === AlertState.unaware ? Pose.stand : alert === AlertState.attacking ? Pose.attack : parity(v.x[i]!, v.y[i]!) === 0 ? Pose.walkA : Pose.walkB;
        const bad = absent === '' ? artMismatch(buf, i + 1, CREATURE_ART[species]![f.slot]!, pose) : '';
        if (bad !== '') absent = `tick ${t}, the ${SLOT_ROWS[f.slot]}-row figure: ${bad}`;
      });
      for (let i = 0; i < MCOLS * MROWS; i++) {
        const ci = cellIndex(buf.meta.stride, i % MCOLS, Math.floor(i / MCOLS));
        if (buf.gpu[ci * TEXEL_BYTES + ROLE] === Role.creatureLetter) letterCells.add(i);
      }
      if (t < from) continue;
      for (const row of DRAWN) {
        setFrameMeta(buf, MCOLS, MROWS, PROJ.M, RY.col0, RY.frac, t, 0, optionBits(withOptions(DEFAULT_RENDER_OPTIONS, row.options)));
        for (const id of IDENTITIES) observeFlashFrame(checks.get(`${row.name} ${id}`)!, buf);
        const L = checks.get(`${row.name} actor`)!.L;
        const l = lo.get(row.name)!;
        const h = hi.get(row.name)!;
        for (let i = 0; i < MCOLS * MROWS; i++) {
          if (L[i]! < l[i]!) l[i] = L[i]!;
          if (L[i]! > h[i]!) h[i] = L[i]!;
        }
      }
    }
    const reports = new Map([...checks].map(([k, c]) => [k, flashReport(c)]));
    const swung = new Map(DRAWN.map((r) => [r.name, Array.from({ length: MCOLS * MROWS }, (_, i) => i).filter((i) => hi.get(r.name)![i]! - lo.get(r.name)![i]! >= FLASH_DELTA)]));
    return { reports, swung, letterCells, absent };
  }

  /** Whether entity `ent` shows `art` in `pose`, cell for cell around its letter: '' when it does, else what differs. */
  function artMismatch(buf: CellBuffer, ent: number, art: CreatureArt, pose: number): string {
    const got = new Map<string, number>();
    let letter: [number, number] | null = null;
    for (let row = 0; row < MROWS; row++) {
      for (let col = -1; col <= MCOLS; col++) {
        const i = cellIndex(buf.meta.stride, col, row);
        const role = buf.gpu[i * TEXEL_BYTES + ROLE]!;
        if (buf.entity[i] !== ent || (role !== Role.creatureLetter && role !== Role.creatureBody)) continue;
        got.set(`${col},${row}`, buf.gpu[i * TEXEL_BYTES + GLYPH]!);
        if (role === Role.creatureLetter) letter = [col, row];
      }
    }
    if (letter === null) return 'no letter';
    const want = new Map<string, number>();
    for (let r = 0; r < art.h; r++) {
      for (let c = 0; c < art.w; c++) {
        const g = art.glyph[pose * art.h * art.w + r * art.w + c]!;
        if (g !== 0) want.set(`${letter[0] + c - art.letterC},${letter[1] + r - art.letterR}`, g === LETTER_MARK ? got.get(`${letter[0]},${letter[1]}`)! : g);
      }
    }
    if (got.size !== want.size) return `${got.size} cells, its art has ${want.size}`;
    for (const [k, g] of want) if (got.get(k) !== g) return `cell ${k}`;
    return '';
  }

  const alerted = (): number => AlertState.alerted;
  const flip = (t: number): number => (t % 2 === 0 ? -WIGGLE : WIGGLE);
  /** Unaware for 3 ticks, then alerted and attacking in turn every 3 ticks. */
  const states = (t: number): number => (t < 3 ? AlertState.unaware : Math.floor(t / 3) % 2 === 1 ? AlertState.alerted : AlertState.attacking);

  it('the fixture: 102 × 28 cells at N_thr 1; each figure on a stride line at its own slot, every slot, its walk frames flipping at the same feet row; the states cycle', () => {
    expect([MCOLS, MROWS, AREA.nThr]).toEqual([102, 28, 1]);
    expect(FIGURES.map((f) => f.slot).sort()).toEqual([0, 1, 2, 3, 4, 5]);
    for (const f of FIGURES) {
      const p = (d: number): number => parity(EYE.x + d * Math.cos(f.th), EYE.y + d * Math.sin(f.th));
      expect(p(f.d - WIGGLE), `slot ${f.slot}`).not.toBe(p(f.d + WIGGLE));
    }
    const seq = Array.from({ length: 13 }, (_, t) => states(t));
    expect(seq).toEqual([0, 0, 0, 1, 1, 1, 2, 2, 2, 1, 1, 1, 2]);
  });

  for (const species of [Species.hitscan, Species.projectile]) {
    const name = species === Species.hitscan ? 'gunner' : 'spitter';
    it(`${name}: the walk, walkA and walkB flipping every tick at every slot: every frame shows the art, and in every row with the rule on and off PASS with 0 transitions`, () => {
      const r = run(species, alerted, flip);
      expect(r.absent, 'every frame shows each figure’s art').toBe('');
      for (const [k, rep] of r.reports) {
        expect(rep.frames, k).toBe(TICKS + 1);
        expect(rep.verdict, `${k}: ${JSON.stringify(rep)}`).toBe('PASS');
        expect(rep.transitions, `${k}: ${JSON.stringify(rep)}`).toBe(0);
      }
      for (const [k, cells] of r.swung) expect(cells, k).toEqual([]);
    }, 60_000);

    it(`${name}: the states, unaware then alerted and attacking in turn every 3 ticks: every frame shows the art; no cell but a letter swings by FLASH_DELTA, and from the first alerted frame PASS with 0 transitions`, () => {
      const all = run(species, states, () => 0);
      expect(all.absent, 'every frame shows each figure’s art').toBe('');
      for (const [k, rep] of all.reports) expect(rep.verdict, `${k}: ${JSON.stringify(rep)}`).toBe('PASS');
      for (const [k, cells] of all.swung) for (const i of cells) expect(all.letterCells.has(i), `${k}: cell ${i % MCOLS},${Math.floor(i / MCOLS)} is not a letter`).toBe(true);
      const after = run(species, states, () => 0, 3);
      for (const [k, rep] of after.reports) {
        expect(rep.verdict, `${k}: ${JSON.stringify(rep)}`).toBe('PASS');
        expect(rep.transitions, `${k}: ${JSON.stringify(rep)}`).toBe(0);
      }
      for (const [k, cells] of after.swung) expect(cells, k).toEqual([]);
    }, 60_000);
  }

  it("the control: a walkB planted with a footprint of its own (the letter alone) passes the walk as motion under the rule, and FAILs it with identity 'none' in every row", () => {
    const saved = CREATURE_ART.map((slots) => slots.map((a) => a.glyph.slice()));
    try {
      for (const slots of CREATURE_ART) {
        for (const a of slots) {
          const n = a.h * a.w;
          for (let i = 0; i < n; i++) if (a.glyph[Pose.walkB * n + i] !== LETTER_MARK) a.glyph[Pose.walkB * n + i] = 0;
        }
      }
      for (const species of [Species.hitscan, Species.projectile]) {
        const r = run(species, alerted, flip);
        for (const row of DRAWN) {
          const byRule = r.reports.get(`${row.name} actor`)!;
          expect(byRule.verdict, `${row.name}: ${JSON.stringify(byRule)}`).toBe('PASS');
          const none = r.reports.get(`${row.name} none`)!;
          expect(none.verdict, `${row.name}: ${JSON.stringify(none)}`).toBe('FAIL');
        }
      }
    } finally {
      CREATURE_ART.forEach((slots, s) => slots.forEach((a, i) => a.glyph.set(saved[s]![i]!)));
    }
  }, 120_000);

  // The hit cues in place (R9, R14), from real inputs: the tint, one shade at every light, and the pain pose. The
  // frame's HurtView (render/contracts.ts; scripted here as the Session's fillHurtView fills it) toggles each figure's
  // hit every 3 ticks, while the step of its light or of its distance through the fog crosses CREATURE_BRIGHT_LIGHT
  // every 4 ticks: so its colour runs through {species shade 2, species shade 3, the tint} in every order, and the
  // light steps while it is tinted too.
  // - the light: each figure, alerted, steps ±WIGGLE along its view ray across a cell edge, from an unlit cell
  //   (static light 0) into a lit one (255);
  // - the fog: each figure stands still where its fogged light crosses CREATURE_BRIGHT_LIGHT (its cell's light
  //   chosen for it), and the eye steps ±WIGGLE along x across that distance;
  // - the dying hold: the same, each figure a dying row (killed, held where it fell), while the eye steps back and
  //   forth through the fog.
  // On every frame each figure shows its slot's art, cell for cell: while hit (a dying row always) in its pain pose,
  // every cell in the tint; else in its walk frame at the shade its light and distance pick. Expected, in every row
  // with the rule on and off: PASS with 0 transitions, no cell swinging by FLASH_DELTA. The control, the tint drawn at
  // the light's own shade (hurt shade 2 in dim light, the first design), FAILs under ?cvd=p.
  const hitAt = (t: number): boolean => Math.floor(t / 3) % 2 === 1;
  const stepAt = (t: number): number => (Math.floor(t / 4) % 2 === 0 ? -WIGGLE : WIGGLE);
  interface Placed {
    readonly slot: number;
    readonly th: number;
    readonly d: number;
  }
  interface HitScene {
    /** Its static light per cell. */
    readonly grid: WorldGrid;
    readonly figures: readonly Placed[];
    /** The figures' offset along their view rays at tick t (the light's step). */
    readonly move: (t: number) => number;
    /** The eye's offset along x at tick t (the fog's step). */
    readonly eye: (t: number) => number;
  }
  const posOf = (f: Placed, dd: number): { x: number; y: number } => ({ x: EYE.x + (f.d + dd) * Math.cos(f.th), y: EYE.y + (f.d + dd) * Math.sin(f.th) });
  const cellOf = (q: { x: number; y: number }): number => Math.floor(q.y) * plan[0]!.length + Math.floor(q.x);
  const stable = (slot: number, ds: readonly number[]): boolean => ds.every((dd) => slotOf(rowsAt(dd)) === slot && feetRow(dd) === feetRow(ds[0]!)) && feetRow(ds[0]!) < MROWS;
  const scene = (): WorldGrid => {
    const lv = roomLevel({ plan, things: [`player ${EYE.x} ${EYE.y}`] });
    lv.grid.staticLight.fill(255);
    return lv.grid;
  };

  /** Each figure on a cell edge: its x or its y a whole number at d, so its step crosses from one cell into another. */
  const LIGHT_SCENE: HitScene = (() => {
    const grid = scene();
    const figures = PLACES.map(([slot, at, rows]) => {
      const d0 = (PROJ.Fs * BODY_H) / (4 * rows);
      // Its column, or one to three beside it, where an edge falls within its slot.
      for (const col of [at, at - 1, at + 1, at - 2, at + 2, at - 3, at + 3])
      for (let i = 0; i < 40; i++) {
        const th = (2 * Math.PI * (RY.col0 + col + 0.5)) / PROJ.M;
        for (const axis of [0, 1] as const) {
          const cs = axis === 0 ? Math.cos(th) : Math.sin(th);
          if (Math.abs(cs) < 0.1) continue;
          const e0 = axis === 0 ? EYE.x : EYE.y;
          const k = Math.round(e0 + d0 * cs) + ((i + 1) >> 1) * (i % 2 === 0 ? 1 : -1);
          const d = (k - e0) / cs;
          const f = { slot, th, d };
          if (d > 0 && stable(slot, [d, d - WIGGLE, d + WIGGLE]) && cellOf(posOf(f, -WIGGLE)) !== cellOf(posOf(f, WIGGLE))) return f;
        }
      }
      throw new Error(`no cell edge for slot ${slot}`);
    });
    for (const f of figures) grid.staticLight[cellOf(posOf(f, -WIGGLE))] = 0;
    return { grid, figures, move: stepAt, eye: () => 0 };
  })();

  /** The eye at its offset e: a figure's distance from it. */
  const distFrom = (f: Placed, e: number): number => {
    const q = posOf(f, 0);
    return Math.hypot(q.x - EYE.x - e, q.y - EYE.y);
  };
  /** Each figure where a fog step lies between its distances from the eye's two places, its cell lit so that its fogged light crosses CREATURE_BRIGHT_LIGHT there. */
  const FOG_SCENE: HitScene = (() => {
    const grid = scene();
    const figures = PLACES.map(([slot, col, rows]) => {
      const th = (2 * Math.PI * (RY.col0 + col + 0.5)) / PROJ.M;
      const d0 = (PROJ.Fs * BODY_H) / (4 * rows);
      for (let i = 0; i < 40; i++) {
        const k = Math.round(d0 * FOG_STEPS_PER_CELL) + ((i + 1) >> 1) * (i % 2 === 0 ? 1 : -1);
        const f = { slot, th, d: k / FOG_STEPS_PER_CELL };
        const [dNear, dFar] = [distFrom(f, WIGGLE), distFrom(f, -WIGGLE)];
        if (!stable(slot, [f.d, dNear, dFar])) continue;
        for (let light = 255; light > 0; light--) {
          if (foggedLight(light, dNear) >= CREATURE_BRIGHT_LIGHT && foggedLight(light, dFar) < CREATURE_BRIGHT_LIGHT) {
            grid.staticLight[cellOf(posOf(f, 0))] = light;
            return f;
          }
        }
      }
      throw new Error(`no fog step for slot ${slot}`);
    });
    return { grid, figures, move: () => 0, eye: stepAt };
  })();

  interface HitRun {
    readonly reports: Map<string, FlashReport>;
    /** Per palette row: the cells (logical indices) that swung by FLASH_DELTA or more. */
    readonly swung: Map<string, number[]>;
    /** The first frame a figure did not show its art in the pose and colours its hit and its light pick, or ''. */
    readonly absent: string;
    /** Frames on which the figures were hit (tinted). */
    readonly hitFrames: number;
    /** Per figure: the shades it took unhit (both 2 and 3, when its step crosses CREATURE_BRIGHT_LIGHT). */
    readonly shades: Set<number>[];
  }

  /**
   * Typesets one species' figures in `sc` for TICKS + 1 frames: live and alerted, hit every other 3 ticks, or dying
   * rows; `plant` rewrites each frame before it is judged (a control).
   */
  function hitRun(sc: HitScene, species: number, dying: boolean, plant?: (buf: CellBuffer, ent: number, bright: boolean) => void): HitRun {
    const caster = createCaster(PROJ);
    const ts = createTypesetter(caster);
    const buf = createCellBuffer({ cols: MCOLS, rows: MROWS, M: PROJ.M });
    const v = createActorView();
    const hv = createHurtView(sc.figures.length);
    const checks = new Map<string, FlashCheck>();
    for (const row of DRAWN) for (const id of IDENTITIES) checks.set(`${row.name} ${id}`, createFlashCheck({ palette: 'frame', area: AREA, identity: id }));
    const lo = new Map(DRAWN.map((r) => [r.name, new Float64Array(MCOLS * MROWS).fill(Infinity)]));
    const hi = new Map(DRAWN.map((r) => [r.name, new Float64Array(MCOLS * MROWS).fill(-Infinity)]));
    const shades = sc.figures.map(() => new Set<number>());
    const family = species === Species.hitscan ? Family.threatA : Family.threatB;
    let absent = '';
    let hitFrames = 0;
    for (let t = 0; t <= TICKS; t++) {
      const eye = { x: EYE.x + sc.eye(t), y: EYE.y, eyeZ: POSE_EYE.eyeZ };
      castFrame(caster, sc.grid, eye, RY, MAX_RANGE);
      const hit = dying || hitAt(t);
      if (hit) hitFrames++;
      v.count = 0;
      hv.age.fill(HURT_NONE);
      hv.count = 0;
      const looks = sc.figures.map((f, i) => {
        const q = posOf(f, sc.move(t));
        if (dying) {
          [hv.x[i], hv.y[i], hv.z[i], hv.radius[i], hv.height[i]] = [q.x, q.y, 0, CREATURE_RADIUS, BODY_H];
          [hv.species[i], hv.entity[i], hv.killAge[i]] = [species, i + 1, 0];
          hv.count = i + 1;
        } else {
          [v.x[i], v.y[i], v.z[i], v.radius[i], v.height[i]] = [q.x, q.y, 0, CREATURE_RADIUS, BODY_H];
          [v.species[i], v.alert[i], v.entity[i], v.warn[i]] = [species, AlertState.alerted, i + 1, 0];
          v.count = i + 1;
          if (hit) hv.age[i + 1] = t % 3;
        }
        const light = sc.grid.staticLight[cellOf(q)] ?? 0;
        return { pose: hit ? Pose.pain : parity(q.x, q.y) === 0 ? Pose.walkA : Pose.walkB, shade: visShade(creatureVisibility(true, Math.hypot(q.x - eye.x, q.y - eye.y), light)) };
      });
      typesetFrame(ts, caster, sc.grid, eye, RY, [], 0, t, 0, buf, 0, 0, v, undefined, undefined, undefined, null, null, hv);
      sc.figures.forEach((f, i) => {
        const { pose, shade } = looks[i]!;
        if (!hit) shades[i]!.add(shade);
        if (absent !== '') return;
        const bad = artMismatch(buf, i + 1, CREATURE_ART[species]![f.slot]!, pose);
        if (bad !== '') absent = `tick ${t}, the ${SLOT_ROWS[f.slot]}-row figure: ${bad}`;
        const want = hit ? HURT_TINT : family * SHADES + shade;
        for (let k = 0; k < buf.entity.length && absent === ''; k++) {
          const role = buf.gpu[k * TEXEL_BYTES + ROLE];
          if (buf.entity[k] === i + 1 && (role === Role.creatureLetter || role === Role.creatureBody) && buf.gpu[k * TEXEL_BYTES + FG] !== want) absent = `tick ${t}, the ${SLOT_ROWS[f.slot]}-row figure: fg ${buf.gpu[k * TEXEL_BYTES + FG]}, not ${want}`;
        }
      });
      if (plant !== undefined && hit) sc.figures.forEach((_, i) => plant(buf, i + 1, looks[i]!.shade === 3));
      for (const row of DRAWN) {
        setFrameMeta(buf, MCOLS, MROWS, PROJ.M, RY.col0, RY.frac, t, 0, optionBits(withOptions(DEFAULT_RENDER_OPTIONS, row.options)));
        for (const id of IDENTITIES) observeFlashFrame(checks.get(`${row.name} ${id}`)!, buf);
        const L = checks.get(`${row.name} none`)!.L;
        const l = lo.get(row.name)!;
        const h = hi.get(row.name)!;
        for (let k = 0; k < MCOLS * MROWS; k++) {
          if (L[k]! < l[k]!) l[k] = L[k]!;
          if (L[k]! > h[k]!) h[k] = L[k]!;
        }
      }
    }
    const reports = new Map([...checks].map(([k, c]) => [k, flashReport(c)]));
    const swung = new Map(DRAWN.map((r) => [r.name, Array.from({ length: MCOLS * MROWS }, (_, k) => k).filter((k) => hi.get(r.name)![k]! - lo.get(r.name)![k]! >= FLASH_DELTA)]));
    return { reports, swung, absent, hitFrames, shades };
  }

  it('the hit fixture: each scene has a figure at every slot; the light scene’s steps cross a cell edge from an unlit cell into a lit one, and the fog scene’s distances a fog step, each figure’s shade 2 on one side and 3 on the other', () => {
    for (const sc of [LIGHT_SCENE, FOG_SCENE]) expect(sc.figures.map((f) => f.slot).sort()).toEqual([0, 1, 2, 3, 4, 5]);
    expect(new Set(FOG_SCENE.figures.map((f) => cellOf(posOf(f, 0)))).size, 'the fog scene: no two figures share a cell (each has its own light)').toBe(6);
    for (const f of LIGHT_SCENE.figures) {
      const [a, b] = [posOf(f, -WIGGLE), posOf(f, WIGGLE)];
      const [la, lb] = [LIGHT_SCENE.grid.staticLight[cellOf(a)]!, LIGHT_SCENE.grid.staticLight[cellOf(b)]!];
      expect([la, lb], `slot ${f.slot}: an unlit cell, then a lit one`).toEqual([0, 255]);
      expect([visShade(creatureVisibility(true, f.d - WIGGLE, la)), visShade(creatureVisibility(true, f.d + WIGGLE, lb))], `slot ${f.slot}`).toEqual([2, 3]);
    }
    for (const f of FOG_SCENE.figures) {
      const light = FOG_SCENE.grid.staticLight[cellOf(posOf(f, 0))]!;
      expect([visShade(creatureVisibility(true, distFrom(f, WIGGLE), light)), visShade(creatureVisibility(true, distFrom(f, -WIGGLE), light))], `slot ${f.slot}`).toEqual([3, 2]);
    }
    expect([0, 1, 2, 3, 4, 5, 6, 7].map(hitAt)).toEqual([false, false, false, true, true, true, false, false]);
    expect([0, 3, 4, 7, 8].map(stepAt)).toEqual([-WIGGLE, -WIGGLE, WIGGLE, WIGGLE, -WIGGLE]);
  });

  for (const species of [Species.hitscan, Species.projectile]) {
    const name = species === Species.hitscan ? 'gunner' : 'spitter';
    for (const [what, sc, dying] of [
      ['the light: each figure stepping between an unlit and a lit cell', () => LIGHT_SCENE, false],
      ['the fog: the eye stepping back and forth across each figure’s fog step', () => FOG_SCENE, false],
      ['the dying hold: each figure a dying row while the eye steps back and forth through the fog', () => FOG_SCENE, true],
    ] as const) {
      it(`${name}, ${what}: every frame shows the art in its pose and colours (the tint on every hit frame), and in every row with the rule on and off PASS with 0 transitions`, () => {
        const r = hitRun(sc(), species, dying);
        expect(r.absent, 'every frame shows each figure as its hit and its light pick').toBe('');
        expect(r.hitFrames, 'hit frames').toBeGreaterThan(dying ? TICKS : TICKS / 3);
        if (!dying) for (const [i, set] of r.shades.entries()) expect([...set].sort(), `figure ${i}: both shades, unhit`).toEqual([2, 3]);
        for (const [k, rep] of r.reports) {
          expect(rep.frames, k).toBe(TICKS + 1);
          expect(rep.verdict, `${k}: ${JSON.stringify(rep)}`).toBe('PASS');
          expect(rep.transitions, `${k}: ${JSON.stringify(rep)}`).toBe(0);
        }
        for (const [k, cells] of r.swung) expect(cells, k).toEqual([]);
      }, 60_000);
    }
  }

  it('the control: the tint drawn at the light’s own shade (hurt shade 3 lit, hurt shade 2 dim: the first design) FAILs the light scene under ?cvd=p, with the rule on and off', () => {
    const atLight = (buf: CellBuffer, ent: number, bright: boolean): void => {
      for (let k = 0; k < buf.entity.length; k++) {
        const role = buf.gpu[k * TEXEL_BYTES + ROLE];
        if (buf.entity[k] === ent && (role === Role.creatureLetter || role === Role.creatureBody)) buf.gpu[k * TEXEL_BYTES + FG] = HURT_FG0 + (bright ? 3 : 2);
      }
    };
    const r = hitRun(LIGHT_SCENE, Species.hitscan, false, atLight);
    for (const id of IDENTITIES) {
      const rep = r.reports.get(`?cvd=p ${id}`)!;
      expect(rep.verdict, `${id}: ${JSON.stringify(rep)}`).toBe('FAIL');
      expect(rep.maxPerSecond).toBeGreaterThan(FLASH_FAIL_TRANSITIONS);
    }
    expect(r.swung.get('?cvd=p')!.length, 'cells that swung by FLASH_DELTA').toBeGreaterThan(0);
  }, 60_000);

  // Sustained punching (R9, R14; origin R24, at the user's request: a fist): a gunner stands at punch range, PUNCH
  // cells straight ahead (a chasing creature stops 0.65 off the player, and the fist reaches FIST_REACH), so it is
  // drawn at the 16-row slot, and is struck every FIST_PERIOD_TICKS: its HurtView age, scripted as the Session's
  // fillHurtView fills it for a blow on each strike's tick, runs 0 to HURT_TICKS − 1, then none, so the tint and the
  // pain pose run HURT_TICKS on and the rest of the period off (its walk frame, in its own colour). The overlay draws
  // the fist's strike every period meanwhile (its blow, its recoil, its rest: typeset/weapon.ts WEAPON_KICK). On every
  // frame the gunner shows its slot's art in that pose and colour; and in every row, with the rule on and with every
  // cell's identity 0 ('none'), PASS with 0 transitions, no cell swinging by FLASH_DELTA. The control, the in-place
  // fixtures' own above (the tint in hurt shade 0, #813939): the tint drawn so swings the letter's cells by FLASH_DELTA
  // on each blow and its end, 2 transitions a strike: 6 a second in every row, a WARN, which is all a 20-tick rhythm
  // can make (FAIL takes more than FLASH_FAIL_TRANSITIONS), where the tint as drawn makes none.
  const PUNCH = 0.6;
  interface PunchRun {
    readonly reports: Map<string, FlashReport>;
    readonly swung: Map<string, number[]>;
    readonly absent: string;
    readonly hitFrames: number;
  }
  function punchRun(plant?: (buf: CellBuffer) => void): PunchRun {
    const caster = createCaster(PROJ);
    const ts = createTypesetter(caster);
    const grid = scene();
    const buf = createCellBuffer({ cols: MCOLS, rows: MROWS, M: PROJ.M });
    const ov = createOverlayBuffer(MCOLS, MROWS);
    const v = createActorView();
    const hv = createHurtView(1);
    const view: OverlayFrame = { weapon: 3, sinceShot: -1, wait: 0, aim: 1, shots: createShotView(0) };
    const checks = new Map<string, FlashCheck>();
    for (const row of DRAWN) for (const id of IDENTITIES) checks.set(`${row.name} ${id}`, createFlashCheck({ palette: 'frame', area: AREA, identity: id }));
    const lo = new Map(DRAWN.map((r) => [r.name, new Float64Array(MCOLS * MROWS).fill(Infinity)]));
    const hi = new Map(DRAWN.map((r) => [r.name, new Float64Array(MCOLS * MROWS).fill(-Infinity)]));
    const art = CREATURE_ART[Species.hitscan]![SLOT_ROWS.indexOf(16)]!;
    const x = EYE.x + PUNCH;
    let absent = '';
    let hitFrames = 0;
    for (let t = 0; t <= TICKS; t++) {
      castFrame(caster, grid, POSE_EYE, RY, MAX_RANGE);
      const age = t % FIST_PERIOD_TICKS;
      const hit = age < HURT_TICKS;
      if (hit) hitFrames++;
      [v.x[0], v.y[0], v.z[0], v.radius[0], v.height[0]] = [x, EYE.y, 0, CREATURE_RADIUS, BODY_H];
      [v.species[0], v.alert[0], v.entity[0], v.warn[0]] = [Species.hitscan, AlertState.alerted, 1, 0];
      v.count = 1;
      hv.age.fill(HURT_NONE);
      if (hit) hv.age[1] = age;
      view.sinceShot = age;
      typesetFrame(ts, caster, grid, POSE_EYE, RY, [], 0, t, 0, buf, 0, 0, v, undefined, undefined, undefined, ov, view, hv);
      if (absent === '') {
        const bad = artMismatch(buf, 1, art, hit ? Pose.pain : parity(x, EYE.y) === 0 ? Pose.walkA : Pose.walkB);
        if (bad !== '') absent = `tick ${t}: ${bad}`;
        const want = hit ? HURT_TINT : Family.threatA * SHADES + 3;
        for (let k = 0; k < buf.entity.length && absent === ''; k++) {
          const role = buf.gpu[k * TEXEL_BYTES + ROLE];
          if (buf.entity[k] === 1 && (role === Role.creatureLetter || role === Role.creatureBody) && buf.gpu[k * TEXEL_BYTES + FG] !== want) absent = `tick ${t}: fg ${buf.gpu[k * TEXEL_BYTES + FG]}, not ${want}`;
        }
      }
      if (plant !== undefined && hit) plant(buf);
      for (const row of DRAWN) {
        setFrameMeta(buf, MCOLS, MROWS, PROJ.M, RY.col0, RY.frac, t, 0, optionBits(withOptions(DEFAULT_RENDER_OPTIONS, row.options)));
        for (const id of IDENTITIES) observeFlashFrame(checks.get(`${row.name} ${id}`)!, buf, ov);
        const L = checks.get(`${row.name} none`)!.L;
        const l = lo.get(row.name)!;
        const h = hi.get(row.name)!;
        for (let k = 0; k < MCOLS * MROWS; k++) {
          if (L[k]! < l[k]!) l[k] = L[k]!;
          if (L[k]! > h[k]!) h[k] = L[k]!;
        }
      }
    }
    const reports = new Map([...checks].map(([k, c]) => [k, flashReport(c)]));
    const swung = new Map(DRAWN.map((r) => [r.name, Array.from({ length: MCOLS * MROWS }, (_, k) => k).filter((k) => hi.get(r.name)![k]! - lo.get(r.name)![k]! >= FLASH_DELTA)]));
    return { reports, swung, absent, hitFrames };
  }

  it(`sustained punching: a gunner ${PUNCH} cells ahead, at the 16-row slot, struck every FIST_PERIOD_TICKS while the fist strikes: its art in the tint and its pain pose for HURT_TICKS of each strike, its walk frame in its own colour for the rest; in every row, with the rule on and every cell's identity 0, PASS with 0 transitions, no cell swinging by FLASH_DELTA`, () => {
    expect(PUNCH).toBeLessThanOrEqual(FIST_REACH);
    expect(rowsAt(PUNCH)).toBeGreaterThan(SLOT_ROWS.at(-1)!);
    const r = punchRun();
    expect(r.absent, 'every frame shows the gunner as its blow picks').toBe('');
    expect(r.hitFrames, 'frames in a blow’s tint').toBe(Array.from({ length: TICKS + 1 }, (_, t) => t % FIST_PERIOD_TICKS).filter((age) => age < HURT_TICKS).length);
    expect(r.hitFrames).toBeGreaterThan(TICKS / 2);
    for (const [k, rep] of r.reports) {
      expect(rep.frames, k).toBe(TICKS + 1);
      expect(rep.verdict, `${k}: ${JSON.stringify(rep)}`).toBe('PASS');
      expect(rep.transitions, `${k}: ${JSON.stringify(rep)}`).toBe(0);
    }
    for (const [k, cells] of r.swung) expect(cells, k).toEqual([]);
  }, 60_000);

  it('sustained punching, the control: the tint in hurt shade 0 (#813939) makes 2 transitions a strike in every row, 6 a second (WARN), where the tint as drawn makes none', () => {
    const dark = (buf: CellBuffer): void => {
      for (let k = 0; k < buf.entity.length; k++) {
        const role = buf.gpu[k * TEXEL_BYTES + ROLE];
        if (buf.entity[k] === 1 && (role === Role.creatureLetter || role === Role.creatureBody)) buf.gpu[k * TEXEL_BYTES + FG] = BORDER_FG;
      }
    };
    const r = punchRun(dark);
    for (const [k, rep] of r.reports) {
      expect(rep.verdict, `${k}: ${JSON.stringify(rep)}`).toBe('WARN');
      expect(rep.maxPerSecond, k).toBe((2 * TICK_HZ) / FIST_PERIOD_TICKS);
      expect(rep.transitions, k).toBeGreaterThan(0);
    }
    for (const [k, cells] of r.swung) expect(cells.length, k).toBeGreaterThan(0);
  }, 60_000);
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

// The map in the view's lower-right corner (render/map-plate.ts; at the user's request, before Stage 2; R14): the
// sink draws its plate of font px over the square of cells at the grid's lower right (Session.map), over the scene
// and the overlay, but where the scene cell shows through it (render/map-pierce.ts: a hitscan warning, a projectile
// head). The checker composites it as drawn: a covered cell reads the plate's cell mean, the mean of its
// FONT_CELL_W × FONT_CELL_H font px in the frame's palette row, with no surface gain (it is no surface), and keeps
// the identity of the scene cell under it; a cell that shows through takes its normal path.
// - A warning toggling under the map counts as many large transitions as outside it (with no identity under the
//   plate it would count none: every toggle would read as motion), and a head under the map reads as with no map.
// - The sweep: what the checker stores for a covered cell, against mapPierces, over every scene role 0-31 and flag
//   set with an overlay texel over each, in the colour and the mono row.
// - A crowd of 30 creatures circling the turning player within 2 cells, the scene blank, at N_thr 1: the plate as
//   drawn makes no transition in any palette row (its cap: no plate cell's changing pixels can move its mean by
//   FLASH_DELTA), and its twin with every changing pixel white FAILs in every row.
// - runFlashCheck, the gate's run, judges the map as drawn.
describe('the map in the checker’s cell model', () => {
  /** A 1 × 1 cell window at N_thr 1: every cell is its own flash area, so each of a cell's transitions counts once. */
  const CELL_AREA = flashArea({ cellW: FLASH_WINDOW_CSS_W, cellH: FLASH_WINDOW_CSS_H }, 1);
  const COLOR_ROW = lumaForOptionBits(0);
  const MONO_BITS = optionBits(withOptions(DEFAULT_RENDER_OPTIONS, { mono: true }));
  /** The bits of each palette row a frame can be drawn with: colour, mono, the threat presets and the ?cvd= views. */
  const ROW_BITS: readonly number[] = [
    ...new Set([
      0,
      MONO_BITS,
      ...THREAT_PRESETS.map((t) => optionBits(withOptions(DEFAULT_RENDER_OPTIONS, { threatPreset: t }))),
      ...CVD_KINDS.map((k) => optionBits(withOptions(DEFAULT_RENDER_OPTIONS, { cvd: k }))),
    ]),
  ];
  const glyphOf = (ch: string): number => ch.charCodeAt(0) - 0x20;
  const LETTER = glyphOf(SPECIES_LETTERS.hitscan);
  /** An approaching shell's head (typeset/actor-pass.ts). */
  const HEAD = glyphOf('@');
  const HEAD_FG = Family.projectile * SHADES + SHADES - 1;
  const TRAIL = glyphOf('.');
  const TRAIL_FG = Family.projectile * SHADES + 1;

  /** A map whose plate, of side `size`, covers the square of cells from (c0, r0); its pixel (u, t) is fill(u, t): 0 black, else a palette entry + 1. */
  function plateMap(size: number, c0: number, r0: number, fill: (u: number, t: number) => number): FlashMap {
    const px = new Uint8Array(size * size);
    for (let t = 0; t < size; t++) for (let u = 0; u < size; u++) px[t * size + u] = fill(u, t);
    return { plate: { size, px }, rect: { c0, r0 } };
  }

  /** The mean luminance, in palette row `luma`, of the FONT_CELL_W × FONT_CELL_H plate px under grid cell (col, row). */
  function plateMean(m: FlashMap, col: number, row: number, luma: Float64Array): number {
    const { size, px } = m.plate;
    let sum = 0;
    for (let t = (row - m.rect.r0) * FONT_CELL_H; t < (row - m.rect.r0 + 1) * FONT_CELL_H; t++) {
      for (let u = (col - m.rect.c0) * FONT_CELL_W; u < (col - m.rect.c0 + 1) * FONT_CELL_W; u++) {
        const v = px[t * size + u]!;
        if (v !== 0) sum += luma[v - 1]!;
      }
    }
    return sum / (FONT_CELL_W * FONT_CELL_H);
  }

  // A 40 × 20 grid; its map a 72-px plate, 12 × 6 cells at the lower right, every pixel wall grey (stone shade 2).
  const GW = 40;
  const GH = 20;
  const SQUARE = plateMap(72, 28, 14, () => MAP_WALL);

  /**
   * Two seconds of a gunner's letter (an actor, entity 7) at cell (col, row), a hitscan warning (reverse video, in
   * threat shade 0) every other 6 ticks, observed with `map`; `sample` reads the cell's stored luminance each tick.
   */
  function warning(col: number, row: number, map: FlashMap | undefined, sample?: (t: number, L: number) => void): FlashReport {
    const check = createFlashCheck({ area: CELL_AREA });
    const buf = createCellBuffer({ cols: GW, rows: GH });
    for (let t = 0; t <= 2 * TICK_HZ; t++) {
      const warn = Math.floor(t / 6) % 2 === 1;
      writeCell(buf, col, row, LETTER, warn ? THREAT_FG0 : THREAT_FG0 + 2, Role.creatureLetter, Flag.actor | (warn ? Flag.reverse : 0));
      buf.entity[cellIndex(buf.meta.stride, col, row)] = 7;
      buf.meta = createFrameMeta({ cols: GW, rows: GH, tick: t });
      observeFlashFrame(check, buf, undefined, map);
      sample?.(t, check.L[row * GW + col]!);
    }
    return flashReport(check);
  }

  it('a 1 × 1 cell window at N_thr 1', () => {
    expect(CELL_AREA.nThr).toBe(1);
    expect(windowCellsFor(CELL_AREA, GW, GH)).toEqual([1, 1]);
  });

  it('a hitscan warning toggling every 6 ticks for 2 s at N_thr 1 counts as many large transitions under the map, composited, as outside it: the covered cell reads the plate between the warnings and the warning on them', () => {
    const outside = warning(2, 2, SQUARE);
    const under: number[] = [];
    const inside = warning(35, 17, SQUARE, (_, L) => under.push(L));
    expect(outside.transitions, JSON.stringify(outside)).toBe(20);
    expect(inside.transitions, JSON.stringify(inside)).toBe(outside.transitions);
    expect(warning(35, 17, undefined).transitions).toBe(outside.transitions);
    expect(inside.verdict).toBe(outside.verdict);
    // Composited: the plate's mean while the letter is plain (the map hides it), the warning's own while it is one.
    const plate = plateMean(SQUARE, 35, 17, COLOR_ROW);
    const warn = cellLuminance(LETTER, THREAT_FG0, Flag.actor | Flag.reverse);
    expect(plate).toBeCloseTo(COLOR_ROW[MAP_WALL - 1]!, 12);
    expect(Math.abs(plate - cellLuminance(LETTER, THREAT_FG0 + 2, Flag.actor))).toBeGreaterThan(0.01);
    const bad = under.flatMap((L, t) => (Math.abs(L - (Math.floor(t / 6) % 2 === 1 ? warn : plate)) > 1e-12 ? [`tick ${t}: ${L}`] : []));
    expect(bad).toEqual([]);
  });

  it('a projectile head under the map shows through it: its cell keeps the luminance and identity it has with no map, which a plate there would hide; the trail beside it reads the plate, keeping the trail’s identity', () => {
    const frame = (map?: FlashMap): FlashCheck => {
      const check = createFlashCheck({ area: CELL_AREA });
      const buf = createCellBuffer({ cols: GW, rows: GH });
      writeCell(buf, 35, 17, HEAD, HEAD_FG, Role.projectileHead, Flag.actor);
      writeCell(buf, 34, 17, TRAIL, TRAIL_FG, Role.projectileTrail, Flag.actor);
      buf.entity[cellIndex(buf.meta.stride, 35, 17)] = 9;
      buf.entity[cellIndex(buf.meta.stride, 34, 17)] = 9;
      buf.meta = createFrameMeta({ cols: GW, rows: GH, tick: 0 });
      observeFlashFrame(check, buf, undefined, map);
      return check;
    };
    const bare = frame();
    const mapped = frame(SQUARE);
    const head = 17 * GW + 35;
    const trail = head - 1;
    expect(bare.who[head]).toBe(9 * 32 + Role.projectileHead + 1);
    expect([mapped.L[head], mapped.who[head]]).toEqual([bare.L[head], bare.who[head]]);
    const plate = plateMean(SQUARE, 35, 17, COLOR_ROW);
    expect(Math.abs(bare.L[head]! - plate), 'a plate cell there differs from the head by the flash step').toBeGreaterThan(FLASH_DELTA);
    expect(mapped.L[trail]).toBeCloseTo(plateMean(SQUARE, 34, 17, COLOR_ROW), 12);
    expect(mapped.L[trail]).not.toBe(bare.L[trail]);
    expect([mapped.who[trail], mapped.surf[trail]]).toEqual([9 * 32 + Role.projectileTrail + 1, 0]);
  });

  it('mapPierces decides, over every scene role 0-31 and flag set with an overlay texel over each: a cell that shows through keeps its normal path (its luminance, identity and surface flag with no map); every other covered cell reads its plate cell in the frame’s palette row, no surface, with the identity of the scene cell under it', () => {
    // A 144-px plate over a 24 × 12 grid, every palette entry somewhere, so each cell's mean differs; two frames hold
    // the 512 combinations (role r = i >> 4, flags i & 15).
    const S = MAP_MAX;
    const MC = S / FONT_CELL_W;
    const MR = S / FONT_CELL_H;
    const map = plateMap(S, 0, 0, (u, t) => 1 + ((u * 7 + t * 13 + ((u * t) >> 3)) % 64));
    const SCENE_GLYPH = HASH;
    const SCENE_FG = Family.metal * SHADES + 3;
    const OVER_GLYPH = glyphOf("'");
    const OVER_FG = Family.marker * SHADES + 1;
    const COMBOS = 32 * 16;
    let pierced = 0;
    let checked = 0;
    const bad: string[] = [];
    for (const bits of [0, MONO_BITS]) {
      const luma = lumaForOptionBits(bits);
      for (let first = 0; first < COMBOS; first += MC * MR) {
        const buf = createCellBuffer({ cols: MC, rows: MR });
        const ov = createOverlayBuffer(MC, MR);
        for (let k = 0; k < MC * MR; k++) {
          const i = first + k;
          const c = k % MC;
          const r = Math.floor(k / MC);
          writeOverlayCell(ov, c, r, OVER_GLYPH, OVER_FG, Role.shotTrace, Flag.overlay);
          if (i >= COMBOS) continue;
          writeCell(buf, c, r, SCENE_GLYPH, SCENE_FG, i >> 4, i & 15);
          buf.entity[cellIndex(buf.meta.stride, c, r)] = 1 + (i % 61);
        }
        buf.meta = createFrameMeta({ cols: MC, rows: MR, tick: 0, options: bits });
        const bare = createFlashCheck({ palette: 'frame' });
        const mapped = createFlashCheck({ palette: 'frame' });
        observeFlashFrame(bare, buf, ov);
        observeFlashFrame(mapped, buf, ov, map);
        for (let k = 0; k < MC * MR && first + k < COMBOS; k++) {
          const i = first + k;
          const role = i >> 4;
          const flags = i & 15;
          const c = k % MC;
          const r = Math.floor(k / MC);
          const got = [mapped.L[k], mapped.who[k], mapped.surf[k]];
          checked++;
          if (mapPierces(role, flags)) {
            pierced++;
            if (JSON.stringify(got) !== JSON.stringify([bare.L[k], bare.who[k], bare.surf[k]])) bad.push(`bits ${bits} role ${role} flags ${flags}: ${got} shows through as ${[bare.L[k], bare.who[k], bare.surf[k]]}`);
            continue;
          }
          const L = plateMean(map, c, r, luma);
          const who = (flags & Flag.actor) !== 0 || role === Role.outline ? (1 + (i % 61)) * 32 + role + 1 : 0;
          if (Math.abs((mapped.L[k] ?? -1) - L) > 1e-12 || mapped.who[k] !== who || mapped.surf[k] !== 0) bad.push(`bits ${bits} role ${role} flags ${flags}: ${got}, not the plate's ${L}, ${who}, 0`);
          if (Math.abs(L - (bare.L[k] ?? -1)) < 1e-9) bad.push(`bits ${bits} role ${role} flags ${flags}: the plate's mean equals the cell's own, so the case tells nothing`);
        }
      }
    }
    expect(bad.slice(0, 10)).toEqual([]);
    expect(checked).toBe(2 * COMBOS);
    // A warning in its 8 flag sets with the reverse bit, a head in all 16: the table's two rows, in both palette rows.
    expect(MAP_PIERCE).toHaveLength(2);
    expect(pierced).toBe(2 * (8 + 16));
  });

  it('a crowd of 30 creatures circling the turning player within 2 cells, 2 s at N_thr 1 on pixel4a-portrait’s 108-px map, the scene blank: the plate as drawn makes no transition in any palette row; its twin with every changing pixel white FAILs in every row', () => {
    const lv = parseLevel(level('stress-arena'));
    if (!lv.ok) throw new Error(lv.reason);
    const kinds = roomKinds(lv.level.grid);
    const grid = createWorld(lv.level).grid;
    const { cols, rows } = PORTRAIT;
    const ws = weaponSize(cols, rows);
    const rect = mapRect(cols, rows, WEAPON_SIZES[ws]?.w ?? 0, createMapRect());
    expect(rect).toEqual({ c0: cols - 18, r0: rows - 9, h: 9 });
    const plate = createMapPlate(kinds.length);
    plate.size = FONT_CELL_H * rect.h;
    const white = new Uint8Array(plate.size * plate.size);
    const drawn: FlashMap = { plate, rect };
    const twin: FlashMap = { plate: { size: plate.size, px: white }, rect };
    const crowd = createActorView(30);
    crowd.count = 30;
    const pickups = createPickupView(1);
    const buf = createCellBuffer({ cols, rows });
    const real = ROW_BITS.map(() => createFlashCheck({ palette: 'frame', area: CELL_AREA }));
    const bright = ROW_BITS.map(() => createFlashCheck({ palette: 'frame', area: CELL_AREA }));
    /** Each frame's dot pixels: the creatures' colours on the plate. */
    const dots: number[] = [];
    for (let t = 0; t <= 2 * TICK_HZ; t++) {
      // A sunflower of 30, gunners and spitters by turns, a turn a second about the player, breathing in and out.
      for (let i = 0; i < 30; i++) {
        const d = 2 * Math.sqrt((i + 0.5) / 30) * (0.7 + 0.3 * Math.sin(t / 7 + i));
        const a = i * 2.39996 + (t * 2 * Math.PI) / TICK_HZ;
        crowd.x[i] = 16 + d * Math.cos(a);
        crowd.y[i] = 16 + d * Math.sin(a);
        crowd.species[i] = i % 2;
        crowd.entity[i] = 1 + i;
      }
      // The player turning at Shift's 120°/s: 2° a tick.
      drawMap(plate, kinds, grid, { x: 16, y: 16, eyeZ: 0.5 }, { yaw: yawOfDeg(2 * t) }, crowd, pickups);
      let n = 0;
      for (let j = 0; j < white.length; j++) {
        const v = plate.px[j]!;
        white[j] = v === 0 || v === MAP_RIM || v === MAP_PLAYER ? v : MAP_PLAYER;
        if (MAP_CREATURE.includes(v)) n++;
      }
      dots.push(n);
      ROW_BITS.forEach((bits, k) => {
        buf.meta = createFrameMeta({ cols, rows, tick: t, options: bits });
        observeFlashFrame(real[k]!, buf, undefined, drawn);
        observeFlashFrame(bright[k]!, buf, undefined, twin);
      });
    }
    // Packed this close, later dots' halos and the arrowhead clip earlier dots (and the cap may trim the densest cells).
    expect(Math.min(...dots), 'the crowd is drawn on every frame, two whole dots at least').toBeGreaterThanOrEqual(8);
    expect(ROW_BITS.length).toBe(8);
    for (const [k, bits] of ROW_BITS.entries()) {
      const r = flashReport(real[k]!);
      const b = flashReport(bright[k]!);
      expect([r.verdict, r.transitions], `bits ${bits}: ${JSON.stringify(r)}`).toEqual(['PASS', 0]);
      expect(b.verdict, `bits ${bits}: ${JSON.stringify(b)}`).toBe('FAIL');
    }
  });

  it('runFlashCheck, the gate’s run, judges the map as drawn: on the stress replay at pixel4a-landscape, where the map covers lit surface cells, its reports equal a run observing every frame with Session.map, which differs from one without it', () => {
    const REPLAY = replay('stress-arena');
    const LEVEL = level('stress-arena');
    const r = runFlashCheck(REPLAY, LEVEL, { layout: 'pixel4a-landscape' });
    const s = sessionForReplay(REPLAY, LEVEL, { layout: 'pixel4a-landscape' });
    s.setOptions({ mono: false, reducedFlash: false });
    const area = flashArea(s.layout, presetDpr(s.layoutName));
    const real = createFlashCheck({ palette: 'frame', area });
    const head = createFlashCheck({ palette: 'frame', surfaceGain: headroomGain('color'), area });
    const blindReal = createFlashCheck({ palette: 'frame', area });
    const blindHead = createFlashCheck({ palette: 'frame', surfaceGain: headroomGain('color'), area });
    const observe = (): void => {
      const v = s.frame('cells');
      observeFlashFrame(real, v, s.overlay, s.map);
      observeFlashFrame(head, v, s.overlay, s.map);
      observeFlashFrame(blindReal, v, s.overlay);
      observeFlashFrame(blindHead, v, s.overlay);
    };
    expect(s.map.rect.h, 'the map is drawn').toBeGreaterThan(0);
    observe();
    for (const x of expandReplay(REPLAY)) {
      s.step(x, { render: 'every' });
      observe();
    }
    expect(r.real).toEqual(flashReport(real));
    expect(r.headroom).toEqual(flashReport(head));
    expect(flashReport(blindHead), 'the map moves this run: it covers surface cells the headroom gain lights').not.toEqual(flashReport(head));
    expect(flashReport(blindReal).transitions).toBe(0);
  }, 180_000);
});
