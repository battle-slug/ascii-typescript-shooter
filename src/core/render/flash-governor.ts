// The flash governor (task 1.8; plan: "Flash safety", Governor; origin R14).
// Render-side and deterministic: it reads the sim's LightEvents, the layout and
// the pose, and writes its own copies with scaled intensities, which the light
// pass uses instead (render options and the sim are never written). It
// advances once per typeset by the ticks elapsed since the last one (0 for a
// re-render after a layout or option change: nothing advances, the presented
// levels are kept), so its timings are in ticks at every cadence.
//
// Per light slot (each level light source, then the muzzle) it keeps the
// presented intensity and the lowest presented since that slot's last onset.
// - A fall passes at once.
// - A rise is classified by its predicted area: the cells whose light could
//   change by at least FLASH_LIGHT_DELTA in the current layout
//   (predictedCells: the lit sphere over the columns whose rays reach it, no
//   occlusion, so never an underestimate). A rise from the trough under
//   N_THR_MIN cells is small and passes; small rises in one typeset that add
//   up to N_THR_MIN count as large. N_THR_MIN is the lower bound of every
//   layout's own threshold (layout/flash-area.ts), so this only ever dims more.
// - Large rises take the one global token: at least FLASH_ONSET_GAP_TICKS
//   between onsets (FLASH_SUSTAINED_GAP_TICKS once onsets have kept coming,
//   each within FLASH_STREAK_GAP_TICKS of the last, for FLASH_SUSTAINED_TICKS).
//   Rises in the typeset that takes it merge into the one onset; without it, a
//   rising slot holds its presented level.
// - The muzzle is shaped first, into the firing glow: a first shot, or one after
//   GLOW_IDLE_TICKS idle, gets the full relight; every shot sets the glow to
//   GLOW_INTENSITY, held for GLOW_HOLD_TICKS after the last shot, then fading
//   by 1/GLOW_TAU_TICKS a tick. Sustained fire is one rise to a steady glow:
//   no per-shot ripple. The muzzle light sits on the pose; while only the glow
//   is left (the sim's muzzle is out) the governor emits it there.
// Toggling reduced-flash does not touch the governor, and its state survives
// layout changes (the Session keeps one per session), so neither a toggle nor
// a rotation can grant an extra onset. Allocation-free per typeset.

import { FALLOFF } from '../math/trig-table.gen.ts';
import { N_THR_MIN } from '../layout/flash-area.ts';
import { LightKind, type LightEvent } from '../sim/lights.ts';
import {
  FALLOFF_SIZE,
  FLASH_LIGHT_DELTA,
  FLASH_ONSET_GAP_TICKS,
  FLASH_STREAK_GAP_TICKS,
  FLASH_SUSTAINED_GAP_TICKS,
  FLASH_SUSTAINED_TICKS,
  GLOW_HOLD_TICKS,
  GLOW_IDLE_TICKS,
  GLOW_INTENSITY,
  GLOW_TAU_TICKS,
  MUZZLE_INTENSITY,
  MUZZLE_RADIUS,
  MUZZLE_TICKS,
  NEAR,
} from '../tuning.ts';
import type { Pose } from './contracts.ts';
import { bearingOf, type Projection } from './projection.ts';

/** What the governor needs of the frame about to be typeset. */
export interface GovernorView {
  readonly proj: Projection;
  readonly pose: Pose;
  /** The bearing of screen column 0 (RenderYaw.col0). */
  readonly col0: number;
}

export interface FlashGovernor {
  /** Level light sources; slot `sources` is the muzzle. */
  readonly sources: number;
  /** Per slot: the presented intensity, and the lowest presented since the slot's last onset. */
  readonly out: Float64Array;
  readonly trough: Float64Array;
  /** Per slot, this typeset: the wanted intensity, and whether it is a large rise. */
  readonly want: Float64Array;
  readonly large: Uint8Array;
  /** Per slot: the position and radius of its light (for a glow without a sim event, the muzzle's last). */
  readonly x: Float64Array;
  readonly y: Float64Array;
  readonly radius: Float64Array;
  /** Ticks since the last onset, and how long the current streak of onsets has lasted. */
  sinceOnset: number;
  streak: number;
  /** The firing glow; ticks since the muzzle last relit; the sim's muzzle at the last typeset; whether the burst has its full relight. */
  glow: number;
  idle: number;
  rawMuzzle: number;
  full: number;
  /** 0 until the first typeset, which adopts the sim's levels as presented. */
  started: number;
  /** The governed events (sources + 1 records) and their count, for the light pass. */
  readonly events: readonly LightEvent[];
  count: number;
}

const newEvent = (): LightEvent => ({ tick: 0, x: 0, y: 0, radius: 0, intensity: 0, kind: LightKind.point });

