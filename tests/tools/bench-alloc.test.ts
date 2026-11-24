// tools/bench.ts (advisory), tools/alloc-check.ts (blocking; its own
// process) and tools/alloc-typeset.ts (the creature art's case, on
// alloc-check's measurement): their CLI contracts. Timing is never asserted
// (Node tests never gate on it); the allocation checks run in a child process,
// never inside the Vitest worker, and each has a negative control.

import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { LAYOUT_PRESET_IDS, presetLayout } from '../../src/core/layout/presets.ts';
import { parseLevel } from '../../src/core/level/format.ts';
import { MAX_ACTORS } from '../../src/core/render/contracts.ts';
import { createShotRecord, recordShots, RecordKind } from '../../src/core/render/shot-record.ts';
import { expandReplay, parseReplay } from '../../src/core/replay/format.ts';
import { createSim, stepSim } from '../../src/core/sim/state.ts';
import { RIFLE_PERIOD_TICKS } from '../../src/core/tuning.ts';
import { CASES, HEAP_GROWTH_LIMIT, LAYOUT_CHANGE, MEASURED_FRAMES, TIERS, WARMUP_FRAMES } from '../../tools/alloc-check.ts';

const BENCH = fileURLToPath(new URL('../../tools/bench.ts', import.meta.url));
const ALLOC = fileURLToPath(new URL('../../tools/alloc-check.ts', import.meta.url));
const ALLOC_TYPESET = fileURLToPath(new URL('../../tools/alloc-typeset.ts', import.meta.url));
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

  it('runs the CI matrix by default: both replays at every tier, the weapon-range stream, plus a layout change to the tallest preset', () => {
    expect(CASES.map((c) => `${c.replay}@${c.tier}`)).toEqual([...TIERS.map((t) => `stress-arena@${t}`), ...TIERS.map((t) => `crowd-alert@${t}`), 'weapon-range@60', 'stress-arena@60']);
    const last = CASES[CASES.length - 1]!;
    expect(last.layouts).toEqual(LAYOUT_CHANGE);
    const rows = LAYOUT_PRESET_IDS.map((id) => presetLayout(id)!.rows);
    expect(presetLayout(LAYOUT_CHANGE[LAYOUT_CHANGE.length - 1]!)!.rows).toBe(Math.max(...rows));
    expect(Math.max(...rows)).toBeGreaterThan(MAX_ACTORS);
  });

  // Every shot of the replays above falls in the warm-up (their players run out of ammo or die), so this case is the
  // one that measures a shot: both weapons, the swaps, the lowered rifle and every phase of the trace and impact marks.
  it('the weapon-range case: a stream outside tests/replays, on the creature-free alloc-range level, that fires both weapons in every loop of the measured window', () => {
    const c = CASES.find((x) => x.replay === 'weapon-range')!;
    expect(c).toMatchObject({ tier: 60, layouts: [], file: 'tests/fixtures/alloc/weapon-range.replay.txt' });
    const path = fileURLToPath(new URL(`../../${c.file}`, import.meta.url));
    expect(existsSync(path)).toBe(true);
    const rp = parseReplay(readFileSync(path, 'utf8'));
    if (!rp.ok) throw new Error(rp.reason);
    expect(rp.replay.header.level).toBe('alloc-range');
    const text = readFileSync(fileURLToPath(new URL('../../levels/alloc-range.txt', import.meta.url)), 'utf8');
    const lv = parseLevel(text);
    if (!lv.ok) throw new Error(lv.reason);
    // Nothing can hurt the player: no creature, no spawner. The page never bundles the level.
    expect(lv.level.things.filter((t) => t.kind === 'gunner' || t.kind === 'spitter' || t.kind === 'spawner')).toEqual([]);
    expect(readFileSync(fileURLToPath(new URL('../../src/web/main.ts', import.meta.url)), 'utf8')).not.toContain('alloc-range');
    const intents = expandReplay(rp.replay);
    // The warm-up and the measured window never wrap the stream (one tick a typeset at the 60 Hz tier).
    expect(intents.length).toBe(7690);
    expect(intents.length).toBeGreaterThanOrEqual(WARMUP_FRAMES + MEASURED_FRAMES);
    const sim = createSim(lv.level, rp.replay.header.seed);
    const rec = createShotRecord();
    const all = { far: 0, wall: 0, launch: 0, burst: 0 };
    const window = { far: 0, wall: 0, launch: 0, burst: 0, swaps: 0, lowered: 0 };
    let minAmmo = Infinity;
    let weapon = sim.act.weapon;
    for (let t = 0; t < intents.length; t++) {
      stepSim(sim, intents[t]!);
      const head = rec.head;
      recordShots(rec, sim);
      const inWindow = sim.tick > WARMUP_FRAMES && sim.tick <= WARMUP_FRAMES + MEASURED_FRAMES;
      const count = (k: keyof typeof all): void => {
        all[k]++;
        if (inWindow) window[k]++;
      };
      if (rec.head !== head) count(rec.kind[head] === RecordKind.far ? 'far' : rec.kind[head] === RecordKind.wall ? 'wall' : 'launch');
      if (sim.act.endN > 0) count('burst');
      if (inWindow && sim.act.weapon !== weapon) window.swaps++;
      if (inWindow && sim.act.weapon === 1 && sim.act.fireCooldown > RIFLE_PERIOD_TICKS) window.lowered++;
      weapon = sim.act.weapon;
      minAmmo = Math.min(minAmmo, sim.act.ammo);
      expect(sim.act.health, `tick ${sim.tick}`).toBe(100);
    }
    expect(all).toEqual({ far: 16, wall: 16, launch: 16, burst: 16 });
    expect(minAmmo).toBeGreaterThanOrEqual(116);
    // 3,000 measured ticks hold 6 whole loops of 480.
    for (const k of ['far', 'wall', 'launch', 'burst'] as const) expect(window[k], k).toBeGreaterThanOrEqual(6);
    expect(window.swaps).toBeGreaterThanOrEqual(12);
    expect(window.lowered).toBeGreaterThanOrEqual(6 * 25);
  });

  it('rejects a bad tier (exit 2)', () => {
    expect(exec(['--expose-gc', ALLOC, '--tier', '75', '--json']).code).toBe(2);
  });
});

