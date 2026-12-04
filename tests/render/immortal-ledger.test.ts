// Immortal mode's ledger in the hit record (render/hit-record.ts; requirement
// R22's immortal mode, at the user's request: "in immortal mode the alternative
// stats should be shown with number of hits taken and health going negative
// accordingly"). After its stamps, recordHits keeps, while the mode is on, the
// hits that landed since the switch-on (immHits) and the health and the armor
// the mode kept off them (keptHealth, keptArmor), from the sim's per-tick sums
// (sim/actors.ts hurtN, hurtDamage, hurtAbsorb). While the mode is on nothing
// changes the real health or armor (tests/sim/immortal.test.ts), so:
// - the box's health, the real health less keptHealth, is the health at the
//   switch-on less what the stint's hits would have taken, armor absorbing its
//   usual share (floor(damage / ARMOR_ABSORB_DIVISOR) a hit) while the
//   would-be armor, the real armor less keptArmor, lasts. It goes below 0 with
//   no death, and no pickup moves it: health and armor pickups stay on the
//   floor while the mode is on;
// - a tick's hits take min(hurtAbsorb, the would-be armor) from the would-be
//   armor whatever their order (the identity below), and the rest of their
//   damage from the box's health;
// - every tick that ends with the mode off zeroes the ledger, so each switch-on
//   starts at 0 against the real health and armor then: the switch-on tick's
//   hits count, the switch-off tick's are mortal;
// - the hits and the health kept saturate at LEDGER_MAX, exact below it; the
//   would-be armor's share is clamped at 0, so no ledger makes a hit take more
//   than its damage.
//
// The oracles, independent of the ledger's code:
// - the mortal twin: the same moves on a level without the pickups the immortal
//   run leaves on the floor, so its real health and armor are the box's health
//   and would-be armor on every tick before its death;
// - a per-hit reference: at each switch-on, a copy of the sim from before the
//   switch-on tick (decodeSimInto), mortal, its health raised by BIG and every
//   health and armor pickup marked taken, runs the stint beside it, the same
//   intents without the toggle. Its damagePlayer applies each hit through armor
//   in the sim's own order, and it neither dies nor takes a health or armor
//   pickup, so its health less BIG and its armor are the box's on every tick of
//   the stint, multi-hit ticks and an armor running out mid-tick included;
// - literal figures measured on the real code: the page's level and seed, the
//   committed replays, the long idle runs.
// The controls: the mortal runs, which are hurt by what the box counts; the
// zeroing (a ledger kept across a switch-off fails every switch-on after the
// first); the clamp (a record keeping more armor than the real armor).
//
// A tick is named by the sim.tick it ends with: the first stepSim is tick 1.

import { describe, expect, it } from 'vitest';
import { parseLevel, type Level } from '../../src/core/level/format.ts';
import { createHitRecord, hitBeforeTick, LEDGER_MAX, recordHits, type HitRecord } from '../../src/core/render/hit-record.ts';
import { expandReplay } from '../../src/core/replay/format.ts';
import { CreatureState, PickupKind } from '../../src/core/sim/actors.ts';
import { IDLE_INTENT, type TickIntent } from '../../src/core/sim/input.ts';
import { createSim, decodeSimInto, encodeSim, stepSim, type Sim } from '../../src/core/sim/state.ts';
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
import { level as levelText, replay, REPLAY_NAMES, REPLAY_TIMEOUT_MS } from '../determinism/shared.ts';
import { level } from './scene.ts';

const intent = (o: Partial<TickIntent>): TickIntent => ({ ...IDLE_INTENT, ...o });
const TOGGLE = intent({ toggleImmortal: 1 });
const WALK = intent({ move: 1 });
/** A quarter turn to the right: two turn a walk back the way it came. */
const QUARTER = intent({ turnBam: 2 ** 30 });
const share = (damage: number): number => Math.floor(damage / ARMOR_ABSORB_DIVISOR);
const sum = (xs: readonly number[]): number => xs.reduce((n, x) => n + x, 0);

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
const parsed = (text: string): Level => {
  const p = parseLevel(text);
  if (!p.ok) throw new Error(p.reason);
  return p.level;
};
/** A shipped level's text without the things whose lines match `kinds` (for example /^health /). */
const without = (id: string, kinds: RegExp): string =>
  levelText(id)
    .split('\n')
    .filter((l) => !kinds.test(l))
    .join('\n');

/** The page's level (typesetter-test), as main.ts runs it on seed 0. */
const PAGE = (): Level => parsed(levelText('typesetter-test'));

/** What the IMMORTAL box shows and the ledger behind it, after a tick. */
interface Box {
  readonly tick: number;
  readonly on: boolean;
  readonly hits: number;
  /** The box's health: the real health less the health kept. */
  readonly hp: number;
  /** The real armor less the armor kept (tracked, never shown). */
  readonly wouldArmor: number;
  readonly real: readonly [number, number];
  /** The hits that landed in the tick (the sim's hurtN). */
  readonly landed: number;
}
const box = (s: Sim, r: HitRecord): Box => ({ tick: s.tick, on: s.act.immortal === 1, hits: r.immHits, hp: s.act.health - r.keptHealth, wouldArmor: s.act.armor - r.keptArmor, real: [s.act.health, s.act.armor], landed: s.act.hurtN });
const ledger = (r: HitRecord): number[] => [r.immHits, r.keptHealth, r.keptArmor];

/** A bare sim and a hit record around every tick, as the Session keeps them. */
function recorder(lv: Level, seed: number): { s: Sim; r: HitRecord; step: (i: TickIntent) => Box } {
  const s = createSim(lv, seed);
  const r = createHitRecord(s.act.n);
  return {
    s,
    r,
    step(i) {
      hitBeforeTick(r, s);
      stepSim(s, i);
      recordHits(r, s);
      return box(s, r);
    },
  };
}

