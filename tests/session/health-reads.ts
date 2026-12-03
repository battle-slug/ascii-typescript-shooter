// Session.health and Session.armor read READS times each, measured as
// tools/alloc-check.ts measures a case: after a warm-up, gc() twice, then a
// PerformanceObserver on gc entries and heapUsed around the reads. It runs in
// its own process, never in the Vitest worker
// (tests/session/health-reads.test.ts starts it):
//
//   node --expose-gc tests/session/health-reads.ts [--control]
//
// It prints { reads, counted, health, armor, minorGc, otherGc, heapGrowth,
// baseline } on one line: health and armor are the values read (stress-arena
// at tick 130, its armor pickups taken), counted the sum of every read, and
// baseline the growth the same measurement shows around no reads at all (its
// observer and heap reads). --control is the negative control: each read
// keeps a fresh object alive.
//
// The Session is the production page's kind, made without the dev formats.
// The reads run in a function called many times in the warm-up, as a frame
// function is, under alloc-check's V8 flags, so the measured call runs
// optimised; and they sum into an Int32Array, so the summing boxes no double
// in any tier.

import { constants, PerformanceObserver } from 'node:perf_hooks';
import { setFlagsFromString } from 'node:v8';
import { expandReplay } from '../../src/core/replay/format.ts';
import { createSession } from '../../src/core/session.ts';
import { V8_FLAGS } from '../../tools/alloc-check.ts';
import { readLevel, readReplay, replayPath } from '../../tools/lib/files.ts';

const READS = 10_000;
const WARMUP_CALLS = 2_000;
const TICKS = 130;

for (const f of V8_FLAGS) setFlagsFromString(f);
const gc = (globalThis as { gc?: () => void }).gc;
if (typeof gc !== 'function') {
  process.stderr.write('run with node --expose-gc\n');
  process.exit(2);
}
const control = process.argv.includes('--control');
const rp = readReplay(replayPath('stress-arena'));
const s = createSession({ level: readLevel(rp.header.level), seed: rp.header.seed, layout: 'pixel4a-portrait' });
s.step(expandReplay(rp).slice(0, TICKS), { render: 'none' });
/** The sum of every read. */
const counted = new Int32Array(1);
const keep: unknown[] = [null, null];

function readAll(n: number): void {
  for (let k = 0; k < n; k++) {
    if (control) {
      const o = { health: s.health, armor: s.armor };
      keep[k & 1] = o;
      counted[0] = (counted[0] ?? 0) + o.health + o.armor;
    } else counted[0] = (counted[0] ?? 0) + s.health + s.armor;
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
counted[0] = 0;
const reads = await measure(READS);
process.stdout.write(`${JSON.stringify({ reads: READS, counted: counted[0], health: s.health, armor: s.armor, minorGc: reads.minor, otherGc: reads.other, heapGrowth: reads.growth, baseline: baseline.growth })}\n`);
