// Tick pacing: a pure accumulator plus pace(), driven by an injected clock.
//
// src/web/main.ts owns rAF and calls pace(state, rafT, P, tier) once per rAF,
// with the rAF timestamp (ms) and P, the median rAF delta over the first
// PACE_MEASURE_MS after Start (no rAF runs before Start: main.ts).
// The result says how many fixed 60 Hz ticks to run (0..MAX_TICKS_PER_FRAME),
// whether to typeset (once, at the latest tick) and whether to present.
// No rAF, no DOM, no wall clock: tests drive it with fake timestamps.
//
//   60    n = min(MAX, max(1, round(Δ/P))); typeset and present every rAF.
//   120   1 tick every 2 vsyncs (missed vsyncs counted by round(Δ/P)); every rAF
//         presents, and the one in between re-presents without a typeset.
//   30    acc += Δ; present when acc ≥ 1.5·P60, running n = min(MAX, max(2, round(acc/P60)))
//         ticks and paying them out of acc; other rAFs do nothing. On a 60 Hz display
//         this is every second vsync with 2 ticks; on any other it averages 60 ticks/s
//         at about 30 presents/s (the old t − lastPresentT rule ran 80 ticks/s at 120 Hz).
//   acc   the accumulator for any other display: n = floor(acc/DT), capped.
// Elapsed time beyond MAX_TICKS_PER_FRAME is dropped, not owed, and counted in
// droppedTicks. The first rAF after create or resume() is primed: it records the
// timestamp, runs 0 ticks and re-presents.

import {
  DT_MS,
  MAX_TICKS_PER_FRAME,
  PACE_TIER_TOLERANCE,
  TIER30_MIN_TICKS,
  TIER30_PRESENT_FACTOR,
} from '../tuning.ts';

export type PacingTier = 120 | 60 | 30 | 'acc';

export interface PaceResult {
  ticks: number;
  typeset: boolean;
  present: boolean;
}

export interface LoopState {
  /** The next pace() call is a primed frame. */
  primed: boolean;
  lastT: number;
  lastPresentT: number;
  /** Accumulated ms not yet turned into ticks (acc and 30 tiers). */
  acc: number;
  /** Vsyncs not yet turned into ticks (120 tier). */
  vsyncPhase: number;
  /** Ticks dropped by the catch-up cap since creation. */
  droppedTicks: number;
  /** The reused result of the last pace() call (no allocation per frame). */
  readonly result: PaceResult;
}

/**
 * Floating-point slack for the accumulator: rAF timestamps are large numbers, so
 * Δ can come out a few ulps short of a whole tick. 1e-6 ms is far below any real jitter.
 */
const ACC_EPS_MS = 1e-6;

const P120_MS = 1000 / 120;

export function createLoopState(): LoopState {
  return { primed: true, lastT: 0, lastPresentT: 0, acc: 0, vsyncPhase: 0, droppedTicks: 0, result: { ticks: 0, typeset: false, present: false } };
}

/** Call on every resume (and after any pause): the next frame is primed and nothing is owed. */
export function resume(state: LoopState): void {
  state.primed = true;
  state.acc = 0;
  state.vsyncPhase = 0;
}

/**
 * Caps state.result.ticks at MAX_TICKS_PER_FRAME, counting the rest as dropped.
 * The tick count lives in the result, not in an argument: pace runs once a
 * frame, often below the optimizing tier, where a double call argument (a
 * Math.round result) is boxed.
 */
function capTicks(state: LoopState): void {
  const r = state.result;
  if (r.ticks <= MAX_TICKS_PER_FRAME) return;
  state.droppedTicks += r.ticks - MAX_TICKS_PER_FRAME;
  r.ticks = MAX_TICKS_PER_FRAME;
}

/** Sets the result's typeset and present flags (its ticks are already set) and returns it. */
function flags(state: LoopState, typeset: boolean, present: boolean): PaceResult {
  const r = state.result;
  r.typeset = typeset;
  r.present = present;
  return r;
}

/**
 * Decides one rAF. Mutates `state` and returns `state.result`, which is valid
 * until the next call.
 */
export function pace(state: LoopState, rafT: number, P: number, tier: PacingTier): PaceResult {
  const r = state.result;
  if (state.primed) {
    state.primed = false;
    state.lastT = rafT;
    state.lastPresentT = rafT;
    r.ticks = 0;
    return flags(state, false, true);
  }
  const delta = rafT - state.lastT;
  state.lastT = rafT;
  switch (tier) {
    case 60: {
      r.ticks = Math.max(1, Math.round(delta / P));
      capTicks(state);
      return flags(state, true, true);
    }
    case 120: {
      state.vsyncPhase += Math.max(1, Math.round(delta / P));
      const due = Math.floor(state.vsyncPhase / 2);
      state.vsyncPhase -= 2 * due;
      r.ticks = due;
      capTicks(state);
      return flags(state, r.ticks > 0, true);
    }
    case 30: {
      // Timed on accumulated time, not on the gap since the last present, so the
      // sim runs 60 ticks/s on any display. acc may go negative (by < DT/2): the
      // ticks a present ran ahead of the clock are paid back before the next one.
      state.acc += delta;
      if (state.acc < TIER30_PRESENT_FACTOR * DT_MS) {
        r.ticks = 0;
        return flags(state, false, false);
      }
      state.lastPresentT = rafT;
      const due = Math.max(TIER30_MIN_TICKS, Math.round(state.acc / DT_MS));
      r.ticks = due;
      capTicks(state);
      state.acc -= r.ticks * DT_MS;
      if (due > r.ticks) state.acc = Math.min(state.acc, DT_MS);
      return flags(state, true, true);
    }
    default: {
      state.acc += delta;
      const due = Math.floor((state.acc + ACC_EPS_MS) / DT_MS);
      r.ticks = due;
      capTicks(state);
      state.acc -= r.ticks * DT_MS;
      if (due > r.ticks) state.acc = Math.min(state.acc, DT_MS);
      return flags(state, r.ticks > 0, true);
    }
  }
}

/** The tier a display period selects by itself: 60, 120 or acc, never 30. */
export function measuredTier(P: number): 120 | 60 | 'acc' {
  if (Math.abs(P - DT_MS) <= PACE_TIER_TOLERANCE * DT_MS) return 60;
  if (Math.abs(P - P120_MS) <= PACE_TIER_TOLERANCE * P120_MS) return 120;
  return 'acc';
}

export interface TierSignals {
  /** The degradation latch has engaged every lever (one-way, recorded). */
  readonly latchExhausted: boolean;
  /** `?tier=30` in a preview build (the floor gate protocol). */
  readonly forceTier30: boolean;
}

/** The 30 Hz tier is entered only by latch exhaustion or an explicit request, and is one-way. */
export function selectTier(current: PacingTier, P: number, signals: TierSignals): PacingTier {
  if (current === 30 || signals.latchExhausted || signals.forceTier30) return 30;
  return measuredTier(P);
}

/**
 * P: the median of the first n rAF deltas (ms), primed frames already excluded
 * by the caller. Sorts a copy of the window. DT_MS with no samples.
 */
export function medianPeriod(deltas: Float64Array, n: number): number {
  if (n <= 0) return DT_MS;
  const s = deltas.slice(0, n).sort();
  const mid = n >> 1;
  return n % 2 === 1 ? (s[mid] ?? DT_MS) : ((s[mid - 1] ?? DT_MS) + (s[mid] ?? DT_MS)) / 2;
}
