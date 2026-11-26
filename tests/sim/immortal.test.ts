// Immortal mode (sim/actors.ts, sim/state.ts): sim state, off at every session
// start, toggled by TickIntent.toggleImmortal on its rising edge (a tick with 1
// after a tick with 0, as use is), and only while the player is alive.
//
// - While it is on, nothing changes health or armor (requirement R22's
//   immortal mode; at the user's request: "Normal stats health should not
//   change in the immortal mode. So if the player changes back to mortal, they
//   have the health where they left it when changing to immortal", armor
//   alike). So the player cannot die, and leaves the mode with exactly the
//   health and armor it entered with:
//   - no hit lowers them, but every shot still lands: a projectile is
//     consumed, a gunner's hit is recorded in hitBy (state().hits, the
//     unwarned-hit check);
//   - no health or armor pickup is taken: it stays on the floor, as a health
//     pickup does at full health and an armor pickup at full armor, and is
//     still there once the mode is off. Ammo pickups, keys and the ammo killed
//     creatures drop are taken as usual.
//   The toggle comes first in its tick and the pickups late in it, so a hit
//   later in the same tick already sees the new mode, the switch-on tick takes
//   no health or armor pickup, and the switch-off tick, mortal from its start,
//   takes one as normal mode does. Turning the mode off leaves health and
//   armor where they are.
// - A run of 1s toggles once: a batch that repeats one intent (a replay's xN,
//   the lockstep clock's advance, play.ts's repeat) toggles once; two toggles
//   need a tick with 0 between them.
// - Its bytes: the sim header's byte 54 (the previous tick's toggle) and the
//   actor header's byte 17 (the mode). Both stay 0 in a stream that never
//   toggles, so encodeSim, simHash and every committed hash are unchanged; a
//   sim state from before them (both bytes 0) restores with the mode off.
//   Decoding refuses a state no tick can reach: the mode on a dead player (it
//   goes on only while the player lives, and then nothing lowers health), and
//   health or armor over its cap (pickups cap both).
//
// A tick is named by the sim.tick it ends with, so the first stepSim is tick 1
// (a script's step index t is tick t + 1).
//
// The negative controls are the same runs without the toggle, the twins of
// tests/sim/actors.test.ts and tests/sim/spawners.test.ts: there each hit
// hurts, and the walks over pickups take them on the way. The committed
// replays, toggled, reach no health or armor pickup while the mode is on, but
// for the two armor pickups under stress-arena's start: on every other replay
// stream the rule is checked to change nothing, and the scripted walks are
// what check that it holds pickups back.

import { describe, expect, it } from 'vitest';
import { parseLevel, type Level } from '../../src/core/level/format.ts';
import { Tag } from '../../src/core/render/contracts.ts';
import { expandReplay } from '../../src/core/replay/format.ts';
import { ACTOR_HEADER_BYTES, PickupKind } from '../../src/core/sim/actors.ts';
import { IDLE_INTENT, type TickIntent } from '../../src/core/sim/input.ts';
import { createSim, creatureByteOffset, decodeSimInto, encodeSim, simHash, stepSim, type Sim } from '../../src/core/sim/state.ts';
import {
  AMMO_DROP,
  AMMO_PICKUP,
  ARMOR_ABSORB_DIVISOR,
  ARMOR_MAX,
  ARMOR_PICKUP,
  GUNNER_DAMAGE,
  PICKUP_RADIUS,
  PLAYER_MAX_HEALTH,
  PLAYER_START_AMMO,
  SPAWNER_DAMAGE,
  SPAWNER_PERIOD_TICKS,
  SPAWNER_SPEED,
  SPIT_DAMAGE,
  SPIT_SPEED,
  SPITTER_WINDUP_TICKS,
  WARN_TICKS,
} from '../../src/core/tuning.ts';
import { level as levelText, replay, REPLAY_NAMES, REPLAY_TIMEOUT_MS } from '../determinism/shared.ts';
import { level } from '../render/scene.ts';

