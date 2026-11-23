// Perf run validity and gate math (plan: "Performance", origin R20). Pure:
// src/web/perf/recorder.ts and tools/perf-report.ts compute their verdicts
// with these functions, so the page and the tool always agree.
//
// A run (PERF_FORMAT JSON) is a header, the mid-run events and per-frame
// columns (rAF time, delta, total and per-phase work in ms, ticks, dropped
// ticks, pacing tier).
// - Warm-up: P is the median delta over the first WARMUP_MS; those frames are
//   excluded from the gates.
// - On time: round(delta / P) − 1 == 0. Mid tier ≥ 95% at P = 16.7 ms; floor
//   ≥ 99% at the 30 Hz tier, P = 33.3 ms.
// - Headroom: work p95 ≤ 11 ms (mid), p99 ≤ 22 ms (floor).
// - Every 1-minute window must pass both. A mid-tier run that drops to tier 30 fails.
// - INVALID: requested tier 60 with P ≈ 33 ms and work p50 < 16 ms (Low Power
//   Mode, thermal mitigation, an untouched iframe, Energy Saver); a framed page;
//   a visibility, DPR or size change mid-run; a pause mid-run (the `pause`
//   event: the pause dialog, the copy fallback, a lost WebGL context or a
//   hidden page paused the game); a dev-server build; the floor profile
//   without ?tier=30.
// - Warnings (the run's optional `warnings` log, core/perf/warn-log.ts): a
//   warning whose shot landed after fewer than WARN_MIN_PRESENTED presented
//   frames FAILs the run (plan: "Actor channel"); a cancelled one is not judged.
// - Timer granularity ≥ COARSE_TIMER_MS: per-phase results are means only, over
//   ≥ MIN_PHASE_FRAMES frames. Total work and deltas keep their percentile gates.

import { PACE_MEASURE_MS, PACE_TIER_TOLERANCE, WARN_MIN_PRESENTED } from '../tuning.ts';

export const PERF_FORMAT = 'perf-v1';
/** The warm-up that measures P (the pacing loop's own measurement window). */
export const WARMUP_MS = PACE_MEASURE_MS;
export const WINDOW_MS = 60_000;
export const COARSE_TIMER_MS = 0.5;
export const MIN_PHASE_FRAMES = 600;
/** Back-to-back reads for the timer-granularity probe. */
export const TIMER_PROBE_READS = 2000;

export const PHASES = Object.freeze(['sim', 'cast', 'typeset', 'upload', 'submit'] as const);
export type Phase = (typeof PHASES)[number];
export const FRAME_COLUMNS = Object.freeze(['t', 'delta', 'work', ...PHASES, 'ticks', 'dropped', 'tier'] as const);
export type FrameColumn = (typeof FRAME_COLUMNS)[number];

export type BuildKind = 'dev' | 'preview' | 'production';
export type Profile = 'mid' | 'floor';

export interface PerfHeader {
  readonly build: BuildKind;
  readonly requestedTier: 60 | 30;
  readonly timerGranularityMs: number;
  readonly crossOriginIsolated: boolean;
  readonly topIsSelf: boolean;
  readonly dpr: number;
  readonly devW: number;
  readonly devH: number;
  readonly layout: string;
  readonly userAgent: string;
}

/** The mid-run event kinds, in the recorder's storage order (append only). */
export const PERF_EVENT_KINDS = Object.freeze(['visibility', 'dpr', 'resize', 'tier', 'hitch', 'pause'] as const);
export type PerfEventKind = (typeof PERF_EVENT_KINDS)[number];

/**
 * The kinds that make a run INVALID whenever they come (invalidReasons): a visibility, DPR or size change, and a pause. The
 * recorder keeps them apart from its hitch log, so a full log never drops one.
 */
export const VOIDING_EVENT_KINDS: readonly PerfEventKind[] = Object.freeze(['visibility', 'dpr', 'resize', 'pause']);

