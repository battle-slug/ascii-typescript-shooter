import { describe, expect, it } from 'vitest';
import { createLoopState, measuredTier, medianPeriod, pace, resume, selectTier, type LoopState, type PaceResult, type PacingTier } from '../../src/core/sim/loop.ts';
import * as T from '../../src/core/tuning.ts';

const P60 = T.DT_MS;
const P120 = 1000 / 120;
const P144 = 1000 / 144;

/** Drives pace() with a fake clock: primes at t0, then one call per timestamp. Results are copied. */
function drive(times: readonly number[], P: number, tier: PacingTier, state: LoopState = createLoopState()): PaceResult[] {
  return times.map((t) => ({ ...pace(state, t, P, tier) }));
}

const ticksOf = (rs: readonly PaceResult[]): number[] => rs.map((r) => r.ticks);
const sum = (xs: readonly number[]): number => xs.reduce((a, b) => a + b, 0);
const steady = (n: number, P: number, t0 = 1000): number[] => Array.from({ length: n }, (_, k) => t0 + k * P);

describe('pace(): 60 Hz tier', () => {
  it('runs 1 tick, 1 typeset and 1 present per 16.7 ms frame', () => {
    const rs = drive(steady(601, P60), P60, 60);
    expect(rs[0]).toEqual({ ticks: 0, typeset: false, present: true }); // primed
    for (const r of rs.slice(1)) expect(r).toEqual({ ticks: 1, typeset: true, present: true });
  });

  it('a missed vsync runs min(MAX_TICKS_PER_FRAME, round(delta/P)) ticks, at least 1', () => {
    for (const [mult, want] of [[0.3, 1], [1, 1], [1.4, 1], [1.6, 2], [2, 2], [3, 3], [5, T.MAX_TICKS_PER_FRAME], [40, T.MAX_TICKS_PER_FRAME]] as const) {
      const rs = drive([0, P60, P60 + mult * P60], P60, 60);
      expect(rs[2]!.ticks, `delta = ${mult}P`).toBe(Math.min(T.MAX_TICKS_PER_FRAME, want));
      expect(rs[2]!.typeset && rs[2]!.present).toBe(true);
    }
  });

  it('caps a call at MAX_TICKS_PER_FRAME and drops the backlog instead of owing it', () => {
    const s = createLoopState();
    const rs = drive([0, P60, P60 + 300, P60 + 300 + P60, P60 + 300 + 2 * P60], P60, 60, s);
    expect(ticksOf(rs)).toEqual([0, 1, T.MAX_TICKS_PER_FRAME, 1, 1]);
    expect(s.droppedTicks).toBe(18 - T.MAX_TICKS_PER_FRAME);
  });
});

describe('pace(): accumulator tier (90/144 Hz, irregular)', () => {
  it('keeps 60 ticks per second at 144 Hz with at most one typeset per rAF', () => {
    const rs = drive(steady(144 * 10 + 1, P144), P144, 'acc');
    expect(Math.abs(sum(ticksOf(rs)) - 600)).toBeLessThanOrEqual(1);
    for (const r of rs) {
      expect(r.ticks).toBeLessThanOrEqual(1);
      expect(r.typeset).toBe(r.ticks > 0);
      expect(r.present).toBe(true);
    }
  });

  it('caps a 300 ms hitch at MAX_TICKS_PER_FRAME; the backlog is not owed', () => {
    const s = createLoopState();
    const before = steady(10, P144);
    const hitchT = before.at(-1)! + 300;
    const after = steady(144, P144, hitchT + P144); // one second after the hitch
    const rs = drive([...before, hitchT, ...after], P144, 'acc', s);
    expect(rs[before.length]!.ticks).toBe(T.MAX_TICKS_PER_FRAME);
    expect(s.droppedTicks).toBeGreaterThanOrEqual(18 - T.MAX_TICKS_PER_FRAME - 1);
    const afterTicks = sum(ticksOf(rs.slice(before.length + 1)));
    expect(afterTicks).toBeGreaterThanOrEqual(59);
    expect(afterTicks).toBeLessThanOrEqual(61);
  });
});

describe('pace(): 120 Hz tier', () => {
  it('runs 1 tick and 1 typeset every 2 rAFs; the rAF in between re-presents', () => {
    const rs = drive(steady(241, P120), P120, 120).slice(1);
    expect(sum(ticksOf(rs))).toBe(120);
    rs.forEach((r, k) => {
      expect(r.present).toBe(true);
      expect(r.ticks).toBe(k % 2 === 1 ? 1 : 0);
      expect(r.typeset).toBe(r.ticks > 0);
    });
  });

  it('catches up missed vsyncs, capped', () => {
    const rs = drive([0, P120, P120 + 4 * P120, P120 + 4 * P120 + 300], P120, 120);
    expect(ticksOf(rs)).toEqual([0, 0, 2, T.MAX_TICKS_PER_FRAME]);
  });
});

