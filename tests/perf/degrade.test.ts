// The degradation latch (task 1.3; plan: "Performance", Degradation latch):
// pure and one-way, triggered by the rolling DEGRADE_WINDOW_MS work-time p95
// against the tier's budget; off in lockstep and in the Session.

import { describe, expect, it } from 'vitest';
import { DEGRADE_LEVERS, DEGRADE_MAX, leverActive } from '../../src/core/options.ts';
import { createDegradeLatch, degradeBudgetMs, feedWork, rollingP95, type DegradeLatch } from '../../src/core/perf/degrade.ts';
import { selectTier } from '../../src/core/sim/loop.ts';
import { DEGRADE_BIN_MS, DEGRADE_BUDGET_MS, DEGRADE_BUDGET_TIER30_MS, DEGRADE_PERCENTILE, DEGRADE_WINDOW_MS, DT_MS } from '../../src/core/tuning.ts';

const BUDGET = DEGRADE_BUDGET_MS;
const SLOW = BUDGET + 2;
const FAST = BUDGET / 2;

/** Feeds frames every DT_MS from t0 for `ms`, work from `work(i)`; returns the times the latch changed. */
function run(l: DegradeLatch, t0: number, ms: number, work: (i: number) => number, opts: { disturbed?: (i: number) => boolean; hold?: (i: number) => boolean } = {}): number[] {
  const changes: number[] = [];
  const n = Math.round(ms / DT_MS);
  for (let i = 0; i < n; i++) {
    const t = t0 + i * DT_MS;
    if (feedWork(l, t, work(i), BUDGET, opts.disturbed?.(i) ?? false, opts.hold?.(i) ?? false)) changes.push(t);
  }
  return changes;
}

describe('degradeBudgetMs', () => {
  it('is the work budget of the pacing tier', () => {
    for (const tier of [60, 120, 'acc'] as const) expect(degradeBudgetMs(tier)).toBe(DEGRADE_BUDGET_MS);
    expect(degradeBudgetMs(30)).toBe(DEGRADE_BUDGET_TIER30_MS);
  });
});

