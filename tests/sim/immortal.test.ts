// Immortal mode (sim/actors.ts, sim/state.ts): sim state, off at every session
// start, toggled by TickIntent.toggleImmortal on its rising edge (a tick with 1
// after a tick with 0, as use is), and only while the player is alive.
//
// - While it is on, no hit lowers health or armor, so the player cannot die,
//   but every shot still lands: a projectile is consumed, a gunner's hit is
//   recorded in hitBy (state().hits, the unwarned-hit check). The toggle comes
//   first in its tick, so a hit later in the same tick already sees it.
//   Turning it off leaves health and armor where they are.
// - A run of 1s toggles once: a batch that repeats one intent (a replay's xN,
//   the lockstep clock's advance, play.ts's repeat) toggles once; two toggles
//   need a tick with 0 between them.
// - Its bytes: the sim header's byte 54 (the previous tick's toggle) and the
//   actor header's byte 17 (the mode). Both stay 0 in a stream that never
//   toggles, so encodeSim, simHash and every committed hash are unchanged; a
//   sim state from before them (both bytes 0) restores with the mode off.
//
// The negative controls are the same runs without the toggle, the twins of
// tests/sim/actors.test.ts and tests/sim/spawners.test.ts: there each hit hurts.

import { describe, expect, it } from 'vitest';
import { parseLevel, type Level } from '../../src/core/level/format.ts';
import { expandReplay } from '../../src/core/replay/format.ts';
import { ACTOR_HEADER_BYTES } from '../../src/core/sim/actors.ts';
import { IDLE_INTENT, type TickIntent } from '../../src/core/sim/input.ts';
import { createSim, creatureByteOffset, decodeSimInto, encodeSim, simHash, stepSim, type Sim } from '../../src/core/sim/state.ts';
import {
  ARMOR_ABSORB_DIVISOR,
  ARMOR_PICKUP,
  GUNNER_DAMAGE,
  PLAYER_MAX_HEALTH,
  SPAWNER_DAMAGE,
  SPAWNER_PERIOD_TICKS,
  SPAWNER_SPEED,
  SPIT_DAMAGE,
  SPIT_SPEED,
  SPITTER_WINDUP_TICKS,
  WARN_TICKS,
} from '../../src/core/tuning.ts';
import { level as levelText, replay } from '../determinism/shared.ts';
import { level } from '../render/scene.ts';

const intent = (o: Partial<TickIntent>): TickIntent => ({ ...IDLE_INTENT, ...o });
const TOGGLE = intent({ toggleImmortal: 1 });

/** An open room, 12 by `rows` cells inside (tests/sim/actors.test.ts). */
const room = (rows: number, things: string[]): Level => {
  const wall = '#'.repeat(14);
  return level({ plan: [wall, ...Array.from({ length: rows }, () => `#${'.'.repeat(12)}#`), wall], things });
};

/** A corridor `len` cells long inside, 3 rows (tests/sim/spawners.test.ts). */
const corridor = (len: number, things: string[]): Level => {
  const wall = '#'.repeat(len + 2);
  const open = `#${'.'.repeat(len)}#`;
  return level({ plan: [wall, open, open, open, wall], things });
};

/** The gunner of tests/sim/actors.test.ts:202: it sees the player at once, warns from tick 1, and its shot lands on tick 1 + WARN_TICKS. */
const GUNNER = (): Level => room(5, ['player 1.5 3.5 0', 'gunner 8.5 3.5 180']);
const SHOT_TICK = 1 + WARN_TICKS;

/** One tick's combat numbers: after stepSim, so `tick` is the tick just run. */
interface Tick {
  readonly tick: number;
  readonly health: number;
  readonly armor: number;
  /** This tick's hitscan hits on the player (the attackers' ids). */
  readonly hits: readonly number[];
  readonly projectiles: number;
}

/** Runs `n` ticks of `script(t)` (t from 0), recording each. */
function trace(s: Sim, n: number, script: (t: number) => TickIntent): Tick[] {
  const out: Tick[] = [];
  for (let t = 0; t < n; t++) {
    stepSim(s, script(t));
    let projectiles = 0;
    for (const alive of s.act.pAlive) projectiles += alive;
    out.push({ tick: s.tick, health: s.act.health, armor: s.act.armor, hits: [...s.act.hitBy.subarray(0, s.act.hitN)], projectiles });
  }
  return out;
}

