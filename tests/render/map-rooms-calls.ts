// roomDepths called CALLS times, measured as tools/alloc-check.ts measures a
// case: after a warm-up, gc() twice, then a PerformanceObserver on gc entries
// and heapUsed around the calls. It runs in its own process, never in the
// Vitest worker (tests/render/map-rooms.test.ts starts it):
//
//   node --expose-gc tests/render/map-rooms-calls.ts [--control]
//
// It prints { calls, reached, minorGc, otherGc, heapGrowth, baseline } on one
// line. The calls take every open cell of levels/typesetter-test.txt as the
// start in turn; reached counts the calls that reached the E-F door's first
// cell, and baseline is the growth the same measurement shows around no calls
// at all (its observer and heap reads). --control is the negative control:
// each call keeps a fresh view of the depths alive, as a per-call subarray
// would.
//
// The calls run in a function called many times in the warm-up, as a frame
// function is, under alloc-check's V8 flags, so the measured call runs
// optimised; and they count in an Int32Array, so the counting itself boxes no
// double in any tier.

import { constants, PerformanceObserver } from 'node:perf_hooks';
import { setFlagsFromString } from 'node:v8';
import { parseLevel } from '../../src/core/level/format.ts';
import { roomDepths, roomKinds, RoomKind, UNREACHED } from '../../src/core/render/map-rooms.ts';
import { V8_FLAGS } from '../../tools/alloc-check.ts';
import { readLevel } from '../../tools/lib/files.ts';

const CALLS = 10_000;
const WARMUP_CALLS = 400;
const WARMUP_BATCH = 10;

for (const f of V8_FLAGS) setFlagsFromString(f);
const gc = (globalThis as { gc?: () => void }).gc;
if (typeof gc !== 'function') {
  process.stderr.write('run with node --expose-gc\n');
  process.exit(2);
}
const control = process.argv.includes('--control');
const level = parseLevel(readLevel('typesetter-test'));
if (!level.ok) throw new Error(`typesetter-test: ${level.reason}`);
const { w } = level.level.grid;
const kinds = roomKinds(level.level.grid);
const starts = Int32Array.from(Array.from(kinds.keys()).filter((i) => kinds[i] !== RoomKind.solid));
const depth = new Uint8Array(kinds.length);
const q = new Int32Array(kinds.length);
/** The E-F door's first cell. */
const PROBE = 16 * w + 7;
/** The call count, and the calls that reached the probe. */
const count = new Int32Array(2);
const keep: unknown[] = [null, null];

function callAll(n: number): void {
  for (let k = 0; k < n; k++) {
    roomDepths(kinds, w, starts[(count[0] ?? 0) % starts.length] ?? 0, depth, q);
    if (control) keep[k & 1] = depth.subarray(0, 8);
    count[0] = (count[0] ?? 0) + 1;
    if (depth[PROBE] !== UNREACHED) count[1] = (count[1] ?? 0) + 1;
  }
}

for (let c = 0; c < WARMUP_CALLS; c++) callAll(WARMUP_BATCH);

/** heapUsed growth and gc entries across callAll(n), after gc() twice. */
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
  callAll(n);
  const heap1 = process.memoryUsage().heapUsed;
  await new Promise((r) => setTimeout(r, 50)); // gc entries are delivered asynchronously
  obs.disconnect();
  return { minor, other, growth: heap1 - heap0 };
}

// The measurement's own cost (the observer, the heap reads), then the calls.
const baseline = await measure(0);
count[0] = 0;
count[1] = 0;
const calls = await measure(CALLS);
process.stdout.write(`${JSON.stringify({ calls: count[0], reached: count[1], minorGc: calls.minor, otherGc: calls.other, heapGrowth: calls.growth, baseline: baseline.growth })}\n`);
