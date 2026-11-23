import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { run } from '../perf/synthetic.ts';

const TOOL = fileURLToPath(new URL('../../tools/perf-report.ts', import.meta.url));
const dir = mkdtempSync(join(tmpdir(), 'perf-report-'));
const file = (name: string, content: string): string => {
  const p = join(dir, name);
  writeFileSync(p, content);
  return p;
};
const exec = (...args: string[]): { code: number; out: string } => {
  try {
    return { code: 0, out: execFileSync(process.execPath, [TOOL, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }) };
  } catch (err) {
    const e = err as { status: number; stdout: string };
    return { code: e.status, out: e.stdout };
  }
};

describe('tools/perf-report.ts', () => {
  const pass = file('pass.json', JSON.stringify(run({ minutes: 1 })));
  const failing = file('fail.json', JSON.stringify(run({ minutes: 1, work: () => 13 })));
  const invalid = file('invalid.json', JSON.stringify(run({ minutes: 1, P: 2000 / 60, work: () => 9 })));
  const floor = file('floor.json', JSON.stringify(run({ minutes: 1, P: 2000 / 60, requestedTier: 30, work: () => 20 })));

  it('exits 0 valid and passing, 1 failing, 4 INVALID, 2 for usage or a bad file', () => {
    expect(exec(pass).code).toBe(0);
    expect(exec(failing).code).toBe(1);
    expect(exec(invalid).code).toBe(4);
    expect(exec(floor, '--profile', 'floor').code).toBe(0);
    expect(exec(floor).code).toBe(4); // the mid profile needs requested tier 60
    expect(exec().code).toBe(2);
    expect(exec(file('bad.json', '{')).code).toBe(2);
    expect(exec(pass, '--profile', 'fast').code).toBe(2);
  });

  it('a run paused mid-run is INVALID: exit 4, and the reason names the pause, as the page says', () => {
    const r = run({ minutes: 1 });
    const paused = file('paused.json', JSON.stringify({ ...r, events: [{ t: 5000, kind: 'pause', value: 1 }] }));
    expect(exec(paused).code).toBe(4);
    const v = JSON.parse(exec(paused, '--json').out);
    expect(v).toMatchObject({ ok: true, verdict: 'INVALID', reasons: ['a pause mid-run at 5000 ms'] });
  });

  it('--json prints the verdict on one line', () => {
    const r = exec(failing, '--json');
    const v = JSON.parse(r.out);
    expect(v).toMatchObject({ ok: true, verdict: 'FAIL', profile: 'mid', workPct: 95 });
    expect(v.reasons.join(' ')).toMatch(/p95/);
    expect(JSON.parse(exec(file('bad2.json', '[]'), '--json').out)).toMatchObject({ ok: false });
  });
});
