// Session.hurtBorder: whether the frame border shows a player hit (R15's
// margins), for BORDER_TICKS ticks from the last hit that landed
// (render/hit-record.ts borderOn over the Session's hit record, which every
// step path records). The page reads it on every upload, as it reads immortal,
// so it allocates nothing.
//
// - On typesetter-test's idle stream, the hit ticks are measured first from a
//   bare sim beside the session (health or armor fell; the player stands still,
//   on no pickup): the border is false at tick 15, true from 16 (the lit-room
//   gunner's shot), true on exactly the ticks within BORDER_TICKS of a hit, and
//   false from BORDER_TICKS after the last one, the death's, on. That holds on
//   every render path: 'none', 'every', and 30 Hz batches of 2.
// - Immortal mode shows it: the hits land.
// - A tick past 2^32 (a restore can set any tick): a hit on 2^32 − 3 shows on
//   across the wrap.
// - 10,000 reads, in a process of their own measured as alloc-check measures:
//   no minor GC and no heap growth; the control, a fresh object kept per read,
//   fails that.

import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { createSession } from '../../src/core/dev-formats.ts';
import { parseLevel } from '../../src/core/level/format.ts';
import { BORDER_TICKS } from '../../src/core/render/hit-record.ts';
import type { Session } from '../../src/core/session.ts';
import { IDLE_INTENT, type TickIntent } from '../../src/core/sim/input.ts';
import { createSim, stepSim } from '../../src/core/sim/state.ts';
import { readLevel } from '../../tools/lib/files.ts';
import { REPLAY_TIMEOUT_MS } from '../determinism/shared.ts';

const LEVEL = readLevel('typesetter-test');
const open = (): Session => createSession({ level: LEVEL, seed: 42, layout: 'pixel4a-portrait' });
const TOGGLE: TickIntent = { ...IDLE_INTENT, toggleImmortal: 1 };
/** Ticks run: past the idle player's death (it dies within 700 ticks) and its last hit's BORDER_TICKS. */
const TICKS = 800;

/** The idle stream's hits on the player, from a bare sim: each tick whose step lowered health or armor, and the death tick. */
function idleHits(): { hits: number[]; death: number } {
  const lv = parseLevel(LEVEL);
  if (!lv.ok) throw new Error(lv.reason);
  const sim = createSim(lv.level, 42);
  const hits: number[] = [];
  let death = -1;
  for (let t = 0; t < TICKS; t++) {
    const { health, armor } = sim.act;
    stepSim(sim, IDLE_INTENT);
    if (sim.act.health < health || sim.act.armor < armor) hits.push(sim.tick);
    if (death < 0 && sim.act.health <= 0) death = sim.tick;
  }
  return { hits, death };
}
/** Whether the border should show at tick t: within BORDER_TICKS of a hit at or before t. */
const shows = (hits: readonly number[], t: number): boolean => hits.some((h) => h <= t && t - h < BORDER_TICKS);

describe('Session.hurtBorder on typesetter-test’s idle stream', () => {
  const { hits, death } = idleHits();

  it('the stream’s hits, measured first: the first on tick 16, the last the death’s, before TICKS − BORDER_TICKS', () => {
    expect(hits[0]).toBe(16);
    expect(hits.length).toBeGreaterThan(10);
    expect(death).toBeGreaterThan(0);
    expect(hits.at(-1)).toBe(death);
    expect(death + BORDER_TICKS).toBeLessThan(TICKS);
  });

  it.each([
    ["one intent at a time, render 'none'", 1, 'none'],
    ["one intent at a time, render 'every'", 1, 'every'],
    ["30 Hz: lists of 2, render 'last'", 2, 'last'],
    ["a catch-up: lists of 3, render 'last'", 3, 'last'],
  ] as const)('%s: false at tick 15, true from 16, and on every tick true exactly within BORDER_TICKS of a hit', { timeout: REPLAY_TIMEOUT_MS }, (_, per, render) => {
    const s = open();
    expect(s.hurtBorder, 'at the start').toBe(false);
    const wrong: number[] = [];
    const seen = new Map<number, boolean>();
    while (s.tick < TICKS) {
      s.step(per === 1 ? IDLE_INTENT : Array<TickIntent>(per).fill(IDLE_INTENT), { render });
      seen.set(s.tick, s.hurtBorder);
      if (s.hurtBorder !== shows(hits, s.tick)) wrong.push(s.tick);
    }
    expect(wrong, 'ticks the border was wrong').toEqual([]);
    if (per === 1) {
      expect([seen.get(15), seen.get(16)]).toEqual([false, true]);
      expect(seen.get(death + BORDER_TICKS - 1), 'the death’s last border tick').toBe(true);
      expect([...seen].filter(([t, on]) => t >= death + BORDER_TICKS && on), 'after the death’s BORDER_TICKS').toEqual([]);
    }
  });

  it('immortal mode shows it: from the toggle on tick 1 the same hits land, health stays 100, and the border is the mortal run’s until its death', () => {
    const mortal = open();
    const immortal = open();
    immortal.step(TOGGLE);
    mortal.step(IDLE_INTENT);
    for (let t = 1; t < death; t++) {
      mortal.step(IDLE_INTENT, { render: 'none' });
      immortal.step(IDLE_INTENT, { render: 'none' });
      expect(immortal.hurtBorder, `tick ${immortal.tick}`).toBe(mortal.hurtBorder);
    }
    expect(immortal.state().player.health).toBe(100);
    expect(immortal.state().player.immortal).toBe(true);
  });
});

describe('Session.hurtBorder past 2^32', () => {
  it('a hit landing on tick 2^32 − 3 (a restore moved the tick) shows for BORDER_TICKS ticks across the wrap', () => {
    const s = open();
    s.step(Array<TickIntent>(15).fill(IDLE_INTENT));
    const snap = s.snapshot();
    // The sim section's tick (f64 at its byte 16, after the 12-byte snapshot head).
    new DataView(snap.buffer).setFloat64(12 + 16, 2 ** 32 - 4, true);
    const twin = open();
    twin.restore(snap);
    expect([twin.tick, twin.hurtBorder]).toEqual([2 ** 32 - 4, false]);
    const on: number[] = [];
    for (let k = 0; k < 40; k++) {
      twin.step(IDLE_INTENT);
      if (twin.hurtBorder) on.push(twin.tick);
    }
    expect(on).toEqual(Array.from({ length: BORDER_TICKS }, (_, k) => 2 ** 32 - 3 + k));
  });
});

describe('Session.hurtBorder allocates nothing', () => {
  const READS = fileURLToPath(new URL('./hurt-border-reads.ts', import.meta.url));
  const measure = (control: boolean): { reads: number; shown: number; minorGc: number; heapGrowth: number; baseline: number } =>
    JSON.parse(execFileSync(process.execPath, ['--expose-gc', READS, ...(control ? ['--control'] : [])], { encoding: 'utf8' }));

  it('10,000 reads in their own process: no minor GC, and the heap flat (under 1 KB over the measurement’s own cost)', () => {
    const r = measure(false);
    expect(r.reads).toBe(10_000);
    expect(r.shown, 'every read found the border on').toBe(10_000);
    expect(r.minorGc).toBe(0);
    expect(r.heapGrowth - r.baseline).toBeLessThan(1024);
  }, 60_000);

  it('the control: a fresh object kept per read is caught (a minor GC, or 1 KB or more over the measurement’s own cost)', () => {
    const r = measure(true);
    expect(r.shown).toBe(10_000);
    expect(r.minorGc > 0 || r.heapGrowth - r.baseline >= 1024).toBe(true);
  }, 60_000);
});