/** The gunner of tests/sim/actors.test.ts:202: it sees the player at once, warns from tick 1, and its shot lands on tick 1 + WARN_TICKS. */
const SHOT_TICK = 1 + WARN_TICKS;
/** One source per level, the run's length and its damage (tests/sim/player-hits.test.ts). */
const SOURCES: readonly (readonly [string, () => Level, number, number])[] = [
  ['a gunner’s hitscan shot', () => room(5, ['player 1.5 3.5 0', 'gunner 8.5 3.5 180']), SHOT_TICK + 1, GUNNER_DAMAGE],
  ['a spitter’s projectile', () => room(7, ['player 1.5 1.5 0', 'spitter 9.5 1.5 180']), SPITTER_WINDUP_TICKS + 1 + Math.ceil(8 / SPIT_SPEED) + 2, SPIT_DAMAGE],
  ['a spawner’s projectile', () => corridor(12, ['player 6.5 2.5 180', 'spawner 2.5 2.5 0']), SPAWNER_PERIOD_TICKS + Math.ceil(5 / SPAWNER_SPEED), SPAWNER_DAMAGE],
];

/** Hit by hit, as damagePlayer applies hits through armor: [the armor left, the health taken]. */
function byHit(ds: readonly number[], armor: number): [number, number] {
  let left = armor;
  let taken = 0;
  for (const d of ds) {
    const absorbed = Math.min(share(d), left);
    left -= absorbed;
    taken += d - absorbed;
  }
  return [left, taken];
}

/** A bare sim (one room, no creature) whose act fields a test sets by hand, for recordHits alone. */
const bare = (): Sim => createSim(room(3, ['player 1.5 2.5 0']), 1);
/** recordHits after a tick whose hits did `ds` damage, the mode on (or off) with `armor` and `health`, as set by hand. */
function tickOf(s: Sim, r: HitRecord, ds: readonly number[], armor: number, health = PLAYER_MAX_HEALTH, on = true): void {
  const a = s.act;
  a.immortal = on ? 1 : 0;
  a.armor = armor;
  a.health = health;
  a.hurtN = ds.length;
  a.hurtDamage = sum(ds);
  a.hurtAbsorb = sum(ds.map(share));
  s.tick += 1;
  recordHits(r, s);
}

/** A small deterministic PRNG (mulberry32). */
function rng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

