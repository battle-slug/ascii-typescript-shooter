// tools/bench.ts (advisory) and tools/alloc-check.ts (blocking; its own
// process): their CLI contracts. Timing is never asserted (Node tests never
// gate on it); the allocation check runs in a child process, never inside the
// Vitest worker, and its gate has a negative control.

import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { LAYOUT_PRESET_IDS, presetLayout } from '../../src/core/layout/presets.ts';
import { MAX_ACTORS } from '../../src/core/render/contracts.ts';
import { CASES, HEAP_GROWTH_LIMIT, LAYOUT_CHANGE, TIERS, WARMUP_FRAMES } from '../../tools/alloc-check.ts';

const BENCH = fileURLToPath(new URL('../../tools/bench.ts', import.meta.url));
const ALLOC = fileURLToPath(new URL('../../tools/alloc-check.ts', import.meta.url));
const REPLAYS = fileURLToPath(new URL('../replays/', import.meta.url));

function exec(argv: string[]): { code: number; out: string } {
  try {
    return { code: 0, out: execFileSync(process.execPath, argv, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }) };
  } catch (err) {
    const e = err as { status: number; stdout: string };
    return { code: e.status, out: e.stdout };
  }
}

describe('tools/bench.ts', () => {
  it('--json reports ns per sample and per cell for a portrait and a landscape preset, exit 0', () => {
    const r = exec([BENCH, '--runs', '1', '--json']);
    expect(r.code).toBe(0);
    const v = JSON.parse(r.out);
    expect(v).toMatchObject({ ok: true, advisory: true, runs: 1, regressions: [] });
    expect(v.results.map((x: { layout: string }) => x.layout)).toEqual(['pixel4a-portrait', 'pixel4a-landscape']);
    for (const x of v.results) {
      expect(x.castNsPerSample).toBeGreaterThan(0);
      expect(x.typesetNsPerCell).toBeGreaterThan(0);
    }
  }, 30_000);

  it('is advisory: a regression exits 1 only with --strict; usage errors exit 2', () => {
    const dir = mkdtempSync(join(tmpdir(), 'bench-'));
    const base = join(dir, 'baseline.json');
    const tiny = { castNsPerSample: 1e-6, typesetNsPerCell: 1e-6 };
    writeFileSync(base, JSON.stringify({ results: [{ layout: 'pixel4a-portrait', ...tiny }, { layout: 'pixel4a-landscape', ...tiny }] }));
    expect(exec([BENCH, '--runs', '1', '--baseline', base]).code).toBe(0);
    const strict = exec([BENCH, '--runs', '1', '--baseline', base, '--strict', '--json']);
    expect(strict.code).toBe(1);
    expect(JSON.parse(strict.out).regressions.length).toBe(4);
    expect(exec([BENCH, '--ratio', '-1']).code).toBe(2);
    expect(exec([BENCH, '--baseline', join(dir, 'missing.json')]).code).toBe(2);
  }, 60_000);
});

describe('tools/alloc-check.ts', () => {
  it('refuses to run without --expose-gc (exit 2, JSON error)', () => {
    const r = exec([ALLOC, '--json']);
    expect(r.code).toBe(2);
    expect(JSON.parse(r.out)).toMatchObject({ ok: false, reason: expect.stringContaining('--expose-gc') });
  });

  // One case each, the same but for the injected garbage (the full matrix is
  // `npm run alloc-check`, its own CI step).
  const CASE = ['--expose-gc', ALLOC, '--replay', join(REPLAYS, 'stress-arena.replay.txt'), '--tier', '60', '--frames', '1000', '--json'];

  it('passes on the steady-state frame path: zero minor GC, heap growth within the limit', () => {
    const r = exec(CASE);
    const v = JSON.parse(r.out);
    expect(v).toMatchObject({ ok: true, warmup: WARMUP_FRAMES, frames: 1000, limit: HEAP_GROWTH_LIMIT });
    expect(v.cases).toHaveLength(1);
    expect(v.cases[0]).toMatchObject({ replay: 'stress-arena', tier: 60, minorGc: 0, pass: true });
    expect(v.cases[0].heapGrowth).toBeLessThanOrEqual(HEAP_GROWTH_LIMIT);
    expect(v.pass).toBe(true);
    expect(r.code).toBe(0);
  }, 120_000);

  it('negative control: the same case with garbage injected into the frame path fails (exit 1)', () => {
    const r = exec([...CASE, '--inject-bytes', '256']);
    const v = JSON.parse(r.out);
    expect(v.pass).toBe(false);
    expect(v.cases[0].heapGrowth > HEAP_GROWTH_LIMIT || v.cases[0].minorGc > 0).toBe(true);
    expect(r.code).toBe(1);
  }, 120_000);

  it('runs the CI matrix by default: both replays at every tier, plus a layout change to the tallest preset', () => {
    expect(CASES.map((c) => `${c.replay}@${c.tier}`)).toEqual([...TIERS.map((t) => `stress-arena@${t}`), ...TIERS.map((t) => `crowd-alert@${t}`), 'stress-arena@60']);
    const last = CASES[CASES.length - 1]!;
    expect(last.layouts).toEqual(LAYOUT_CHANGE);
    const rows = LAYOUT_PRESET_IDS.map((id) => presetLayout(id)!.rows);
    expect(presetLayout(LAYOUT_CHANGE[LAYOUT_CHANGE.length - 1]!)!.rows).toBe(Math.max(...rows));
    expect(Math.max(...rows)).toBeGreaterThan(MAX_ACTORS);
  });

  it('rejects a bad tier (exit 2)', () => {
    expect(exec(['--expose-gc', ALLOC, '--tier', '75', '--json']).code).toBe(2);
  });
});