/** The script: the toggle on tick 0 only (with `on`), idle otherwise. */
const toggledAt0 = (on: boolean) => (t: number): TickIntent => (on && t === 0 ? TOGGLE : IDLE_INTENT);

const at = (ticks: readonly Tick[], tick: number): Tick => {
  const x = ticks.find((k) => k.tick === tick);
  if (x === undefined) throw new Error(`no tick ${tick}`);
  return x;
};

describe('immortal mode is sim state, toggled on the rising edge of toggleImmortal', () => {
  it('is off at every session start', () => {
    const s = createSim(GUNNER(), 1);
    expect([s.act.immortal, s.immortalHeld]).toEqual([0, 0]);
  });

  it('a run of 1s toggles once, 1, 0, 1 toggles twice, and two 1s in consecutive ticks once', () => {
    const s = createSim(room(3, ['player 1.5 2.5 0']), 1);
    const modes: number[] = [];
    for (const x of [...Array<TickIntent>(60).fill(TOGGLE), IDLE_INTENT, TOGGLE, IDLE_INTENT, TOGGLE, TOGGLE, IDLE_INTENT]) {
      stepSim(s, x);
      modes.push(s.act.immortal);
    }
    expect(modes.slice(0, 60)).toEqual(Array(60).fill(1));
    expect(modes.slice(60)).toEqual([1, 0, 0, 1, 1, 1]);
  });

  it('a toggle without its field (an intent from before it) is no toggle: absent is 0', () => {
    const s = createSim(room(3, ['player 1.5 2.5 0']), 1);
    stepSim(s, { move: 0, strafe: 0, turnBam: 0, fire: 0, use: 0, weapon: 0 });
    expect(s.act.immortal).toBe(0);
    stepSim(s, TOGGLE);
    expect(s.act.immortal).toBe(1);
  });

  it('the toggle comes first in its tick: a gunner shot landing in the same tick already finds the mode on (control: one tick later, it hurts)', () => {
    const run = (toggleTick: number): Tick[] => trace(createSim(GUNNER(), 1), SHOT_TICK, (t) => (t + 1 === toggleTick ? TOGGLE : IDLE_INTENT));
    const same = at(run(SHOT_TICK), SHOT_TICK);
    expect(same.hits, 'the shot lands').toEqual([1]);
    expect(same.health).toBe(PLAYER_MAX_HEALTH);
    // The control: toggled after the shot's tick, the shot hurts.
    const late = at(run(SHOT_TICK + 1), SHOT_TICK);
    expect(late.hits).toEqual([1]);
    expect(late.health).toBe(PLAYER_MAX_HEALTH - GUNNER_DAMAGE);
  });

  it('a dead player cannot toggle it: no tick while dead changes the mode (the toggle is inside the alive gate)', () => {
    const s = createSim(room(3, ['player 1.5 2.5 0', 'gunner 8.5 2.5 180']), 1);
    s.act.health = 1;
    for (let t = 0; t < SHOT_TICK; t++) stepSim(s, IDLE_INTENT);
    expect(s.act.health).toBeLessThanOrEqual(0);
    for (const x of [TOGGLE, IDLE_INTENT, TOGGLE, TOGGLE, IDLE_INTENT, TOGGLE]) {
      stepSim(s, x);
      expect(s.act.immortal).toBe(0);
    }
  });
});