describe('pace(): 30 Hz tier', () => {
  it('presents every second vsync of a 60 Hz display and runs 2 ticks per presented frame', () => {
    const rs = drive(steady(241, P60), P60, 30).slice(1);
    rs.forEach((r, k) => {
      if (k % 2 === 1) expect(r).toEqual({ ticks: T.TIER30_MIN_TICKS, typeset: true, present: true });
      else expect(r).toEqual({ ticks: 0, typeset: false, present: false });
    });
    expect(sum(ticksOf(rs))).toBe(240); // 60 ticks per second, as at every tier
  });

  it.each([
    ['120 Hz', P120],
    ['144 Hz', P144],
    ['90 Hz', 1000 / 90],
    ['75 Hz', 1000 / 75],
  ])('on a %s display it still runs 60 ± 1 ticks/s over 10 s and presents at about 30 Hz', (_name, P) => {
    const rs = drive(steady(Math.round(10_000 / P) + 1, P), P, 30).slice(1);
    expect(Math.abs(sum(ticksOf(rs)) - 600)).toBeLessThanOrEqual(1);
    const presents = rs.filter((r) => r.present).length;
    expect(presents).toBeGreaterThanOrEqual(270);
    expect(presents).toBeLessThanOrEqual(310);
    for (const r of rs) {
      expect(r.typeset).toBe(r.present);
      expect(r.present ? r.ticks >= T.TIER30_MIN_TICKS : r.ticks === 0).toBe(true);
    }
  });

  it('a late present runs min(MAX_TICKS_PER_FRAME, max(2, round(Δ/P60))) ticks', () => {
    expect(ticksOf(drive([0, 3 * P60], P60, 30))).toEqual([0, 3]);
    expect(ticksOf(drive([0, 8 * P60], P60, 30))).toEqual([0, T.MAX_TICKS_PER_FRAME]);
  });
});

describe('resume', () => {
  it('the primed frame after a resume runs 0 ticks at every tier, and no time is owed for the pause', () => {
    for (const [tier, P] of [[60, P60], [120, P120], [30, P60], ['acc', P144]] as const) {
      const s = createLoopState();
      drive(steady(20, P), P, tier, s);
      resume(s);
      const rs = drive([60_000, 60_000 + 2 * P60], P, tier, s);
      expect(rs[0]!.ticks, `tier ${tier}`).toBe(0);
      expect(rs[0]!.typeset).toBe(false);
      expect(rs[1]!.ticks, `tier ${tier}`).toBe(2);
    }
  });
});

describe('warnings stay on screen under catch-up', () => {
  /** Latest tick of each typeset frame, from a run that starts at tick 0. */
  function presentedTicks(times: readonly number[], P: number, tier: PacingTier): number[] {
    const s = createLoopState();
    const out: number[] = [];
    let tick = 0;
    for (const t of times) {
      const r = pace(s, t, P, tier);
      tick += r.ticks;
      if (r.typeset && r.present) out.push(tick);
    }
    return out;
  }
  const warnedFrames = (latest: readonly number[], start: number): number =>
    latest.filter((L) => L >= start && L < start + T.WARN_TICKS).length;

  it('sustained maximum catch-up: every phase alignment presents a WARN_TICKS warning ≥ WARN_MIN_PRESENTED times', () => {
    for (const [tier, P] of [[60, P60], [120, P120], [30, P60], ['acc', P144]] as const) {
      const times = steady(200, 50, 0); // every frame is late enough to run the maximum
      const latest = presentedTicks(times, P, tier);
      expect(latest.slice(1).every((L, i) => L - latest[i]! === T.MAX_TICKS_PER_FRAME), `tier ${tier}`).toBe(true);
      const base = latest[10]!;
      for (let offset = 0; offset < T.MAX_TICKS_PER_FRAME; offset++) {
        const start = base + 1 + offset; // the warning's first tick is tick 1, 2 or 3 of a frame
        expect(warnedFrames(latest, start), `tier ${tier} offset ${offset}`).toBeGreaterThanOrEqual(T.WARN_MIN_PRESENTED);
      }
    }
  });

  it('a single 300 ms hitch on warning tick 1 still leaves ≥ WARN_MIN_PRESENTED presents before the shot', () => {
    const before = steady(30, P60, 0);
    const hitch = before.at(-1)! + 300;
    const times = [...before, hitch, ...steady(30, P60, hitch + P60)];
    const latest = presentedTicks(times, P60, 60);
    const start = latest[before.length - 2]! + 1; // the hitch frame's first tick
    expect(warnedFrames(latest, start)).toBeGreaterThanOrEqual(T.WARN_MIN_PRESENTED);
  });
});

describe('pacing tier selection', () => {
  it('the measured tier is 60, 120 or acc, never 30, for any display period', () => {
    expect(measuredTier(P60)).toBe(60);
    expect(measuredTier(16.4)).toBe(60);
    expect(measuredTier(P120)).toBe(120);
    expect(measuredTier(P144)).toBe('acc');
    expect(measuredTier(1000 / 90)).toBe('acc');
    expect(measuredTier(1000 / 30)).toBe('acc'); // a 30 Hz display is not the 30 Hz tier
    for (let p = 1; p <= 100; p += 0.25) expect(measuredTier(p)).not.toBe(30);
  });

  it('enters 30 only by latch exhaustion or an explicit request, and never leaves it', () => {
    const none = { latchExhausted: false, forceTier30: false };
    expect(selectTier(60, P60, none)).toBe(60);
    expect(selectTier(60, 1000 / 30, none)).toBe('acc');
    expect(selectTier(60, P60, { latchExhausted: true, forceTier30: false })).toBe(30);
    expect(selectTier(120, P120, { latchExhausted: false, forceTier30: true })).toBe(30);
    expect(selectTier(30, P60, none)).toBe(30);
    expect(selectTier(30, P120, none)).toBe(30);
  });
});

describe('medianPeriod', () => {
  it('is the median of the first n rAF deltas (even n: the mean of the middle two)', () => {
    expect(medianPeriod(Float64Array.of(16.6, 16.8, 100, 16.7, 0), 4)).toBeCloseTo(16.75, 12);
    expect(medianPeriod(Float64Array.of(8.3, 8.4, 8.2), 3)).toBe(8.3);
  });

  it('falls back to DT_MS with no samples', () => {
    expect(medianPeriod(new Float64Array(4), 0)).toBe(T.DT_MS);
  });
});