describe('the ledger, hit by hit: what each tick’s hits would have taken', () => {
  it.each(SOURCES)('%s, at 0, 50 and 100 armor: one hit, its damage less armor’s share kept off the health and the share off the armor (control: mortal, the same hit takes exactly that)', (_, lv, n, damage) => {
    const table: number[][] = [];
    for (const armor of [0, 50, 100]) {
      const on = recorder(lv(), 1);
      const off = recorder(lv(), 1);
      on.s.act.armor = armor;
      off.s.act.armor = armor;
      const boxes: Box[] = [];
      const mortal: Box[] = [];
      for (let k = 1; k <= n; k++) {
        boxes.push(on.step(k === 1 ? TOGGLE : IDLE_INTENT));
        mortal.push(off.step(IDLE_INTENT));
      }
      const hit = boxes.findIndex((b) => b.hits > 0);
      expect(hit, 'one hit lands').toBeGreaterThan(0);
      expect(boxes.filter((b) => b.hits !== 0 && b.hits !== 1), 'one hit in the run').toEqual([]);
      const absorbed = Math.min(share(damage), armor);
      expect(boxes.slice(0, hit).every((b) => b.on && b.hits === 0 && b.hp === PLAYER_MAX_HEALTH && b.wouldArmor === armor), 'before it, 0 hits at the real values').toBe(true);
      expect(ledger(on.r), 'after it').toEqual([1, damage - absorbed, absorbed]);
      expect(boxes.every((b) => b.real[0] === PLAYER_MAX_HEALTH && b.real[1] === armor), 'the real health and armor never move').toBe(true);
      // The mortal control is hurt by exactly what the box counts, on the same tick.
      expect(mortal.map((b) => b.real)).toEqual(boxes.map((b) => [b.hp, b.wouldArmor]));
      table.push([armor, boxes.at(-1)!.hp, boxes.at(-1)!.wouldArmor]);
    }
    const s = share(damage);
    expect(table).toEqual([
      [0, PLAYER_MAX_HEALTH - damage, 0],
      [50, PLAYER_MAX_HEALTH - damage + s, 50 - s],
      [100, PLAYER_MAX_HEALTH - damage + s, 100 - s],
    ]);
  });

  it('a tick of a gunner’s shot, a spit and a shell (18 damage): through armor 100, 5 to armor and 13 to health; through armor 3, the armor runs out mid-tick, 3 and 15, in every order', () => {
    const ds = [GUNNER_DAMAGE, SPIT_DAMAGE, SPAWNER_DAMAGE];
    expect([sum(ds), sum(ds.map(share))]).toEqual([18, 5]);
    const orders = [ds, [ds[0]!, ds[2]!, ds[1]!], [ds[1]!, ds[0]!, ds[2]!], [ds[1]!, ds[2]!, ds[0]!], [ds[2]!, ds[0]!, ds[1]!], [ds[2]!, ds[1]!, ds[0]!]];
    for (const [armor, toArmor, toHealth] of [
      [100, 5, 13],
      [3, 3, 15],
    ] as const) {
      for (const o of orders) expect(byHit(o, armor), `${o.join(', ')} through ${armor}`).toEqual([armor - toArmor, toHealth]);
      const s = bare();
      const r = createHitRecord(0);
      tickOf(s, r, ds, armor);
      expect(ledger(r)).toEqual([3, toHealth, toArmor]);
      expect(box(s, r)).toMatchObject({ hp: PLAYER_MAX_HEALTH - toHealth, wouldArmor: armor - toArmor });
    }
  });

  it('the would-be armor running out mid-tick: 3 armor and two spits, hit by hit (2, 6) then (1, 7), by the sums min(4, 3) = 3 to armor and 13 to health; on the stress-arena level at armor 3, tick 16’s three gunner shots take it to 0 and the box to 85, as the mortal twin', () => {
    expect(byHit([SPIT_DAMAGE], 3)).toEqual([1, 6]);
    expect(byHit([SPIT_DAMAGE, SPIT_DAMAGE], 3)).toEqual([0, 13]);
    const s = bare();
    const r = createHitRecord(0);
    tickOf(s, r, [SPIT_DAMAGE, SPIT_DAMAGE], 3);
    expect(ledger(r)).toEqual([2, 13, 3]);
    // The stress-arena level without pickups, armor 3 by hand on both, the mode on at tick 2: tick 16 lands three
    // gunner shots, whose shares (6) outrun the armor.
    const lv = (): Level => parsed(without('stress-arena', /^(ammo|armor|health) /));
    const on = recorder(lv(), 42);
    const twin = recorder(lv(), 42);
    on.s.act.armor = 3;
    twin.s.act.armor = 3;
    for (let k = 1; k <= 16; k++) {
      const b = on.step(k === 2 ? TOGGLE : IDLE_INTENT);
      const t = twin.step(IDLE_INTENT);
      expect([b.hp, b.wouldArmor], `tick ${k}`).toEqual(t.real);
    }
    expect([on.s.act.hurtN, on.s.act.hurtDamage, on.s.act.hurtAbsorb]).toEqual([3, 3 * GUNNER_DAMAGE, 3 * share(GUNNER_DAMAGE)]);
    expect(box(on.s, on.r)).toMatchObject({ on: true, hits: 3, hp: 85, wouldArmor: 0, real: [PLAYER_MAX_HEALTH, 3] });
  });

  it('the identity: every sequence of up to 4 hits of 4, 6 and 8 damage, against armor 0 to 10, takes min(Σ floor(d / 3), the armor) from armor hit by hit, in any order, and the rest from health; recordHits keeps exactly that, from the sums', () => {
    const seqs: number[][] = [[]];
    for (let len = 1; len <= 4; len++) for (const q of seqs.filter((x) => x.length === len - 1)) for (const d of [SPAWNER_DAMAGE, GUNNER_DAMAGE, SPIT_DAMAGE]) seqs.push([...q, d]);
    expect(seqs).toHaveLength(1 + 3 + 9 + 27 + 81);
    const s = bare();
    let cases = 0;
    for (const ds of seqs) {
      for (let armor = 0; armor <= 10; armor++) {
        const [left, taken] = byHit(ds, armor);
        const toArmor = Math.min(sum(ds.map(share)), armor);
        expect([armor - left, taken], `${ds.join(', ')} through ${armor}`).toEqual([toArmor, sum(ds) - toArmor]);
        // From a fresh stint, and from one that kept 2 armor already (the would-be armor 2 less).
        const r = createHitRecord(0);
        tickOf(s, r, ds, armor);
        expect(ledger(r), `recordHits: ${ds.join(', ')} through ${armor}`).toEqual(ds.length === 0 ? [0, 0, 0] : [ds.length, taken, armor - left]);
        if (armor >= 2) {
          const k = createHitRecord(0);
          k.immHits = 1;
          k.keptHealth = 4;
          k.keptArmor = 2;
          tickOf(s, k, ds, armor);
          const [left2, taken2] = byHit(ds, armor - 2);
          expect(ledger(k), `recordHits after 2 kept: ${ds.join(', ')} through ${armor}`).toEqual([1 + ds.length, 4 + taken2, 2 + (armor - 2 - left2)]);
        }
        cases++;
      }
    }
    expect(cases).toBe(121 * 11);
  });

  it('10,000 seeded ticks of 1 to 67 hits, in stints of 1 to 30 ticks, each stint with its own switch-on health and armor, a tick ending with the mode off between them: the ledger, tick by tick, is a hit-by-hit fold’s', () => {
    const next = rng(0x1ed9e5);
    const int = (lo: number, hi: number): number => lo + Math.floor(next() * (hi - lo + 1));
    const s = bare();
    const r = createHitRecord(0);
    let ticks = 0;
    let stints = 0;
    let runOuts = 0;
    while (ticks < 10_000) {
      const armor = int(0, 100);
      const health = int(1, PLAYER_MAX_HEALTH);
      let left = armor;
      let taken = 0;
      let hits = 0;
      for (let k = int(1, 30); k > 0 && ticks < 10_000; k--, ticks++) {
        const ds = Array.from({ length: int(1, 67) }, () => [SPAWNER_DAMAGE, GUNNER_DAMAGE, SPIT_DAMAGE][int(0, 2)]!);
        const before = left;
        const [l, t] = byHit(ds, left);
        left = l;
        taken += t;
        hits += ds.length;
        if (before > 0 && left === 0 && ds.length > 1) runOuts++;
        tickOf(s, r, ds, armor, health);
        expect(ledger(r), `tick ${ticks}`).toEqual([hits, taken, armor - left]);
        expect(box(s, r)).toMatchObject({ hp: health - taken, wouldArmor: left, real: [health, armor] });
      }
      tickOf(s, r, [], armor, health, false);
      expect(ledger(r), 'a tick ending with the mode off zeroes it').toEqual([0, 0, 0]);
      stints++;
    }
    expect([stints, runOuts], 'the stints, and those whose armor ran out within a tick of two or more hits').toEqual([632, 620]);
  });

  it(`saturates at LEDGER_MAX (${LEDGER_MAX}), the hits and the health kept alike, exact below it: the box’s health stops ${LEDGER_MAX} below the switch-on’s`, () => {
    expect(LEDGER_MAX).toBe(999_999);
    const s = bare();
    const r = createHitRecord(0);
    r.immHits = LEDGER_MAX - 3;
    r.keptHealth = LEDGER_MAX - 20;
    tickOf(s, r, [GUNNER_DAMAGE, GUNNER_DAMAGE], 0);
    expect(ledger(r), 'exact below it').toEqual([LEDGER_MAX - 1, LEDGER_MAX - 8, 0]);
    tickOf(s, r, [GUNNER_DAMAGE, GUNNER_DAMAGE], 0);
    expect(ledger(r), 'the hits stop at it; the health is at it').toEqual([LEDGER_MAX, LEDGER_MAX, 0]);
    tickOf(s, r, [SPIT_DAMAGE, SPIT_DAMAGE, SPIT_DAMAGE], 0);
    expect(ledger(r), 'and stay').toEqual([LEDGER_MAX, LEDGER_MAX, 0]);
    expect(box(s, r).hp).toBe(PLAYER_MAX_HEALTH - LEDGER_MAX);
    // The health kept reaches it first, as each hit keeps at least 3 (4 − 1).
    const h = createHitRecord(0);
    h.immHits = 10;
    h.keptHealth = LEDGER_MAX - 1;
    tickOf(s, h, [SPAWNER_DAMAGE], 0);
    expect(ledger(h)).toEqual([11, LEDGER_MAX, 0]);
  });

  it('the belt: a record keeping 50 armor against a real 0 (set by hand: no tick and no restore leaves one) takes a 6-damage hit as 6 health and no armor, not 56', () => {
    const s = bare();
    const r = createHitRecord(0);
    r.immHits = 1;
    r.keptHealth = 4;
    r.keptArmor = 50;
    tickOf(s, r, [GUNNER_DAMAGE], 0);
    expect(ledger(r)).toEqual([2, 4 + GUNNER_DAMAGE, 50]);
    // On the real sim: the gunner's shot of tick 16, the mode on from tick 1 at armor 0.
    const { s: sim, r: rec, step } = recorder(SOURCES[0]![1](), 1);
    step(TOGGLE);
    rec.keptArmor = 50;
    rec.immHits = 1;
    rec.keptHealth = 4;
    for (let k = 2; k <= SHOT_TICK; k++) step(IDLE_INTENT);
    expect(sim.act.hurtN).toBe(1);
    expect(ledger(rec)).toEqual([2, 4 + GUNNER_DAMAGE, 50]);
  });
});

