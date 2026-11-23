// Perf run validity and gate math (src/core/perf/stats.ts), shared by the
// page's recorder and tools/perf-report.ts. Synthetic runs only: Node never
// asserts real timing.

import { describe, expect, it } from 'vitest';
import {
  addSample,
  COARSE_TIMER_MS,
  createHistogram,
  evaluateRun,
  histogramPercentile,
  parsePerfRun,
  PERF_EVENT_KINDS,
  percentile,
  probeTimerGranularity,
  VOIDING_EVENT_KINDS,
  voidsRun,
  WARMUP_MS,
  WINDOW_MS,
} from '../../src/core/perf/stats.ts';
import { run } from './synthetic.ts';

describe('probeTimerGranularity', () => {
  it('is the smallest positive difference between back-to-back reads', () => {
    let t = 0;
    expect(probeTimerGranularity(() => (t += 0.1))).toBeCloseTo(0.1, 9);
    let k = 0;
    expect(probeTimerGranularity(() => Math.floor(k++ / 7))).toBe(1); // a 1 ms clock read 7 times a tick
    expect(probeTimerGranularity(() => 5)).toBe(Infinity);
  });

  it('reads the clock 2,000 times by default', () => {
    let n = 0;
    probeTimerGranularity(() => n++);
    expect(n).toBe(2000);
  });
});

describe('percentile and histograms', () => {
  it('percentile is nearest-rank on a sorted copy', () => {
    const v = [5, 1, 4, 2, 3];
    expect(percentile(v, 50)).toBe(3);
    expect(percentile(v, 95)).toBe(5);
    expect(percentile(v, 0)).toBe(1);
    expect(v).toEqual([5, 1, 4, 2, 3]);
    expect(percentile([], 50)).toBeNaN();
  });

  it('a histogram agrees with percentile to within one bin, and adding allocates nothing', () => {
    const h = createHistogram(50, 0.25);
    const xs = Array.from({ length: 1000 }, (_, i) => (i * 7919) % 400 / 10);
    for (const x of xs) addSample(h, x);
    for (const p of [50, 95, 99]) expect(Math.abs(histogramPercentile(h, p) - percentile(xs, p))).toBeLessThanOrEqual(0.25);
    addSample(h, 1e9);
    expect(h.over).toBe(1);
    expect(h.n).toBe(1001);
  });
});

describe('evaluateRun, mid tier (P = 16.7 ms)', () => {
  it('a clean run passes, with P measured over the warm-up', () => {
    const v = evaluateRun(run(), 'mid');
    expect(v.verdict).toBe('PASS');
    expect(v.P).toBeCloseTo(1000 / 60, 6);
    expect(v.onTime).toBe(1);
    expect(v.windows).toHaveLength(3);
  });

  it('fails a run too short for a 1-minute window', () => {
    const v = evaluateRun(run({ minutes: 0.25 }), 'mid');
    expect(v.verdict).toBe('FAIL');
    expect(v.reasons.join(' ')).toMatch(/window/);
  });

  it('fails below 95% on-time frames', () => {
    const v = evaluateRun(run({ delta: (i) => (i % 10 === 0 ? 2000 / 60 : 1000 / 60) }), 'mid');
    expect(v.verdict).toBe('FAIL');
    expect(v.reasons.join(' ')).toMatch(/on-time/);
  });

  it('fails on work p95 above 11 ms', () => {
    const v = evaluateRun(run({ work: (i) => (i % 10 === 0 ? 12 : 8) }), 'mid');
    expect(v.verdict).toBe('FAIL');
    expect(v.reasons.join(' ')).toMatch(/p95/);
  });

  it('fails when one 1-minute window fails although the whole run passes', () => {
    const bad = (t: number): boolean => t > WARMUP_MS + WINDOW_MS && t < WARMUP_MS + 2 * WINDOW_MS;
    const v = evaluateRun(run({ minutes: 10, work: (i, t) => (bad(t) && i % 10 === 0 ? 12 : 8) }), 'mid');
    expect(percentile(run({ minutes: 10, work: (i, t) => (bad(t) && i % 10 === 0 ? 12 : 8) }).frames.work, 95)).toBeLessThanOrEqual(11);
    expect(v.verdict).toBe('FAIL');
    expect(v.windows.filter((w) => !w.pass)).toHaveLength(1);
  });

  it('fails when a mid-tier run drops to the 30 Hz tier', () => {
    const v = evaluateRun(run({ tier: (i) => (i > 5000 ? 30 : 60) }), 'mid');
    expect(v.verdict).toBe('FAIL');
    expect(v.reasons.join(' ')).toMatch(/tier 30/);
  });
});

describe('evaluateRun, floor (30 Hz tier, P = 33.3 ms)', () => {
  it('passes at 99% on time with work p99 within 22 ms', () => {
    expect(evaluateRun(run({ P: 2000 / 60, requestedTier: 30, work: () => 20 }), 'floor').verdict).toBe('PASS');
  });

  it('fails on work p99 above 22 ms', () => {
    const v = evaluateRun(run({ P: 2000 / 60, requestedTier: 30, work: (i) => (i % 50 === 0 ? 23 : 20) }), 'floor');
    expect(v.verdict).toBe('FAIL');
    expect(v.reasons.join(' ')).toMatch(/p99/);
  });

  it('a self-paced tier-30 run with light work is never INVALID for its period', () => {
    expect(evaluateRun(run({ P: 2000 / 60, requestedTier: 30, work: () => 5 }), 'floor').verdict).toBe('PASS');
  });

  it('is INVALID unless the run requested tier 30', () => {
    expect(evaluateRun(run({ P: 2000 / 60, requestedTier: 60, work: () => 20 }), 'floor').verdict).toBe('INVALID');
  });
});

