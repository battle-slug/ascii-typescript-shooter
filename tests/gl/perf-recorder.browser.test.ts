// The ?perf=1 recorder's warning log in the page (src/web/perf/recorder.ts;
// plan: "Actor channel", "?perf=1 logs the presented-frame count per warning
// id"), in Chromium and WebKit: the run JSON carries `warnings`, and the
// page's own verdict names the fired warnings presented on fewer than
// WARN_MIN_PRESENTED frames (negative control: a short one must be flagged).

import { describe, expect, it } from 'vitest';
import { parsePerfRun } from '../../src/core/perf/stats.ts';
import { WARN_MIN_PRESENTED } from '../../src/core/tuning.ts';
import { createRecorder, exportRun } from '../../src/web/perf/recorder.ts';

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
