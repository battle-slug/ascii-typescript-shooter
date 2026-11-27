// flash-check: the flash-safety gate (task 1.8; plan: "Flash safety"; origin
// R14). Runs replays through the Session in lockstep and the checker
// (src/core/replay/flash-check.ts) at every layout preset, in colour, mono and
// reduced-flash.
//
// Every run judges every cell (the scene, the overlay over it and the map in
// the lower-right corner over both, composited as the sink draws them) against
// the layout's own threshold, N_thr(L) (src/core/layout/flash-area.ts; revised
// in Stage 1 execution). With no --replay it is the gate (`npm run flash`):
// - every committed replay (tests/replays) on its own level, every preset and
//   mode, at gain 1; the stress replay (stress-arena) also at the headroom gain;
// - and the negative control: the stress replay without the governor must
//   FAIL at the headroom gain at every preset, or the gate fails.
// Each run also reports `strict`: the same frames under N_THR_MIN in the
// smallest CSS cell's window (task 1.8's single threshold). It is advisory and
// never sets the exit code. --json shows each run's `threshold` (N_thr, the
// window in cells, the CSS cell and the DPR) and the top-level `thresholds`.
// With --replay <file> (repeatable) it checks those replays: --cells all|surfaces
// (default all; surfaces is a diagnostic), --headroom to judge the headroom gain
// too, --no-governor for an ungoverned run (never a game option). --layout and
// --mode narrow any run.
//
// Usage: node tools/flash-check.ts [--replay <file>]... [--layout <id>] [--mode color|mono|reduced]
//          [--cells all|surfaces] [--headroom] [--no-governor] [--json]
// Exit codes: 0 PASS; 1 FAIL (or a negative control that passed); 3 WARN; 2 usage or unreadable input.

import { readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { N_THR_MIN, presetFlashArea, windowCellsFor } from '../src/core/layout/flash-area.ts';
import { LAYOUT_PRESETS, presetLayout } from '../src/core/layout/presets.ts';
import { FLASH_MODES, runFlashCheck, worseVerdict, type FlashMode, type FlashReport, type FlashVerdict } from '../src/core/replay/flash-check.ts';
import type { Replay } from '../src/core/replay/format.ts';
import { emit, parseArgs, runTool } from './lib/cli.ts';
import { readLevel, readReplay, ROOT, ToolError } from './lib/files.ts';

const STRESS = 'stress-arena';
const EXIT: Readonly<Record<FlashVerdict, number>> = { PASS: 0, FAIL: 1, WARN: 3 };

interface Threshold {
  readonly nThr: number;
  readonly window: readonly [number, number];
  readonly cssCell: readonly [number, number];
  readonly dpr: number;
}

function threshold(layout: string): Threshold {
  const a = presetFlashArea(layout);
  const L = presetLayout(layout);
  if (a === undefined || L === undefined) throw new ToolError(`unknown layout preset '${layout.slice(0, 64)}'`, 2);
  return { nThr: a.nThr, window: windowCellsFor(a, L.cols, L.rows), cssCell: [a.cssCellW, a.cssCellH], dpr: a.dpr };
}

interface RunRow {
  readonly replay: string;
  readonly layout: string;
  readonly mode: FlashMode;
  readonly cells: 'all' | 'surfaces';
  readonly governor: boolean;
  readonly verdict: FlashVerdict;
  readonly real: FlashReport;
  readonly headroom: FlashReport;
  readonly threshold: Threshold;
  /** Advisory: the frames under N_THR_MIN in the smallest CSS cell's window; never the exit code. */
  readonly strict: FlashReport;
}

function load(path: string): { name: string; replay: Replay; level: string } {
  let replay: Replay;
  try {
    replay = readReplay(path);
  } catch (err) {
    throw new ToolError(err instanceof Error ? err.message : String(err), 2);
  }
  let level: string;
  try {
    level = readLevel(replay.header.level);
  } catch (err) {
    throw new ToolError(err instanceof Error ? err.message : String(err), 2);
  }
  return { name: path.replace(/^.*\//, '').replace(/\.replay\.txt$/, ''), replay, level };
}

const line = (r: RunRow): string =>
  `${r.verdict.padEnd(4)} ${r.replay.padEnd(18)} ${r.layout.padEnd(24)} ${r.mode.padEnd(7)} ${r.cells.padEnd(8)} N_thr ${String(r.threshold.nThr).padEnd(4)}${r.governor ? '' : ' ungoverned'}` +
  ` real ${r.real.verdict} (${r.real.maxPerSecond}/s)` +
  ` headroom ${r.headroom.verdict} (${r.headroom.maxPerSecond}/s)` +
  ` strict ${r.strict.verdict} (advisory)`;

function main(argv: readonly string[]): number {
  const args = parseArgs(argv, ['replay', 'layout', 'mode', 'cells'], ['headroom', 'no-governor']);
  const replays = argv.flatMap((a, i) => (a === '--replay' ? [argv[i + 1] ?? ''] : a.startsWith('--replay=') ? [a.slice(9)] : []));
  const layout = args.values.get('layout');
  if (layout !== undefined && !Object.hasOwn(LAYOUT_PRESETS, layout)) throw new ToolError(`unknown layout preset '${layout.slice(0, 64)}'`, 2);
  const mode = args.values.get('mode');
  if (mode !== undefined && !FLASH_MODES.includes(mode as FlashMode)) throw new ToolError('--mode must be color, mono or reduced', 2);
  const cellsArg = args.values.get('cells');
  if (cellsArg !== undefined && cellsArg !== 'all' && cellsArg !== 'surfaces') throw new ToolError('--cells must be all or surfaces', 2);
  if (args.positional.length > 0) throw new ToolError(`unexpected argument '${(args.positional[0] ?? '').slice(0, 64)}'`, 2);
  const layouts = layout === undefined ? Object.keys(LAYOUT_PRESETS) : [layout];
  const modes: readonly FlashMode[] = mode === undefined ? FLASH_MODES : [mode as FlashMode];
  const gate = replays.length === 0;
  const governor = !args.flags.has('no-governor');
  const dir = resolve(ROOT, 'tests/replays');
  const files = gate
    ? readdirSync(dir)
        .filter((f) => f.endsWith('.replay.txt'))
        .sort()
        .map((f) => resolve(dir, f))
    : replays;
  const rows: RunRow[] = [];
  let verdict: FlashVerdict = 'PASS';
  for (const file of files) {
    const { name, replay, level } = load(file);
    const stress = gate && name === STRESS;
    const cells = (cellsArg as 'all' | 'surfaces' | undefined) ?? 'all';
    const judgeHeadroom = stress || args.flags.has('headroom');
    for (const m of modes) {
      for (const l of layouts) {
        const r = runFlashCheck(replay, level, { layout: l, mode: m, cells, governor });
        const v = judgeHeadroom ? r.verdict : r.real.verdict;
        rows.push({ replay: name, layout: l, mode: m, cells, governor, verdict: v, real: r.real, headroom: r.headroom, threshold: threshold(l), strict: r.strict });
        verdict = worseVerdict(verdict, v);
      }
    }
  }
  interface Control {
    readonly replay: string;
    readonly layout: string;
    readonly headroom: FlashReport;
    readonly ok: boolean;
  }
  const controls: Control[] = [];
  if (gate) {
    const { replay, level } = load(resolve(dir, `${STRESS}.replay.txt`));
    for (const l of layouts) {
      const r = runFlashCheck(replay, level, { layout: l, governor: false });
      const c: Control = { replay: STRESS, layout: l, headroom: r.headroom, ok: r.headroom.verdict === 'FAIL' };
      controls.push(c);
      if (!c.ok) verdict = 'FAIL';
    }
  }
  const text = [
    ...rows.map(line),
    ...controls.map((c) => `${c.ok ? 'ok  ' : 'FAIL'} negative control: ${c.replay} ungoverned at ${c.layout}, headroom ${c.headroom.verdict} (must FAIL)`),
    `flash-check: ${verdict} (${rows.length} runs${controls.length === 0 ? '' : `, ${controls.length} negative controls`})`,
  ].join('\n');
  const thresholds = Object.fromEntries(layouts.map((l) => [l, threshold(l)]));
  emit(args.json, { ok: verdict !== 'FAIL', verdict, strictThreshold: N_THR_MIN, thresholds, runs: rows, ...(gate ? { negativeControls: controls } : {}) }, text);
  return EXIT[verdict];
}

runTool(import.meta.url, main);
