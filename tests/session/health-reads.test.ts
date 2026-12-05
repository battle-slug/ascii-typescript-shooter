// The top line's health and armor (R22's stand-in for #4's HUD, at the user's
// request: the player dies and the card says so, and the line shows the
// health falling first): Session.health and Session.armor read the encoded
// player, with no state of their own, so every restore restores them. Health
// never reads below 0 (the killing hit can take it under: -4 at the idle
// player's death on tick 683, which reads 0), and while immortal mode is on
// both are the frozen real ones (the immortal rule: real health and armor are
// frozen; the IMMORTAL box keeps the would-be health). They allocate nothing,
// so the page reads them on every upload as it reads kills, and
// tools/alloc-check.ts reads them on every typeset
// (tests/tools/bench-alloc.test.ts holds it to every getter uploadCurrent
// reads). A Session without the dev formats (the production page's) serves
// them the same.

import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { createSession } from '../../src/core/dev-formats.ts';
import { expandReplay } from '../../src/core/replay/format.ts';
import { sessionForReplay } from '../../src/core/replay/run.ts';
import { createSession as createBareSession, type Session } from '../../src/core/session.ts';
import { IDLE_INTENT } from '../../src/core/sim/input.ts';
import { PLAYER_MAX_HEALTH } from '../../src/core/tuning.ts';
import { level, replay, REPLAY_NAMES, REPLAY_TIMEOUT_MS } from '../determinism/shared.ts';

/** The tick the idle player dies on, on typesetter-test at seed 0, and the health the killing hit leaves. */
const DEATH_TICK = 683;
const DEATH_HEALTH = -4;

/** What the getters must read: state().player's health, never below 0, and its armor. */
const want = (s: Session): [number, number] => {
  const p = s.state().player;
  return [Math.max(0, p.health), p.armor];
};
const typesetter = (): Session => createSession({ level: level('typesetter-test'), seed: 0, layout: 'pixel4a-landscape' });

describe('Session.health and Session.armor are the encoded player', () => {
  it.each(REPLAY_NAMES)('%s: on every tick, tick 0 included, state().player.health (never below 0) and .armor', { timeout: REPLAY_TIMEOUT_MS }, (name) => {
    const rp = replay(name);
    const s = sessionForReplay(rp, level(rp.header.level), { name });
    const seen = new Set<number>();
    expect([s.health, s.armor], 'tick 0').toEqual(want(s));
    for (const x of expandReplay(rp)) {
      s.step(x, { render: 'none' });
      expect([s.tick, s.health, s.armor]).toEqual([s.tick, ...want(s)]);
      seen.add(s.armor);
    }
    if (name === 'stress-arena') expect(seen.has(100), "stress-arena's armor pickups underfoot").toBe(true);
  });

  it(`idle on typesetter-test: ${PLAYER_MAX_HEALTH} and 0 at tick 0, falling with the hits; on tick ${DEATH_TICK} the health is ${DEATH_HEALTH} and reads 0, and stays 0`, () => {
    const s = typesetter();
    expect([s.tick, s.health, s.armor]).toEqual([0, PLAYER_MAX_HEALTH, 0]);
    let last = PLAYER_MAX_HEALTH;
    while (s.tick < DEATH_TICK + 60) {
      s.step(IDLE_INTENT, { render: 'none' });
      expect([s.tick, s.health, s.armor]).toEqual([s.tick, ...want(s)]);
      expect(s.health, `tick ${s.tick}: never rises`).toBeLessThanOrEqual(last);
      last = s.health;
      if (s.tick === DEATH_TICK - 1) expect(s.state().player.alive).toBe(true);
      if (s.tick === DEATH_TICK) expect([s.state().player.alive, s.state().player.health, s.health]).toEqual([false, DEATH_HEALTH, 0]);
    }
    expect(s.health).toBe(0);
  });

  it('frozen while immortal mode is on: the idle stream with the mode on from tick 1 reads the real health and armor, 100 and 0, past the tick the player died on, while the would-be health falls below 0', () => {
    const s = typesetter();
    s.step({ ...IDLE_INTENT, toggleImmortal: 1 }, { render: 'none' });
    expect(s.immortal).toBe(true);
    while (s.tick < DEATH_TICK + 60) {
      s.step(IDLE_INTENT, { render: 'none' });
      expect([s.tick, s.health, s.armor]).toEqual([s.tick, PLAYER_MAX_HEALTH, 0]);
      expect([s.health, s.armor]).toEqual(want(s));
    }
    expect(s.wouldHealth, 'the would-be health, which the IMMORTAL box shows').toBeLessThan(0);
  });

  it('a restore restores them, and a Session without the dev formats reads the same', () => {
    const s = typesetter();
    s.step(Array.from({ length: DEATH_TICK - 83 }, () => IDLE_INTENT), { render: 'none' });
    const at600 = s.snapshot();
    const mid = [s.health, s.armor];
    s.step(Array.from({ length: 83 }, () => IDLE_INTENT), { render: 'none' });
    expect(s.health).toBe(0);
    s.restore(at600);
    expect([s.health, s.armor]).toEqual(mid);
    const bare = createBareSession({ level: level('typesetter-test'), seed: 0, layout: 'pixel4a-landscape' });
    bare.step(Array.from({ length: DEATH_TICK - 83 }, () => IDLE_INTENT), { render: 'none' });
    expect([bare.health, bare.armor]).toEqual(mid);
  });
});

describe('Session.health and Session.armor allocate nothing', () => {
  const READS = fileURLToPath(new URL('./health-reads.ts', import.meta.url));
  const measure = (control: boolean): { reads: number; counted: number; health: number; armor: number; minorGc: number; heapGrowth: number; baseline: number } =>
    JSON.parse(execFileSync(process.execPath, ['--expose-gc', READS, ...(control ? ['--control'] : [])], { encoding: 'utf8' }));

  it('10,000 reads of both in their own process, at stress-arena’s tick 130: no minor GC, and the heap flat (under 1 KB over the measurement’s own cost)', () => {
    const r = measure(false);
    expect(r.reads).toBe(10_000);
    expect(r.counted).toBe(10_000 * (r.health + r.armor));
    expect(r.armor).toBeGreaterThan(0);
    expect(r.minorGc).toBe(0);
    expect(r.heapGrowth - r.baseline).toBeLessThan(1024);
  }, 60_000);

  it('the control: a fresh object kept per read is caught (a minor GC, or 1 KB or more over the measurement’s own cost)', () => {
    const r = measure(true);
    expect(r.counted).toBe(10_000 * (r.health + r.armor));
    expect(r.minorGc > 0 || r.heapGrowth - r.baseline >= 1024).toBe(true);
  }, 60_000);
});