const intent = (o: Partial<TickIntent>): TickIntent => ({ ...IDLE_INTENT, ...o });
const TOGGLE = intent({ toggleImmortal: 1 });
const WALK = intent({ move: 1 });
/** A quarter turn to the right: two turn a walk back the way it came. */
const QUARTER = intent({ turnBam: 2 ** 30 });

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

/** The script, by step index t: the toggle with the first tick (t = 0, tick 1) only (with `on`), idle otherwise. */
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
    // The toggle on tick 2, so tick 1 takes the armor pickup underfoot, mortal: while the mode is on it would stay.
    const on = trace(createSim(lv(), 1), WARN_TICKS + 1, (t) => (t === 1 ? TOGGLE : IDLE_INTENT));
    const off = trace(createSim(lv(), 1), WARN_TICKS + 1, toggledAt0(false));
    const absorbed = Math.floor(GUNNER_DAMAGE / ARMOR_ABSORB_DIVISOR);
    expect([off.at(-1)?.armor, off.at(-1)?.health]).toEqual([ARMOR_PICKUP - absorbed, PLAYER_MAX_HEALTH - GUNNER_DAMAGE + absorbed]);
    expect([at(on, 1).armor, at(on, 1).health], 'tick 1, mortal, takes the armor pickup').toEqual([ARMOR_PICKUP, PLAYER_MAX_HEALTH]);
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

  it('stress-arena with the toggle on its first tick: health and armor stay 100 and 0 for its 900 ticks, the two armor pickups underfoot staying on the floor, while every shot still lands (control: tick 1 takes them, armor falls from tick 16, health from tick 119)', () => {
    const rp = replay('stress-arena');
    const parsed = parseLevel(levelText(rp.header.level));
    if (!parsed.ok) throw new Error(parsed.reason);
    const intents = expandReplay(rp);
    expect(intents).toHaveLength(900);
    const sims: Sim[] = [];
    const run = (toggle: boolean): Tick[] => {
      const s = createSim(parsed.level, rp.header.seed);
      sims.push(s);
      return trace(s, intents.length, (t) => (toggle && t === 0 ? { ...(intents[t] as TickIntent), toggleImmortal: 1 } : (intents[t] as TickIntent)));
    };
    const on = run(true);
    const off = run(false);
    expect(on.filter((k) => k.health !== PLAYER_MAX_HEALTH || k.armor !== 0).map((k) => k.tick)).toEqual([]);
    const armorTaken = (s: Sim): number[] => [...s.act.kKind].flatMap((kind, k) => (kind === PickupKind.armor ? [s.act.kTaken[k] ?? 0] : []));
    expect(armorTaken(sims[0]!), 'on the floor after the last tick').toEqual([0, 0]);
    expect(armorTaken(sims[1]!)).toEqual([1, 1]);
    expect(at(off, 1).armor).toBe(ARMOR_MAX);
    expect(off.find((k) => k.health < PLAYER_MAX_HEALTH)?.tick).toBe(119);
    expect(off.find((k, i) => i > 0 && k.armor < (off[i - 1]?.armor ?? 0))?.tick).toBe(16);
    const hits = (ks: readonly Tick[]): number => ks.reduce((n, k) => n + k.hits.length, 0);
    expect(hits(on), 'the hitscan shots land as in the control').toBe(hits(off));
    expect(hits(on)).toBeGreaterThan(0);
  });
});

/** One tick of a pickup run, after stepSim: the tick just run, the mode, health, armor and landed hits, and the level pickups. */
interface PickupTick {
  readonly tick: number;
  readonly immortal: number;
  readonly health: number;
  readonly armor: number;
  readonly hurt: number;
  /** Each level pickup's taken byte, in level order. */
  readonly taken: readonly number[];
  /** The level pickups on the floor within the take radius of the player (its radius + PICKUP_RADIUS), in level order. */
  readonly reach: readonly number[];
}