/** True for a kind in VOIDING_EVENT_KINDS. */
export const voidsRun = (kind: PerfEventKind): boolean => VOIDING_EVENT_KINDS.includes(kind);

export interface PerfEvent {
  /** rAF time, ms. */
  readonly t: number;
  /** `pause`: the game was paused mid-run, valued by its reason's bit (core/sim/pause.ts Pause: hidden 1, ctxLost 2, user 4, modal 16). */
  readonly kind: PerfEventKind;
  readonly value: number;
}

export type PerfFrames = { readonly n: number } & { readonly [K in FrameColumn]: readonly number[] };

/** The per-warning log, by warning id (ascending): presented frames, and 1 if its shot landed. */
export interface PerfWarnings {
  readonly id: readonly number[];
  readonly presented: readonly number[];
  readonly fired: readonly number[];
}

export interface PerfRun {
  readonly format: typeof PERF_FORMAT;
  readonly header: PerfHeader;
  readonly events: readonly PerfEvent[];
  readonly frames: PerfFrames;
  /** Absent in runs exported before the warning log. */
  readonly warnings?: PerfWarnings;
}

/** The ids of the warnings whose shot landed after fewer than `min` presented frames. */
export function shortWarnings(w: PerfWarnings | undefined, min: number = WARN_MIN_PRESENTED): number[] {
  const out: number[] = [];
  if (w === undefined) return out;
  for (let k = 0; k < w.id.length; k++) if (w.fired[k] === 1 && (w.presented[k] ?? 0) < min) out.push(w.id[k] ?? 0);
  return out;
}

export interface Gate {
  readonly tier: 60 | 30;
  /** The nominal display period of the profile. */
  readonly P: number;
  readonly onTimeMin: number;
  readonly workPct: number;
  readonly workMaxMs: number;
}

export const GATES: { readonly [K in Profile]: Gate } = Object.freeze({
  mid: Object.freeze({ tier: 60, P: 1000 / 60, onTimeMin: 0.95, workPct: 95, workMaxMs: 11 }),
  floor: Object.freeze({ tier: 30, P: 2000 / 60, onTimeMin: 0.99, workPct: 99, workMaxMs: 22 }),
} as const);

/** INVALID when P is within this of 33.3 ms at requested tier 60 and work p50 is under LOW_POWER_WORK_MS. */
const P33 = 2000 / 60;
const LOW_POWER_WORK_MS = 16;

// ---------------------------------------------------------------------------
// Small statistics

/**
 * The smallest positive difference over `reads` back-to-back clock reads
 * (performance.now in the page), or Infinity if the clock never moved.
 */
export function probeTimerGranularity(now: () => number, reads: number = TIMER_PROBE_READS): number {
  let best = Infinity;
  let prev = now();
  for (let i = 1; i < reads; i++) {
    const t = now();
    const d = t - prev;
    if (d > 0 && d < best) best = d;
    prev = t;
  }
  return best;
}

/** Nearest-rank percentile (0..100) of values[from, to), on a sorted copy. NaN when empty. */
export function percentile(values: ArrayLike<number>, p: number, from = 0, to: number = values.length): number {
  const n = to - from;
  if (n <= 0) return NaN;
  const s = Float64Array.from({ length: n }, (_, i) => values[from + i] ?? 0).sort();
  const rank = Math.min(n - 1, Math.max(0, Math.ceil((p / 100) * n) - 1));
  return s[rank] ?? NaN;
}

function mean(values: ArrayLike<number>, from: number, to: number): number {
  if (to <= from) return NaN;
  let sum = 0;
  for (let i = from; i < to; i++) sum += values[i] ?? 0;
  return sum / (to - from);
}

/** A fixed-bin histogram: adding a sample allocates nothing (the page's live view). */
export interface Histogram {
  readonly binMs: number;
  readonly counts: Uint32Array;
  /** Samples at or above the last bin. */
  over: number;
  n: number;
}

export const createHistogram = (maxMs: number, binMs: number): Histogram => ({ binMs, counts: new Uint32Array(Math.ceil(maxMs / binMs)), over: 0, n: 0 });

