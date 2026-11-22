// Verdict for an exported perf run (the ?perf=1 recorder's JSON), computed
// with src/core/perf/stats.ts like the page.
//
// Usage: node tools/perf-report.ts <run.json> [--profile mid|floor] [--json]
// Exit codes: 0 valid and passing, 1 FAIL, 4 INVALID, 2 usage or an unreadable file.
// --json prints { ok: true, verdict, profile, reasons, P, onTime, workP, windows, phases, ... }.

import { readFileSync } from 'node:fs';
import { evaluateRun, parsePerfRun, PHASES, type Profile } from '../src/core/perf/stats.ts';
import { emit, parseArgs, runTool, ToolError } from './lib/cli.ts';

const EXIT = { PASS: 0, FAIL: 1, INVALID: 4 } as const;
const ms = (x: number | null): string => (x === null || !Number.isFinite(x) ? '-' : `${x.toFixed(2)} ms`);

function main(argv: readonly string[]): number {
  const args = parseArgs(argv, ['profile']);
  const file = args.positional[0];
  if (file === undefined || args.positional.length !== 1) throw new ToolError('usage: node tools/perf-report.ts <run.json> [--profile mid|floor] [--json]', 2);
  const profile = args.values.get('profile') ?? 'mid';
  if (profile !== 'mid' && profile !== 'floor') throw new ToolError('--profile must be mid or floor', 2);
  let text: string;
  try {
    text = readFileSync(file, 'utf8');
  } catch {
    throw new ToolError(`cannot read ${file}`, 2);
  }
  const parsed = parsePerfRun(text);
  if (!parsed.ok) throw new ToolError(`${file}: ${parsed.reason}`, 2);
  const v = evaluateRun(parsed.run, profile as Profile);
  const lines = [
    `${v.verdict} (${v.profile}) ${file}`,
    ...v.reasons.map((r) => `  - ${r}`),
    `  P ${ms(v.P)}, ${v.frames} frames after warm-up, on time ${(v.onTime * 100).toFixed(2)}%, work p${v.workPct} ${ms(v.workP)}, dropped ticks ${v.droppedTicks}`,
    `  windows: ${v.windows.map((w) => (w.pass ? 'ok' : 'FAIL')).join(' ')}`,
    `  warnings: ${v.warnings.logged} logged, ${v.warnings.fired} fired, ${v.warnings.short.length} presented on too few frames${v.warnings.short.length > 0 ? ` (ids ${v.warnings.short.slice(0, 8).join(', ')})` : ''}`,
    `  phases${v.coarseTimer ? ' (coarse timer: means only)' : ''}: ${PHASES.map((p) => `${p} ${ms(v.phases[p].mean)}${v.phases[p].p === null ? '' : ` p${v.workPct} ${ms(v.phases[p].p)}`}`).join(', ')}`,
  ];
  emit(args.json, { ok: true, file, ...v }, lines.join('\n'));
  return EXIT[v.verdict];
}

runTool(import.meta.url, main);
