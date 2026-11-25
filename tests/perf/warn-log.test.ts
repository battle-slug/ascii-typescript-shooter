// The per-warning presented-frame log of `?perf=1` (plan: "Actor channel":
// "?perf=1 logs the presented-frame count per warning id"; "Performance":
// the recorder records "the presented-frame count per warning"). Written
// before the log. core/perf/warn-log.ts keeps, per warning id, the frames
// presented while the warning was active and whether its shot landed, in a
// preallocated ring keyed by id; the recorder exports it in the run JSON and
// the summary (core/perf/stats.ts evaluateRun, shared with tools/perf-report.ts)
// flags every fired warning presented on fewer than WARN_MIN_PRESENTED frames.
// Driven like the page: a Session through pace() with a fake clock, one tick
// per step, the Session's allocation-free warning accessors feeding the log.

import { describe, expect, it } from 'vitest';
import { createSession } from '../../src/core/dev-formats.ts';
import { createWarnLog, exportWarnLog, logWarnFired, logWarnFrame, WARN_LOG_CAPACITY } from '../../src/core/perf/warn-log.ts';
import { evaluateRun, parsePerfRun, shortWarnings, type PerfWarnings } from '../../src/core/perf/stats.ts';
import type { Session } from '../../src/core/session.ts';
import { IDLE_INTENT } from '../../src/core/sim/input.ts';
import { createLoopState, pace, type PacingTier } from '../../src/core/sim/loop.ts';
import { DT_MS, MAX_TICKS_PER_FRAME, TICK_HZ, WARN_MAX, WARN_MIN_PRESENTED, WARN_TICKS } from '../../src/core/tuning.ts';
import { run } from './synthetic.ts';

const ids = (...xs: number[]): Uint32Array => Uint32Array.from(xs);

describe('the warning log', () => {
  it('counts presented frames per id while active, records shots, exports in id order', () => {
    const log = createWarnLog(16);
    logWarnFrame(log, ids(1), 1, true);
    logWarnFrame(log, ids(1, 2), 2, true);
    logWarnFrame(log, ids(2, 1), 2, false); // a frame not presented counts for nobody
    logWarnFired(log, ids(1), 1);
    logWarnFrame(log, ids(2), 1, true);
    logWarnFired(log, ids(3), 1); // granted and fired between two frames: logged with 0 frames
    expect(exportWarnLog(log)).toEqual({ id: [1, 2, 3], presented: [2, 2, 0], fired: [1, 0, 1] });
  });

  it('is a ring: past capacity the oldest ids give way, the newest are kept', () => {
    const log = createWarnLog(8);
    for (let id = 1; id <= 20; id++) {
      logWarnFrame(log, ids(id), 1, true);
      logWarnFired(log, ids(id), 1);
    }
    const out = exportWarnLog(log);
    expect(out.id).toEqual([13, 14, 15, 16, 17, 18, 19, 20]);
    expect(out.presented.every((p) => p === 1)).toBe(true);
  });

  it('holds a 10-minute run of back-to-back warnings (every slot busy, WARN_TICKS each)', () => {
    expect(WARN_LOG_CAPACITY).toBeGreaterThanOrEqual((10 * 60 * TICK_HZ * WARN_MAX) / WARN_TICKS);
    expect(WARN_LOG_CAPACITY & (WARN_LOG_CAPACITY - 1)).toBe(0);
  });
});

