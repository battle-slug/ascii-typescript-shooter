// The flash checker (task 1.8; plan: "Flash safety"; origin R14; WCAG 2.2 SC
// 2.3.1 general flash). Fed the presented cell frames one tick at a time, in
// lockstep (runFlashCheck drives a Session through a replay), it says whether
// any second holds more than three flashes over a large area.
//
// 1. Luminance. Each cell of the logical window, the overlay composited over
//    the scene (cells/buffer.ts overlayWins), has L = c·L_fg + (1 − c)·L_bg in
//    linear light: c is its glyph's ink coverage, L_fg its palette entry's
//    relative luminance (the colour or the mono row), L_bg black, or
//    SIGNAL_WHITE for a reverse-video cell.
//    - The map in the view's lower-right corner (render/map-plate.ts, at the
//      user's request, before Stage 2; observeFlashFrame's `map`, which
//      runFlashCheck takes from Session.map) is composited as the GPU sink
//      draws it, over the scene and the overlay of its square of cells. A
//      covered cell's L is its plate cell's: the mean of the FONT_CELL_W ×
//      FONT_CELL_H font px over it in the frame's palette row (a black pixel
//      0), with no surface gain (it is no surface). Where the scene cell shows
//      through the map (render/map-pierce.ts mapPierces: a hitscan warning, a
//      projectile head) the cell takes the path above. The plate is flash-safe
//      by construction: after its raster a cap keeps the summed weight of each
//      plate cell's changing pixels (each its luminance in the brightest
//      palette row a frame can use) under its budget, so no plate cell's mean
//      can move by FLASH_DELTA in any palette row, on any level or crowd; and
//      its square is fixed per layout, so no cell switches between the plate
//      and a lit surface.
// 2. Transitions (extreme to extreme, with hysteresis). Each cell follows
//    runs of one direction from the previous run's extreme; a run reverses
//    only once it has come FLASH_DELTA back from its own extreme, so a small
//    counter-step never splits an edge. A run emits one transition when it
//    spans FLASH_DELTA with its darker end below FLASH_DARK_MAX, and no more
//    until it reverses.
//    - Motion is not a flash: a change where the cell shows another actor (or
//      an actor's outline) than on the last frame, or an actor came or went,
//      restarts the cell's run there. An actor flashing in place, a surface,
//      the overlay and reverse video always count. (Revised in review: this
//      replaces task 1.8's per-cell rate gate, which let a cell count only
//      once it had itself made 7 transitions in the last second, so flashes
//      from different parts of a window never added up and a burst's first
//      six transitions were never counted.) A test may switch this identity
//      rule off (FlashCheckOptions.identity 'none'), so that every change
//      counts as in place; the gate never does.
//    - Under the map a cell keeps the identity of the scene cell under it (its
//      entity and role when it is an actor or an outline, else 0), so a
//      creature letter that turns into a warning there changes in place and
//      counts as it does anywhere, and a creature crossing under the map
//      restarts the cell's run as anywhere. The plate cannot move a cell by
//      FLASH_DELTA, so the identity never excuses a change of the plate.
// 3. Area. Per sign, the cells whose last transition is that sign and in the
//    last FLASH_CONCURRENT_TICKS + 1 ticks (so any two within
//    ±FLASH_CONCURRENT_TICKS of each other) go into a summed-area table, and
//    every 10° window is tested: one holding N_thr or more registers a large
//    transition in that window. A window that stays registered counts
//    again every FLASH_CONCURRENT_TICKS + 1 ticks (a continuous flicker keeps
//    counting). Each window keeps its own count ("any 10 degree visual
//    field"), of every large transition in it, whichever cells made it.
//    - Per layout (revised in Stage 1 execution; layout/flash-area.ts): the
//      window is 341 × 256 CSS px in the layout's own CSS cells (its device
//      cell over its preset's DPR), clipped to the grid, and N_thr(L) =
//      ceil(FLASH_AREA_CSS_PX2 / its CSS cell area): WCAG's 25% of a 10° field.
//      runFlashCheck sets each layout's area (setFlashArea), again after a
//      setLayout; a layout that is not a preset is taken at DPR 1.
//    - The strict area (STRICT_FLASH_AREA, the default with no area given):
//      N_THR_MIN, N_thr at the largest CSS cell (about 19), over the window of
//      the smallest CSS cell (6 × 12). Task 1.8 judged every layout by it; on a
//      phone it is 7 to 16 times stricter than WCAG. runFlashCheck reports it
//      as `strict`, advisory: it never decides the verdict.
// 4. Verdict, over every window and sliding second (TICK_HZ ticks): FAIL above
//    FLASH_FAIL_TRANSITIONS large transitions (3 flashes); WARN from
//    FLASH_WARN_TRANSITIONS, or more than FLASH_SUSTAINED_TRANSITIONS a second
//    for FLASH_SUSTAINED_TICKS (the 5-second rule); else PASS. A WARN passes
//    the gate; CI reports it.
// Red flashes are prevented by construction, so there is no red pass: the
// palette's saturated-red lint (tests/palette/palette.test.ts) keeps every
// entry under RED_ANY (0.8), and splatter and the hurt family (a hit
// creature's tint, a hit warning's ink, the frame border's dark red; R9) under
// RED_HOT (0.75). The frame border is drawn outside the cells, which this
// checker never sees, only on black pixels and never on a glyph, in hurt's
// border shade, whose Y is under FLASH_DELTA in every palette row: it can make
// no transition, general or red.
//
// Surface gain (the headroom check). With the shipped palette and tone ramp the
// brightest surface cell is about 0.05 (the densest ramp glyph is 20/72 ink,
// the brightest scenery shade Y ≈ 0.2), so scene lighting alone can never move
// a cell by FLASH_DELTA. `surfaceGain` multiplies the luminance of surface
// cells (scenery roles, not reverse video), clamped at 1; headroomGain(row) is
// the gain that makes the brightest surface cell white: the scene as if lit
// surfaces could reach full white, which the governor (render/flash-governor.ts)
// must keep safe. The gate runs at gain 1 and at headroomGain.
//
// The analysis allocates once per grid size or flash area. A new flash area
// keeps the per-cell runs; a new grid (a rotation) restarts them from its
// first frame, never inventing transitions (a transition on exactly that frame
// is not seen). Either way every new window carries the count of the old
// window that counted the most in the last second, so the flashes on both
// sides of a layout change count in one second.