describe('validity rules', () => {
  it('P ≈ 33 ms with work p50 under 16 ms at requested tier 60 is INVALID (Low Power Mode and the like)', () => {
    const v = evaluateRun(run({ P: 2000 / 60, work: () => 9 }), 'mid');
    expect(v.verdict).toBe('INVALID');
    expect(v.reasons.join(' ')).toMatch(/33 ms/);
  });

  it('a framed page, a mid-run visibility, DPR or size change, or a dev build is INVALID', () => {
    const framed = run();
    expect(evaluateRun({ ...framed, header: { ...framed.header, topIsSelf: false } }, 'mid').verdict).toBe('INVALID');
    for (const kind of ['visibility', 'dpr', 'resize'] as const) {
      const r = run();
      expect(evaluateRun({ ...r, events: [{ t: WARMUP_MS + 5000, kind, value: 1 }] }, 'mid').verdict, kind).toBe('INVALID');
    }
    const dev = run();
    expect(evaluateRun({ ...dev, header: { ...dev.header, build: 'dev' } }, 'mid').verdict).toBe('INVALID');
  });

  it('a pause mid-run is INVALID and says so; tier and hitch events are not', () => {
    const paused = run();
    const v = evaluateRun({ ...paused, events: [{ t: WARMUP_MS + 5000, kind: 'pause', value: 1 }] }, 'mid');
    expect(v.verdict).toBe('INVALID');
    expect(v.reasons).toEqual([`a pause mid-run at ${WARMUP_MS + 5000} ms`]);
    // The control: the same run with only the events that never void a run passes.
    const logged = run();
    expect(evaluateRun({ ...logged, events: [{ t: WARMUP_MS + 5000, kind: 'tier', value: 60 }, { t: WARMUP_MS + 6000, kind: 'hitch', value: 70 }] }, 'mid').verdict).toBe('PASS');
  });

  it('a pause or a visibility change after the last frame, before the export, still makes the run INVALID: events are not filtered by time (docs/testing/device-protocol.md: export first)', () => {
    const r = run({ minutes: 10 });
    const last = r.frames.t[r.frames.n - 1] ?? 0;
    expect(evaluateRun(r, 'mid').verdict, 'the control: the same 10-minute run with no event').toBe('PASS');
    for (const kind of ['pause', 'visibility'] as const) {
      const v = evaluateRun({ ...r, events: [{ t: last + 500, kind, value: kind === 'pause' ? 1 : 0 }] }, 'mid');
      expect(v.verdict, kind).toBe('INVALID');
    }
  });

  it('every event kind is listed once, and the voiding ones are the changes and the pause', () => {
    expect(PERF_EVENT_KINDS).toEqual(['visibility', 'dpr', 'resize', 'tier', 'hitch', 'pause']);
    const voiding = PERF_EVENT_KINDS.filter((kind) => evaluateRun({ ...run(), events: [{ t: WARMUP_MS + 5000, kind, value: 1 }] }, 'mid').verdict === 'INVALID');
    expect(voiding).toEqual(['visibility', 'dpr', 'resize', 'pause']);
    // The list the recorder keeps apart from its hitch log (src/web/perf/recorder.ts) is exactly what the verdict voids.
    expect(VOIDING_EVENT_KINDS).toEqual(voiding);
    expect(PERF_EVENT_KINDS.filter(voidsRun)).toEqual(voiding);
  });
});

describe('per-phase results and the timer', () => {
  it('a fine timer reports phase means and percentiles', () => {
    const v = evaluateRun(run(), 'mid');
    expect(v.coarseTimer).toBe(false);
    expect(v.phases.cast.mean).toBeCloseTo(3.2, 6);
    expect(v.phases.cast.p).toBeCloseTo(3.2, 6);
  });

  it(`a timer at or above ${COARSE_TIMER_MS} ms reports per-phase means only`, () => {
    const v = evaluateRun(run({ granularity: COARSE_TIMER_MS }), 'mid');
    expect(v.coarseTimer).toBe(true);
    expect(v.phases.cast.p).toBeNull();
    expect(v.phases.cast.mean).toBeCloseTo(3.2, 6);
    expect(v.verdict).toBe('PASS'); // total work and deltas keep their percentile gates
  });
});

describe('parsePerfRun', () => {
  it('round-trips JSON and rejects malformed runs', () => {
    const r = run({ minutes: 1 });
    expect(parsePerfRun(JSON.stringify(r))).toEqual({ ok: true, run: r });
    const withEvents = { ...r, events: PERF_EVENT_KINDS.map((kind, i) => ({ t: WARMUP_MS + i, kind, value: 1 })) };
    expect(parsePerfRun(JSON.stringify(withEvents))).toEqual({ ok: true, run: withEvents });
    expect(parsePerfRun(JSON.stringify({ ...r, events: [{ t: WARMUP_MS, kind: 'paws', value: 1 }] }))).toEqual({ ok: false, reason: 'bad event' });
    expect(parsePerfRun('{')).toMatchObject({ ok: false });
    expect(parsePerfRun(JSON.stringify({ ...r, format: 'perf-v0' }))).toMatchObject({ ok: false });
    expect(parsePerfRun(JSON.stringify({ ...r, frames: { ...r.frames, n: r.frames.n + 1 } }))).toMatchObject({ ok: false });
  });
});