describe('while it is on, no hit lowers health or armor, and every shot still lands', () => {
  it("a gunner's hitscan shot: health stays, and the shot is recorded in hitBy on its tick (control: it hurts)", () => {
    const n = 2 * SHOT_TICK + 100;
    const on = trace(createSim(GUNNER(), 1), n, toggledAt0(true));
    const off = trace(createSim(GUNNER(), 1), n, toggledAt0(false));
    expect(at(on, SHOT_TICK).hits).toEqual([1]);
    expect(on.every((k) => k.health === PLAYER_MAX_HEALTH && k.armor === 0)).toBe(true);
    expect(on.map((k) => k.hits), "the same shots land, on the same ticks: the sim's creatures never read the mode").toEqual(off.map((k) => k.hits));
    expect(at(off, SHOT_TICK).health).toBe(PLAYER_MAX_HEALTH - GUNNER_DAMAGE);
  });

  it("a spitter's projectile: health stays, and the projectile is consumed on the tick it hits (control: the same tick, it hurts)", () => {
    const lv = (): Level => room(7, ['player 1.5 1.5 0', 'spitter 9.5 1.5 180']);
    const n = SPITTER_WINDUP_TICKS + 1 + Math.ceil(8 / SPIT_SPEED) + 2;
    const on = trace(createSim(lv(), 1), n, toggledAt0(true));
    const off = trace(createSim(lv(), 1), n, toggledAt0(false));
    const hit = off.findIndex((k) => k.health < PLAYER_MAX_HEALTH);
    expect(hit, 'the control is hit').toBeGreaterThan(SPITTER_WINDUP_TICKS);
    expect(off[hit]?.health).toBe(PLAYER_MAX_HEALTH - SPIT_DAMAGE);
    expect([off[hit - 1]?.projectiles, off[hit]?.projectiles]).toEqual([1, 0]);
    expect([on[hit - 1]?.projectiles, on[hit]?.projectiles], 'consumed by the hit, on the same tick').toEqual([1, 0]);
    expect(on.every((k) => k.health === PLAYER_MAX_HEALTH)).toBe(true);
  });

  it("a spawner's projectile: health stays (control: it hurts for SPAWNER_DAMAGE)", () => {
    const lv = (): Level => corridor(12, ['player 6.5 2.5 180', 'spawner 2.5 2.5 0']);
    // The first spawner throws first on tick SPAWNER_PERIOD_TICKS (its stagger is 0); 5 cells later it reaches the player.
    const n = SPAWNER_PERIOD_TICKS + Math.ceil(5 / SPAWNER_SPEED);
    const on = trace(createSim(lv(), 1), n, toggledAt0(true));
    const off = trace(createSim(lv(), 1), n, toggledAt0(false));
    expect(off.at(-1)?.health).toBe(PLAYER_MAX_HEALTH - SPAWNER_DAMAGE);
    expect(on.every((k) => k.health === PLAYER_MAX_HEALTH)).toBe(true);
    expect(on.map((k) => k.projectiles), 'the same projectile, consumed on the same tick').toEqual(off.map((k) => k.projectiles));
  });

  it('through armor: neither armor nor health drops (control: armor absorbs its share, health takes the rest)', () => {
    const lv = (): Level => room(3, ['player 1.5 2.5 0', 'armor 1.5 2.5', 'gunner 8.5 2.5 180']);
    const on = trace(createSim(lv(), 1), WARN_TICKS + 1, toggledAt0(true));
    const off = trace(createSim(lv(), 1), WARN_TICKS + 1, toggledAt0(false));
    const absorbed = Math.floor(GUNNER_DAMAGE / ARMOR_ABSORB_DIVISOR);
    expect([off.at(-1)?.armor, off.at(-1)?.health]).toEqual([ARMOR_PICKUP - absorbed, PLAYER_MAX_HEALTH - GUNNER_DAMAGE + absorbed]);
    expect(on.at(-1)?.hits).toEqual([1]);
    expect([on.at(-1)?.armor, on.at(-1)?.health]).toEqual([ARMOR_PICKUP, PLAYER_MAX_HEALTH]);
  });

  it('turning it off leaves health and armor where they are, and the next hit lowers them again', () => {
    // The gunner shoots every WARN_TICKS + its cooldown. The mode is off for its first shot, toggled on the tick after it,
    // and off again the tick after the second.
    const s = createSim(GUNNER(), 1);
    const shots: { health: number; mode: number }[] = [];
    let toggle = false;
    for (let t = 0; shots.length < 3; t++) {
      if (t > 2000) throw new Error('the gunner stopped shooting');
      stepSim(s, toggle ? TOGGLE : IDLE_INTENT);
      if (toggle) expect([s.act.health, s.act.armor], 'a toggle changes neither').toEqual([shots.at(-1)?.health, 0]);
      toggle = false;
      if (s.act.hitN === 0) continue;
      shots.push({ health: s.act.health, mode: s.act.immortal });
      toggle = shots.length < 3;
    }
    expect(shots).toEqual([
      { health: PLAYER_MAX_HEALTH - GUNNER_DAMAGE, mode: 0 },
      { health: PLAYER_MAX_HEALTH - GUNNER_DAMAGE, mode: 1 },
      { health: PLAYER_MAX_HEALTH - 2 * GUNNER_DAMAGE, mode: 0 },
    ]);
  });

  it('stress-arena with the toggle on tick 0: health stays 100 and armor never drops for its 900 ticks, while every shot still lands (control: armor falls from tick 16, health from tick 119)', () => {
    const rp = replay('stress-arena');
    const parsed = parseLevel(levelText(rp.header.level));
    if (!parsed.ok) throw new Error(parsed.reason);
    const intents = expandReplay(rp);
    expect(intents).toHaveLength(900);
    const run = (toggle: boolean): Tick[] => trace(createSim(parsed.level, rp.header.seed), intents.length, (t) => (toggle && t === 0 ? { ...(intents[t] as TickIntent), toggleImmortal: 1 } : (intents[t] as TickIntent)));
    const on = run(true);
    const off = run(false);
    expect(on.every((k) => k.health === PLAYER_MAX_HEALTH)).toBe(true);
    expect(on.every((k, i) => i === 0 || k.armor >= (on[i - 1]?.armor ?? 0))).toBe(true);
    expect(off.find((k) => k.health < PLAYER_MAX_HEALTH)?.tick).toBe(119);
    expect(off.find((k, i) => i > 0 && k.armor < (off[i - 1]?.armor ?? 0))?.tick).toBe(16);
    const hits = (ks: readonly Tick[]): number => ks.reduce((n, k) => n + k.hits.length, 0);
    expect(hits(on), 'the hitscan shots land as in the control').toBe(hits(off));
    expect(hits(on)).toBeGreaterThan(0);
  });
});