import { FG, FLAGS, GLYPH, overlayIndex, overlayWins, ROLE, TEXEL_BYTES, type CellView, type OverlayView } from '../cells/buffer.ts';
import { Flag, Role } from '../cells/roles.ts';
import { FONT_CELL_H, FONT_CELL_W, FONT_GLYPHS, FONT_ROWS } from '../font/glyphs.gen.ts';
import { flashArea, maxCssCellArea, N_THR_MIN, STRICT_FLASH_AREA, windowCells, windowCellsFor, type FlashArea } from '../layout/flash-area.ts';
import { presetDpr } from '../layout/presets.ts';
import type { Session } from '../session.ts';
import {
  FLASH_CONCURRENT_TICKS,
  FLASH_DARK_MAX,
  FLASH_DELTA,
  FLASH_FAIL_TRANSITIONS,
  FLASH_SUSTAINED_TICKS,
  FLASH_SUSTAINED_TRANSITIONS,
  FLASH_WARN_TRANSITIONS,
  TICK_HZ,
} from '../tuning.ts';
import { optionsFromBits } from '../options.ts';
import { PAL_W, PaletteRow } from '../render/gpu-layout.ts';
import { mapPierces } from '../render/map-pierce.ts';
import { COLOR_RGB, CVD_KINDS, Family, MONO_RGB, SHADES, SIGNAL_WHITE, THREAT_PRESETS } from '../typeset/palette.gen.ts';
import { cvdRow, paletteRowFor, paletteTexture } from '../typeset/palette.ts';
import { TONE_INK } from '../typeset/tone-ramp.gen.ts';
import type { Replay } from './format.ts';
import { sessionForReplay } from './run.ts';

export type FlashVerdict = 'PASS' | 'WARN' | 'FAIL';
export type FlashPalette = 'color' | 'mono';
/** The render modes the gate checks: colour, mono, and colour with reduced-flash. */
export type FlashMode = 'color' | 'mono' | 'reduced';
export const FLASH_MODES: readonly FlashMode[] = Object.freeze(['color', 'mono', 'reduced']);

export interface FlashCheckOptions {
  /**
   * The palette row cells are judged in. 'frame': the row each frame was drawn
   * with, from its option bits (mono, the threat preset, the ?cvd= view), so a
   * run that toggles options is judged in the colours actually shown. Default 'color'.
   */
  readonly palette?: FlashPalette | 'frame';
  /** Multiplies surface-cell luminance (1: the real frame; headroomGain: the headroom check). */
  readonly surfaceGain?: number;
  /**
   * 'all' (default): every cell of the composite. 'surfaces': only luminance
   * changes of a cell that shows a surface on both frames, which is everything
   * scene lighting can do, and nothing an actor coming or going does. A
   * diagnostic only: no gate uses it.
   */
  readonly cells?: 'all' | 'surfaces';
  /** The layout's flash area (flashArea); default STRICT_FLASH_AREA. */
  readonly area?: FlashArea;
  /**
   * Test-only: the motion rule's identity. 'actor' (the default, the gate's): an actor's or an outline's entity and
   * role, so a change where another occupant shows restarts the cell's run, as motion. 'none': every cell's identity is
   * 0, so every change counts as in place, as a fixture proving that cells cannot flash in place needs
   * (tests/replay/flash-check.test.ts). No gate sets it.
   */
  readonly identity?: 'actor' | 'none';
}

