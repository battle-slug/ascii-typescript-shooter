// Tick pacing: a pure accumulator plus pace(), driven by an injected clock.
//
// src/web/main.ts owns rAF and calls pace(state, rafT, P, tier) once per rAF,
// with the rAF timestamp (ms) and P, the median rAF delta measured after boot.
// The result says how many fixed 60 Hz ticks to run (0..MAX_TICKS_PER_FRAME),
// whether to typeset (once, at the latest tick) and whether to present.
// No rAF, no DOM, no wall clock: tests drive it with fake timestamps.
//
//   60    n = min(MAX, max(1, round(Δ/P))); typeset and present every rAF.
//   120   1 tick every 2 vsyncs (missed vsyncs counted by round(Δ/P)); every rAF
//         presents, and the one in between re-presents without a typeset.
//   30    present when t − lastPresentT ≥ 1.5·P60, running
//         n = min(MAX, max(2, round((t − lastPresentT)/P60))) ticks; other rAFs do nothing.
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
  /** Accumulated ms (acc tier). */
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

function capped(state: LoopState, n: number): number {
  if (n <= MAX_TICKS_PER_FRAME) return n;
  state.droppedTicks += n - MAX_TICKS_PER_FRAME;
  return MAX_TICKS_PER_FRAME;
}

function set(state: LoopState, ticks: number, typeset: boolean, present: boolean): PaceResult {
  const r = state.result;
  r.ticks = ticks;
  r.typeset = typeset;
  r.present = present;
  return r;
}

/**
 * Decides one rAF. Mutates `state` and returns `state.result`, which is valid
 * until the next call.
 */
export function pace(state: LoopState, rafT: number, P: number, tier: PacingTier): PaceResult {
  if (state.primed) {
    state.primed = false;
    state.lastT = rafT;
    state.lastPresentT = rafT;
    return set(state, 0, false, true);
  }
  const delta = rafT - state.lastT;
  state.lastT = rafT;
  switch (tier) {
    case 60: {
      const n = capped(state, Math.max(1, Math.round(delta / P)));
      return set(state, n, true, true);
    }
    case 120: {
      state.vsyncPhase += Math.max(1, Math.round(delta / P));
      const due = Math.floor(state.vsyncPhase / 2);
      state.vsyncPhase -= 2 * due;
      const n = capped(state, due);
      return set(state, n, n > 0, true);
    }
    case 30: {
      const since = rafT - state.lastPresentT;
      if (since < TIER30_PRESENT_FACTOR * DT_MS) return set(state, 0, false, false);
      state.lastPresentT = rafT;
      const n = capped(state, Math.max(TIER30_MIN_TICKS, Math.round(since / DT_MS)));
      return set(state, n, true, true);
    }
    default: {
      state.acc += delta;
      const due = Math.floor((state.acc + ACC_EPS_MS) / DT_MS);
      const n = capped(state, due);
      state.acc -= n * DT_MS;
      if (due > n) state.acc = Math.min(state.acc, DT_MS);
      return set(state, n, n > 0, true);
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