describe('the summary flags a warning presented on fewer than WARN_MIN_PRESENTED frames before its shot', () => {
  const w = (presented: number[], fired: number[]): PerfWarnings => ({ id: presented.map((_, i) => i + 1), presented, fired });

  it('shortWarnings lists the fired ones under WARN_MIN_PRESENTED; cancelled ones are not flagged', () => {
    expect(shortWarnings(w([WARN_MIN_PRESENTED, WARN_MIN_PRESENTED - 1, 1, 9], [1, 1, 0, 1]))).toEqual([2]);
    expect(shortWarnings(undefined)).toEqual([]);
  });

  it('a run whose log has a short warning FAILs with the ids named; a clean log passes', () => {
    const clean = { ...run(), warnings: w([WARN_MIN_PRESENTED, 6], [1, 1]) };
    expect(evaluateRun(clean, 'mid').verdict).toBe('PASS');
    expect(evaluateRun(clean, 'mid').warnings).toEqual({ logged: 2, fired: 2, short: [] });
    const short = { ...run(), warnings: w([WARN_MIN_PRESENTED, WARN_MIN_PRESENTED - 1], [1, 1]) };
    const v = evaluateRun(short, 'mid');
    expect(v.verdict).toBe('FAIL');
    expect(v.warnings.short).toEqual([2]);
    expect(v.reasons.join('\n')).toMatch(new RegExp(`fewer than ${WARN_MIN_PRESENTED} frames.*2`));
    // A run without a log (an older export) is not flagged.
    expect(evaluateRun(run(), 'mid').warnings).toEqual({ logged: 0, fired: 0, short: [] });
  });

  it('round-trips the log through the JSON export and rejects a malformed one', () => {
    const r = { ...run({ minutes: 1 }), warnings: w([4, 5], [1, 0]) };
    const back = parsePerfRun(JSON.stringify(r));
    expect(back.ok && back.run.warnings).toEqual(r.warnings);
    expect(parsePerfRun(JSON.stringify({ ...r, warnings: { id: [1], presented: [1, 2], fired: [1] } })).ok).toBe(false);
    expect(parsePerfRun(JSON.stringify({ ...r, warnings: { id: [1], presented: [-1], fired: [1] } })).ok).toBe(false);
    expect(parsePerfRun(JSON.stringify(run({ minutes: 1 }))).ok).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// Through pace(), like the page

const WALL = '#'.repeat(14);
function gunnerSession(): Session {
  const things = ['player 1.5 3.5 0'];
  for (let k = 0; k <= WARN_MAX; k++) things.push(`gunner ${8.5 + (k % 2)} ${1.5 + k} 180`);
  const plan = [WALL, ...Array.from({ length: 5 }, () => `#${'.'.repeat(12)}#`), WALL];
  const fill = (d: string): string[] => plan.map((r) => [...r].map((c) => (c === '#' ? '0' : d)).join(''));
  const text = ['#level format=v1 id=t', '[plan]', ...plan, '[floor]', ...fill('0'), '[ceil]', ...fill('8'), '[things]', ...things, ''].join('\n');
  return createSession({ level: text, seed: 1, layout: 'pixel4a-portrait' });
}

interface Frame {
  readonly ticks: number;
  readonly typeset: boolean;
  readonly present: boolean;
}

/** Runs frames like src/web/main.ts, feeding a WarnLog; also tallies the same counts from state(). */
function drive(frames: number, frameOf: (f: number) => Frame) {
  const s = gunnerSession();
  const log = createWarnLog();
  const active = new Uint32Array(WARN_MAX);
  const fired = new Uint32Array(WARN_MAX);
  const presented = new Map<number, number>();
  const shot = new Set<number>();
  const idOf = new Map<number, number>();
  for (let f = 0; f < frames; f++) {
    const fr = frameOf(f);
    for (let t = 0; t < fr.ticks; t++) {
      s.step(IDLE_INTENT, { render: 'none' });
      logWarnFired(log, fired, s.firedWarnIds(fired));
      const st = s.state();
      for (const a of st.hits) shot.add(idOf.get(a)!);
      for (const w of st.warnings) idOf.set(w.attacker, w.id);
    }
    if (fr.typeset) s.render();
    const shown = fr.typeset && fr.present;
    logWarnFrame(log, active, s.warnIds(active), shown);
    if (shown) for (const w of s.state().warnings) presented.set(w.id, (presented.get(w.id) ?? 0) + 1);
  }
  return { log: exportWarnLog(log), presented, shot };
}

function paced(tier: PacingTier, P: number, late: number): (f: number) => Frame {
  const st = createLoopState();
  pace(st, 0, P, tier);
  return (f) => pace(st, (f + 1) * late, P, tier);
}

describe('the log through pace() with a fake clock', () => {
  it.each([
    [60, DT_MS],
    [30, DT_MS],
    ['acc', 1000 / 144],
  ] as const)('tier %s at sustained maximum catch-up: the log equals the tally and flags nothing', (tier, P) => {
    for (let lead = 0; lead < MAX_TICKS_PER_FRAME; lead++) {
      const { log, presented, shot } = drive(300, paced(tier, P, 50 + lead));
      expect(shot.size).toBeGreaterThan(2 * WARN_MAX);
      for (let k = 0; k < log.id.length; k++) {
        const id = log.id[k]!;
        expect(log.presented[k], `id ${id}`).toBe(presented.get(id) ?? 0);
        expect(log.fired[k], `id ${id}`).toBe(shot.has(id) ? 1 : 0);
      }
      expect([...shot].every((id) => log.id.includes(id))).toBe(true);
      expect(shortWarnings(log)).toEqual([]);
    }
  }, 60_000);

  it('every frame at 60 Hz: each fired warning is presented on WARN_TICKS frames', () => {
    const { log } = drive(400, paced(60, DT_MS, DT_MS));
    const firedCounts = log.presented.filter((_, k) => log.fired[k] === 1);
    expect(firedCounts.length).toBeGreaterThan(2 * WARN_MAX);
    expect(new Set(firedCounts)).toEqual(new Set([WARN_TICKS]));
  });

  it('negative control: without the catch-up cap (300 ms frames owed in full) the summary flags warnings', () => {
    const { log } = drive(40, () => ({ ticks: Math.round(300 / DT_MS), typeset: true, present: true }));
    expect(log.fired.some((x) => x === 1)).toBe(true);
    expect(shortWarnings(log).length).toBeGreaterThan(0);
  });
});
