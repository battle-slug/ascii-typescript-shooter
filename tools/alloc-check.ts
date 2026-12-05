// The allocation check (plan: "Performance", Node gates). Blocking in CI. Runs
// as its own process, never inside Vitest:
//
//   node --expose-gc tools/alloc-check.ts [--replay <file>] [--layout <preset>] [--tier 60|120|30]
//                                         [--warmup N] [--frames N] [--json]
//
// It drives the steady-state frame path the way src/web/main.ts does, from
// fake rAF timestamps through core/sim/loop.ts pace() at the tier's display
// period: per tick a Session step with render 'none' (and the sim phase time
// and the fired-warning ids read); per typeset render(), the options (the
// palette sync), the cell and overlay texels (the upload), the map's plate
// (Session.map, which the Session draws on every typeset and the page uploads
// with the cells), the getters the page reads on every upload (the frame
// border, immortal mode and its ledger's hits taken and would-be health, the
// kill count, the ammo signal's state, and the top line's health, armor,
// ammo, weapon and keys) and the degrade latch fed; per present the pan read
// (the draw); and every frame the warning ids (the ?perf=1 warning log). Intents
// come from a replay, looped. No clock is injected (main.ts passes one only
// with ?perf=1).
//
// Without --replay and --tier it runs the CI matrix (CASES): the stress-arena
// and crowd-alert replays at each pacing tier (60: one tick per typeset; 120:
// one typeset every second vsync, re-presenting between; 30: 2 ticks per
// typeset); the weapon-range stream (tests/fixtures/alloc, on the
// creature-free levels/alloc-range.txt) at 60, the one case whose measured
// window holds both weapons' shots: the swaps, the lowered rifle, a far, a
// wall and a launcher shot every 480 ticks, and every phase of their traces
// and impact marks; the dry-arena stream (tests/fixtures/alloc, on
// levels/stress-arena.txt) at 60, whose measured window holds the fist's
// strikes and the swaps to it and back, the slow refill's rounds landing and
// the rifle's shots of them, and the drops of the arena's 12 kills on the
// floor on every tick (sim/actors.ts; the stress replay holds the drops and
// the refill's shots, but no strike); the walk-route-mixed stream
// (tests/fixtures/alloc, on levels/typesetter-test.txt) at 30, walk-route with
// every other strafe tick at half a walk, so the intents every step checks
// hold whole and half strafes, small integers and doubles (TickIntent.strafe
// is an amount; its player dies in the warm-up, as walk-route's does); the
// key-doors replay at 60, whose first pass, in the warm-up, draws the doors
// (origin R7: the three locked doors framed, key 2 taken, the `?` door opening
// to stay open), and whose second pass starts by turning immortal mode off (the
// stream toggles it once, on its first tick), so its player dies before the
// window, which then shows no door; plus a layout change (LAYOUT_CHANGE) during
// the warm-up: portrait to landscape to the tallest preset, whose view outgrows
// 64 rows. No case's measured window holds a live creature beside a live
// player, or a walking player: the chase, the separation, a creature's claim
// and the player's walk allocate today (the test level's dry run,
// tests/replays/dry-run.replay.txt, looped, shows it), paths outside the
// check's reach so far; and no window draws a door, switch or lift
// (tests/tools/bench-alloc.test.ts), whose pass allocates nothing over 10,000
// calls in a process of its own (tests/render/door-look.test.ts), nor a bomb's
// BOOM balloon (no case throws one), whose pass allocates nothing either
// (tests/render/boom-look.test.ts).
// Looped, the two replays' players hold fire until they run out of ammo:
// stress-arena's runs dry and lives, so its measured windows hold the rifle
// shots of the slow refill (sim/actors.ts stepRefill: REFILL_AMMO rounds each
// time it has been dry REFILL_TICKS), at every tier; crowd-alert's dies before
// its refill is due, so all its shots fall in the warm-up
// (tests/tools/bench-alloc.test.ts).
//
// Each case: WARMUP_FRAMES typesets, gc() twice, then a PerformanceObserver on
// gc entries over MEASURED_FRAMES typesets (measureAlloc, which
// tools/alloc-typeset.ts measures the creature art's case with). A case fails
// on any minor GC, or on heapUsed growth above HEAP_GROWTH_LIMIT across the
// measured frames (garbage counts: there is no gc() before the second read).
// The check is about the optimized steady state: the warm-up runs every replay
// through several times (a first pass hits code paths the JIT has not seen,
// and each deoptimizes once), and V8_FLAGS lower V8's tier-up thresholds so
// the once-a-frame functions reach the optimizing compiler inside it.
//
// Exit codes: 0 every case passes, 1 a case fails, 2 usage (including a missing --expose-gc).

