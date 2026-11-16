// Microbenchmarks (plan: "Performance", Node gates): advisory, never a hard CI
// gate. Per unit and noise-resistant: castNsPerSample and typesetNsPerCell,
// through the Session with an injected clock, on a replay in a portrait and a
// landscape preset, the minimum over RUNS runs.
//
//   node tools/bench.ts [--replay f] [--runs 7] [--baseline bench-baseline.json] [--ratio R] [--strict] [--write-baseline f] [--json]
//
// --baseline compares with a recorded baseline scaled by --ratio (the device
// ratio R_device measured in task 0.11; default 1). Without --strict the exit
// code is always 0 (advisory); with --strict it is 1 when a figure exceeds the
// scaled baseline by more than TOLERANCE. 2 is usage or an unreadable file.
// Until Phase 1 brings the stress replay, the default is tests/replays/walk-route.

import { readFileSync, writeFileSync } from 'node:fs';
import { performance } from 'node:perf_hooks';
import { expandReplay, type Replay } from '../src/core/replay/format.ts';
import { sessionForReplay } from '../src/core/replay/run.ts';
import { PhaseIndex } from '../src/core/session.ts';
import { emit, intValue, parseArgs, runTool, ToolError } from './lib/cli.ts';
import { readLevel, readReplay, replayName, replayPath } from './lib/files.ts';

export const LAYOUTS = ['pixel4a-portrait', 'pixel4a-landscape'] as const;
/** --strict fails a figure more than this fraction over the scaled baseline. */
export const TOLERANCE = 0.25;

export interface BenchResult {
  readonly layout: string;
  readonly frames: number;
  readonly cells: number;
  readonly samples: number;
  readonly castNsPerSample: number;
  readonly typesetNsPerCell: number;
}

function benchLayout(replay: Replay, level: string, layout: string, runs: number): BenchResult {
  const intents = expandReplay(replay);
  let cast = Infinity;
  let typeset = Infinity;
  let cells = 0;
  let samples = 0;
  for (let run = 0; run <= runs; run++) {
    const session = sessionForReplay(replay, level, { layout, now: () => performance.now() });
    let tCast = 0;
    let tTypeset = 0;
    for (const intent of intents) {
      session.step(intent);
      tCast += session.phaseMs[PhaseIndex.cast] ?? 0;
      tTypeset += session.phaseMs[PhaseIndex.typeset] ?? 0;
    }
    const { cols, rows } = session.layout;
    cells = (cols + 2) * rows;
    samples = (cols + 2) * 2 * rows * 4;
    if (run === 0) continue; // a warm-up run while the JIT tiers up
    cast = Math.min(cast, (tCast * 1e6) / (intents.length * samples));
    typeset = Math.min(typeset, (tTypeset * 1e6) / (intents.length * cells));
  }
  return { layout, frames: intents.length, cells, samples, castNsPerSample: cast, typesetNsPerCell: typeset };
}

function main(argv: readonly string[]): number {
  const args = parseArgs(argv, ['replay', 'runs', 'baseline', 'ratio', 'write-baseline'], ['strict']);
  if (args.positional.length > 0) throw new ToolError('usage: node tools/bench.ts [--replay f] [--runs N] [--baseline f] [--ratio R] [--strict] [--write-baseline f] [--json]', 2);
  const file = args.values.get('replay') ?? replayPath('walk-route');
  const runs = intValue(args, 'runs', 7, 1);
  const ratioText = args.values.get('ratio') ?? '1';
  const ratio = Number(ratioText);
  if (!Number.isFinite(ratio) || ratio <= 0) throw new ToolError('--ratio must be a positive number', 2);
  const replay = readReplay(file);
  const level = readLevel(replay.header.level);
  let baseline: BenchResult[] | null = null;
  const baselineFile = args.values.get('baseline');
  if (baselineFile !== undefined) {
    try {
      const v: unknown = JSON.parse(readFileSync(baselineFile, 'utf8'));
      baseline = (v as { results: BenchResult[] }).results;
      if (!Array.isArray(baseline)) throw new Error('no results');
    } catch {
      throw new ToolError(`cannot read baseline ${baselineFile}`, 2);
    }
  }
  const results = LAYOUTS.map((layout) => benchLayout(replay, level, layout, runs));
  const regressions: string[] = [];
  const compared = results.map((r) => {
    const b = baseline?.find((x) => x.layout === r.layout);
    if (b === undefined) return { ...r, baseline: null };
    const cast = r.castNsPerSample / (b.castNsPerSample * ratio);
    const typeset = r.typesetNsPerCell / (b.typesetNsPerCell * ratio);
    if (cast > 1 + TOLERANCE) regressions.push(`${r.layout} castNsPerSample ${((cast - 1) * 100).toFixed(0)}% over baseline`);
    if (typeset > 1 + TOLERANCE) regressions.push(`${r.layout} typesetNsPerCell ${((typeset - 1) * 100).toFixed(0)}% over baseline`);
    return { ...r, baseline: { castRatio: cast, typesetRatio: typeset } };
  });
  const out = args.values.get('write-baseline');
  if (out !== undefined) writeFileSync(out, `${JSON.stringify({ replay: replayName(file), runs, results }, null, 2)}\n`);
  const strict = args.flags.has('strict');
  emit(
    args.json,
    { ok: true, advisory: !strict, replay: replayName(file), runs, ratio, results: compared, regressions },
    [
      `bench ${replayName(file)} (min of ${runs} runs${baseline === null ? '' : `, baseline × ${ratio}`}; advisory${strict ? ', --strict' : ''})`,
      ...compared.map((r) => `  ${r.layout.padEnd(18)} cast ${r.castNsPerSample.toFixed(1)} ns/sample (${r.samples} samples), typeset ${r.typesetNsPerCell.toFixed(1)} ns/cell (${r.cells} cells)`),
      ...regressions.map((x) => `  REGRESSION ${x}`),
    ].join('\n'),
  );
  return strict && regressions.length > 0 ? 1 : 0;
}

runTool(import.meta.url, main);