/** Runs ticks 1 to n of `script(tick)` on s, recording each. */
function pickupRun(s: Sim, n: number, script: (tick: number) => TickIntent): PickupTick[] {
  const a = s.act;
  const p = s.player.body;
  const r = p.radius + PICKUP_RADIUS;
  const out: PickupTick[] = [];
  for (let k = 1; k <= n; k++) {
    stepSim(s, script(k));
    const reach: number[] = [];
    for (let j = 0; j < a.nPickups; j++) {
      const dx = (a.kX[j] ?? 0) - p.x;
      const dy = (a.kY[j] ?? 0) - p.y;
      if (a.kTaken[j] === 0 && dx * dx + dy * dy < r * r) reach.push(j);
    }
    out.push({ tick: s.tick, immortal: a.immortal, health: a.health, armor: a.armor, hurt: a.hurtN, taken: [...a.kTaken], reach });
  }
  return out;
}

const pick = (ks: readonly PickupTick[], tick: number): PickupTick => {
  const x = ks.find((k) => k.tick === tick);
  if (x === undefined) throw new Error(`no tick ${tick}`);
  return x;
};
/** Each take of a level pickup: [tick, pickup, the mode, health, armor], after the tick. */
const takes = (ks: readonly PickupTick[]): number[][] =>
  ks.flatMap((k, i) => k.taken.flatMap((t, j) => (t === 1 && (i === 0 || ks[i - 1]?.taken[j] === 0) ? [[k.tick, j, k.immortal, k.health, k.armor]] : [])));
/** The ticks with pickup j in reach. */
const inReach = (ks: readonly PickupTick[], j: number): number[] => ks.filter((k) => k.reach.includes(j)).map((k) => k.tick);
const ticks = (from: number, to: number): number[] => Array.from({ length: to - from + 1 }, (_, k) => from + k);
const during = (ks: readonly PickupTick[], from: number, to: number): PickupTick[] => ks.filter((k) => k.tick >= from && k.tick <= to);
/** The ticks of ks whose mode, health, armor or pickups are not the given ones. */
const unlike = (ks: readonly PickupTick[], want: { immortal: number; health: number; armor: number; taken: readonly number[] }): number[] =>
  ks.filter((k) => k.immortal !== want.immortal || k.health !== want.health || k.armor !== want.armor || k.taken.join() !== want.taken.join()).map((k) => k.tick);

/**
 * The walk: a hall 14 by 3 cells inside, seed 1, the player at its west end facing east, a health pickup 4 cells
 * east, an armor pickup 6 cells east, and at its east end a gunner, which sees the player at once and lands its first
 * shot on tick 16. The script: idle to tick 16; the toggle on tick 17; east on ticks 18-102 (to x 8.3, past both);
 * idle to tick 107; the toggle on tick 108; a half turn on ticks 109-110; west on ticks 111-220, over both again.
 */
const WALK_HALL = (): Level => corridor(14, ['player 1.5 2.5 0', 'health 5.5 2.5', 'armor 7.5 2.5', 'gunner 13.5 2.5 180']);
const WALK_TICKS = 220;
const walk = (toggles: boolean) => (k: number): TickIntent =>
  toggles && (k === 17 || k === 108) ? TOGGLE : (k >= 18 && k <= 102) || k >= 111 ? WALK : k === 109 || k === 110 ? QUARTER : IDLE_INTENT;

/**
 * The second walk: a hall 24 by 3 cells inside, seed 7, the player at its west end facing east, standing on an armor
 * pickup; then health, armor, health and armor pickups 4, 6, 8 and 10 cells east, and at the east end a gunner and a
 * spitter facing west. Tick 1 takes the pickup underfoot (armor 50) and the gunner's first shot lands on tick 16, both
 * mortal, so the mode goes on below both caps: the toggle on tick 17, walking east on ticks 17-166 (to x 13.5, past all
 * four); idle to tick 226; the toggle on tick 227; a half turn on ticks 228-229; west on ticks 230-389; idle to 419.
 */