import { constants, PerformanceObserver } from 'node:perf_hooks';
import { setFlagsFromString } from 'node:v8';
import { createDegradeLatch, degradeBudgetMs, feedWork } from '../src/core/perf/degrade.ts';
import { expandReplay } from '../src/core/replay/format.ts';
import { sessionForReplay } from '../src/core/replay/run.ts';
import { PhaseIndex, type Session, type StepOptions } from '../src/core/session.ts';
import type { TickIntent } from '../src/core/sim/input.ts';
import { createLoopState, pace, type PacingTier } from '../src/core/sim/loop.ts';
import { WARN_MAX } from '../src/core/tuning.ts';
import { resolve } from 'node:path';
import { emit, intValue, parseArgs, runTool, ToolError } from './lib/cli.ts';
import { readLevel, readReplay, replayName, replayPath, ROOT } from './lib/files.ts';

/** heapUsed growth allowed across the measured frames, in bytes. */
export const HEAP_GROWTH_LIMIT = 64 * 1024;
/**
 * Typesets before the measurement: five passes of the stress replay (900
 * ticks) at one tick a typeset, so every replay's code paths have been seen
 * and optimized (300, the plan's first figure, ends inside the first pass).
 */
export const WARMUP_FRAMES = 4500;
/** Typesets measured. */
export const MEASURED_FRAMES = 3000;
/** The pacing tiers checked, in order. */
export const TIERS: readonly (60 | 120 | 30)[] = [60, 120, 30];
/** The layouts the layout-change case moves through during its warm-up (the last is the tallest preset). */
export const LAYOUT_CHANGE: readonly string[] = ['pixel4a-landscape', 'iphone11-portrait'];

export interface AllocCase {
  readonly replay: string;
  readonly tier: 60 | 120 | 30;
  /** Layouts set in turn during the warm-up (empty: none). */
  readonly layouts: readonly string[];
  /** The stream's path from the repo root when it is not a committed replay (tests/replays/<replay>.replay.txt). */
  readonly file?: string;
}

/**
 * The weapon-range stream: 7,690 ticks, so the warm-up and the measured window never wrap it, on a level with no
 * creatures (a live creature's own code paths allocate today, so it cannot hold one), firing both weapons every loop.
 */
export const WEAPON_RANGE: AllocCase = { replay: 'weapon-range', tier: 60, layouts: [], file: 'tests/fixtures/alloc/weapon-range.replay.txt' };

/**
 * The dry-arena stream: 7,690 ticks, never wrapping, on the stress arena, its creatures dead before the window and
 * their drops on the floor, its player still and immortal, striking with the fist and firing the refill's rounds.
 */
export const DRY_ARENA: AllocCase = { replay: 'dry-arena', tier: 60, layouts: [], file: 'tests/fixtures/alloc/dry-arena.replay.txt' };

/**
 * The walk-route-mixed stream: walk-route with every other strafe tick at half a walk (intent=v4), at the 30 Hz tier,
 * so every step's intent check reads whole and half strafes, small integers and doubles, in one stream.
 */
export const WALK_ROUTE_MIXED: AllocCase = { replay: 'walk-route-mixed', tier: 30, layouts: [], file: 'tests/fixtures/alloc/walk-route-mixed.replay.txt' };

/** The CI matrix. */
export const CASES: readonly AllocCase[] = [
  ...['stress-arena', 'crowd-alert'].flatMap((replay) => TIERS.map((tier) => ({ replay, tier, layouts: [] }))),
  WEAPON_RANGE,
  DRY_ARENA,
  WALK_ROUTE_MIXED,
  { replay: 'key-doors', tier: 60, layouts: [] },
  { replay: 'stress-arena', tier: 60, layouts: LAYOUT_CHANGE },
];

/** The display period of a tier's fake rAF clock: 30 runs on a 60 Hz display. */
const periodOf = (tier: PacingTier): number => (tier === 120 ? 1000 / 120 : 1000 / 60);

const STEP_NONE: StepOptions = Object.freeze({ render: 'none' });