describe('its bytes', () => {
  /** Where the actor state's combat header starts in encodeSim's output. */
  const actorHeader = (s: Sim): number => creatureByteOffset(s, 0) - ACTOR_HEADER_BYTES;

  it('the sim header byte 54 holds the last tick\'s toggle and the actor header byte 17 the mode; a sim state with the mode on round-trips, and the run goes on identically', () => {
    const a = createSim(GUNNER(), 1);
    stepSim(a, TOGGLE);
    const bytes = encodeSim(a);
    expect([bytes[54], bytes[actorHeader(a) + 17]]).toEqual([1, 1]);
    const b = createSim(GUNNER(), 1);
    expect(decodeSimInto(b, bytes)).toEqual({ ok: true });
    expect([b.act.immortal, b.immortalHeld]).toEqual([1, 1]);
    expect(encodeSim(b)).toEqual(bytes);
    // A held toggle does not flip it again after the restore; a fresh one does.
    for (const x of [TOGGLE, TOGGLE, IDLE_INTENT, TOGGLE, ...Array<TickIntent>(2 * SHOT_TICK).fill(IDLE_INTENT)]) {
      stepSim(a, x);
      stepSim(b, x);
      expect(simHash(b)).toBe(simHash(a));
    }
    expect([b.act.immortal, b.act.health]).toEqual([0, PLAYER_MAX_HEALTH - GUNNER_DAMAGE]);
  });

  it('decode rejects byte 54 = 2 (bad flags) and actor byte 17 = 2 (bad combat state), leaving the sim untouched', () => {
    const a = createSim(GUNNER(), 1);
    stepSim(a, TOGGLE);
    const good = encodeSim(a);
    const b = createSim(GUNNER(), 1);
    const h = simHash(b);
    const flags = good.slice();
    flags[54] = 2;
    expect(decodeSimInto(b, flags)).toEqual({ ok: false, reason: 'bad flags' });
    const combat = good.slice();
    combat[actorHeader(a) + 17] = 2;
    expect(decodeSimInto(b, combat)).toEqual({ ok: false, reason: 'bad combat state' });
    expect(simHash(b)).toBe(h);
  });

  it('a sim state from before them (both bytes 0) restores with the mode off', () => {
    const a = createSim(GUNNER(), 1);
    stepSim(a, TOGGLE);
    const old = encodeSim(a);
    old[54] = 0;
    old[actorHeader(a) + 17] = 0;
    const b = createSim(GUNNER(), 1);
    expect(decodeSimInto(b, old)).toEqual({ ok: true });
    expect([b.act.immortal, b.immortalHeld]).toEqual([0, 0]);
  });

  it('both bytes stay 0 on every tick of a stream that never toggles (stress-arena), so the committed hashes stay', () => {
    const rp = replay('stress-arena');
    const parsed = parseLevel(levelText(rp.header.level));
    if (!parsed.ok) throw new Error(parsed.reason);
    const s = createSim(parsed.level, rp.header.seed);
    const off = actorHeader(s) + 17;
    let set = 0;
    for (const x of expandReplay(rp)) {
      stepSim(s, x);
      const bytes = encodeSim(s);
      if (bytes[54] !== 0 || bytes[off] !== 0) set++;
    }
    expect(set).toBe(0);
  });
});