const WALK2_HALL = (): Level =>
  corridor(24, ['player 1.5 2.5 0', 'armor 1.5 2.5', 'health 5.5 2.5', 'armor 7.5 2.5', 'health 9.5 2.5', 'armor 11.5 2.5', 'gunner 23.5 2.5 180', 'spitter 22.5 1.5 180']);
const WALK2_TICKS = 419;
const walk2 = (toggles: boolean) => (k: number): TickIntent =>
  toggles && k === 17 ? intent({ move: 1, toggleImmortal: 1 }) : toggles && k === 227 ? TOGGLE : (k >= 17 && k <= 166) || (k >= 230 && k <= 389) ? WALK : k === 228 || k === 229 ? QUARTER : IDLE_INTENT;

describe('while it is on, no health or armor pickup is taken: it stays on the floor, and the player leaves the mode with the health and armor it entered with', () => {
  it('the walk: on at 94 and 0 armor after a mortal hit, east over a health and an armor pickup, off, and back: both stay on the floor through the stint at 94/0, as at the switch-off, and are taken on the way back, the armor pickup on tick 114 and the health pickup on 139 (control: mortal throughout, the walk east takes them on ticks 61 and 86)', () => {
    const ks = pickupRun(createSim(WALK_HALL(), 1), WALK_TICKS, walk(true));
    expect(pick(ks, 16), 'the gunner’s first hit, mortal').toMatchObject({ immortal: 0, health: PLAYER_MAX_HEALTH - GUNNER_DAMAGE, armor: 0, hurt: 1, taken: [0, 0] });
    const stint = during(ks, 17, 107);
    expect(unlike(stint, { immortal: 1, health: 94, armor: 0, taken: [0, 0] }), 'on, 94/0, both on the floor').toEqual([]);
    // The player walked over both while the mode was on, and a hit landed.
    expect([inReach(stint, 0), inReach(stint, 1)]).toEqual([ticks(61, 73), ticks(86, 98)]);
    expect(stint.filter((k) => k.hurt > 0).map((k) => k.tick)).toEqual([106]);
    expect(pick(ks, 108), 'the switch-off: as at the switch-on').toMatchObject({ immortal: 0, health: 94, armor: 0, taken: [0, 0] });
    expect(takes(ks), 'back west, mortal').toEqual([
      [114, 1, 0, 94, ARMOR_PICKUP],
      [139, 0, 0, PLAYER_MAX_HEALTH, ARMOR_PICKUP],
    ]);
    // The control: mortal throughout, the same walk takes both on the way east.
    expect(takes(pickupRun(createSim(WALK_HALL(), 1), WALK_TICKS, walk(false)))).toEqual([
      [61, 0, 0, PLAYER_MAX_HEALTH, 0],
      [86, 1, 0, PLAYER_MAX_HEALTH, ARMOR_PICKUP],
    ]);
  });

  it('the second walk: on at 96/48, below both caps, east over two health and two armor pickups while three hits land: all four stay on the floor through the stint at 96/48, as at the switch-off on tick 227, and are taken on the way back, mortal, on ticks 248, 273, 298 and 323 (control: mortal throughout, the walk east takes them)', () => {
    const ks = pickupRun(createSim(WALK2_HALL(), 7), WALK2_TICKS, walk2(true));
    expect(pick(ks, 1), 'the pickup underfoot, mortal').toMatchObject({ immortal: 0, health: PLAYER_MAX_HEALTH, armor: ARMOR_PICKUP, taken: [1, 0, 0, 0, 0] });
    expect(pick(ks, 16), 'the gunner’s first hit, mortal').toMatchObject({ immortal: 0, health: 96, armor: 48, hurt: 1 });
    const stint = during(ks, 17, 226);
    expect(unlike(stint, { immortal: 1, health: 96, armor: 48, taken: [1, 0, 0, 0, 0] }), 'on, 96/48, all four on the floor').toEqual([]);
    expect([1, 2, 3, 4].map((j) => inReach(stint, j))).toEqual([ticks(60, 72), ticks(85, 97), ticks(110, 122), ticks(135, 147)]);
    expect(stint.filter((k) => k.hurt > 0).map((k) => k.tick)).toEqual([106, 180, 196]);
    expect(pick(ks, 227), 'the switch-off: as at the switch-on').toMatchObject({ immortal: 0, health: 96, armor: 48, taken: [1, 0, 0, 0, 0] });
    // Back west, mortal: the last armor pickup, the last health pickup, then (after a hit on tick 286) the first of each.
    expect(takes(ks)).toEqual([
      [1, 0, 0, PLAYER_MAX_HEALTH, ARMOR_PICKUP],
      [248, 4, 0, 96, 98],
      [273, 3, 0, PLAYER_MAX_HEALTH, 98],
      [298, 2, 0, 96, ARMOR_MAX],
      [323, 1, 0, PLAYER_MAX_HEALTH, ARMOR_MAX],
    ]);
    // The control: mortal throughout, the walk east takes all four.
    expect(takes(pickupRun(createSim(WALK2_HALL(), 7), WALK2_TICKS, walk2(false))).slice(1).map(([tick, j]) => [tick, j])).toEqual([
      [60, 1],
      [85, 2],
      [110, 3],
      [135, 4],
    ]);
  });

  it("the switch-on tick takes none: stress-arena's start, on two armor pickups, with the toggle on tick 1 keeps armor 0 and both on the floor for all 900 ticks; with it on tick 2, tick 1 takes them, mortal (armor 100)", () => {
    const rp = replay('stress-arena');
    const parsed = parseLevel(levelText(rp.header.level));
    if (!parsed.ok) throw new Error(parsed.reason);
    const intents = expandReplay(rp);
    const run = (on: number): PickupTick[] => pickupRun(createSim(parsed.level, rp.header.seed), intents.length, (k) => (k === on ? { ...(intents[k - 1] as TickIntent), toggleImmortal: 1 } : (intents[k - 1] as TickIntent)));
    const s = createSim(parsed.level, rp.header.seed);
    const armor = [...s.act.kKind].flatMap((kind, j) => (kind === PickupKind.armor ? [j] : []));
    expect(armor).toHaveLength(2);
    const first = run(1);
    expect(pick(first, 1)).toMatchObject({ immortal: 1, armor: 0 });
    expect(armor.every((j) => pick(first, 1).reach.includes(j)), 'both underfoot').toBe(true);
    expect(first.filter((k) => armor.some((j) => k.taken[j] !== 0)).map((k) => k.tick), 'both on the floor').toEqual([]);
    const second = run(2);
    expect(pick(second, 1)).toMatchObject({ immortal: 0, armor: ARMOR_MAX });
    expect(armor.map((j) => pick(second, 1).taken[j])).toEqual([1, 1]);
    expect(pick(second, 2)).toMatchObject({ immortal: 1, armor: ARMOR_MAX });
  });

  it('the switch-off tick, mortal from its start, takes them as normal mode does: standing on a health pickup at 94 while immortal, it stays on the floor from tick 61, when it comes in reach, to 72, and the switch-off on tick 73 takes it (100) (control: switched off on tick 74, it stays through 73 and tick 74 takes it)', () => {
    // The walk's hall with the health pickup alone: on at tick 17, east on ticks 18-65, onto the pickup, then still.
    const lv = (): Level => corridor(14, ['player 1.5 2.5 0', 'health 5.5 2.5', 'gunner 13.5 2.5 180']);
    const run = (off: number): PickupTick[] => pickupRun(createSim(lv(), 1), off + 1, (k) => (k === 17 || k === off ? TOGGLE : k >= 18 && k <= 65 ? WALK : IDLE_INTENT));
    const ks = run(73);
    expect(unlike(during(ks, 61, 72), { immortal: 1, health: 94, armor: 0, taken: [0] }), 'on, 94, on the floor').toEqual([]);
    expect(inReach(ks, 0)[0]).toBe(61);
    expect(during(ks, 61, 72).every((k) => k.reach.includes(0)), 'in reach throughout').toBe(true);
    expect(pick(ks, 73)).toMatchObject({ immortal: 0, health: PLAYER_MAX_HEALTH, taken: [1] });
    const late = run(74);
    expect(pick(late, 73)).toMatchObject({ immortal: 1, health: 94, taken: [0] });
    expect(pick(late, 74)).toMatchObject({ immortal: 0, health: PLAYER_MAX_HEALTH, taken: [1] });
  });

  it('ammo pickups, keys and drops are taken as usual: stress-arena with the toggle on tick 1 takes its four ammo pickups on tick 1, as mortal (50 rounds to 129 after the tick’s first shot); a key under the player sets its bit on the switch-on tick; a killed gunner’s drop is taken on the same tick as mortal', () => {
    const rp = replay('stress-arena');
    const parsed = parseLevel(levelText(rp.header.level));
    if (!parsed.ok) throw new Error(parsed.reason);
    const first = expandReplay(rp)[0] as TickIntent;
    const ammo = (on: boolean): [number, number, number[]] => {
      const s = createSim(parsed.level, rp.header.seed);
      stepSim(s, on ? { ...first, toggleImmortal: 1 } : first);
      return [s.act.immortal, s.act.ammo, [...s.act.kKind].flatMap((kind, j) => (kind === PickupKind.ammo ? [s.act.kTaken[j] ?? 0] : []))];
    };
    expect(ammo(true)).toEqual([1, PLAYER_START_AMMO + 4 * AMMO_PICKUP - 1, [1, 1, 1, 1]]);
    expect(ammo(false)).toEqual([0, PLAYER_START_AMMO + 4 * AMMO_PICKUP - 1, [1, 1, 1, 1]]);
    const key = createSim(room(3, ['player 1.5 2.5 0', 'key1 1.5 2.5']), 1);
    stepSim(key, TOGGLE);
    expect([key.act.immortal, key.keys, key.act.kTaken[0]]).toEqual([1, Tag.key1, 1]);
    // A gunner of 1 health two cells ahead: the rifle kills it on tick 1, and the player walks east onto its drop,
    // within reach from tick 20: [the mode, the take's tick, the drop taken, ammo].
    const drop = (on: boolean): [number, number, number, number] => {
      const s = createSim(corridor(12, ['player 1.5 2.5 0', 'gunner 3.5 2.5 180']), 1);
      s.act.cHealth[0] = 1;
      stepSim(s, intent({ fire: 1, toggleImmortal: on ? 1 : 0 }));
      while (s.act.cDrop[0] === 0 && s.tick < 100) stepSim(s, WALK);
      return [s.act.immortal, s.tick, s.act.cDrop[0] ?? 0, s.act.ammo];
    };
    expect(drop(true)).toEqual([1, 20, 1, PLAYER_START_AMMO - 1 + AMMO_DROP]);
    expect(drop(false)).toEqual([0, 20, 1, PLAYER_START_AMMO - 1 + AMMO_DROP]);
  });
});