describe('when it counts: from the switch-on, zero on every tick that ends with the mode off', () => {
  it('the page’s level: on exactly at the gunner’s tick 16, that hit counts (1/94, real 100); off exactly at the spit’s tick 74, it is mortal (real 92) and the ledger 0; on again at 76, 0/92; tick 106, 1/86; a toggle held 30 ticks switches it off once', () => {
    const { step } = recorder(PAGE(), 0);
    const toggles = (k: number): boolean => k === 16 || k === 74 || k === 76 || (k >= 107 && k <= 136);
    const at = new Map<number, Box>();
    for (let k = 1; k <= 136; k++) at.set(k, step(toggles(k) ? TOGGLE : IDLE_INTENT));
    expect(at.get(15)).toMatchObject({ on: false, hits: 0, hp: PLAYER_MAX_HEALTH, real: [PLAYER_MAX_HEALTH, 0] });
    expect(at.get(16)).toMatchObject({ on: true, hits: 1, hp: 94, wouldArmor: 0, real: [PLAYER_MAX_HEALTH, 0] });
    expect(at.get(73)).toMatchObject({ on: true, hits: 1, hp: 94 });
    expect(at.get(74)).toMatchObject({ on: false, hits: 0, hp: 92, real: [92, 0] });
    expect(at.get(75)).toMatchObject({ on: false, hits: 0, hp: 92 });
    expect(at.get(76)).toMatchObject({ on: true, hits: 0, hp: 92, real: [92, 0] });
    expect(at.get(106)).toMatchObject({ on: true, hits: 1, hp: 86, real: [92, 0] });
    expect([...at.values()].filter((b) => b.tick >= 107).map((b) => [b.on, b.hits, b.hp])).toEqual(Array.from({ length: 30 }, () => [false, 0, 92]));
  });

  it('on, off and on restarts at the real health: the page’s level with the toggle on ticks 1, 601, 901, 1,501 and 1,503: each stint starts at 0 against the real health then, the mortal ticks between keep 0 and are hurt, and the box is the per-hit reference’s throughout (control: a ledger kept across the switch-offs would carry the first stint’s hits on)', () => {
    const toggles = [1, 601, 901, 1501, 1503];
    const xs = Array.from({ length: 1800 }, (_, t) => (toggles.includes(t + 1) ? TOGGLE : IDLE_INTENT));
    const ref = perHit(PAGE(), 0, xs);
    expect(ref.bad).toEqual([]);
    expect(ref.stints).toEqual([1, 901, 1503]);
    expect(ref.offs).toBe(2);
    const { step } = recorder(PAGE(), 0);
    const boxes = xs.map((x) => step(x));
    const b = (k: number): Box => boxes[k - 1]!;
    /** The hits that landed on ticks from..to. */
    const landed = (from: number, to: number): number => sum(boxes.slice(from - 1, to).map((x) => x.landed));
    expect(b(600)).toMatchObject({ on: true, hits: landed(1, 600), real: [PLAYER_MAX_HEALTH, 0] });
    expect(b(600).hits).toBeGreaterThan(5);
    expect(boxes.filter((x) => !x.on && (x.hits !== 0 || x.hp !== x.real[0] || x.wouldArmor !== x.real[1])).map((x) => x.tick), 'the ledger 0 while off').toEqual([]);
    // The mortal gap is hurt, and each later stint counts from its own switch-on against the health then.
    expect(b(900).real[0]).toBeLessThan(PLAYER_MAX_HEALTH);
    expect(landed(601, 900)).toBeGreaterThan(0);
    for (const [on, end] of [
      [901, 1500],
      [1503, 1800],
    ] as const) {
      const before = b(on - 1).real;
      expect(b(on), `the switch-on at ${on}: the real values before it, and its own tick's hits only`).toMatchObject({ on: true, real: before, hits: b(on).landed });
      expect(b(end), `the stint from ${on}`).toMatchObject({ on: true, real: before, hits: landed(on, end) });
      expect(b(end).hp, `the stint from ${on}: below the health at its switch-on`).toBeLessThan(before[0]);
    }
  });

  it('a dead player’s toggle starts nothing: the ledger stays 0 after the death, toggled or not', () => {
    const { s, r, step } = recorder(room(3, ['player 1.5 2.5 0', 'gunner 8.5 2.5 180']), 1);
    s.act.health = 1;
    for (let k = 1; k <= SHOT_TICK; k++) step(IDLE_INTENT);
    expect(s.act.health).toBeLessThanOrEqual(0);
    expect(ledger(r)).toEqual([0, 0, 0]);
    for (const x of [TOGGLE, IDLE_INTENT, TOGGLE, TOGGLE, IDLE_INTENT, TOGGLE, ...Array<TickIntent>(200).fill(IDLE_INTENT)]) {
      const b = step(x);
      expect([b.on, ...ledger(r)], `tick ${b.tick}`).toEqual([false, 0, 0, 0]);
    }
  });

  it('zero on every tick of every committed stream that ends with the mode off, the dry run’s mortal ticks included, and through a death (control: the dry run’s stint keeps its hits)', { timeout: REPLAY_TIMEOUT_MS }, () => {
    const onTicks: Record<string, number> = {};
    let kept = 0;
    for (const name of REPLAY_NAMES) {
      const rp = replay(name);
      const { r, step } = recorder(parsed(levelText(rp.header.level)), rp.header.seed);
      let on = 0;
      for (const x of expandReplay(rp)) {
        const b = step(x);
        if (b.on) on++;
        else expect(ledger(r), `${name} at ${b.tick}`).toEqual([0, 0, 0]);
        if (b.on && b.hits > 0) kept++;
      }
      onTicks[name] = on;
    }
    // Only the dry run and the key-doors run turn the mode on (tools/bots/dry-run.ts, tools/bots/key-doors.ts), and the
    // dry run's stint keeps what its hits would have taken; the key-doors run ends with the mode on.
    expect(Object.entries(onTicks).filter(([, n]) => n > 0).map(([name]) => name)).toEqual(['dry-run', 'key-doors']);
    expect(kept, 'the dry run’s ticks with hits kept').toBeGreaterThan(100);
    // The dying run: mortal to its death and on.
    const { s, r, step } = recorder(room(5, ['player 1.5 3.5 0', 'gunner 8.5 3.5 180', 'gunner 8.5 2.5 180', 'spitter 10.5 4.5 180']), 1);
    s.act.health = 1;
    for (let k = 1; k <= 600; k++) expect(ledger(r), `tick ${step(IDLE_INTENT).tick}`).toEqual([0, 0, 0]);
    expect(s.act.health).toBeLessThanOrEqual(0);
  });
});

