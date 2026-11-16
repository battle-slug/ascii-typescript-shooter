// Synthetic perf runs for the stats and perf-report tests.

import { PERF_FORMAT, WARMUP_MS, WINDOW_MS, type PerfRun } from '../../src/core/perf/stats.ts';

export interface Spec {
  minutes?: number;
  P?: number;
  requestedTier?: 60 | 30;
  work?: (i: number, t: number) => number;
  delta?: (i: number, t: number) => number;
  tier?: (i: number) => number;
  granularity?: number;
}

/** A synthetic run: frames every `P` ms (or `delta`), with `work` ms of work each. */
export function run(spec: Spec = {}): PerfRun {
  const P = spec.P ?? 1000 / 60;
  const end = WARMUP_MS + (spec.minutes ?? 3) * WINDOW_MS;
  const f = { t: [] as number[], delta: [] as number[], work: [] as number[], sim: [] as number[], cast: [] as number[], typeset: [] as number[], upload: [] as number[], submit: [] as number[], ticks: [] as number[], dropped: [] as number[], tier: [] as number[] };
  let t = 0;
  for (let i = 0; t < end; i++) {
    const d = spec.delta?.(i, t) ?? P;
    t += d;
    const w = spec.work?.(i, t) ?? 8;
    f.t.push(t);
    f.delta.push(d);
    f.work.push(w);
    f.sim.push(w * 0.1);
    f.cast.push(w * 0.4);
    f.typeset.push(w * 0.3);
    f.upload.push(w * 0.1);
    f.submit.push(w * 0.1);
    f.ticks.push(Math.max(1, Math.round(d / (1000 / 60))));
    f.dropped.push(0);
    f.tier.push(spec.tier?.(i) ?? spec.requestedTier ?? 60);
  }
  return {
    format: PERF_FORMAT,
    header: {
      build: 'preview',
      requestedTier: spec.requestedTier ?? 60,
      timerGranularityMs: spec.granularity ?? 0.005,
      crossOriginIsolated: true,
      topIsSelf: true,
      dpr: 2,
      devW: 1080,
      devH: 2340,
      layout: 'pixel4a-portrait',
      userAgent: 'test',
    },
    events: [],
    frames: { n: f.t.length, ...f },
  };
}