/**
 * The map in the view's lower-right corner (render/map-plate.ts; Session.map is one): its plate of font px, side
 * plate.size, row-major (0 black, else a palette entry + 1), which the GPU sink draws over the square of cells from
 * (rect.c0, rect.r0), plate.size / FONT_CELL_W columns by plate.size / FONT_CELL_H rows. Size 0: no map.
 */
export interface FlashMap {
  readonly plate: { readonly size: number; readonly px: Uint8Array };
  readonly rect: { readonly c0: number; readonly r0: number };
}

export interface FlashReport {
  readonly verdict: FlashVerdict;
  /** Frames observed. */
  readonly frames: number;
  /** Large transitions counted, over every window. */
  readonly transitions: number;
  /** The most large transitions in any window's sliding second, and the tick that second ends on. */
  readonly maxPerSecond: number;
  readonly maxAt: number;
  /** The same count (one count serves FAIL and WARN since the rate gate went; kept for the report's readers). */
  readonly failPerSecond: number;
  readonly failAt: number;
  /** The longest run of ticks over FLASH_SUSTAINED_TRANSITIONS a second. */
  readonly sustainedTicks: number;
  /** The tick of the first second over FLASH_FAIL_TRANSITIONS, or null. */
  readonly firstFail: number | null;
}

// ---------------------------------------------------------------------------
// Constants

export { maxCssCellArea, N_THR_MIN, STRICT_FLASH_AREA, windowCells };

// ---------------------------------------------------------------------------
// Luminance

/** y^(1/5) by Newton's method (y ≥ 0): no pow in src/core. */
function root5(y: number): number {
  if (y <= 0) return 0;
  let r = 1;
  for (let i = 0; i < 60; i++) r = (4 * r + y / (r * r * r * r)) / 5;
  return r;
}

/** An sRGB byte to linear light: ((v + 0.055) / 1.055)^2.4, as x² · (x²)^(1/5). */
function linear(byte: number): number {
  const v = byte / 255;
  if (v <= 0.04045) return v / 12.92;
  const x = (v + 0.055) / 1.055;
  return x * x * root5(x * x);
}

function lumaRow(rgb: Uint8Array): Float64Array {
  const out = new Float64Array(rgb.length / 3);
  for (let i = 0; i < out.length; i++) out[i] = 0.2126 * linear(rgb[3 * i] ?? 0) + 0.7152 * linear(rgb[3 * i + 1] ?? 0) + 0.0722 * linear(rgb[3 * i + 2] ?? 0);
  return out;
}

const LUMA: Readonly<Record<FlashPalette, Float64Array>> = Object.freeze({ color: lumaRow(COLOR_RGB), mono: lumaRow(MONO_RGB) });

/** Palette row 2 of a threat preset, as RGB. */
function threatRgb(preset: (typeof THREAT_PRESETS)[number]): Uint8Array {
  const tex = paletteTexture(preset);
  const out = new Uint8Array(PAL_W * 3);
  for (let i = 0; i < PAL_W; i++) for (let k = 0; k < 3; k++) out[i * 3 + k] = tex[(PaletteRow.threat * PAL_W + i) * 4 + k] ?? 0;
  return out;
}
const LUMA_THREAT: readonly Float64Array[] = THREAT_PRESETS.map((p) => lumaRow(threatRgb(p)));
const LUMA_CVD: readonly Float64Array[] = CVD_KINDS.map((k) => lumaRow(cvdRow(k)));

/** The luminance row of the palette row a frame with these FrameMeta.options bits is drawn with (paletteRowFor). */
export function lumaForOptionBits(bits: number): Float64Array {
  const o = optionsFromBits(bits);
  if (o === null) return LUMA.color;
  switch (paletteRowFor(o)) {
    case PaletteRow.mono:
      return LUMA.mono;
    case PaletteRow.threat:
      return LUMA_THREAT[THREAT_PRESETS.indexOf(o.threatPreset)] ?? LUMA.color;
    case PaletteRow.cvd:
      return o.cvd === null ? LUMA.color : (LUMA_CVD[CVD_KINDS.indexOf(o.cvd)] ?? LUMA.color);
    default:
      return LUMA.color;
  }
}
const CELL_PX = FONT_CELL_W * FONT_CELL_H;

/** Ink coverage (0–1) of each glyph. */
const COVERAGE: Float64Array = (() => {
  const out = new Float64Array(FONT_GLYPHS);
  for (let g = 0; g < FONT_GLYPHS; g++) {
    let n = 0;
    for (let r = 0; r < FONT_CELL_H; r++) for (let b = FONT_ROWS[g * FONT_CELL_H + r] ?? 0; b !== 0; b >>= 1) n += b & 1;
    out[g] = n / CELL_PX;
  }
  return out;
})();