/** One measurement: the GCs seen over the measured frames, and heapUsed's growth across them. */
export interface AllocMeasure {
  readonly minorGc: number;
  readonly otherGc: number;
  readonly heapGrowth: number;
  /** Both criteria: no minor GC, and heap growth within HEAP_GROWTH_LIMIT. */
  readonly pass: boolean;
}

/**
 * The check's measurement: `warm()` (the warm-up), gc() twice, then `measured()` under a PerformanceObserver on gc
 * entries, with heapUsed read before and after it (no gc() between the reads: garbage counts). It passes on zero minor
 * GCs and heap growth within HEAP_GROWTH_LIMIT, both: a little garbage need not trigger a scavenge.
 */
export async function measureAlloc(warm: () => void, measured: () => void, gc: () => void): Promise<AllocMeasure> {
  warm();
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
  measured();
  const heap1 = process.memoryUsage().heapUsed;
  await new Promise((r) => setTimeout(r, 50)); // gc entries are delivered asynchronously
  obs.disconnect();
  const growth = heap1 - heap0;
  return { minorGc: minor, otherGc: major, heapGrowth: growth, pass: minor === 0 && growth <= HEAP_GROWTH_LIMIT };
}

interface CaseResult {
  readonly replay: string;
  readonly layout: string;
  readonly tier: number;
  readonly layoutChange: readonly string[];
  readonly minorGc: number;
  readonly otherGc: number;
  readonly heapGrowth: number;
  readonly pass: boolean;
}

/** Runs one case. `inject` (the test's negative control) allocates that many bytes of garbage per typeset. */
async function runCase(file: string, tier: 60 | 120 | 30, layouts: readonly string[], layout: string | undefined, warmup: number, frames: number, inject: number, gc: () => void): Promise<CaseResult> {
  const replay = readReplay(file);
  // No clock: main.ts passes one only with ?perf=1 (performance.now returns a fresh number each call).
  const session: Session = sessionForReplay(replay, readLevel(replay.header.level), layout === undefined ? {} : { layout });
  const intents: readonly TickIntent[] = expandReplay(replay);
  if (intents.length === 0) throw new ToolError('the replay has no ticks', 2);
  const loop = createLoopState();
  // Enabled, as main.ts outside lockstep; 1 ms of work a frame never engages a lever.
  const latch = createDegradeLatch(true);
  const budget = degradeBudgetMs(tier);
  const P = periodOf(tier);
  const ids = new Uint32Array(WARN_MAX);
  const junk: unknown[] = [];
  // The rAF timestamps, made before the run: the browser hands main.ts each one
  // already boxed, so the driver must not allocate them either. A generic array
  // (the leading string) holds them as heap numbers.
  const rafs = 2 * (warmup + frames) + 4;
  const stamps: (number | string)[] = [''];
  for (let k = 1; k <= rafs; k++) stamps.push(1000 + k * P);
  /** The values read, summed, so nothing is optimised away (a Float64Array: a closure double would box). */
  const sink = new Float64Array(1);
  let n = 0;
  let i = 0;

  /** One rAF callback, as main.ts frame(); returns whether it typeset. */
  const raf = (): boolean => {
    if (n + 1 >= stamps.length) throw new Error('alloc-check: ran out of rAF timestamps');
    const t = stamps[++n] as number;
    const r = pace(loop, t, P, tier);
    for (let k = 0; k < r.ticks; k++) {
      session.step(intents[i % intents.length]!, STEP_NONE);
      i++;
      sink[0] = (sink[0] ?? 0) + (session.phaseMs[PhaseIndex.sim] ?? 0) + session.firedWarnIds(ids);
    }
    if (r.typeset) {
      session.render();
      const o = session.options;
      sink[0] = (sink[0] ?? 0) + (session.phaseMs[PhaseIndex.typeset] ?? 0) + (o.mono ? 1 : 0) + session.frame('cells').gpu.length + session.overlay.gpu.length;
      // The map's plate, as the page uploads it.
      sink[0] = (sink[0] ?? 0) + session.map.plate.size + (session.map.plate.px[0] ?? 0);
      // The page's per-upload getters: the frame border, immortal mode's label and its ledger (the hits taken and the
      // would-be health), the kill counter, the ammo signal and the top line.
      sink[0] = (sink[0] ?? 0) + (session.hurtBorder ? 1 : 0) + (session.immortal ? 1 : 0) + session.immortalHits + session.wouldHealth + session.kills + session.ammoState;
      sink[0] = (sink[0] ?? 0) + session.health + session.armor + session.ammo + session.weapon + session.keys;
      feedWork(latch, t, 1, budget, false, session.activeWarnings > 0);
      if (inject > 0) junk[0] = new Array<number>(inject >> 3).fill(0);
    }
    if (r.present) sink[0] = (sink[0] ?? 0) + session.frame('cells').meta.frac;
    sink[0] = (sink[0] ?? 0) + session.warnIds(ids);
    return r.typeset;
  };
  const run = (n: number): void => {
    for (let k = 0; k < n; ) if (raf()) k++;
  };

  const warm = (): void => {
    const step = Math.max(1, Math.floor(warmup / (layouts.length + 1)));
    for (const l of layouts) {
      run(step);
      session.setLayout(l);
    }
    run(warmup - step * layouts.length);
  };
  const m = await measureAlloc(warm, () => run(frames), gc);
  if (Number.isNaN(sink[0])) throw new Error('unreachable');
  return { replay: replayName(file), layout: session.layoutName, tier, layoutChange: layouts, ...m };
}

