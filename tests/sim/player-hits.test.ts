// This tick's hits that landed on the player (sim/actors.ts ActorState.hurtN):
// a count the sim derives and never encodes, like hitBy and the shot report.
// The Session's hit record (render/hit-record.ts) reads it after every stepSim
// for the frame border (R15).
//
// - damagePlayer counts every hit that lands on a live player, from each source:
//   a gunner's hitscan shot, a spitter's projectile and a spawner's. Immortal
//   mode counts too: the hit lands, only its damage is skipped.
// - Nothing counts once the player is dead, the gunner shots hitBy records after
//   the killing shot on the death tick included (hitBy's push does not look at
//   health; damagePlayer does).
// - stepSim clears it first (clearShotReport, before the alive gate) and
//   decodeSimInto clears it; encodeSim never writes it, so simHash and every
//   committed hash stay.
// - On the committed replays it is non-zero on exactly the ticks health or armor
//   fell (no replay lets the player die), and never below hitN; the dry run
//   alone turns immortal mode on (tools/bots/dry-run.ts), and while it is on its
//   hits count and health and armor never fall; with the mode on from tick 0,
//   stress-arena counts the same hits.
//
// With it, two sums over the same hits (ActorState.hurtDamage and
// hurtAbsorb, derived and never encoded, cleared with hurtN): their damage,
// and the share of it armor would take, each hit's floor(damage /
// ARMOR_ABSORB_DIVISOR) before the armor left caps it. Armor takes a hit's
// share while it lasts, so a tick's hits take min(hurtAbsorb, the armor)
// from armor and the rest from health, in whatever order they land: the two
// numbers stand for the tick's hits. Immortal mode sums them too, though it
// applies neither. The share is floored per hit, so two spits sum 2 + 2,
// where the floor of their summed damage would be 5.
//
// The controls: the death test's twin at full health keeps counting after the
// tick the other dies; and the never-encoded tests set the count and the sums
// to values no tick holds.