/** The luminance of one cell (glyph index, fg, texel flags) in a palette row. */
export function cellLuminance(glyph: number, fg: number, flags: number, palette: FlashPalette = 'color'): number {
  return cellLuminanceIn(glyph, fg, flags, LUMA[palette]);
}

function cellLuminanceIn(glyph: number, fg: number, flags: number, Y: Float64Array): number {
  const c = COVERAGE[glyph < FONT_GLYPHS ? glyph : FONT_GLYPHS - 1] ?? 0;
  const bg = (flags & Flag.reverse) !== 0 ? (Y[SIGNAL_WHITE] ?? 0) : 0;
  return c * (Y[fg] ?? 0) + (1 - c) * bg;
}

/** Roles whose cells are surfaces the scene light shades (the surface gain applies to them). */
const SURFACE_ROLE = ((): Uint8Array => {
  const out = new Uint8Array(256);
  for (const r of [Role.architecture, Role.door, Role.switch, Role.lift, Role.keyDoor]) out[r] = 1;
  return out;
})();

/** The scenery families (stone … splatter), which surface cells are drawn in. */
const SCENERY_FAMILIES = [Family.stone, Family.metal, Family.wood, Family.tech, Family.floor, Family.ceiling, Family.splatter] as const;

/** The luminance of the brightest surface cell a palette row can show: the densest ramp glyph in the brightest scenery shade. */
export function maxSurfaceLuminance(palette: FlashPalette): number {
  const Y = LUMA[palette];
  const dense = (TONE_INK[TONE_INK.length - 1] ?? 0) / CELL_PX;
  let m = 0;
  for (const f of SCENERY_FAMILIES) for (let s = 0; s < SHADES; s++) m = Math.max(m, dense * (Y[f * SHADES + s] ?? 0));
  return m;
}

/** The headroom check's surface gain: the brightest surface cell becomes white. */
export const headroomGain = (palette: FlashPalette): number => 1 / maxSurfaceLuminance(palette);

// ---------------------------------------------------------------------------
// The analysis

/** Counted ticks remembered per window: more than any verdict needs. */
const W_RING = 16;

const NEVER = -1e9;

/** An actor's outline: part of its motion (blank cells that move with it), for the motion rule. */
const OUTLINE_ROLE = Role.outline;

export interface FlashCheck {
  readonly palette: FlashPalette | 'frame';
  /** The luminance row cells are judged in (the frame's, with palette 'frame'). */
  Y: Float64Array;
  /** The option bits Y was chosen for (palette 'frame'). */
  yBits: number;
  readonly surfaceGain: number;
  /** The flash area windows are judged in (setFlashArea). */
  area: FlashArea;
  cols: number;
  rows: number;
  /**
   * Per cell: the last luminance; the current run's direction (+1, −1, or 0
   * before the first), its start (the previous run's extreme) and its extreme
   * so far; and whether the run has emitted.
   */
  L: Float64Array;
  dir: Int8Array;
  base: Float64Array;
  ext: Float64Array;
  emitted: Uint8Array;
  /** Per cell: the tick and sign (+1, −1) of its last transition. */
  lastTick: Float64Array;
  lastSign: Int8Array;
  /** Per cell: whether the last frame showed a surface there; and the cell luminanceAt just read. */
  surf: Uint8Array;
  surfNow: number;
  /** Per cell: the last frame's actor identity (motion rule); and the one luminanceAt just read. */
  who: Uint32Array;
  whoNow: number;
  /** False with FlashCheckOptions.identity 'none' (test-only): every cell's identity is then 0. */
  readonly identityRule: boolean;
  /** Count only surface-to-surface changes (FlashCheckOptions.cells = 'surfaces'). */
  readonly surfacesOnly: boolean;
  /** Summed-area table scratch, (cols + 1) × (rows + 1). */
  sat: Int32Array;
  /** 10° windows: their size in cells, and the positions across and down. */
  wc: number;
  wr: number;
  px: number;
  py: number;
  /** Per window and sign (up, down): the tick it last counted a large transition. */
  wCounted: Float64Array;
  /** Per window: its last W_RING counted ticks (a ring) and the write position. */
  wRing: Float64Array;
  wAt: Uint8Array;
  /** Per window: ticks in a row over FLASH_SUSTAINED_TRANSITIONS a second. */
  wSustained: Int32Array;
  /** Per window: whether it has counted since its sustained run last ended. */
  wLive: Uint8Array;
  frames: number;
  /** The tick of the last frame observed (a layout change carries the count from it). */
  lastFrame: number;
  /** The most large transitions any window counted in a sliding second, and when. */
  maxPerSecond: number;
  maxAt: number;
  /** Large transitions counted, over every window. */
  transitions: number;
  sustainedTicks: number;
  firstFail: number | null;
}