export function addSample(h: Histogram, ms: number): void {
  const b = Math.floor(ms / h.binMs);
  if (b >= h.counts.length) h.over += 1;
  else h.counts[b < 0 ? 0 : b] = (h.counts[b < 0 ? 0 : b] ?? 0) + 1;
  h.n += 1;
}

/** The upper edge of the bin holding the nearest-rank percentile (Infinity if it is in `over`). */
export function histogramPercentile(h: Histogram, p: number): number {
  if (h.n === 0) return NaN;
  const rank = Math.min(h.n, Math.max(1, Math.ceil((p / 100) * h.n)));
  let seen = 0;
  for (let b = 0; b < h.counts.length; b++) {
    seen += h.counts[b] ?? 0;
    if (seen >= rank) return (b + 1) * h.binMs;
  }
  return Infinity;
}

// ---------------------------------------------------------------------------
// Verdicts

export interface WindowResult {
  /** Start and end, ms after the run's origin. */
  readonly start: number;
  readonly end: number;
  readonly frames: number;
  readonly onTime: number;
  readonly workP: number;
  readonly pass: boolean;
}

export interface PhaseResult {
  /** null when there are too few frames for a coarse timer's mean. */
  readonly mean: number | null;
  /** The profile's percentile; null with a coarse timer. */
  readonly p: number | null;
}

export interface PerfVerdict {
  readonly verdict: 'PASS' | 'FAIL' | 'INVALID';
  readonly profile: Profile;
  readonly reasons: readonly string[];
  /** The median delta over the warm-up. */
  readonly P: number;
  readonly frames: number;
  readonly onTime: number;
  readonly workPct: number;
  readonly workP: number;
  readonly windows: readonly WindowResult[];
  readonly phases: { readonly [K in Phase]: PhaseResult };
  readonly coarseTimer: boolean;
  readonly droppedTicks: number;
  /** The warning log's summary: warnings logged, fired, and the fired ones presented on fewer than WARN_MIN_PRESENTED frames. */
  readonly warnings: { readonly logged: number; readonly fired: number; readonly short: readonly number[] };
}

const onTimeFraction = (delta: readonly number[], P: number, from: number, to: number): number => {
  if (to <= from) return NaN;
  let ok = 0;
  for (let i = from; i < to; i++) if (Math.round((delta[i] ?? 0) / P) - 1 === 0) ok++;
  return ok / (to - from);
};

const round3 = (x: number): number => Math.round(x * 1000) / 1000;

/** The run's validity problems (empty when valid). */
export function invalidReasons(run: PerfRun, profile: Profile, P: number, workP50: number): string[] {
  const h = run.header;
  const out: string[] = [];
  if (h.build === 'dev') out.push('a dev-server build (perf runs use preview builds)');
  if (!h.topIsSelf) out.push('the page ran in a frame (top !== self)');
  for (const e of run.events) {
    if (voidsRun(e.kind)) {
      out.push(e.kind === 'pause' ? `a pause mid-run at ${round3(e.t)} ms` : `a ${e.kind} change mid-run at ${round3(e.t)} ms`);
      break;
    }
  }
  if (h.requestedTier === 60 && Math.abs(P - P33) <= PACE_TIER_TOLERANCE * P33 && workP50 < LOW_POWER_WORK_MS) {
    out.push(`P ≈ 33 ms (${round3(P)} ms) with work p50 ${round3(workP50)} ms under ${LOW_POWER_WORK_MS} ms at requested tier 60: Low Power Mode, thermal mitigation, an untouched iframe or Energy Saver`);
  }
  if (h.requestedTier !== GATES[profile].tier) out.push(`the ${profile} profile needs requested tier ${GATES[profile].tier} (got ${h.requestedTier})`);
  return out;
}

