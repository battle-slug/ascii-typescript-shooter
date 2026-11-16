// tools/bench.ts (advisory) and tools/alloc-check.ts (its own process): their
// CLI contracts. Neither measurement is asserted here: Node tests never gate on
// timing, and the allocation check must not run inside a Vitest worker.

import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const BENCH = fileURLToPath(new URL('../../tools/bench.ts', import.meta.url));
const ALLOC = fileURLToPath(new URL('../../tools/alloc-check.ts', import.meta.url));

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

  it('runs a short check in its own process and reports its numbers', () => {
    const r = exec(['--expose-gc', ALLOC, '--warmup', '5', '--frames', '5', '--json']);
    expect([0, 1]).toContain(r.code);
    expect(JSON.parse(r.out)).toMatchObject({ ok: true, replay: 'walk-route', frames: 5, limit: 65536 });
  });
});