/**
 * The walk (tests/sim/immortal.test.ts): a hall 14 by 3 inside, seed 1, a health pickup 4 cells east of the player and
 * an armor pickup 6, a gunner at the east end. The gunner's first shot lands on tick 16, mortal (94/0); the toggle on
 * tick 17; east on ticks 18-102, over both; the toggle on tick 108; back west from tick 111.
 */
const WALK_HALL = (): Level => corridor(14, ['player 1.5 2.5 0', 'health 5.5 2.5', 'armor 7.5 2.5', 'gunner 13.5 2.5 180']);
const walk = (k: number): TickIntent => (k === 17 || k === 108 ? TOGGLE : (k >= 18 && k <= 102) || k >= 111 ? WALK : k === 109 || k === 110 ? QUARTER : IDLE_INTENT);
/**
 * The second walk (tests/sim/immortal.test.ts): a hall 24 by 3 inside, seed 7, an armor pickup under the player (tick
 * 1 takes it, 50) and health, armor, health and armor pickups 4, 6, 8 and 10 cells east, a gunner and a spitter at the
 * east end. The first shot lands on tick 16, mortal (96/48); the toggle on tick 17, walking east on ticks 17-166 over
 * all four; the toggle on tick 227; back west from tick 230.
 */
const WALK2_HALL = (): Level =>
  corridor(24, ['player 1.5 2.5 0', 'armor 1.5 2.5', 'health 5.5 2.5', 'armor 7.5 2.5', 'health 9.5 2.5', 'armor 11.5 2.5', 'gunner 23.5 2.5 180', 'spitter 22.5 1.5 180']);
const walk2 = (k: number): TickIntent =>
  k === 17 ? intent({ move: 1, toggleImmortal: 1 }) : k === 227 ? TOGGLE : (k >= 17 && k <= 166) || (k >= 230 && k <= 389) ? WALK : k === 228 || k === 229 ? QUARTER : IDLE_INTENT;

describe('no pickup moves it: health and armor pickups stay on the floor while the mode is on, and the box counts the hits only', () => {
  it('the walk: on at 94/0, east over a health and an armor pickup: the box reads 0/94 from the switch-on and 1/88 from tick 106’s hit, and nothing else moves it; both pickups still on the floor; 0 at the switch-off on tick 108', () => {
    const { s, step } = recorder(WALK_HALL(), 1);
    const boxes = Array.from({ length: 140 }, (_, t) => step(walk(t + 1)));
    const stint = boxes.filter((b) => b.tick >= 17 && b.tick <= 107);
    expect(stint.every((b) => b.on && b.real[0] === 94 && b.real[1] === 0)).toBe(true);
    expect(stint.filter((b) => b.tick < 106).map((b) => [b.hits, b.hp, b.wouldArmor])).toEqual(Array.from({ length: 106 - 17 }, () => [0, 94, 0]));
    expect(stint.filter((b) => b.tick >= 106).map((b) => [b.hits, b.hp, b.wouldArmor])).toEqual([
      [1, 94 - GUNNER_DAMAGE, 0],
      [1, 94 - GUNNER_DAMAGE, 0],
    ]);
    expect(boxes[107]).toMatchObject({ tick: 108, on: false, hits: 0, hp: 94, real: [94, 0] });
    // Both pickups lie where they were; walking back, mortal, takes them (tick 114 the armor, 139 the health).
    expect(boxes[112]?.real).toEqual([94, 0]);
    expect(s.act.kTaken[0], 'the health pickup, once mortal').toBe(1);
    expect(s.act.kTaken[1], 'the armor pickup, once mortal').toBe(1);
    expect(boxes[113]).toMatchObject({ tick: 114, on: false, real: [94, 50] });
  });

  it('the second walk: on at 96/48, east over two health and two armor pickups with a would-be armor of 48: the box reads 0/96/48 from tick 17 and changes only on its three hit ticks, to 1/92/46 on 106, 2/86/44 on 180 and 3/82/42 on 196, equal to the per-hit reference on every tick', () => {
    const xs = Array.from({ length: 419 }, (_, t) => walk2(t + 1));
    const { s, step } = recorder(WALK2_HALL(), 7);
    const boxes = xs.map((x) => step(x));
    const stint = boxes.filter((b) => b.tick >= 17 && b.tick <= 226);
    expect(stint.every((b) => b.on && b.real[0] === 96 && b.real[1] === 48)).toBe(true);
    expect(stint[0]).toMatchObject({ tick: 17, hits: 0, hp: 96, wouldArmor: 48 });
    const changes = stint.flatMap((b, i) => (i > 0 && (b.hits !== stint[i - 1]!.hits || b.hp !== stint[i - 1]!.hp || b.wouldArmor !== stint[i - 1]!.wouldArmor) ? [[b.tick, b.hits, b.hp, b.wouldArmor]] : []));
    expect(changes).toEqual([
      [106, 1, 92, 46],
      [180, 2, 86, 44],
      [196, 3, 82, 42],
    ]);
    expect(boxes[226]).toMatchObject({ tick: 227, on: false, hits: 0, hp: 96, wouldArmor: 48 });
    expect([...s.act.kTaken], 'all five pickups taken in the end, the four once mortal').toEqual([1, 1, 1, 1, 1]);
    const ref = perHit(WALK2_HALL(), 7, xs);
    expect(ref.bad).toEqual([]);
    expect([ref.stints, ref.on, ref.hitTicks, ref.movedWithoutHit]).toEqual([[17], 226 - 17 + 1, 3, 0]);
  });
});

