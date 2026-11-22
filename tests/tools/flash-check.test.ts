// tools/flash-check.ts: the CLI's contract (exit codes, --json). The gate itself
// (no --replay) runs every replay, preset and mode: `npm run flash`.

import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const TOOL = fileURLToPath(new URL('../../tools/flash-check.ts', import.meta.url));
const STRESS = fileURLToPath(new URL('../replays/stress-arena.replay.txt', import.meta.url));
const run = (...args: string[]) => spawnSync(process.execPath, [TOOL, ...args], { encoding: 'utf8' });
const ONE = ['--replay', STRESS, '--layout', 'pixel4a-portrait', '--mode', 'color', '--cells', 'surfaces', '--json'];

describe('flash-check', () => {
  it('a usage error exits 2 with { ok: false, reason }', () => {
    for (const args of [['--bogus'], ['--layout', 'nope'], ['--mode', 'sepia'], ['--cells', 'some'], ['--replay', '/no/such.replay.txt']]) {
      const r = run(...args, '--json');
      expect(r.status, args.join(' ')).toBe(2);
      expect(JSON.parse(r.stdout)).toMatchObject({ ok: false });
    }
  });

  it('the governed stress replay passes the gate (0 or 3); ungoverned at the headroom gain it FAILs (1)', () => {
    const on = run(...ONE, '--headroom');
    expect([0, 3]).toContain(on.status);
    const j = JSON.parse(on.stdout);
    expect(j).toMatchObject({ ok: true, runs: [{ replay: 'stress-arena', layout: 'pixel4a-portrait', mode: 'color', cells: 'surfaces', governor: true }] });
    expect(on.status).toBe(j.verdict === 'WARN' ? 3 : 0);
    const off = run(...ONE, '--headroom', '--no-governor');
    expect(off.status).toBe(1);
    expect(JSON.parse(off.stdout)).toMatchObject({ ok: false, verdict: 'FAIL' });
  }, 60_000);
});