describe('the degradation latch', () => {
  it('never moves while work stays within budget', () => {
    const l = createDegradeLatch(true);
    expect(run(l, 0, 4 * DEGRADE_WINDOW_MS, () => FAST)).toEqual([]);
    expect(l.step).toBe(0);
  });

  it('engages the next lever once a full window’s p95 is over budget, not before', () => {
    const l = createDegradeLatch(true);
    const changes = run(l, 1000, 2 * DEGRADE_WINDOW_MS, () => SLOW);
    expect(changes[0]! - 1000).toBeGreaterThanOrEqual(DEGRADE_WINDOW_MS - DT_MS);
    expect(changes[0]! - 1000).toBeLessThanOrEqual(DEGRADE_WINDOW_MS + DT_MS);
    expect(l.step).toBeGreaterThanOrEqual(1);
  });

  it('judges the p95: a few slow frames do not trigger, enough of them do', () => {
    const under = Math.floor((1 - DEGRADE_PERCENTILE) * 100) - 1; // slow frames per 100
    const over = Math.ceil((1 - DEGRADE_PERCENTILE) * 100) + 1;
    const a = createDegradeLatch(true);
    expect(run(a, 0, 3 * DEGRADE_WINDOW_MS, (i) => (i % 100 < under ? SLOW : FAST))).toEqual([]);
    const b = createDegradeLatch(true);
    expect(run(b, 0, 3 * DEGRADE_WINDOW_MS, (i) => (i % 100 < over ? SLOW : FAST)).length).toBeGreaterThan(0);
  });

  it('is one-way: each lever needs a fresh window of evidence, it never steps back, and the trigger after the last lever exhausts it', () => {
    const l = createDegradeLatch(true);
    const changes = run(l, 0, (DEGRADE_MAX + 2) * DEGRADE_WINDOW_MS, () => SLOW);
    expect(changes.length).toBe(DEGRADE_MAX + 1);
    for (let i = 1; i < changes.length; i++) expect(changes[i]! - changes[i - 1]!).toBeGreaterThanOrEqual(DEGRADE_WINDOW_MS - DT_MS);
    expect(l.step).toBe(DEGRADE_MAX);
    expect(l.exhausted).toBe(true);
    expect(selectTier(60, DT_MS, { latchExhausted: l.exhausted, forceTier30: false })).toBe(30);
    expect(run(l, 10 * DEGRADE_WINDOW_MS, 3 * DEGRADE_WINDOW_MS, () => FAST)).toEqual([]);
    expect(l.step).toBe(DEGRADE_MAX);
  });

  it('step k engages the first k levers, named in order', () => {
    expect(DEGRADE_LEVERS).toEqual(['degrade.rangeCut', 'degrade.cellLight']);
    const l = createDegradeLatch(true);
    run(l, 0, DEGRADE_WINDOW_MS + 100, () => SLOW);
    expect(leverActive(l.step, 'degrade.rangeCut')).toBe(true);
    expect(leverActive(l.step, 'degrade.cellLight')).toBe(false);
  });

  it('ignores disturbed frames (after a resume)', () => {
    const l = createDegradeLatch(true);
    expect(run(l, 0, 3 * DEGRADE_WINDOW_MS, (i) => (i % 3 === 0 ? SLOW : FAST), { disturbed: (i) => i % 3 === 0 })).toEqual([]);
    expect(rollingP95(l)).toBeLessThanOrEqual(BUDGET);
  });

  it('after a pause the window starts afresh: one slow frame after the resume never engages a lever', () => {
    // [gap, whether the resume frame was flagged disturbed]: a long gap empties the window even unflagged;
    // a gap shorter than the window leaves a few stale samples, so it is the flagged resume that restarts it.
    const cases = [[60_000, true], [60_000, false], [DEGRADE_WINDOW_MS - 3 * DT_MS, true]] as const;
    for (const [gap, flagged] of cases) {
      const l = createDegradeLatch(true);
      expect(run(l, 0, 1000, () => FAST)).toEqual([]);
      const t = 1000 + gap;
      expect(feedWork(l, t, FAST, BUDGET, flagged, false)).toBe(false);
      expect(feedWork(l, t + DT_MS, SLOW * 3, BUDGET, false, false), `gap ${gap}, disturbed ${flagged}`).toBe(false);
      expect(l.step).toBe(0);
      // A full fresh window of slow frames still engages.
      expect(run(l, t + 2 * DT_MS, DEGRADE_WINDOW_MS + 2 * DT_MS, () => SLOW).length).toBeGreaterThan(0);
    }
  });

  it('holds a step change while `hold` is set (an active hitscan warning) and applies it once clear', () => {
    const l = createDegradeLatch(true);
    const holdUntil = Math.round((2 * DEGRADE_WINDOW_MS) / DT_MS);
    const changes = run(l, 0, 3 * DEGRADE_WINDOW_MS, () => SLOW, { hold: (i) => i < holdUntil });
    expect(changes[0]).toBeCloseTo(holdUntil * DT_MS, 6);
  });

  it('a disabled latch (lockstep, the Session) never moves', () => {
    const l = createDegradeLatch(false);
    expect(run(l, 0, 5 * DEGRADE_WINDOW_MS, () => SLOW * 10)).toEqual([]);
    expect(l.step).toBe(0);
    expect(l.exhausted).toBe(false);
  });

  it('the p95 rolls: samples older than DEGRADE_WINDOW_MS drop out', () => {
    const l = createDegradeLatch(false);
    run(l, 0, DEGRADE_WINDOW_MS, () => SLOW);
    expect(rollingP95(l)).toBeGreaterThan(BUDGET);
    run(l, DEGRADE_WINDOW_MS, DEGRADE_WINDOW_MS + 100, () => FAST);
    expect(rollingP95(l)).toBeLessThanOrEqual(BUDGET);
  });
});

describe('feedWork compares in whole bins (allocation-free per frame), exactly as rollingP95', () => {
  it('engages exactly when the window p95 exceeds the budget, at every bin around it (tier budgets, and budgets a bin product overshoots)', () => {
    const outcomes = new Set<boolean>();
    // 0.3 and 0.7: 3 · 0.1 and 7 · 0.1 come out a ulp above them, so a bin count rounded from the budget would be wrong.
    for (const budget of [DEGRADE_BUDGET_MS, DEGRADE_BUDGET_TIER30_MS, 0.3, 0.7]) {
      for (let k = -30; k <= 30; k++) {
        const ms = budget + (k * DEGRADE_BIN_MS) / 3;
        const probe = createDegradeLatch(true);
        feedWork(probe, 0, ms, budget, false, false);
        const expected = rollingP95(probe) > budget;
        const l = createDegradeLatch(true);
        for (let t = 0; t <= DEGRADE_WINDOW_MS + DT_MS; t += DT_MS) feedWork(l, t, ms, budget, false, false);
        expect(l.step > 0, `budget ${budget}, ${ms} ms`).toBe(expected);
        outcomes.add(expected);
      }
    }
    expect([...outcomes].sort()).toEqual([false, true]);
  });
});