/** Added to the per-hit reference's health: it never dies, and takes no health pickup (it is over the cap). */
const BIG = 1_000_000_000;

interface PerHit {
  /** Each tick of a stint whose box differed from the reference: `tick: box / reference`. */
  readonly bad: string[];
  /** The switch-on ticks, and the switch-offs. */
  readonly stints: number[];
  readonly offs: number;
  /** Ticks that ended with the mode on, and those with a hit, with two or more hits. */
  readonly on: number;
  readonly hitTicks: number;
  readonly multi: number;
  /** Ticks whose hits found the would-be armor above 0 but below their share (a hit took less than its share), and those with two or more hits (the armor ran out mid-tick). */
  readonly partial: number;
  readonly midTick: number;
  /** Ticks that ended with the mode on whose ledger moved with no hit landing. */
  readonly movedWithoutHit: number;
  /** The box after the last tick. */
  readonly end: Box;
}

/**
 * `intents` on `lv` and `seed` with a hit record, against the per-hit reference (see the header) on every tick of every
 * stint; `armorAt(tick)`, if it gives a number, sets the real armor by hand before that switch-on tick.
 */
function perHit(lv: Level, seed: number, intents: readonly TickIntent[], armorAt?: (tick: number) => number | undefined): PerHit {
  const { s, r, step } = recorder(lv, seed);
  const a = s.act;
  const out = { bad: [] as string[], stints: [] as number[], offs: 0, on: 0, hitTicks: 0, multi: 0, partial: 0, midTick: 0, movedWithoutHit: 0 };
  let ref: Sim | null = null;
  let hits = 0;
  let b = box(s, r);
  for (const [t, x] of intents.entries()) {
    const was = a.immortal;
    const set = was === 0 && x.toggleImmortal === 1 ? armorAt?.(t + 1) : undefined;
    if (set !== undefined) a.armor = set;
    const before = was === 0 && x.toggleImmortal === 1 ? encodeSim(s) : null;
    const prev = ledger(r);
    b = step(x);
    if (was === 0 && b.on) {
      out.stints.push(b.tick);
      // The reference: the sim before this tick, mortal, BIG more health, no health or armor pickup left; this tick run again.
      const c = createSim(lv, seed);
      if (before === null || !decodeSimInto(c, before).ok) throw new Error('no state before the switch-on');
      c.act.health += BIG;
      for (let j = 0; j < c.act.nPickups; j++) if (c.act.kKind[j] === PickupKind.health || c.act.kKind[j] === PickupKind.armor) c.act.kTaken[j] = 1;
      ref = c;
      hits = 0;
    } else if (was === 1 && !b.on) {
      out.offs++;
      ref = null;
    }
    if (ref === null) continue;
    const armorBefore = ref.act.armor;
    stepSim(ref, { ...x, toggleImmortal: 0 });
    const ra = ref.act;
    hits += ra.hurtN;
    out.on++;
    if (ra.hurtN !== a.hurtN) out.bad.push(`tick ${b.tick}: ${a.hurtN} hits landed, the reference ${ra.hurtN}`);
    const want = [hits, ra.health - BIG, ra.armor];
    if (b.hits !== want[0] || b.hp !== want[1] || b.wouldArmor !== want[2]) out.bad.push(`tick ${b.tick}: ${b.hits}/${b.hp}/${b.wouldArmor}, the reference ${want.join('/')}`);
    if (ra.hurtN > 0) out.hitTicks++;
    if (ra.hurtN > 1) out.multi++;
    if (armorBefore > 0 && armorBefore < ra.hurtAbsorb) {
      out.partial++;
      if (ra.hurtN > 1) out.midTick++;
    }
    if (a.hurtN === 0 && ledger(r).join() !== prev.join()) out.movedWithoutHit++;
  }
  return { ...out, end: b };
}

/** A committed replay's stream, its own toggles kept and the toggle added on the given ticks. */
function toggled(name: string, on: readonly number[]): [Level, number, TickIntent[]] {
  const rp = replay(name);
  return [parsed(levelText(rp.header.level)), rp.header.seed, expandReplay(rp).map((x, t) => (on.includes(t + 1) ? { ...x, toggleImmortal: 1 } : x))];
}
/** `n` idle ticks of a shipped level, the toggle on tick `on`. */
const idleOn = (id: string, seed: number, n: number, on: number): [Level, number, TickIntent[]] => [parsed(levelText(id)), seed, Array.from({ length: n }, (_, t) => (t + 1 === on ? TOGGLE : IDLE_INTENT))];

