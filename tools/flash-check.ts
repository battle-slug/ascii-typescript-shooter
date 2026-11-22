// flash-check: the flash-safety gate (task 1.8; plan: "Flash safety"; origin
// R14). Runs replays through the Session in lockstep and the checker
// (src/core/replay/flash-check.ts) at every layout preset, in colour, mono and
// reduced-flash.
//
// With no --replay it is the gate (`npm run flash`):
// - every committed replay (tests/replays) on its own level, every preset and
//   mode, judging every cell at gain 1;
// - except the stress replay (stress-arena), which is judged on its surfaces
//   (scene lighting, the governor's job) at gain 1 and at the headroom gain;
//   its crowd fight's actor shimmer is reported per run as `allCells`, not
//   gated (a known finding, task 1.8);
// - and the negative control: the stress replay without the governor must
//   FAIL at the headroom gain, or the gate fails.
// With --replay <file> (repeatable) it checks those replays: --cells all|surfaces
// (default all), --headroom to judge the headroom gain too, --no-governor for an
// ungoverned run (never a game option). --layout and --mode narrow any run.
//
// Usage: node tools/flash-check.ts [--replay <file>]... [--layout <id>] [--mode color|mono|reduced]
//          [--cells all|surfaces] [--headroom] [--no-governor] [--json]
// Exit codes: 0 PASS; 1 FAIL (or a negative control that passed); 3 WARN; 2 usage or unreadable input.

import { readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { LAYOUT_PRESETS } from '../src/core/layout/presets.ts';
import { FLASH_MODES, runFlashCheck, worseVerdict, type FlashMode, type FlashReport, type FlashVerdict } from '../src/core/replay/flash-check.ts';
import type { Replay } from '../src/core/replay/format.ts';
import { emit, parseArgs, runTool } from './lib/cli.ts';
import { readLevel, readReplay, ROOT, ToolError } from './lib/files.ts';

const STRESS = 'stress-arena';
const EXIT: Readonly<Record<FlashVerdict, number>> = { PASS: 0, FAIL: 1, WARN: 3 };

interface RunRow {
  readonly replay: string;
  readonly layout: string;
  readonly mode: FlashMode;
  readonly cells: 'all' | 'surfaces';
  readonly governor: boolean;
  readonly verdict: FlashVerdict;
  readonly real: FlashReport;
  readonly headroom: FlashReport;
  readonly allCells?: FlashVerdict;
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
  `${r.verdict.padEnd(4)} ${r.replay.padEnd(18)} ${r.layout.padEnd(24)} ${r.mode.padEnd(7)} ${r.cells.padEnd(8)}${r.governor ? '' : ' ungoverned'}` +
  ` real ${r.real.verdict} (${r.real.failPerSecond}/s fail gate, ${r.real.maxPerSecond}/s warn gate)` +
  ` headroom ${r.headroom.verdict} (${r.headroom.failPerSecond}/s, ${r.headroom.maxPerSecond}/s)` +
  (r.allCells === undefined ? '' : ` all cells ${r.allCells}`);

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
    const cells = stress ? 'surfaces' : ((cellsArg as 'all' | 'surfaces' | undefined) ?? 'all');
    const judgeHeadroom = stress || args.flags.has('headroom');
    for (const m of modes) {
      for (const l of layouts) {
        const r = runFlashCheck(replay, level, { layout: l, mode: m, cells, governor });
        const v = judgeHeadroom ? r.verdict : r.real.verdict;
        const all = stress ? runFlashCheck(replay, level, { layout: l, mode: m, cells: 'all' }).real.verdict : undefined;
        rows.push({ replay: name, layout: l, mode: m, cells, governor, verdict: v, real: r.real, headroom: r.headroom, ...(all === undefined ? {} : { allCells: all }) });
        verdict = worseVerdict(verdict, v);
      }
    }
  }
  let control: { readonly replay: string; readonly layout: string; readonly headroom: FlashReport; readonly ok: boolean } | null = null;
  if (gate) {
    const { replay, level } = load(resolve(dir, `${STRESS}.replay.txt`));
    const l = layouts[0] ?? 'pixel4a-portrait';
    const r = runFlashCheck(replay, level, { layout: l, governor: false, cells: 'surfaces' });
    control = { replay: STRESS, layout: l, headroom: r.headroom, ok: r.headroom.verdict === 'FAIL' };
    if (!control.ok) verdict = 'FAIL';
  }
  const text = [
    ...rows.map(line),
    ...(control === null ? [] : [`${control.ok ? 'ok  ' : 'FAIL'} negative control: ${control.replay} ungoverned at ${control.layout}, headroom ${control.headroom.verdict} (must FAIL)`]),
    `flash-check: ${verdict} (${rows.length} runs)`,
  ].join('\n');
  emit(args.json, { ok: verdict !== 'FAIL', verdict, runs: rows, ...(control === null ? {} : { negativeControl: control }) }, text);
  return EXIT[verdict];
}

runTool(import.meta.url, main);
