// Session.hurtBorder read READS times, measured as tools/alloc-check.ts
// measures a case: after a warm-up, gc() twice, then a PerformanceObserver on
// gc entries and heapUsed around the reads. It runs in its own process, never in
// the Vitest worker (tests/session/hurt-border.test.ts starts it):
//
//   node --expose-gc tests/session/hurt-border-reads.ts [--control]
//
// It prints { reads, shown, minorGc, otherGc, heapGrowth, baseline } on one
// line: shown counts the reads that found the border on (the gunner's hit of
// tick 16 is 4 ticks old), and baseline is the growth the same measurement
// shows around no reads at all (its observer and heap reads). --control is the
// negative control: each read keeps a fresh object alive.
//
// The reads run in a function called many times in the warm-up, as a frame
// function is, under alloc-check's V8 flags, so the measured call runs
// optimised; and they count in an Int32Array, so the counting itself boxes no
// double in any tier.

import { constants, PerformanceObserver } from 'node:perf_hooks';
import { setFlagsFromString } from 'node:v8';
import { createSession } from '../../src/core/session.ts';
import { IDLE_INTENT, type TickIntent } from '../../src/core/sim/input.ts';
import { V8_FLAGS } from '../../tools/alloc-check.ts';
import { readLevel } from '../../tools/lib/files.ts';

const READS = 10_000;
const WARMUP_CALLS = 2_000;

for (const f of V8_FLAGS) setFlagsFromString(f);
const gc = (globalThis as { gc?: () => void }).gc;
if (typeof gc !== 'function') {
  process.stderr.write('run with node --expose-gc\n');
  process.exit(2);
}
const control = process.argv.includes('--control');
const s = createSession({ level: readLevel('typesetter-test'), seed: 42, layout: 'pixel4a-portrait' });
s.step(Array.from({ length: 20 }, (): TickIntent => IDLE_INTENT), { render: 'none' });
/** The reads that found the border on. */
const shown = new Int32Array(1);
const keep: unknown[] = [null, null];

function readAll(n: number): void {
  for (let k = 0; k < n; k++) {
    if (control) {
      const o = { on: s.hurtBorder };
      keep[k & 1] = o;
      if (o.on) shown[0] = (shown[0] ?? 0) + 1;
    } else if (s.hurtBorder) shown[0] = (shown[0] ?? 0) + 1;
  }
}

for (let c = 0; c < WARMUP_CALLS; c++) readAll(100);

/** heapUsed growth and gc entries across readAll(n), after gc() twice. */
async function measure(n: number): Promise<{ minor: number; other: number; growth: number }> {
  gc?.();
  gc?.();
  let minor = 0;
  let other = 0;
  const obs = new PerformanceObserver((list) => {
    for (const e of list.getEntries()) {
      const kind = (e as unknown as { detail?: { kind?: number } }).detail?.kind;
      if (kind === constants.NODE_PERFORMANCE_GC_MINOR) minor++;
      else other++;
    }
  });
  obs.observe({ entryTypes: ['gc'] });
  const heap0 = process.memoryUsage().heapUsed;
  readAll(n);
  const heap1 = process.memoryUsage().heapUsed;
  await new Promise((r) => setTimeout(r, 50)); // gc entries are delivered asynchronously
  obs.disconnect();
  return { minor, other, growth: heap1 - heap0 };
}

// The measurement's own cost (the observer, the heap reads), then the reads.
const baseline = await measure(0);
shown[0] = 0;
const reads = await measure(READS);
process.stdout.write(`${JSON.stringify({ reads: READS, shown: shown[0], minorGc: reads.minor, otherGc: reads.other, heapGrowth: reads.growth, baseline: baseline.growth })}\n`);