describe('the per-hit reference: the box on every tick of every stint of the toggled streams', () => {
  const STREAMS: readonly (readonly [string, () => [Level, number, TickIntent[]]])[] = [
    ...REPLAY_NAMES.flatMap((name): [string, () => [Level, number, TickIntent[]]][] =>
      name === 'dry-run'
        ? [['dry-run, as committed (on from tick 1, off at its end)', () => toggled(name, [])]]
        : name === 'key-doors'
          ? [
              ['key-doors, as committed (on from tick 1 to its end)', () => toggled(name, [])],
              ['key-doors, off at 301 and on again at 601', () => toggled(name, [301, 601])],
            ]
          : [
            [`${name}, the toggle on tick 1`, () => toggled(name, [1])],
            [`${name}, on at tick 1, off at 301, on again at 601`, () => toggled(name, [1, 301, 601])],
          ],
    ),
  ];

  it.each(STREAMS)('%s', { timeout: REPLAY_TIMEOUT_MS }, (_, make) => {
    const ref = perHit(...make());
    expect(ref.bad).toEqual([]);
    expect(ref.on, 'the mode was on').toBeGreaterThan(0);
    expect(ref.hitTicks, 'hits landed while it was on').toBeGreaterThan(0);
    expect(ref.movedWithoutHit, 'ticks the ledger moved with no hit').toBe(0);
  });

  it('the stress-arena level idle, on at tick 2 for 10 minutes: hundreds of multi-hit ticks; and with the switch-on armor set to each of 1 to 40, the armor running out within a tick of two or more hits, at some', { timeout: 120_000 }, () => {
    const long = perHit(...idleOn('stress-arena', 42, 36_000, 2));
    expect(long.bad).toEqual([]);
    expect(long.movedWithoutHit, 'ticks the ledger moved with no hit').toBe(0);
    expect([long.stints, long.on, long.end.hits]).toEqual([[2], 36_000 - 1, 2184]);
    expect([long.hitTicks, long.multi], 'ticks with a hit, and with two or three').toEqual([746, 721]);
    let partial = 0;
    let midTick = 0;
    for (let armor = 1; armor <= 40; armor++) {
      const run = perHit(...idleOn('stress-arena', 42, 600, 2), (k) => (k === 2 ? armor : undefined));
      expect(run.bad, `armor ${armor}`).toEqual([]);
      expect(run.end.real[1], `armor ${armor}: the real armor stays as set`).toBe(armor);
      partial += run.partial;
      midTick += run.midTick;
    }
    expect([partial, midTick], 'ticks a hit took less than its share, and those of two or more hits: the armor ran out mid-tick').toEqual([28, 20]);
  });

  it('the dry run’s stint, through the launcher’s kill, the rifle taking over, the fist’s blows and kill, the drop taken and the slow refill: the ledger moves on its hit ticks only', { timeout: REPLAY_TIMEOUT_MS }, () => {
    const [lv, seed, xs] = toggled('dry-run', []);
    const { s, r, step } = recorder(lv, seed);
    const a = s.act;
    const seen = { kills: 0, drops: 0, refills: 0, strikes: 0, moved: 0 };
    for (const x of xs) {
      const state = [...a.cState];
      const drop = [...a.cDrop];
      const ammo = a.ammo;
      const prev = ledger(r);
      const b = step(x);
      if (!b.on) continue;
      if (a.cState.some((st, i) => st === CreatureState.dead && state[i] !== CreatureState.dead)) seen.kills++;
      if (a.cDrop.some((d, i) => d === 1 && drop[i] === 0)) seen.drops++;
      if (ammo === 0 && a.ammo > 0) seen.refills++;
      if (a.weapon === 3 && x.fire === 1 && a.struck === 1) seen.strikes++;
      if (a.hurtN === 0 && ledger(r).join() !== prev.join()) seen.moved++;
    }
    expect(seen.kills).toBeGreaterThanOrEqual(2);
    expect(seen.drops).toBeGreaterThan(0);
    expect(seen.refills).toBeGreaterThan(0);
    expect(seen.strikes).toBeGreaterThan(0);
    expect(seen.moved, 'ticks it moved with no hit').toBe(0);
  });
});