/**
 * Immortal mode's rule, checked after every tick of `intents` on a fresh sim of `lv`; returns what broke it, with the
 * mode's ticks, its switch-offs, and the pickup-ticks it held back:
 * - a tick that ends with the mode on leaves health and armor as they were before it and takes no health or armor
 *   pickup, so a pickup on the floor at the switch-on is still there after every tick of the stint;
 * - the player enters each switch-off tick with the health and armor it had before its switch-on tick.
 * Held back: after a tick that ends with the mode on, a health pickup on the floor in reach below full health, or an
 * armor pickup below full armor, which a mortal player would have taken.
 */
function checkRule(lv: Level, seed: number, intents: readonly TickIntent[]): { broken: string[]; on: number; offs: number; held: number } {
  const s = createSim(lv, seed);
  const a = s.act;
  const p = s.player.body;
  const r = p.radius + PICKUP_RADIUS;
  const before = new Uint8Array(a.nPickups);
  const broken: string[] = [];
  let [health0, armor0, on, offs, held] = [0, 0, 0, 0, 0];
  for (const x of intents) {
    before.set(a.kTaken);
    const [mode, health, armor] = [a.immortal, a.health, a.armor];
    stepSim(s, x);
    if (mode === 0 && a.immortal === 1) [health0, armor0] = [health, armor];
    if (mode === 1 && a.immortal === 0) {
      offs++;
      if (health !== health0 || armor !== armor0) broken.push(`tick ${s.tick}: switched off at ${health}/${armor}, on at ${health0}/${armor0}`);
    }
    if (a.immortal !== 1) continue;
    on++;
    if (a.health !== health || a.armor !== armor) broken.push(`tick ${s.tick}: ${health}/${armor} to ${a.health}/${a.armor} while on`);
    for (let j = 0; j < a.nPickups; j++) {
      const kind = a.kKind[j];
      if (kind !== PickupKind.health && kind !== PickupKind.armor) continue;
      if (before[j] === 0 && a.kTaken[j] === 1) broken.push(`tick ${s.tick}: pickup ${j} taken while on`);
      const dx = (a.kX[j] ?? 0) - p.x;
      const dy = (a.kY[j] ?? 0) - p.y;
      if (a.kTaken[j] === 1 || dx * dx + dy * dy >= r * r) continue;
      if (kind === PickupKind.health ? a.health < PLAYER_MAX_HEALTH : a.armor < ARMOR_MAX) held++;
    }
  }
  return { broken, on, offs, held };
}

