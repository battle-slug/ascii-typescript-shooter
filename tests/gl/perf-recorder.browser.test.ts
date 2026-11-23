// The ?perf=1 recorder's warning log in the page (src/web/perf/recorder.ts;
// plan: "Actor channel", "?perf=1 logs the presented-frame count per warning
// id"), in Chromium and WebKit: the run JSON carries `warnings`, and the
// page's own verdict names the fired warnings presented on fewer than
// WARN_MIN_PRESENTED frames (negative control: a short one must be flagged).
// Its events: every kind (core/perf/stats.ts PERF_EVENT_KINDS) exports by
// name, and a `pause` mid-run makes the page's verdict INVALID, naming it.
// The events that void a run have slots of their own, so a log full of
// hitches never drops one (negative control: the log really is full).

import { describe, expect, it } from 'vitest';
import { parsePerfRun, PERF_EVENT_KINDS } from '../../src/core/perf/stats.ts';
import { WARN_MIN_PRESENTED } from '../../src/core/tuning.ts';
import { createRecorder, EVENT_CAPACITY, exportRun, VOID_EVENT_CAPACITY } from '../../src/web/perf/recorder.ts';

const ids = (...xs: number[]): Uint32Array => Uint32Array.from(xs);

function recorded(framesOfWarning2: number) {
  const r = createRecorder({ requestedTier: 60, dpr: 1, devW: 800, devH: 600, layout: 'test' }, 64);
  for (let f = 0; f < WARN_MIN_PRESENTED; f++) r.warnFrame(ids(1), 1, true);
  r.warnFired(ids(1), 1);
  for (let f = 0; f < framesOfWarning2; f++) r.warnFrame(ids(2), 1, true);
  r.warnFired(ids(2), 1);
  const text = exportRun(r, 'mid');
  r.dispose();
  // (A test run is a dev build with no frames, so its verdict is INVALID; the warning summary is reported regardless.)
  return { text, json: JSON.parse(text) as { pageVerdict: { warnings: { short: number[] } } } };
}

describe('the perf recorder logs presented frames per warning id', () => {
  it('exports the log in the run JSON, and tools/perf-report.ts parses it back', () => {
    const { text } = recorded(WARN_MIN_PRESENTED + 1);
    const parsed = parsePerfRun(text);
    expect(parsed.ok).toBe(true);
    if (parsed.ok) expect(parsed.run.warnings).toEqual({ id: [1, 2], presented: [WARN_MIN_PRESENTED, WARN_MIN_PRESENTED + 1], fired: [1, 1] });
  });

  it('the page verdict flags a warning presented on fewer than WARN_MIN_PRESENTED frames; a clean log flags none', () => {
    expect(recorded(WARN_MIN_PRESENTED).json.pageVerdict.warnings.short).toEqual([]);
    const short = recorded(WARN_MIN_PRESENTED - 1).json.pageVerdict;
    expect(short.warnings.short).toEqual([2]);
  });
});

describe('the perf recorder logs every event kind, and a pause voids the run', () => {
  it('exports each kind by name, and the page verdict names the pause', () => {
    const r = createRecorder({ requestedTier: 60, dpr: 1, devW: 800, devH: 600, layout: 'test' }, 64);
    PERF_EVENT_KINDS.forEach((kind, i) => r.event(1000 + i, kind, 1));
    const text = exportRun(r, 'mid');
    r.dispose();
    const parsed = parsePerfRun(text);
    expect(parsed.ok).toBe(true);
    if (parsed.ok) expect(parsed.run.events.map((e) => e.kind)).toEqual([...PERF_EVENT_KINDS]);
    const reasons = (JSON.parse(text) as { pageVerdict: { reasons: string[] } }).pageVerdict.reasons;
    // The first voiding event names the change (visibility here); the pause gets its own run below.
    expect(reasons).toContain('a visibility change mid-run at 1000 ms');
    const p = createRecorder({ requestedTier: 60, dpr: 1, devW: 800, devH: 600, layout: 'test' }, 64);
    p.event(1234, 'pause', 1);
    const paused = JSON.parse(exportRun(p, 'mid')) as { events: unknown[]; pageVerdict: { verdict: string; reasons: string[] } };
    p.dispose();
    expect(paused.events).toEqual([{ t: 1234, kind: 'pause', value: 1 }]);
    expect(paused.pageVerdict.verdict).toBe('INVALID');
    expect(paused.pageVerdict.reasons).toContain('a pause mid-run at 1234 ms');
  });
});

describe('a full hitch log never drops an event that voids the run', () => {
  type Exported = { events: { t: number; kind: string; value: number }[]; pageVerdict: { verdict: string; reasons: string[] } };
  const header = { requestedTier: 60, dpr: 1, devW: 800, devH: 600, layout: 'test' } as const;

  it(`after ${EVENT_CAPACITY} hitches fill the log, a pause and a visibility, DPR or size change are still exported, and the page verdict names the pause`, () => {
    const r = createRecorder(header, 64);
    // More hitches than the log holds (Long Animation Frames can come every frame on a slow device): the later ones are dropped.
    for (let i = 0; i < EVENT_CAPACITY + 10; i++) r.event(1000 + i, 'hitch', 60);
    const t = 1000 + EVENT_CAPACITY + 100;
    const voiding = [
      { t, kind: 'pause', value: 4 },
      { t: t + 1, kind: 'visibility', value: 0 },
      { t: t + 2, kind: 'dpr', value: 2 },
      { t: t + 3, kind: 'resize', value: 1060065 },
    ] as const;
    for (const e of voiding) r.event(e.t, e.kind, e.value);
    const out = JSON.parse(exportRun(r, 'mid')) as Exported;
    r.dispose();
    expect(out.events.filter((e) => e.kind === 'hitch'), 'the control: the log is full').toHaveLength(EVENT_CAPACITY);
    expect(out.events.filter((e) => e.kind !== 'hitch')).toEqual(voiding);
    expect(out.pageVerdict.verdict).toBe('INVALID');
    expect(out.pageVerdict.reasons).toContain(`a pause mid-run at ${t} ms`);
  });

  it(`those events have ${VOID_EVENT_CAPACITY} slots of their own, which keep the first; the export is oldest first`, () => {
    const r = createRecorder(header, 64);
    for (let i = 0; i < VOID_EVENT_CAPACITY + 5; i++) r.event(2000 + i, 'resize', i);
    // A Long Animation Frame is reported after it ends, so it can come in after later events.
    r.event(1500, 'hitch', 80);
    const out = JSON.parse(exportRun(r, 'mid')) as Exported;
    r.dispose();
    const resizes = out.events.filter((e) => e.kind === 'resize');
    expect(resizes).toHaveLength(VOID_EVENT_CAPACITY);
    expect(resizes[0]).toEqual({ t: 2000, kind: 'resize', value: 0 });
    expect(out.events[0]).toEqual({ t: 1500, kind: 'hitch', value: 80 });
    expect(out.events.map((e) => e.t)).toEqual(out.events.map((e) => e.t).sort((a, b) => a - b));
    expect(out.pageVerdict.reasons).toContain('a resize change mid-run at 2000 ms');
  });
});
