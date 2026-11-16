// The allocation check (plan: "Performance", Node gates). Runs as its own
// process, never inside Vitest:
//
//   node --expose-gc tools/alloc-check.ts [--replay <file>] [--layout <preset>] [--warmup N] [--frames N] [--json]
//
// It drives the Session the way the browser does at 60 Hz: one tick and one
// typeset per frame, intents from a replay (looped; default tests/replays/
// walk-route, until Phase 1 brings the stress replay). After WARMUP frames it
// calls gc(), subscribes a PerformanceObserver to gc entries, and runs FRAMES
// frames. It fails on any minor GC, or on heapUsed growth above 64 KB across
// the measured frames (garbage counts: there is no gc() before the second read).
//
// Exit codes: 0 pass, 1 fail, 2 usage (including a missing --expose-gc).

import { constants, PerformanceObserver } from 'node:perf_hooks';
import { expandReplay } from '../src/core/replay/format.ts';
import { sessionForReplay } from '../src/core/replay/run.ts';
import { emit, intValue, parseArgs, runTool, ToolError } from './lib/cli.ts';
import { readLevel, readReplay, replayName, replayPath } from './lib/files.ts';

export const HEAP_GROWTH_LIMIT = 64 * 1024;

async function main(argv: readonly string[]): Promise<number> {
  const args = parseArgs(argv, ['replay', 'layout', 'warmup', 'frames']);
  if (args.positional.length > 0) throw new ToolError('usage: node --expose-gc tools/alloc-check.ts [--replay f] [--layout p] [--warmup N] [--frames N] [--json]', 2);
  const gc = (globalThis as { gc?: () => void }).gc;
  if (typeof gc !== 'function') throw new ToolError('run with node --expose-gc (npm run alloc-check)', 2);
  const file = args.values.get('replay') ?? replayPath('walk-route');
  const replay = readReplay(file);
  const layout = args.values.get('layout');
  const session = sessionForReplay(replay, readLevel(replay.header.level), layout === undefined ? {} : { layout });
  const intents = expandReplay(replay);
  if (intents.length === 0) throw new ToolError('the replay has no ticks', 2);
  const warmup = intValue(args, 'warmup', 300);
  const frames = intValue(args, 'frames', 3000, 1);

  let i = 0;
  const frame = (): void => {
    session.step(intents[i % intents.length]!);
    i++;
  };
  for (let k = 0; k < warmup; k++) frame();
  gc();
  gc();
  let minor = 0;
  let major = 0;
  const obs = new PerformanceObserver((list) => {
    for (const e of list.getEntries()) {
      const kind = (e as unknown as { detail?: { kind?: number } }).detail?.kind;
      if (kind === constants.NODE_PERFORMANCE_GC_MINOR) minor++;
      else major++;
    }
  });
  obs.observe({ entryTypes: ['gc'] });
  const heap0 = process.memoryUsage().heapUsed;
  for (let k = 0; k < frames; k++) frame();
  const heap1 = process.memoryUsage().heapUsed;
  await new Promise((r) => setTimeout(r, 50)); // gc entries are delivered asynchronously
  obs.disconnect();
  const growth = heap1 - heap0;
  const pass = minor === 0 && growth <= HEAP_GROWTH_LIMIT;
  emit(
    args.json,
    { ok: true, pass, replay: replayName(file), layout: session.layoutName, warmup, frames, minorGc: minor, otherGc: major, heapGrowth: growth, limit: HEAP_GROWTH_LIMIT },
    `${pass ? 'ok  ' : 'FAIL'} alloc-check ${replayName(file)} ${session.layoutName}: ${frames} frames after ${warmup} warm-up, ${minor} minor GC, heapUsed ${growth >= 0 ? '+' : ''}${growth} B (limit ${HEAP_GROWTH_LIMIT} B)`,
  );
  return pass ? 0 : 1;
}

runTool(import.meta.url, main);