/** A committed replay's stream with the toggle on the given ticks (its own toggles kept), on its level and seed. */
function toggled(name: string, on: readonly number[]): [Level, number, TickIntent[]] {
  const rp = replay(name);
  const parsed = parseLevel(levelText(rp.header.level));
  if (!parsed.ok) throw new Error(parsed.reason);
  return [parsed.level, rp.header.seed, expandReplay(rp).map((x, t) => (on.includes(t + 1) ? { ...x, toggleImmortal: 1 } : x))];
}
/** `n` idle ticks of a shipped level with the toggle on tick `on`. */
function idleOn(id: string, seed: number, n: number, on: number): [Level, number, TickIntent[]] {
  const parsed = parseLevel(levelText(id));
  if (!parsed.ok) throw new Error(parsed.reason);
  return [parsed.level, seed, Array.from({ length: n }, (_, t) => (t + 1 === on ? TOGGLE : IDLE_INTENT))];
}
const scripted = (lv: Level, seed: number, n: number, script: (tick: number) => TickIntent): [Level, number, TickIntent[]] => [lv, seed, Array.from({ length: n }, (_, t) => script(t + 1))];

const STREAMS: readonly (readonly [string, () => [Level, number, TickIntent[]]])[] = [
  ...REPLAY_NAMES.flatMap((name): [string, () => [Level, number, TickIntent[]]][] => [
    [`${name}, the toggle on tick 1`, () => toggled(name, [1])],
    [`${name}, on at tick 1, off at 301, on again at 601`, () => toggled(name, [1, 301, 601])],
  ]),
  ['the page’s level (typesetter-test) idle, seed 0, on at tick 2, 3,600 ticks', () => idleOn('typesetter-test', 0, 3600, 2)],
  ['the page’s level idle, seed 42, on at tick 2, 3,600 ticks', () => idleOn('typesetter-test', 42, 3600, 2)],
  ['the stress-arena level idle, on at tick 1, 36,000 ticks', () => idleOn('stress-arena', 42, 36_000, 1)],
  ['the walk', () => scripted(WALK_HALL(), 1, WALK_TICKS, walk(true))],
  ['the second walk', () => scripted(WALK2_HALL(), 7, WALK2_TICKS, walk2(true))],
];
/** The streams on which the rule holds a pickup back: the stress arena's armor pickups underfoot from tick 1, and the walks. */
const HOLDS_BACK = new Set(['stress-arena, the toggle on tick 1', 'stress-arena, on at tick 1, off at 301, on again at 601', 'the stress-arena level idle, on at tick 1, 36,000 ticks', 'the walk', 'the second walk']);