export function createFlashCheck(opts: FlashCheckOptions = {}): FlashCheck {
  const z = (): Float64Array => new Float64Array(0);
  return {
    palette: opts.palette ?? 'color',
    Y: opts.palette === 'frame' || opts.palette === undefined ? LUMA.color : LUMA[opts.palette],
    yBits: 0,
    surfaceGain: opts.surfaceGain ?? 1,
    area: opts.area ?? STRICT_FLASH_AREA,
    cols: 0,
    rows: 0,
    L: z(),
    dir: new Int8Array(0),
    base: z(),
    ext: z(),
    emitted: new Uint8Array(0),
    lastTick: z(),
    lastSign: new Int8Array(0),
    surf: new Uint8Array(0),
    surfNow: 0,
    who: new Uint32Array(0),
    whoNow: 0,
    identityRule: opts.identity !== 'none',
    surfacesOnly: opts.cells === 'surfaces',
    sat: new Int32Array(0),
    wc: 0,
    wr: 0,
    px: 0,
    py: 0,
    wCounted: z(),
    wRing: z(),
    wAt: new Uint8Array(0),
    wSustained: new Int32Array(0),
    wLive: new Uint8Array(0),
    frames: 0,
    lastFrame: NEVER,
    maxPerSecond: 0,
    maxAt: 0,
    transitions: 0,
    sustainedTicks: 0,
    firstFail: null,
  };
}

/** Counted ticks of window p in the second ending at `tick`. */
function windowCount(c: FlashCheck, p: number, tick: number): number {
  let n = 0;
  const o = p * W_RING;
  for (let q = o; q < o + W_RING; q++) if ((c.wRing[q] ?? NEVER) > tick - TICK_HZ) n++;
  return n;
}

/** A new grid: the per-cell runs restart from its first frame (a different grid has no per-cell history), and the windows are laid out again (relayWindows). */
function resize(c: FlashCheck, cols: number, rows: number): void {
  const n = cols * rows;
  c.cols = cols;
  c.rows = rows;
  c.L = new Float64Array(n);
  c.dir = new Int8Array(n);
  c.base = new Float64Array(n);
  c.ext = new Float64Array(n);
  c.emitted = new Uint8Array(n);
  c.lastTick = new Float64Array(n).fill(NEVER);
  c.lastSign = new Int8Array(n);
  c.surf = new Uint8Array(n);
  c.who = new Uint32Array(n);
  c.sat = new Int32Array((cols + 1) * (rows + 1));
  relayWindows(c);
}

/**
 * Lays out the 10° windows for the current grid and area, carrying the count
 * conservatively: every new window starts with the counted ticks, the
 * last-counted ticks and the sustained run of the old window that counted the
 * most in the last second, so the flashes on either side of a layout change
 * still count in the same second.
 */
function relayWindows(c: FlashCheck): void {
  const oldP = c.px * c.py;
  let worst = -1;
  let worstN = 0;
  let sustained = 0;
  for (let p = 0; p < oldP; p++) {
    const n = windowCount(c, p, c.lastFrame);
    if (n > worstN) {
      worstN = n;
      worst = p;
    }
    if ((c.wSustained[p] ?? 0) > sustained) sustained = c.wSustained[p] ?? 0;
  }
  const carryRing = worst < 0 ? null : c.wRing.slice(worst * W_RING, worst * W_RING + W_RING);
  const carryAt = worst < 0 ? 0 : (c.wAt[worst] ?? 0);
  const carryUp = worst < 0 ? NEVER : (c.wCounted[worst * 2] ?? NEVER);
  const carryDown = worst < 0 ? NEVER : (c.wCounted[worst * 2 + 1] ?? NEVER);
  const [wc, wr] = windowCellsFor(c.area, c.cols, c.rows);
  c.wc = wc;
  c.wr = wr;
  c.px = c.cols - wc + 1;
  c.py = c.rows - wr + 1;
  const P = c.px * c.py;
  c.wCounted = new Float64Array(P * 2).fill(NEVER);
  c.wRing = new Float64Array(P * W_RING).fill(NEVER);
  c.wAt = new Uint8Array(P);
  c.wSustained = new Int32Array(P).fill(sustained);
  c.wLive = new Uint8Array(P).fill(sustained > 0 || worstN > 0 ? 1 : 0);
  if (carryRing === null) return;
  for (let p = 0; p < P; p++) {
    c.wRing.set(carryRing, p * W_RING);
    c.wAt[p] = carryAt;
    c.wCounted[p * 2] = carryUp;
    c.wCounted[p * 2 + 1] = carryDown;
  }
}

const sameArea = (a: FlashArea, b: FlashArea): boolean => a.cellW === b.cellW && a.cellH === b.cellH && a.dpr === b.dpr && a.nThr === b.nThr;