function tierValue(v: string | undefined): 60 | 120 | 30 | undefined {
  if (v === undefined) return undefined;
  if (v === '60' || v === '120' || v === '30') return Number(v) as 60 | 120 | 30;
  throw new ToolError('--tier must be 60, 120 or 30', 2);
}

/**
 * V8 tier-up thresholds for the check. The frame path's once-a-frame functions
 * (pace, stepPlayer, feedWork) reach the optimizing compiler only after
 * 10,000-20,000 frames at V8's defaults (a few minutes of play), and until then
 * their baseline code boxes every double result. The check is about the
 * optimized steady state, so it lowers the thresholds to get there inside the
 * warm-up. Set at startup, before any game code runs.
 */
export const V8_FLAGS = ['--invocation-count-for-turbofan=300', '--minimum-invocations-after-ic-update=50'];

async function main(argv: readonly string[]): Promise<number> {
  for (const f of V8_FLAGS) setFlagsFromString(f);
  const args = parseArgs(argv, ['replay', 'layout', 'tier', 'warmup', 'frames', 'inject-bytes']);
  if (args.positional.length > 0) throw new ToolError('usage: node --expose-gc tools/alloc-check.ts [--replay f] [--layout p] [--tier 60|120|30] [--warmup N] [--frames N] [--json]', 2);
  const gc = (globalThis as { gc?: () => void }).gc;
  if (typeof gc !== 'function') throw new ToolError('run with node --expose-gc (npm run alloc-check)', 2);
  const warmup = intValue(args, 'warmup', WARMUP_FRAMES);
  const frames = intValue(args, 'frames', MEASURED_FRAMES, 1);
  const inject = intValue(args, 'inject-bytes', 0);
  const replay = args.values.get('replay');
  const tier = tierValue(args.values.get('tier'));
  const layout = args.values.get('layout');
  const plan: { file: string; tier: 60 | 120 | 30; layouts: readonly string[] }[] =
    replay === undefined && tier === undefined && layout === undefined
      ? CASES.map((c) => ({ file: c.file === undefined ? replayPath(c.replay) : resolve(ROOT, c.file), tier: c.tier, layouts: c.layouts }))
      : (tier === undefined ? TIERS : [tier]).map((t) => ({ file: replay ?? replayPath('stress-arena'), tier: t, layouts: [] }));

  const cases: CaseResult[] = [];
  for (const c of plan) {
    const r = await runCase(c.file, c.tier, c.layouts, layout, warmup, frames, inject, gc);
    cases.push(r);
    if (!args.json) {
      const via = r.layoutChange.length > 0 ? ` (after ${r.layoutChange.join(' -> ')})` : '';
      process.stdout.write(
        `${r.pass ? 'ok  ' : 'FAIL'} alloc-check ${r.replay} ${r.layout}${via} tier ${r.tier}: ${frames} frames after ${warmup} warm-up, ${r.minorGc} minor GC, heapUsed ${r.heapGrowth >= 0 ? '+' : ''}${r.heapGrowth} B (limit ${HEAP_GROWTH_LIMIT} B)\n`,
      );
    }
  }
  const pass = cases.every((c) => c.pass);
  emit(args.json, { ok: true, pass, warmup, frames, limit: HEAP_GROWTH_LIMIT, cases }, `${pass ? 'ok  ' : 'FAIL'} alloc-check: ${cases.filter((c) => c.pass).length}/${cases.length} cases pass`);
  return pass ? 0 : 1;
}

runTool(import.meta.url, main);