// The creature art's case (R4; plan: "Performance"): the committed replays' measured windows hold no creature at every
// size, and no hit, so tools/alloc-typeset.ts drives the typesetter directly with alloc-check's own measurement
// (measureAlloc: its warm-up, its gc observer and both criteria), the hit cues (R9) on a scripted HurtView.
describe('tools/alloc-typeset.ts', () => {
  it('refuses to run without --expose-gc (exit 2, JSON error)', () => {
    const r = exec([ALLOC_TYPESET, '--json']);
    expect(r.code).toBe(2);
    expect(JSON.parse(r.out)).toMatchObject({ ok: false, reason: expect.stringContaining('--expose-gc') });
  });

  const CASE = ['--expose-gc', ALLOC_TYPESET, '--json'];

  it('passes on a creature walking from 12 cells to 0.7 and back at pixel4a-portrait, drawn at every size and in both walk frames through the size epochs, and with the hit cues of a scripted HurtView (its tint, a hit warning, a dying row): zero minor GC, heap growth within the limit', () => {
    const r = exec(CASE);
    const v = JSON.parse(r.out);
    expect(v).toMatchObject({ ok: true, layout: 'pixel4a-portrait', warmup: WARMUP_FRAMES, typesets: 20_000, limit: HEAP_GROWTH_LIMIT, minorGc: 0, pass: true });
    expect(v.heapGrowth).toBeLessThanOrEqual(HEAP_GROWTH_LIMIT);
    // The measured typesets drew the letter alone and every slot (sizes 0..6), both walk frames, and sizes changed on epochs.
    expect(v.sizes).toHaveLength(7);
    for (const [size, n] of (v.sizes as number[]).entries()) expect(n, `size ${size}`).toBeGreaterThan(0);
    expect(v.walk[0]).toBeGreaterThan(0);
    expect(v.walk[1]).toBeGreaterThan(0);
    expect(v.sizeChanges).toBeGreaterThanOrEqual(100);
    // The hit cues were drawn in the measured typesets (R9): the walker in the tint, its warning's letter in a hit
    // warning's ink, and the dying row, each on about the share of the cycle the script gives it.
    expect(v.cues.tinted).toBeGreaterThan(20_000 / 4);
    expect(v.cues.hitWarning).toBeGreaterThan(20_000 / 8);
    expect(v.cues.dying).toBeGreaterThan(20_000 / 4);
    expect(r.code).toBe(0);
  }, 120_000);

  it('negative control: the same case with 256 B of garbage per typeset fails (exit 1), on either criterion', () => {
    const r = exec([...CASE, '--inject-bytes', '256']);
    const v = JSON.parse(r.out);
    expect(v.pass).toBe(false);
    expect(v.heapGrowth > HEAP_GROWTH_LIMIT || v.minorGc > 0).toBe(true);
    expect(r.code).toBe(1);
  }, 120_000);

  it('measures with alloc-check’s measurement, not a copy of it', () => {
    const src = readFileSync(ALLOC_TYPESET, 'utf8');
    expect(src).toContain("from './alloc-check.ts'");
    expect(src).toContain('measureAlloc(');
    expect(src).not.toContain('PerformanceObserver');
    expect(readFileSync(ALLOC, 'utf8')).toContain('export async function measureAlloc(');
  });
});