/**
 * Judges the frames from the next one on in `area` (a layout change). The
 * per-cell runs go on (the next frame is compared with the last); the windows
 * are laid out again in the new area and carry the count (relayWindows). A
 * new grid size restarts the per-cell runs too.
 */
export function setFlashArea(c: FlashCheck, area: FlashArea): void {
  if (sameArea(c.area, area)) return;
  c.area = area;
  if (c.cols > 0) relayWindows(c);
}

/** The motion rule's identity of a cell showing scene texel `flags`, `role`: an actor (its entity and role) or an outline; 0 for everything else, and for every cell with the rule off (test-only). */
const identityOf = (c: FlashCheck, view: CellView, ci: number, flags: number, role: number): number =>
  c.identityRule && ((flags & Flag.actor) !== 0 || role === OUTLINE_ROLE) ? ((view.entity[ci] ?? 0) * 32 + role + 1) >>> 0 : 0;

/** The composited luminance of logical cell (col, row), under the map `m` where its plate covers the cell (else null); sets c.surfNow and c.whoNow. */
function luminanceAt(c: FlashCheck, view: CellView, overlay: OverlayView | undefined, col: number, row: number, m: FlashMap | null): number {
  const ci = row * view.meta.stride + col + 1;
  const so = ci * TEXEL_BYTES;
  const g = view.gpu;
  if (m !== null && !mapPierces(g[so + ROLE] ?? 0, g[so + FLAGS] ?? 0)) {
    // The plate wins here: its cell's mean in the frame's palette row, no surface, the identity of the scene cell under it.
    const { size, px } = m.plate;
    const u0 = (col - m.rect.c0) * FONT_CELL_W;
    const t0 = (row - m.rect.r0) * FONT_CELL_H;
    let sum = 0;
    for (let t = t0; t < t0 + FONT_CELL_H; t++) {
      for (let u = u0; u < u0 + FONT_CELL_W; u++) {
        const v = px[t * size + u] ?? 0;
        if (v !== 0) sum += c.Y[v - 1] ?? 0;
      }
    }
    c.surfNow = 0;
    c.whoNow = identityOf(c, view, ci, g[so + FLAGS] ?? 0, g[so + ROLE] ?? 0);
    return sum / CELL_PX;
  }
  let src = g;
  let o = so;
  if (overlay !== undefined && col < overlay.cols && row < overlay.rows) {
    const oo = overlayIndex(overlay.cols, col, row) * TEXEL_BYTES;
    if (overlayWins(g[so + FLAGS] ?? 0, g[so + ROLE] ?? 0, overlay.gpu[oo + ROLE] ?? 0)) {
      src = overlay.gpu;
      o = oo;
    }
  }
  const flags = src[o + FLAGS] ?? 0;
  const role = src[o + ROLE] ?? 0;
  const L = cellLuminanceIn(src[o + GLYPH] ?? 0, src[o + FG] ?? 0, flags, c.Y);
  c.surfNow = src === g && (flags & Flag.reverse) === 0 && SURFACE_ROLE[g[so + ROLE] ?? 0] === 1 ? 1 : 0;
  // The motion rule's identity: the scene's actor or outline, where the scene shows.
  c.whoNow = src === g ? identityOf(c, view, ci, flags, role) : 0;
  if (c.surfaceGain === 1 || c.surfNow === 0) return L;
  const v = L * c.surfaceGain;
  return v > 1 ? 1 : v;
}

/**
 * Counts a large transition of `sign` in every 10° window holding the area's
 * N_thr or more cells whose last transition is that sign, at or after
 * `since` (unless that window counted one in the last `gap` ticks).
 */
function countWindows(c: FlashCheck, sd: number, since: number, tick: number, gap: number): void {
  const { cols, rows, sat } = c;
  const sign = sd === 0 ? 1 : -1;
  const W = cols + 1;
  let total = 0;
  for (let r = 0; r < rows; r++) {
    let run = 0;
    for (let x = 0; x < cols; x++) {
      const i = r * cols + x;
      if (c.lastSign[i] === sign && (c.lastTick[i] ?? NEVER) >= since) run++;
      sat[(r + 1) * W + x + 1] = (sat[r * W + x + 1] ?? 0) + run;
    }
    total += run;
  }
  const nThr = c.area.nThr;
  if (total < nThr) return;
  const { wc, wr, px } = c;
  for (let y = 0; y < c.py; y++) {
    for (let x = 0; x < px; x++) {
      const s = (sat[(y + wr) * W + x + wc] ?? 0) - (sat[y * W + x + wc] ?? 0) - (sat[(y + wr) * W + x] ?? 0) + (sat[y * W + x] ?? 0);
      if (s < nThr) continue;
      const p = y * px + x;
      const slot = p * 2 + sd;
      if (tick - (c.wCounted[slot] ?? NEVER) < gap) continue;
      c.wCounted[slot] = tick;
      const at = c.wAt[p] ?? 0;
      c.wRing[p * W_RING + at] = tick;
      c.wAt[p] = (at + 1) % W_RING;
      c.wLive[p] = 1;
      c.transitions++;
      const n = windowCount(c, p, tick);
      if (n > c.maxPerSecond) {
        c.maxPerSecond = n;
        c.maxAt = tick;
      }
      if (n > FLASH_FAIL_TRANSITIONS && c.firstFail === null) c.firstFail = tick;
    }
  }
}