import { describe, expect, it } from 'vitest';
import { parseLevel, type Level } from '../../src/core/level/format.ts';
import { expandReplay } from '../../src/core/replay/format.ts';
import { IDLE_INTENT, type TickIntent } from '../../src/core/sim/input.ts';
import { createSim, decodeSimInto, encodeSim, simHash, simStateBytes, stepSim, type Sim } from '../../src/core/sim/state.ts';
import {
  ARMOR_ABSORB_DIVISOR,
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
import { level as levelText, replay, REPLAY_NAMES } from '../determinism/shared.ts';
import { level } from '../render/scene.ts';

const TOGGLE: TickIntent = { ...IDLE_INTENT, toggleImmortal: 1 };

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
const SHOT_TICK = 1 + WARN_TICKS;
/** One source per level, with its damage: the gunner, a spitter's throw, a spawner's (tests/sim/immortal.test.ts). */
const SOURCES: readonly (readonly [string, () => Level, number, number])[] = [
  ['a gunner’s hitscan shot', () => room(5, ['player 1.5 3.5 0', 'gunner 8.5 3.5 180']), SHOT_TICK + 1, GUNNER_DAMAGE],
  ['a spitter’s projectile', () => room(7, ['player 1.5 1.5 0', 'spitter 9.5 1.5 180']), SPITTER_WINDUP_TICKS + 1 + Math.ceil(8 / SPIT_SPEED) + 2, SPIT_DAMAGE],
  ['a spawner’s projectile', () => corridor(12, ['player 6.5 2.5 180', 'spawner 2.5 2.5 0']), SPAWNER_PERIOD_TICKS + Math.ceil(5 / SPAWNER_SPEED), SPAWNER_DAMAGE],
];

/** One tick after stepSim: its tick, this tick's count and sums, health and armor, hitN, and whether immortal mode is on. */
interface Tick {
  readonly tick: number;
  readonly hurt: number;
  readonly damage: number;
  readonly absorb: number;
  readonly health: number;
  readonly armor: number;
  readonly hitN: number;
  readonly immortal: boolean;
}
function trace(s: Sim, intents: readonly TickIntent[]): Tick[] {
  return intents.map((i) => {
    stepSim(s, i);
    const a = s.act;
    return { tick: s.tick, hurt: a.hurtN, damage: a.hurtDamage, absorb: a.hurtAbsorb, health: a.health, armor: a.armor, hitN: a.hitN, immortal: a.immortal === 1 };
  });
}
const idle = (n: number, toggleFirst = false): TickIntent[] => Array.from({ length: n }, (_, t) => (toggleFirst && t === 0 ? TOGGLE : IDLE_INTENT));
/** The ticks whose step lowered health or armor (a hit's; on stress-arena a same-tick health pickup leaves the armor's drop). */
const fell = (ks: readonly Tick[]): number[] => ks.filter((k, i) => i > 0 && (k.health < ks[i - 1]!.health || k.armor < ks[i - 1]!.armor)).map((k) => k.tick);
const counted = (ks: readonly Tick[]): number[] => ks.filter((k) => k.hurt > 0).map((k) => k.tick);

describe('hurtN: this tick’s hits that landed on the player', () => {
  it.each(SOURCES)('%s counts 1 on the tick it lands, and 0 on every other; in immortal mode too, on the same tick', (_, lv, n) => {
    const off = trace(createSim(lv(), 1), idle(n));
    const on = trace(createSim(lv(), 1), idle(n, true));
    const hit = fell(off);
    expect(hit, 'one hit lands in the run').toHaveLength(1);
    expect(off.filter((k) => k.hurt !== 0).map((k) => [k.tick, k.hurt])).toEqual([[hit[0], 1]]);
    // Immortal mode: no damage, the same hit counted.
    expect(on.every((k) => k.health === PLAYER_MAX_HEALTH && k.armor === 0)).toBe(true);
    expect(on.map((k) => k.hurt)).toEqual(off.map((k) => k.hurt));
  });

  it('counts nothing after death: the death tick counts the killing shot only, though hitBy holds both gunners’ shots, and no later tick counts (control: at full health the hits go on)', () => {
    // Two gunners see the player at once: both warn from tick 1, both shots land on SHOT_TICK. A spitter and a
    // spawner keep throwing at where the player stood.
    const lv = (): Level => room(5, ['player 1.5 3.5 0', 'gunner 8.5 3.5 180', 'gunner 8.5 2.5 180', 'spitter 10.5 4.5 180', 'spawner 11.5 3.5 180']);
    const n = 1200;
    const dying = createSim(lv(), 1);
    dying.act.health = 1;
    const dead = trace(dying, idle(n));
    const death = dead.find((k) => k.health <= 0)!;
    expect(death.tick).toBe(SHOT_TICK);
    expect([death.hitN, death.hurt], 'hitBy holds both shots; one landed on a live player').toEqual([2, 1]);
    expect(dead.filter((k) => k.tick !== SHOT_TICK && k.hurt !== 0).map((k) => k.tick), 'ticks that counted, but the death tick').toEqual([]);
    expect(dead.at(-1)!.health, 'nothing hurt the dead player').toBe(death.health);
    // The control: the same level at full health is hit by both gunners on the same tick, and again later.
    const alive = trace(createSim(lv(), 1), idle(n));
    expect(alive.find((k) => k.tick === SHOT_TICK)?.hurt).toBe(2);
    expect(counted(alive).filter((t) => t > SHOT_TICK).length).toBeGreaterThan(3);
  });

  it('is cleared first in every tick, a dead player’s ticks included, and on decode', () => {
    const s = createSim(room(5, ['player 1.5 3.5 0', 'gunner 8.5 3.5 180']), 1);
    const other = createSim(room(5, ['player 1.5 3.5 0', 'gunner 8.5 3.5 180']), 1);
    s.act.hurtN = 7;
    stepSim(s, IDLE_INTENT);
    expect(s.act.hurtN, 'a tick with no hit').toBe(0);
    for (let t = 1; t < SHOT_TICK; t++) stepSim(s, IDLE_INTENT);
    expect(s.act.hurtN, 'the shot’s tick').toBe(1);
    other.act.hurtN = 7;
    expect(decodeSimInto(other, encodeSim(s))).toEqual({ ok: true });
    expect(other.act.hurtN, 'decoded at the shot’s tick').toBe(0);
    s.act.health = 0;
    s.act.hurtN = 7;
    stepSim(s, IDLE_INTENT);
    expect(s.act.hurtN, 'a dead player’s tick').toBe(0);
  });

  it('is never encoded: whatever it holds, encodeSim’s bytes, their length and simHash are the same', () => {
    const s = createSim(room(5, ['player 1.5 3.5 0', 'gunner 8.5 3.5 180']), 1);
    for (let t = 0; t < SHOT_TICK; t++) stepSim(s, IDLE_INTENT);
    expect(s.act.hurtN).toBe(1);
    const bytes = encodeSim(s);
    const size = simStateBytes(s);
    const h = simHash(s);
    s.act.hurtN = 12345;
    expect(simStateBytes(s)).toBe(size);
    expect(encodeSim(s)).toEqual(bytes);
    expect(simHash(s)).toBe(h);
  });
});

describe('hurtDamage and hurtAbsorb: this tick’s landed damage, and the share of it armor would take, summed', () => {
  /** The ticks whose count or sums are not 0, as [tick, hurtN, hurtDamage, hurtAbsorb]. */
  const sums = (ks: readonly Tick[]): number[][] => ks.filter((k) => k.hurt !== 0 || k.damage !== 0 || k.absorb !== 0).map((k) => [k.tick, k.hurt, k.damage, k.absorb]);
  const share = (damage: number): number => Math.floor(damage / ARMOR_ABSORB_DIVISOR);

  it.each(SOURCES)('%s: its damage and its share, floor(damage / ARMOR_ABSORB_DIVISOR), on the tick it lands, and 0 on every other; in immortal mode too, which applies neither', (_, lv, n, damage) => {
    const off = trace(createSim(lv(), 1), idle(n));
    const on = trace(createSim(lv(), 1), idle(n, true));
    expect(sums(off)).toEqual([[fell(off)[0], 1, damage, share(damage)]]);
    expect(sums(on)).toEqual(sums(off));
    expect(on.every((k) => k.health === PLAYER_MAX_HEALTH && k.armor === 0)).toBe(true);
  });

  it('two gunners’ shots on one tick: 12 and 4, where the floor of the summed damage agrees (12 / 3 is 2 + 2); in immortal mode too', () => {
    const lv = (): Level => room(5, ['player 1.5 3.5 0', 'gunner 8.5 3.5 180', 'gunner 8.5 2.5 180']);
    const run = (on: boolean): number[][] => sums(trace(createSim(lv(), 1), idle(200, on)));
    const two = [2, 2 * GUNNER_DAMAGE, 2 * share(GUNNER_DAMAGE)];
    expect(run(false)).toEqual([16, 106, 196].map((t) => [t, ...two]));
    expect(run(true)).toEqual(run(false));
  });

  it('two spits on one tick: 16 and 4, each hit’s share floored before the sum (2 + 2), where the floor of the summed damage is 5; in immortal mode too', () => {
    // Two spitters at the same range, one either side of the player's row: their spits land together.
    const lv = (): Level => room(7, ['player 1.5 3.5 0', 'spitter 9.5 2.5 180', 'spitter 9.5 4.5 180']);
    const run = (on: boolean): number[][] => sums(trace(createSim(lv(), 1), idle(300, on)));
    expect(Math.floor((2 * SPIT_DAMAGE) / ARMOR_ABSORB_DIVISOR), 'the floor of the sum').toBe(2 * share(SPIT_DAMAGE) + 1);
    expect(run(false)).toEqual([86, 170, 255].map((t) => [t, 2, 2 * SPIT_DAMAGE, 2 * share(SPIT_DAMAGE)]));
    expect(run(true)).toEqual(run(false));
  });

  it('the death tick sums the killing shot only, though hitBy holds both gunners’ shots, and no later tick sums a hit (control: at full health both shots sum)', () => {
    // The death test's level: both gunners' shots land on SHOT_TICK; a spitter and a spawner keep throwing.
    const lv = (): Level => room(5, ['player 1.5 3.5 0', 'gunner 8.5 3.5 180', 'gunner 8.5 2.5 180', 'spitter 10.5 4.5 180', 'spawner 11.5 3.5 180']);
    const dying = createSim(lv(), 1);
    dying.act.health = 1;
    const dead = trace(dying, idle(1200));
    expect(dead.find((k) => k.health <= 0)?.tick).toBe(SHOT_TICK);
    expect(sums(dead)).toEqual([[SHOT_TICK, 1, GUNNER_DAMAGE, share(GUNNER_DAMAGE)]]);
    expect(sums(trace(createSim(lv(), 1), idle(SHOT_TICK)))).toEqual([[SHOT_TICK, 2, 2 * GUNNER_DAMAGE, 2 * share(GUNNER_DAMAGE)]]);
  });

  it('they are 0 first in every tick, a dead player’s ticks included, and after a decode', () => {
    const lv = (): Level => room(5, ['player 1.5 3.5 0', 'gunner 8.5 3.5 180']);
    const s = createSim(lv(), 1);
    const other = createSim(lv(), 1);
    const plant = (x: Sim): void => {
      x.act.hurtDamage = 7;
      x.act.hurtAbsorb = 7;
    };
    const read = (x: Sim): number[] => [x.act.hurtDamage, x.act.hurtAbsorb];
    plant(s);
    stepSim(s, IDLE_INTENT);
    expect(read(s), 'a tick with no hit').toEqual([0, 0]);
    for (let t = 1; t < SHOT_TICK; t++) stepSim(s, IDLE_INTENT);
    expect(read(s), 'the shot’s tick').toEqual([GUNNER_DAMAGE, share(GUNNER_DAMAGE)]);
    plant(other);
    expect(decodeSimInto(other, encodeSim(s))).toEqual({ ok: true });
    expect(read(other), 'decoded at the shot’s tick').toEqual([0, 0]);
    s.act.health = 0;
    plant(s);
    stepSim(s, IDLE_INTENT);
    expect(read(s), 'a dead player’s tick').toEqual([0, 0]);
  });

  it('they are never encoded: whatever they hold, encodeSim’s bytes, their length and simHash are the same', () => {
    const s = createSim(room(5, ['player 1.5 3.5 0', 'gunner 8.5 3.5 180']), 1);
    for (let t = 0; t < SHOT_TICK; t++) stepSim(s, IDLE_INTENT);
    expect([s.act.hurtDamage, s.act.hurtAbsorb]).toEqual([GUNNER_DAMAGE, share(GUNNER_DAMAGE)]);
    const bytes = encodeSim(s);
    const size = simStateBytes(s);
    const h = simHash(s);
    s.act.hurtDamage = 12345;
    s.act.hurtAbsorb = 6789;
    expect(simStateBytes(s)).toBe(size);
    expect(encodeSim(s)).toEqual(bytes);
    expect(simHash(s)).toBe(h);
  });
});

describe('hurtN on the committed replays', () => {
  /**
   * Every replay's hits on the player (1 to 3 a tick), counted independently before hurtN existed: every damagePlayer
   * call on a live player. The dry run's and the key-doors run's (tools/bots/dry-run.ts, tools/bots/key-doors.ts),
   * recorded with hurtN, land while immortal mode is on.
   */
  const HITS: Readonly<Record<string, number>> = { 'bomb-throw': 4, 'crowd-alert': 5, 'door-use': 12, 'dry-run': 21, 'key-doors': 31, 'lift-ride': 8, 'stress-arena': 19, 'turn-sweep': 9, 'walk-route': 9, 'warn-at-tick-100': 6, 'weapon-switch': 3 };

  it.each(REPLAY_NAMES)('%s: non-zero on exactly the ticks health or armor fell, or immortal mode kept them, never below hitN, and the replay’s every hit counted', (name) => {
    const rp = replay(name);
    const lv = parseLevel(levelText(rp.header.level));
    if (!lv.ok) throw new Error(lv.reason);
    const ks = trace(createSim(lv.level, rp.header.seed), expandReplay(rp));
    expect(ks.every((k) => k.health > 0), 'nobody dies in a replay').toBe(true);
    // Only the dry run and the key-doors run turn immortal mode on: while it is on, health and armor never fall, and the
    // hits still count.
    expect(ks.some((k) => k.immortal), 'immortal mode').toBe(name === 'dry-run' || name === 'key-doors');
    const mortal = (ts: readonly number[]): number[] => ts.filter((t) => !ks[t - 1]!.immortal);
    expect(mortal(counted(ks))).toEqual(fell(ks));
    expect(mortal(fell(ks))).toEqual(fell(ks));
    expect(ks.filter((k) => k.hurt < k.hitN).map((k) => k.tick)).toEqual([]);
    expect(ks.reduce((n, k) => n + k.hurt, 0)).toBe(HITS[name]);
  });

  it('stress-arena with immortal mode on from tick 0: health stays 100, and every tick counts the hits it counts with the mode off', () => {
    const rp = replay('stress-arena');
    const lv = parseLevel(levelText(rp.header.level));
    if (!lv.ok) throw new Error(lv.reason);
    const intents = expandReplay(rp);
    const off = trace(createSim(lv.level, rp.header.seed), intents);
    const on = trace(createSim(lv.level, rp.header.seed), intents.map((i, t) => (t === 0 ? { ...i, toggleImmortal: 1 } : i)));
    expect(on.every((k) => k.health === PLAYER_MAX_HEALTH)).toBe(true);
    expect(on.map((k) => k.hurt)).toEqual(off.map((k) => k.hurt));
    // The same-tick health pickups (ticks 16, 31, 62 and 106 restore health on a hit tick): the count still sees them.
    for (const t of [16, 31, 62, 106]) expect(off.find((k) => k.tick === t)?.hurt, `tick ${t}`).toBeGreaterThan(0);
  });
});