export function evaluateRun(run: PerfRun, profile: Profile): PerfVerdict {
  const gate = GATES[profile];
  const f = run.frames;
  const n = f.n;
  const origin = n > 0 ? (f.t[0] ?? 0) - (f.delta[0] ?? 0) : 0;
  let w0 = 0;
  while (w0 < n && (f.t[w0] ?? 0) - origin < WARMUP_MS) w0++;
  const P = w0 > 0 ? percentile(f.delta, 50, 0, w0) : percentile(f.delta, 50);
  const workP50 = percentile(f.work, 50, w0, n);
  const reasons = invalidReasons(run, profile, P, workP50);
  const coarse = run.header.timerGranularityMs >= COARSE_TIMER_MS;

  const onTime = onTimeFraction(f.delta, P, w0, n);
  const workP = percentile(f.work, gate.workPct, w0, n);
  const windows: WindowResult[] = [];
  for (let i = w0, start = WARMUP_MS; i < n; start += WINDOW_MS) {
    let j = i;
    while (j < n && (f.t[j] ?? 0) - origin < start + WINDOW_MS) j++;
    const last = (f.t[j - 1] ?? 0) - origin;
    if (j > i && last - start >= WINDOW_MS / 2) {
      const wOn = onTimeFraction(f.delta, P, i, j);
      const wP = percentile(f.work, gate.workPct, i, j);
      windows.push({ start, end: start + WINDOW_MS, frames: j - i, onTime: wOn, workP: wP, pass: wOn >= gate.onTimeMin && wP <= gate.workMaxMs });
    }
    i = j;
  }
  const phases = {} as { [K in Phase]: PhaseResult };
  for (const ph of PHASES) {
    const enough = n - w0 >= MIN_PHASE_FRAMES;
    phases[ph] = { mean: coarse && !enough ? null : mean(f[ph], w0, n), p: coarse ? null : percentile(f[ph], gate.workPct, w0, n) };
  }
  let dropped = 0;
  for (let i = 0; i < n; i++) dropped += f.dropped[i] ?? 0;

  const fails: string[] = [];
  if (n - w0 <= 0) fails.push('no frames after the warm-up');
  if (Math.abs(P - gate.P) > PACE_TIER_TOLERANCE * gate.P) fails.push(`P ${round3(P)} ms is not the ${profile} profile's ${round3(gate.P)} ms`);
  if (!(onTime >= gate.onTimeMin)) fails.push(`on-time frames ${round3(onTime * 100)}% < ${gate.onTimeMin * 100}%`);
  if (!(workP <= gate.workMaxMs)) fails.push(`work p${gate.workPct} ${round3(workP)} ms > ${gate.workMaxMs} ms`);
  if (windows.length === 0) fails.push('no complete 1-minute window (gate runs last 10 minutes)');
  const badWindows = windows.filter((w) => !w.pass);
  if (badWindows.length > 0) fails.push(`${badWindows.length} 1-minute window(s) fail (first at ${badWindows[0]?.start} ms)`);
  if (profile === 'mid') {
    for (let i = 0; i < n; i++) {
      if (f.tier[i] === 30) {
        fails.push(`the run dropped to tier 30 at frame ${i}`);
        break;
      }
    }
  }
  const short = shortWarnings(run.warnings);
  if (short.length > 0) fails.push(`${short.length} warning(s) presented on fewer than ${WARN_MIN_PRESENTED} frames before the shot (ids ${short.slice(0, 8).join(', ')}${short.length > 8 ? ', …' : ''})`);
  let firedN = 0;
  for (const x of run.warnings?.fired ?? []) firedN += x === 1 ? 1 : 0;
  const verdict = reasons.length > 0 ? 'INVALID' : fails.length > 0 ? 'FAIL' : 'PASS';
  return {
    verdict,
    profile,
    reasons: reasons.length > 0 ? reasons : fails,
    P,
    frames: n - w0,
    onTime,
    workPct: gate.workPct,
    workP,
    windows,
    phases,
    coarseTimer: coarse,
    droppedTicks: dropped,
    warnings: { logged: run.warnings?.id.length ?? 0, fired: firedN, short },
  };
}

