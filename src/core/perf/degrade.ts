// The degradation latch (plan: "Performance", Degradation latch): pure,
// render-only and one-way. src/web/main.ts feeds it one work-time sample per
// typeset frame; it never reads a clock itself.
//
// - Trigger: the rolling DEGRADE_PERCENTILE of work time over the last
//   DEGRADE_WINDOW_MS exceeds the tier's budget, judged once the window holds
//   a full DEGRADE_WINDOW_MS of evidence. The latch then engages the next lever
//   (step + 1; options.ts DEGRADE_LEVERS names them) and starts a fresh window,
//   so each lever is judged on frames drawn with the one before it.
// - It never steps back, so it cannot oscillate under thermal throttling.
//   Once every lever is engaged, the next trigger sets `exhausted`, and the
//   pacing drops to the 30 Hz tier (sim/loop.ts selectTier).
// - Disturbed frames (after a resume, a layout change) are not counted, and
//   they start a fresh window: evidence from before a pause never vouches for
//   the frames after it. A gap that empties the window starts one too.
// - `hold` (a tick with an active hitscan warning) defers a change until it clears.
// - Disabled (lockstep, the Session) it keeps measuring but never changes: the
//   degrade step is set explicitly there.
// The window is a ring of (t, work) plus a histogram of DEGRADE_BIN_MS bins
// updated on insert and eviction: no allocation and no sort per frame.

import { DEGRADE_MAX } from '../options.ts';
import type { PacingTier } from '../sim/loop.ts';
import { DEGRADE_BIN_MS, DEGRADE_BUDGET_MS, DEGRADE_BUDGET_TIER30_MS, DEGRADE_MAX_MS, DEGRADE_PERCENTILE, DEGRADE_WINDOW_MS } from '../tuning.ts';

/** Ring capacity: a full window at up to 400 frames a second. */
const RING = 2048;
const BINS = Math.ceil(DEGRADE_MAX_MS / DEGRADE_BIN_MS);

export interface DegradeLatch {
  readonly enabled: boolean;
  /** The degrade step: the first `step` levers are engaged. */
  step: number;
  /** Every lever was engaged and the budget was still missed: drop to tier 30. */
  exhausted: boolean;
  /** A change triggered under `hold`, waiting for it to clear. */
  pending: boolean;
  /** The start of the current window's evidence (ms), or −1 before its first sample. */
  since: number;
  readonly t: Float64Array;
  readonly bin: Uint16Array;
  head: number;
  n: number;
  readonly hist: Uint32Array;
  /** The budget topLimit was computed for (ms), or −1. */
  limitFor: number;
  /** The largest p95Top whose work time (top · DEGRADE_BIN_MS) is within limitFor. */
  topLimit: number;
}

export function createDegradeLatch(enabled: boolean, step = 0): DegradeLatch {
  return { enabled, step, exhausted: false, pending: false, since: -1, t: new Float64Array(RING), bin: new Uint16Array(RING), head: 0, n: 0, hist: new Uint32Array(BINS), limitFor: -1, topLimit: 0 };
}

/** The work budget of a pacing tier, in ms per presented frame. */
export const degradeBudgetMs = (tier: PacingTier): number => (tier === 30 ? DEGRADE_BUDGET_TIER30_MS : DEGRADE_BUDGET_MS);

const binOf = (ms: number): number => {
  const b = Math.floor(ms / DEGRADE_BIN_MS);
  return b < 0 ? 0 : b >= BINS ? BINS - 1 : b;
};

/**
 * Drops the samples at or before t − DEGRADE_WINDOW_MS (and the oldest when
 * the ring is full). Takes t, not the cut-off: a computed double passed to a
 * call the JIT does not inline is boxed, a caller's own argument is not.
 */
function evict(l: DegradeLatch, t: number): void {
  const before = t - DEGRADE_WINDOW_MS;
  while (l.n > 0) {
    const tail = (l.head - l.n + RING) % RING;
    if ((l.t[tail] ?? 0) > before && l.n < RING) return;
    const b = l.bin[tail] ?? 0;
    l.hist[b] = (l.hist[b] ?? 1) - 1;
    l.n -= 1;
  }
  // Every sample aged out (a gap longer than the window): the evidence starts again.
  l.since = -1;
}

function clearWindow(l: DegradeLatch): void {
  l.hist.fill(0);
  l.n = 0;
  l.since = -1;
}

/** The window's DEGRADE_PERCENTILE work time in ms (the top of its bin), 0 when empty. */
export function rollingP95(l: DegradeLatch): number {
  const top = p95Top(l);
  return top < 0 ? DEGRADE_MAX_MS : top * DEGRADE_BIN_MS;
}

/**
 * rollingP95 in bins: b + 1 for the DEGRADE_PERCENTILE sample's bin b, 0 when
 * empty, −1 past the last bin (DEGRADE_MAX_MS). An integer, so the per-frame
 * caller gets no boxed double back.
 */
function p95Top(l: DegradeLatch): number {
  if (l.n === 0) return 0;
  const need = Math.ceil(DEGRADE_PERCENTILE * l.n);
  let cum = 0;
  for (let b = 0; b < BINS; b++) {
    cum += l.hist[b] ?? 0;
    if (cum >= need) return b + 1;
  }
  return -1;
}

/** The largest k with k · DEGRADE_BIN_MS ≤ budgetMs, exactly as rollingP95 computes it. */
function topLimitFor(budgetMs: number): number {
  let k = Math.floor(budgetMs / DEGRADE_BIN_MS) + 2;
  while (k >= 0 && k * DEGRADE_BIN_MS > budgetMs) k--;
  return k;
}

function engage(l: DegradeLatch): void {
  if (l.step < DEGRADE_MAX) l.step += 1;
  else l.exhausted = true;
  l.pending = false;
  clearWindow(l);
}

/**
 * Feeds one frame's work time (ms) at rAF time t (ms). Returns true when the
 * step or `exhausted` changed on this frame.
 */
export function feedWork(l: DegradeLatch, t: number, workMs: number, budgetMs: number, disturbed: boolean, hold: boolean): boolean {
  if (l.exhausted) return false;
  if (l.pending && l.enabled && !hold) {
    engage(l);
    return true;
  }
  if (disturbed) {
    clearWindow(l);
    return false;
  }
  evict(l, t);
  const b = binOf(workMs);
  l.t[l.head] = t;
  l.bin[l.head] = b;
  l.head = (l.head + 1) % RING;
  l.n += 1;
  l.hist[b] = (l.hist[b] ?? 0) + 1;
  if (l.since < 0) l.since = t;
  if (!l.enabled || l.pending || t - l.since < DEGRADE_WINDOW_MS) return false;
  // rollingP95(l) <= budgetMs, compared in whole bins (feedWork runs once a frame,
  // often below the optimizing tier, where every double result is boxed).
  if (budgetMs !== l.limitFor) {
    l.limitFor = budgetMs;
    l.topLimit = topLimitFor(budgetMs);
  }
  const top = p95Top(l);
  if (top < 0 ? DEGRADE_MAX_MS <= budgetMs : top <= l.topLimit) return false;
  if (hold) {
    l.pending = true;
    return false;
  }
  engage(l);
  return true;
}