describe('the oracles', () => {
  it('the page’s level (typesetter-test), seed 0, idle, on at tick 1: the box’s every change, t16 1/94 to t683 15/−4, equal to the mortal twin on every tick to the twin’s death on 683 at −4; the real health and armor stay 100/0', () => {
    const on = recorder(PAGE(), 0);
    const twin = recorder(PAGE(), 0);
    const changes: string[] = [];
    let last = '';
    let compared = 0;
    for (let k = 1; k <= 700; k++) {
      const alive = twin.s.act.health > 0;
      const b = on.step(k === 1 ? TOGGLE : IDLE_INTENT);
      const t = twin.step(IDLE_INTENT);
      expect(b.real).toEqual([PLAYER_MAX_HEALTH, 0]);
      if (alive) {
        compared++;
        expect([b.hp, b.wouldArmor], `tick ${k}`).toEqual(t.real);
        if (t.real[0] <= 0) expect([k, t.real[0]], 'the twin’s death').toEqual([683, -4]);
      }
      const key = `${b.hits}/${b.hp}`;
      if (key !== last) changes.push(`t${k} ${key}`);
      last = key;
    }
    expect(compared).toBe(683);
    expect(changes).toEqual(['t1 0/100', 't16 1/94', 't74 2/86', 't106 3/80', 't163 4/72', 't196 5/66', 't258 6/58', 't286 7/52', 't353 8/44', 't376 9/38', 't463 10/30', 't466 11/24', 't556 12/18', 't573 13/10', 't646 14/4', 't683 15/-4']);
  });

  it.each([
    [2, 'health', 899, /^health /, ['t16 3/88/94', 't31 5/80/90', 't62 6/74/88', 't106 7/70/86', 't119 8/64/84'], ['t421 18/10/64', 't585 19/4/62']],
    [1, 'health or armor', 265, /^(health|armor) /, ['t16 3/82/0', 't31 5/70/0', 't62 6/62/0', 't106 7/56/0', 't119 8/48/0'], ['t421 18/-26/0', 't585 19/-34/0']],
  ] as const)("stress-arena's replay, on at tick %i, against the mortal twin on its level without %s pickups: equal on all %i ticks the twin lives through", (on, _, ticks, kinds, first, final) => {
    const rp = replay('stress-arena');
    const xs = expandReplay(rp);
    const imm = recorder(parsed(levelText('stress-arena')), rp.header.seed);
    const twin = recorder(parsed(without('stress-arena', kinds)), rp.header.seed);
    const changes: string[] = [];
    let last = '';
    let compared = 0;
    let real: readonly number[] = [];
    for (const [t, x] of xs.entries()) {
      const b = imm.step(t + 1 === on ? { ...x, toggleImmortal: 1 } : x);
      const w = twin.step(x);
      if (t + 1 === on) real = b.real;
      if (t + 1 >= on) expect(b.real, `tick ${t + 1}: frozen`).toEqual(real);
      if (t + 1 >= on && w.real[0] > 0) {
        compared++;
        expect([b.hp, b.wouldArmor], `tick ${t + 1}`).toEqual(w.real);
      }
      const key = `${b.hits}/${b.hp}/${b.wouldArmor}`;
      if (key !== last && b.hits > 0) changes.push(`t${t + 1} ${key}`);
      last = key;
    }
    expect(real).toEqual(on === 2 ? [PLAYER_MAX_HEALTH, 100] : [PLAYER_MAX_HEALTH, 0]);
    expect(compared).toBe(ticks);
    expect(changes.slice(0, 5)).toEqual(first);
    expect(changes.slice(-2)).toEqual(final);
  });

  it('the pickup-free twins: the stress-arena level without pickups but 0 to 2 armor pickups under the player, armor 0, 3, 7 or 21 set by hand on both, on at tick 2: equal to the mortal twin on every tick it lives (12 runs, 242 to 347 ticks), through the armor running out mid-tick (at 3 on tick 16, at 21 on tick 196)', () => {
    const deaths: number[][] = [];
    let midTick = 0;
    for (const packs of [0, 1, 2]) {
      for (const armor of [0, 3, 7, 21]) {
        const lines = without('stress-arena', /^(ammo|armor|health) /).split('\n');
        lines.splice(lines.findIndex((l) => l.startsWith('player ')) + 1, 0, ...Array.from({ length: packs }, () => 'armor 13 6.5'));
        const lv = parsed(lines.join('\n'));
        const imm = recorder(lv, 42);
        const twin = recorder(lv, 42);
        imm.s.act.armor = armor;
        twin.s.act.armor = armor;
        let compared = 0;
        for (let k = 1; twin.s.act.health > 0; k++) {
          const before = imm.s.act.armor - imm.r.keptArmor;
          const b = imm.step(k === 2 ? TOGGLE : IDLE_INTENT);
          const t = twin.step(IDLE_INTENT);
          if (k >= 2 && t.real[0] > 0) {
            compared++;
            expect([b.hp, b.wouldArmor], `packs ${packs}, armor ${armor}, tick ${k}`).toEqual(t.real);
          }
          if (k >= 2 && imm.s.act.hurtN > 1 && before > 0 && before < imm.s.act.hurtAbsorb) midTick++;
        }
        deaths.push([packs, armor, twin.s.tick, compared]);
      }
    }
    expect(deaths).toEqual([
      [0, 0, 244, 242],
      [0, 3, 266, 264],
      [0, 7, 266, 264],
      [0, 21, 286, 284],
      ...[1, 2].flatMap((packs) => [0, 3, 7, 21].map((armor) => [packs, armor, 349, 347])),
    ]);
    expect(midTick).toBe(2);
  });

  it('the death tick: at armor 21 on that level, tick 286 lands three gunner shots; the twin dies at the second (−1) and ignores the third, and the box counts all three: −7', () => {
    const lv = parsed(without('stress-arena', /^(ammo|armor|health) /));
    const imm = recorder(lv, 42);
    const twin = recorder(lv, 42);
    imm.s.act.armor = 21;
    twin.s.act.armor = 21;
    for (let k = 1; twin.s.act.health > 0; k++) {
      imm.step(k === 2 ? TOGGLE : IDLE_INTENT);
      twin.step(IDLE_INTENT);
    }
    expect([twin.s.tick, twin.s.act.hurtN, twin.s.act.health, twin.s.act.armor]).toEqual([286, 2, -1, 0]);
    expect([imm.s.act.hurtN, box(imm.s, imm.r).hp, box(imm.s, imm.r).wouldArmor]).toEqual([3, -7, 0]);
  });

  it('the committed replays toggled on tick 1 end at bomb-throw 4/72, crowd-alert 5/70, door-use 12/22, lift-ride 8/48, stress-arena 19/−34 (19/4 toggled on tick 2), turn-sweep 9/38, walk-route 9/46, warn-at-tick-100 6/62 and weapon-switch 3/78', { timeout: REPLAY_TIMEOUT_MS }, () => {
    const end = (name: string, on: number): string => {
      const [lv, seed, xs] = toggled(name, [on]);
      const { step } = recorder(lv, seed);
      let b: Box | undefined;
      for (const x of xs) b = step(x);
      return `${b!.hits}/${b!.hp}`;
    };
    // The two streams that toggle the mode themselves, on their first tick, are not toggled here.
    const names = REPLAY_NAMES.filter((n) => n !== 'dry-run' && n !== 'key-doors');
    expect(Object.fromEntries(names.map((n) => [n, end(n, 1)]))).toEqual({
      'bomb-throw': '4/72',
      'crowd-alert': '5/70',
      'door-use': '12/22',
      'lift-ride': '8/48',
      'stress-arena': '19/-34',
      'turn-sweep': '9/38',
      'walk-route': '9/46',
      'warn-at-tick-100': '6/62',
      'weapon-switch': '3/78',
    });
    expect(end('stress-arena', 2)).toBe('19/4');
  });

  it('the long idle runs, on at tick 2: the page’s level, seed 42, 10 minutes, 728/−4,924; the stress-arena level, 10 minutes, 2,184/−14,872 (its armor pickups taken on tick 1, mortal); the real values the switch-on’s', { timeout: 120_000 }, () => {
    for (const [id, want] of [
      ['typesetter-test', { hits: 728, hp: -4924, wouldArmor: 0, real: [PLAYER_MAX_HEALTH, 0] }],
      ['stress-arena', { hits: 2184, hp: -14872, wouldArmor: 0, real: [PLAYER_MAX_HEALTH, 100] }],
    ] as const) {
      const [lv, seed, xs] = idleOn(id, 42, 36_000, 2);
      const { step } = recorder(lv, seed);
      let b: Box | undefined;
      for (const x of xs) b = step(x);
      expect(b, id).toMatchObject({ on: true, ...want });
    }
  });
});