// ---------------------------------------------------------------------------
// Parsing an exported run

export type PerfParse = { readonly ok: true; readonly run: PerfRun } | { readonly ok: false; readonly reason: string };

const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

export function parsePerfRun(text: string): PerfParse {
  let v: unknown;
  try {
    v = JSON.parse(text);
  } catch {
    return { ok: false, reason: 'not JSON' };
  }
  if (typeof v !== 'object' || v === null) return { ok: false, reason: 'not an object' };
  const o = v as { format?: unknown; header?: unknown; events?: unknown; frames?: unknown };
  if (o.format !== PERF_FORMAT) return { ok: false, reason: `format must be ${PERF_FORMAT}` };
  const h = o.header as Record<string, unknown> | null;
  if (typeof h !== 'object' || h === null) return { ok: false, reason: 'missing header' };
  if (h['build'] !== 'dev' && h['build'] !== 'preview' && h['build'] !== 'production') return { ok: false, reason: 'header.build' };
  if (h['requestedTier'] !== 60 && h['requestedTier'] !== 30) return { ok: false, reason: 'header.requestedTier' };
  for (const k of ['timerGranularityMs', 'dpr', 'devW', 'devH']) if (!isNum(h[k]) && !(k === 'timerGranularityMs' && h[k] === null)) return { ok: false, reason: `header.${k}` };
  for (const k of ['crossOriginIsolated', 'topIsSelf']) if (typeof h[k] !== 'boolean') return { ok: false, reason: `header.${k}` };
  for (const k of ['layout', 'userAgent']) if (typeof h[k] !== 'string') return { ok: false, reason: `header.${k}` };
  if (!Array.isArray(o.events)) return { ok: false, reason: 'events must be an array' };
  for (const e of o.events as unknown[]) {
    const ev = e as Record<string, unknown> | null;
    if (typeof ev !== 'object' || ev === null || !isNum(ev['t']) || !isNum(ev['value']) || !(PERF_EVENT_KINDS as readonly string[]).includes(String(ev['kind']))) {
      return { ok: false, reason: 'bad event' };
    }
  }
  const f = o.frames as Record<string, unknown> | null;
  if (typeof f !== 'object' || f === null || !isNum(f['n']) || !Number.isInteger(f['n']) || f['n'] < 0) return { ok: false, reason: 'frames.n' };
  for (const c of FRAME_COLUMNS) {
    const col = f[c];
    if (!Array.isArray(col) || col.length !== f['n'] || !col.every(isNum)) return { ok: false, reason: `frames.${c} must be ${String(f['n'])} numbers` };
  }
  const w = (v as { warnings?: unknown }).warnings;
  if (w !== undefined) {
    const wl = w as Record<string, unknown> | null;
    const isCount = (x: unknown): boolean => isNum(x) && Number.isInteger(x) && x >= 0;
    if (typeof wl !== 'object' || wl === null) return { ok: false, reason: 'warnings' };
    const id = wl['id'];
    if (!Array.isArray(id) || !id.every(isCount)) return { ok: false, reason: 'warnings.id' };
    for (const k of ['presented', 'fired']) {
      const col = wl[k];
      if (!Array.isArray(col) || col.length !== id.length || !col.every(isCount) || (k === 'fired' && !col.every((x) => x === 0 || x === 1))) return { ok: false, reason: `warnings.${k}` };
    }
  }
  // JSON has no Infinity: a probe that never saw the clock move exports null.
  const header = { ...(h as unknown as PerfHeader), timerGranularityMs: isNum(h['timerGranularityMs']) ? h['timerGranularityMs'] : Infinity };
  const frames = f as unknown as PerfFrames;
  const run: PerfRun = w === undefined ? { format: PERF_FORMAT, header, events: o.events as PerfEvent[], frames } : { format: PERF_FORMAT, header, events: o.events as PerfEvent[], frames, warnings: w as PerfWarnings };
  return { ok: true, run };
}