describe('on every tick of every stream: a tick that ends with the mode on changes neither health nor armor and takes no health or armor pickup, and each switch-off tick starts with the health and armor of its switch-on', () => {
  it('the streams the rule holds a pickup back on are all in the list, and the dry run, on from its first tick, is too', () => {
    const names = STREAMS.map(([name]) => name);
    expect(names.filter((name) => HOLDS_BACK.has(name))).toHaveLength(HOLDS_BACK.size);
    expect(names).toContain('dry-run, the toggle on tick 1');
  });

  it.each(STREAMS)('%s', { timeout: REPLAY_TIMEOUT_MS }, (name, make) => {
    const r = checkRule(...make());
    expect(r.broken).toEqual([]);
    expect(r.on, 'the mode was on').toBeGreaterThan(0);
    // The rule holds a pickup back only where one is in reach below its cap while the mode is on: the two armor
    // pickups under stress-arena's start, and the walks'. No other stream reaches one, the dry run included (on from
    // its first tick), so there the rule changes nothing.
    expect(r.held > 0, `held back on ${r.held} pickup-ticks`).toBe(HOLDS_BACK.has(name));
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

  it('decode refuses as a bad combat state, leaving the sim untouched, a state no tick can reach: health over PLAYER_MAX_HEALTH, armor over ARMOR_MAX, or the mode on with health at 0 or below (controls: the caps themselves, the mode on at 1 health, and a dead player’s state with the mode off restore)', () => {
    const a = createSim(GUNNER(), 1);
    stepSim(a, TOGGLE);
    const good = encodeSim(a);
    const h = actorHeader(a);
    /** The state after the toggle, with the combat header's health (i32 @0), armor (i32 @4) and mode (u8 @17) set. */
    const combat = (health: number, armor: number, mode: number): Uint8Array => {
      const bytes = good.slice();
      const v = new DataView(bytes.buffer);
      v.setInt32(h, health, true);
      v.setInt32(h + 4, armor, true);
      bytes[h + 17] = mode;
      return bytes;
    };
    const b = createSim(GUNNER(), 1);
    const before = simHash(b);
    const refused: readonly (readonly [number, number, number])[] = [
      [PLAYER_MAX_HEALTH + 1, 0, 0],
      [PLAYER_MAX_HEALTH + 1, 0, 1],
      [2 ** 31 - 1, 0, 0],
      [PLAYER_MAX_HEALTH, ARMOR_MAX + 1, 0],
      [PLAYER_MAX_HEALTH, ARMOR_MAX + 1, 1],
      [PLAYER_MAX_HEALTH, 2 * ARMOR_MAX, 1],
      [0, 0, 1],
      [-4, 0, 1],
      [-(2 ** 31), 0, 1],
    ];
    for (const [health, armor, mode] of refused) {
      expect(decodeSimInto(b, combat(health, armor, mode)), `health ${health}, armor ${armor}, mode ${mode}`).toEqual({ ok: false, reason: 'bad combat state' });
      expect(simHash(b)).toBe(before);
    }
    const restored: readonly (readonly [number, number, number])[] = [
      [PLAYER_MAX_HEALTH, ARMOR_MAX, 1],
      [PLAYER_MAX_HEALTH, ARMOR_MAX, 0],
      [1, 0, 1],
      [0, 0, 0],
      [-4, 0, 0],
    ];
    for (const [health, armor, mode] of restored) {
      const c = createSim(GUNNER(), 1);
      expect(decodeSimInto(c, combat(health, armor, mode)), `health ${health}, armor ${armor}, mode ${mode}`).toEqual({ ok: true });
      expect([c.act.health, c.act.armor, c.act.immortal]).toEqual([health, armor, mode]);
    }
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