/** Restarts cell i's run at luminance L (a new grid, or motion). */
function restart(c: FlashCheck, i: number, L: number): void {
  c.dir[i] = 0;
  c.base[i] = L;
  c.ext[i] = L;
  c.emitted[i] = 0;
}

/** Feeds the frame presented at view.meta.tick (the overlay composited over it, and the map over both, when given). */
export function observeFlashFrame(c: FlashCheck, view: CellView, overlay?: OverlayView, map?: FlashMap): void {
  const { cols, rows, tick } = view.meta;
  const fresh = cols !== c.cols || rows !== c.rows;
  if (fresh) resize(c, cols, rows);
  if (c.palette === 'frame' && view.meta.options !== c.yBits) {
    c.yBits = view.meta.options;
    c.Y = lumaForOptionBits(c.yBits);
  }
  // The map's square of cells, [mc0, mc1) × [mr0, mr1): empty with no map.
  const side = map === undefined ? 0 : map.plate.size;
  const mc0 = map === undefined ? 0 : map.rect.c0;
  const mr0 = map === undefined ? 0 : map.rect.r0;
  const mc1 = mc0 + Math.floor(side / FONT_CELL_W);
  const mr1 = mr0 + Math.floor(side / FONT_CELL_H);
  let any = false;
  const since = tick - FLASH_CONCURRENT_TICKS;
  for (let row = 0; row < rows; row++) {
    for (let col = 0; col < cols; col++) {
      const i = row * cols + col;
      const L = luminanceAt(c, view, overlay, col, row, map !== undefined && col >= mc0 && col < mc1 && row >= mr0 && row < mr1 ? map : null);
      const wasSurf = c.surf[i] ?? 0;
      const wasWho = c.who[i] ?? 0;
      c.surf[i] = c.surfNow;
      c.who[i] = c.whoNow;
      if (fresh) {
        c.L[i] = L;
        restart(c, i, L);
        continue;
      }
      const prev = c.L[i] ?? 0;
      c.L[i] = L;
      if (L !== prev) {
        if (wasWho !== c.whoNow || (c.surfacesOnly && (wasSurf === 0 || c.surfNow === 0))) {
          // Motion: an actor (or its outline) came, went or gave way to another; or, surfaces only, not a surface on both frames.
          restart(c, i, L);
        } else {
          // Extreme to extreme with hysteresis: a run reverses only once it has come FLASH_DELTA back from its extreme.
          const dir = c.dir[i] ?? 0;
          const ext = c.ext[i] ?? 0;
          if (dir === 0) {
            const lo = c.base[i] ?? 0;
            // Before the first run: base and ext hold the lowest and highest seen.
            const nlo = L < lo ? L : lo;
            const nhi = L > ext ? L : ext;
            if (nhi - nlo >= FLASH_DELTA) {
              const up = L === nhi;
              c.dir[i] = up ? 1 : -1;
              c.base[i] = up ? nlo : nhi;
              c.ext[i] = L;
            } else {
              c.base[i] = nlo;
              c.ext[i] = nhi;
            }
          } else if (dir > 0 ? L > ext : L < ext) c.ext[i] = L;
          else if (dir > 0 ? ext - L >= FLASH_DELTA : L - ext >= FLASH_DELTA) {
            c.dir[i] = dir > 0 ? -1 : 1;
            c.base[i] = ext;
            c.ext[i] = L;
            c.emitted[i] = 0;
          }
          const d = c.dir[i] ?? 0;
          const a = (c.ext[i] ?? 0) - (c.base[i] ?? 0);
          if (d !== 0 && c.emitted[i] === 0 && (a >= FLASH_DELTA || a <= -FLASH_DELTA) && Math.min(c.base[i] ?? 0, c.ext[i] ?? 0) < FLASH_DARK_MAX) {
            c.emitted[i] = 1;
            c.lastTick[i] = tick;
            c.lastSign[i] = d;
          }
        }
      }
      if (!any && (c.lastTick[i] ?? NEVER) >= since) any = true;
    }
  }
  c.frames++;
  c.lastFrame = tick;
  if (!fresh && any) {
    const gap = FLASH_CONCURRENT_TICKS + 1;
    for (let sd = 0; sd < 2; sd++) countWindows(c, sd, since, tick, gap);
  }
  // The sustained rule, per window (a window with nothing counted in the last second has no run).
  const P = c.px * c.py;
  for (let p = 0; p < P; p++) {
    if ((c.wSustained[p] ?? 0) === 0 && !c.wLive[p]) continue;
    const run = windowCount(c, p, tick) > FLASH_SUSTAINED_TRANSITIONS ? (c.wSustained[p] ?? 0) + 1 : 0;
    if (run === 0) c.wLive[p] = 0;
    c.wSustained[p] = run;
    if (run > c.sustainedTicks) c.sustainedTicks = run;
  }
}