/** A governor for a level with `sources` light sources. */
export function createFlashGovernor(sources: number): FlashGovernor {
  const n = sources + 1;
  const events: LightEvent[] = [];
  for (let i = 0; i < n; i++) events.push(newEvent());
  return {
    sources,
    out: new Float64Array(n),
    trough: new Float64Array(n),
    want: new Float64Array(n),
    large: new Uint8Array(n),
    x: new Float64Array(n),
    y: new Float64Array(n),
    radius: new Float64Array(n).fill(MUZZLE_RADIUS),
    sinceOnset: FLASH_ONSET_GAP_TICKS,
    streak: 0,
    glow: 0,
    idle: GLOW_IDLE_TICKS,
    rawMuzzle: 0,
    full: 0,
    started: 0,
    events,
    count: 0,
  };
}

/**
 * The cells a light at (x, y) of `radius` could change by FLASH_LIGHT_DELTA
 * when its intensity changes by `delta`, in the view from `pose` with screen
 * column 0 at bearing `col0`: every cell, when the eye is inside the lit
 * sphere; else, per column whose centre ray passes through it, the rows its
 * chord spans at its nearest depth. Occlusion is ignored (an overestimate).
 */
export function predictedCells(proj: Projection, pose: Pose, col0: number, x: number, y: number, radius: number, delta: number): number {
  // The reach: the largest d²/r² index whose falloff still moves the light by FLASH_LIGHT_DELTA.
  let idx = -1;
  for (let i = 0; i < FALLOFF_SIZE; i++) {
    if ((FALLOFF[i] ?? 0) * delta < 255 * FLASH_LIGHT_DELTA) break;
    idx = i;
  }
  if (idx < 0 || !(radius > 0)) return 0;
  const r2 = (radius * radius * (idx + 1)) / FALLOFF_SIZE;
  const vx = x - pose.x;
  const vy = y - pose.y;
  const d2 = vx * vx + vy * vy;
  if (d2 <= r2) return proj.N * proj.rows;
  const rowsPerRad = proj.Fs / 4;
  let cells = 0;
  for (let j = 0; j < proj.N; j++) {
    const g = 2 * bearingOf(proj, col0, j);
    const dx = proj.dir[2 * g] ?? 0;
    const dy = proj.dir[2 * g + 1] ?? 0;
    const s = vx * dx + vy * dy;
    if (s <= 0) continue;
    const e2 = d2 - s * s;
    if (e2 > r2) continue;
    const h = Math.sqrt(r2 - e2);
    const t = s - h > NEAR ? s - h : NEAR;
    const n = Math.ceil((2 * h * rowsPerRad) / t) + 1;
    cells += n < proj.rows ? n : proj.rows;
  }
  return cells;
}

/** The muzzle's wanted intensity this typeset from the sim's (raw, 0 when out), after `elapsed` ticks. */
function shapeMuzzle(g: FlashGovernor, raw: number, elapsed: number): number {
  // The sim's muzzle only fades between shots; anything above the fade is a relight.
  const faded = g.rawMuzzle - (elapsed * MUZZLE_INTENSITY) / MUZZLE_TICKS;
  const relit = raw > 0 && raw > faded + 0.5;
  g.rawMuzzle = raw;
  if (relit) {
    g.full = g.idle + elapsed >= GLOW_IDLE_TICKS ? 1 : 0;
    g.idle = 0;
    g.glow = GLOW_INTENSITY;
  } else {
    const before = g.idle;
    g.idle += elapsed;
    // The glow holds for GLOW_HOLD_TICKS after the last shot, then fades a step a tick.
    for (let t = before + 1; t <= g.idle; t++) if (t > GLOW_HOLD_TICKS) g.glow = (g.glow * (GLOW_TAU_TICKS - 1)) / GLOW_TAU_TICKS;
    if (g.glow < 1) g.glow = 0;
  }
  if (raw === 0) g.full = 0;
  const flash = g.full === 1 ? raw : 0;
  return flash > g.glow ? flash : g.glow;
}

function put(e: LightEvent, tick: number, x: number, y: number, radius: number, intensity: number, kind: number): void {
  e.tick = tick;
  e.x = x;
  e.y = y;
  e.radius = radius;
  e.intensity = intensity;
  e.kind = kind as LightEvent['kind'];
}

/** Writes g.events and g.count from the presented levels. */
function emit(g: FlashGovernor, events: readonly LightEvent[], count: number, tick: number): void {
  let n = 0;
  for (let k = 0; k < count; k++) {
    const e = events[k] as LightEvent;
    if (e.kind === LightKind.muzzle) continue;
    if (k >= g.sources) break;
    put(g.events[n++] as LightEvent, e.tick, e.x, e.y, e.radius, g.out[k] ?? 0, e.kind);
  }
  const m = g.sources;
  if ((g.out[m] ?? 0) > 0) put(g.events[n++] as LightEvent, tick, g.x[m] ?? 0, g.y[m] ?? 0, g.radius[m] ?? 0, g.out[m] ?? 0, LightKind.muzzle);
  g.count = n;
}

/**
 * Governs one typeset: the first `count` of the sim's `events` (its sources in
 * order, then the muzzle if lit) after `elapsed` ticks, in the view `v`.
 * Writes g.events and g.count; never writes `events`.
 */