export function flashReport(c: FlashCheck): FlashReport {
  const n = c.maxPerSecond;
  const verdict: FlashVerdict = n > FLASH_FAIL_TRANSITIONS ? 'FAIL' : n >= FLASH_WARN_TRANSITIONS || c.sustainedTicks >= FLASH_SUSTAINED_TICKS ? 'WARN' : 'PASS';
  return {
    verdict,
    frames: c.frames,
    transitions: c.transitions,
    maxPerSecond: n,
    maxAt: c.maxAt,
    failPerSecond: n,
    failAt: c.maxAt,
    sustainedTicks: c.sustainedTicks,
    firstFail: c.firstFail,
  };
}

/** The worse of two verdicts. */
export const worseVerdict = (a: FlashVerdict, b: FlashVerdict): FlashVerdict => (a === 'FAIL' || b === 'FAIL' ? 'FAIL' : a === 'WARN' || b === 'WARN' ? 'WARN' : 'PASS');

// ---------------------------------------------------------------------------
// Replays

export interface FlashRunOptions {
  /** A layout preset instead of the replay header's. */
  readonly layout?: string;
  readonly mode?: FlashMode;
  /** false runs without the flash governor: the negative control only (never an option or URL). */
  readonly governor?: boolean;
  /** FlashCheckOptions.cells. */
  readonly cells?: 'all' | 'surfaces';
  /** Called after each tick's frame is observed; a frame it re-renders (setOptions, setLayout) is observed too. */
  readonly onTick?: (session: Session, tick: number) => void;
}

/** Runs a replay from tick 0 in lockstep, one typeset per tick, through the checker. */
export interface FlashRun {
  /** The frames as presented (surface gain 1), each in its layout's own flash area. */
  readonly real: FlashReport;
  /** The same frames at headroomGain. */
  readonly headroom: FlashReport;
  /** The worse of the two. */
  readonly verdict: FlashVerdict;
  /** The frames as presented in STRICT_FLASH_AREA: advisory, never part of `verdict`. */
  readonly strict: FlashReport;
  /** The flash area of the run's first layout. */
  readonly area: FlashArea;
}

/** Runs a replay from tick 0 in lockstep, one typeset per tick, through the checker at gain 1 and at the headroom gain. */
export function runFlashCheck(replay: Replay, levelText: string, opts: FlashRunOptions = {}): FlashRun {
  const mode = opts.mode ?? 'color';
  const palette: FlashPalette = mode === 'mono' ? 'mono' : 'color';
  const session = sessionForReplay(replay, levelText, { ...(opts.layout === undefined ? {} : { layout: opts.layout }), ...(opts.governor === false ? { governor: false } : {}) });
  session.setOptions({ mono: mode === 'mono', reducedFlash: mode === 'reduced' });
  const cells = opts.cells ?? 'all';
  const areaNow = (): FlashArea => flashArea(session.layout, presetDpr(session.layoutName));
  const area = areaNow();
  // Each frame is judged in the palette row it was drawn with, so an onTick that toggles options is judged as shown.
  const real = createFlashCheck({ palette: 'frame', cells, area });
  const head = createFlashCheck({ palette: 'frame', surfaceGain: headroomGain(palette), cells, area });
  const strict = createFlashCheck({ palette: 'frame', cells });
  let layout = session.layout;
  const watch = (): void => {
    if (session.layout !== layout) {
      layout = session.layout;
      const a = areaNow();
      setFlashArea(real, a);
      setFlashArea(head, a);
    }
    // The frame as presented: the cells, the overlay over them, and the map in the lower-right corner over both.
    const v = session.frame('cells');
    observeFlashFrame(real, v, session.overlay, session.map);
    observeFlashFrame(head, v, session.overlay, session.map);
    observeFlashFrame(strict, v, session.overlay, session.map);
  };
  watch();
  for (const run of replay.runs) {
    for (let i = 0; i < run.count; i++) {
      session.step(run.intent, { render: 'every' });
      watch();
      if (opts.onTick === undefined) continue;
      const typesets = session.typesets;
      opts.onTick(session, session.tick);
      // A setOptions or setLayout re-rendered: that frame was presented too.
      if (session.typesets !== typesets) watch();
    }
  }
  const r = flashReport(real);
  const h = flashReport(head);
  return { real: r, headroom: h, verdict: worseVerdict(r.verdict, h.verdict), strict: flashReport(strict), area };
}