export function governLights(g: FlashGovernor, events: readonly LightEvent[], count: number, v: GovernorView, elapsed: number): void {
  const m = g.sources;
  let raw = 0;
  let tick = 0;
  for (let k = 0; k < count; k++) {
    const e = events[k] as LightEvent;
    tick = e.tick;
    if (e.kind !== LightKind.muzzle) continue;
    raw = e.intensity;
    g.radius[m] = e.radius;
  }
  // The muzzle sits on the pose.
  g.x[m] = v.pose.x;
  g.y[m] = v.pose.y;
  if (g.started === 1 && elapsed === 0) {
    emit(g, events, count, tick);
    return;
  }
  // Wanted levels: the sources as the sim has them, the muzzle shaped into the glow.
  for (let k = 0; k < m; k++) g.want[k] = 0;
  for (let k = 0; k < count && k < m; k++) {
    const e = events[k] as LightEvent;
    if (e.kind === LightKind.muzzle) break;
    g.want[k] = e.intensity;
    g.x[k] = e.x;
    g.y[k] = e.y;
    g.radius[k] = e.radius;
  }
  g.want[m] = shapeMuzzle(g, raw, g.started === 1 ? elapsed : 0);
  if (g.started === 0) {
    g.started = 1;
    for (let k = 0; k <= m; k++) {
      g.out[k] = g.want[k] ?? 0;
      g.trough[k] = g.out[k] ?? 0;
    }
    emit(g, events, count, tick);
    return;
  }
  g.sinceOnset += elapsed;
  if (g.sinceOnset > FLASH_STREAK_GAP_TICKS) g.streak = 0;
  // Classify the rises.
  let small = 0;
  let anyLarge = false;
  for (let k = 0; k <= m; k++) {
    g.large[k] = 0;
    const want = g.want[k] ?? 0;
    if (want <= (g.out[k] ?? 0)) continue;
    const cells = predictedCells(v.proj, v.pose, v.col0, g.x[k] ?? 0, g.y[k] ?? 0, g.radius[k] ?? 0, want - (g.trough[k] ?? 0));
    if (cells >= N_THR_MIN) {
      g.large[k] = 1;
      anyLarge = true;
    } else small += cells;
  }
  if (small >= N_THR_MIN) {
    for (let k = 0; k <= m; k++) if ((g.want[k] ?? 0) > (g.out[k] ?? 0)) g.large[k] = 1;
    anyLarge = true;
  }
  // The token.
  const gap = g.streak >= FLASH_SUSTAINED_TICKS ? FLASH_SUSTAINED_GAP_TICKS : FLASH_ONSET_GAP_TICKS;
  const onset = anyLarge && g.sinceOnset >= gap;
  if (onset) {
    g.streak = g.sinceOnset <= FLASH_STREAK_GAP_TICKS ? g.streak + g.sinceOnset : 0;
    g.sinceOnset = 0;
  }
  for (let k = 0; k <= m; k++) {
    const want = g.want[k] ?? 0;
    const cur = g.out[k] ?? 0;
    if (want <= cur || g.large[k] === 0) g.out[k] = want;
    else if (onset) {
      g.out[k] = want;
      g.trough[k] = want;
    }
    if ((g.out[k] ?? 0) < (g.trough[k] ?? 0)) g.trough[k] = g.out[k] ?? 0;
  }
  emit(g, events, count, tick);
}

// ---------------------------------------------------------------------------
// Snapshot bytes (Session.snapshot)

const SCALARS = 7;

/** The governor's state as deterministic little-endian bytes. */
export function encodeGovernor(g: FlashGovernor): Uint8Array<ArrayBuffer> {
  const n = g.sources + 1;
  const out = new Uint8Array(4 + 8 * (SCALARS + 5 * n));
  const v = new DataView(out.buffer);
  v.setUint32(0, g.sources, true);
  let o = 4;
  for (const s of [g.sinceOnset, g.streak, g.glow, g.idle, g.rawMuzzle, g.full, g.started]) {
    v.setFloat64(o, s, true);
    o += 8;
  }
  for (const a of [g.out, g.trough, g.x, g.y, g.radius]) {
    for (let k = 0; k < n; k++) {
      v.setFloat64(o, a[k] ?? 0, true);
      o += 8;
    }
  }
  return out;
}

/** Restores encodeGovernor's bytes; false (and no change) when they are not for this governor. */
export function decodeGovernor(g: FlashGovernor, bytes: Uint8Array): boolean {
  const n = g.sources + 1;
  if (bytes.length !== 4 + 8 * (SCALARS + 5 * n)) return false;
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (v.getUint32(0, true) !== g.sources) return false;
  for (let o = 4; o < bytes.length; o += 8) if (!Number.isFinite(v.getFloat64(o, true))) return false;
  let o = 4;
  const next = (): number => {
    const x = v.getFloat64(o, true);
    o += 8;
    return x;
  };
  g.sinceOnset = next();
  g.streak = next();
  g.glow = next();
  g.idle = next();
  g.rawMuzzle = next();
  g.full = next();
  g.started = next();
  for (const a of [g.out, g.trough, g.x, g.y, g.radius]) for (let k = 0; k < n; k++) a[k] = next();
  return true;
}
