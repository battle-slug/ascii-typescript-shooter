// The slow refill at 0 ammo (sim/actors.ts stepRefill; origin R24, at the
// user's request: "add a slow ammo refill at 0 (add 5 ammo after 5 seconds of
// being out of ammo)"). A live player out of ammo counts the ticks in
// ActorState.refillT (the combat header's u16 @18, bits 0-8), in step 9b,
// after the pickups:
// - ammo above 0: the count is 0;
// - else a count of REFILL_TICKS: REFILL_AMMO rounds arrive and the count is 0;
// - else the count goes up by 1.
// So when the last round goes on tick t, the states after ticks t to
// t + REFILL_TICKS - 1 hold 0 rounds (counts 1 to REFILL_TICKS), and the state
// after t + REFILL_TICKS holds REFILL_AMMO: exactly 5 s of sim time at TICK_HZ
// after ammo first reads 0. The rounds land after the take, so held fire
// shoots the first of them on the next tick. It repeats while the player stays
// dry and alive. Any ammo ends the count (a pickup, a drop, the refill itself),
// and spending back to 0 starts a fresh REFILL_TICKS. Only sim ticks count:
// paused time runs none, and every step path counts the same. A dead player's
// count stops where it was, and immortal mode changes nothing.

import { describe, expect, it } from 'vitest';
import { createSession } from '../../src/core/dev-formats.ts';
import { parseLevel, type Level } from '../../src/core/level/format.ts';
import { createLockstepClock, type Session } from '../../src/core/session.ts';
import { ACTOR_HEADER_BYTES, CreatureState } from '../../src/core/sim/actors.ts';
import { IDLE_INTENT, type TickIntent } from '../../src/core/sim/input.ts';
import { createSim, creatureByteOffset, decodeSimInto, encodeSim, simHash, stepSim, type Sim } from '../../src/core/sim/state.ts';
import { AMMO_DROP, AMMO_PICKUP, PLAYER_MAX_HEALTH, PLAYER_START_AMMO, REFILL_AMMO, REFILL_TICKS, RIFLE_AMMO, RIFLE_PERIOD_TICKS } from '../../src/core/tuning.ts';
import { level as levelText, REPLAY_TIMEOUT_MS } from '../determinism/shared.ts';
import { level } from '../render/scene.ts';

const intent = (o: Partial<TickIntent>): TickIntent => ({ ...IDLE_INTENT, ...o });
const FIRE = intent({ fire: 1 });
const TOGGLE = intent({ toggleImmortal: 1 });

const SHIPPED_TEXT = levelText('typesetter-test');
/** The shipped level (the page's, and the committed replays'). */
const SHIPPED: Level = (() => {
  const r = parseLevel(SHIPPED_TEXT);
  if (!r.ok) throw new Error(r.reason);
  return r.level;
})();

/** A room 12 by 3 cells inside (x 1-12, y 1-3) with `things`; the rifle's shots fly east to its east wall. */
const room = (things: readonly string[]): Level => {
  const wall = '#'.repeat(14);
  return level({ plan: [wall, ...Array.from({ length: 3 }, () => `#${'.'.repeat(12)}#`), wall], things: [...things] });
};

/** One state after a tick. */
interface Row {
  readonly tick: number;
  readonly ammo: number;
  readonly count: number;
  readonly health: number;
  /** Hits that landed on the live player this tick (immortal mode's too). */
  readonly hurt: number;
}

/** Steps `s` n ticks, the tick k (0-based) taking at(k, s); the state after each. */
function trace(s: Sim, n: number, at: (k: number, s: Sim) => TickIntent): Row[] {
  const rows: Row[] = [];
  for (let k = 0; k < n; k++) {
    stepSim(s, at(k, s));
    rows.push({ tick: s.tick, ammo: s.act.ammo, count: s.act.refillT, health: s.act.health, hurt: s.act.hurtN });
  }
  return rows;
}

/** The ticks the rounds ran out (ammo reached 0), and the ticks ammo rose, with what it gained. */
function events(rows: readonly Row[], start = PLAYER_START_AMMO): { empty: number[]; gains: [number, number][] } {
  const empty: number[] = [];
  const gains: [number, number][] = [];
  let last = start;
  for (const r of rows) {
    if (r.ammo === 0 && last > 0) empty.push(r.tick);
    if (r.ammo > last) gains.push([r.tick, r.ammo - last]);
    last = r.ammo;
  }
  return { empty, gains };
}

/**
 * Fire held from tick 2 (tick 1 idles, or toggles immortal mode): a rifle shot every RIFLE_PERIOD_TICKS from tick 2,
 * while there are rounds. The start's rounds run out on tick 2 + (rounds - 1) RIFLE_PERIOD_TICKS; each refill lands
 * REFILL_TICKS later, and its REFILL_AMMO rounds go on the ticks after it, a shot every RIFLE_PERIOD_TICKS.
 * At today's tuning: 0 on tick 296, +5 on 596, 0 on 621, +5 on 921, 0 on 946.
 */
const FROM = 2;
const held =
  (immortal: boolean) =>
  (k: number): TickIntent =>
    k === 0 ? (immortal ? TOGGLE : IDLE_INTENT) : FIRE;
/** The held stream's expected events up to tick n, from the tuning: the ticks it runs dry, and each refill's tick. */
function heldEvents(n: number): { empty: number[]; gains: [number, number][] } {
  const empty = [FROM + (PLAYER_START_AMMO / RIFLE_AMMO - 1) * RIFLE_PERIOD_TICKS];
  const gains: [number, number][] = [];
  for (;;) {
    const refill = empty[empty.length - 1]! + REFILL_TICKS;
    if (refill > n) break;
    gains.push([refill, REFILL_AMMO]);
    const dry = refill + 1 + (REFILL_AMMO / RIFLE_AMMO - 1) * RIFLE_PERIOD_TICKS;
    if (dry > n) break;
    empty.push(dry);
  }
  return { empty, gains };
}
/** The count a state should hold: ticks into its dry spell (1 on the tick the rounds ran out), 0 with rounds. */
function counts(rows: readonly Row[]): number[] {
  const { empty } = events(rows);
  return rows.map((r) => {
    const from = [...empty].reverse().find((e) => e <= r.tick);
    return r.ammo === 0 && from !== undefined ? r.tick - from + 1 : 0;
  });
}

const HELD_TICKS = 1000;

describe('exactly REFILL_TICKS after ammo first reads 0, REFILL_AMMO rounds; again while the player stays dry', () => {
  it('the shipped level, fire held from the start’s rounds (immortal): each refill lands REFILL_TICKS after the rounds ran out, and repeats', { timeout: REPLAY_TIMEOUT_MS }, () => {
    const rows = trace(createSim(SHIPPED, 42), HELD_TICKS, held(true));
    const want = heldEvents(HELD_TICKS);
    expect(want.empty.length).toBe(3);
    expect(want.gains.length).toBe(2);
    expect(events(rows)).toEqual(want);
    // The count: 1 on the tick the last round goes, REFILL_TICKS on the tick before the rounds land, 0 with rounds.
    expect(rows.map((r) => r.count)).toEqual(counts(rows));
    for (const [tick] of want.gains) {
      expect(rows[tick - 2]!.count, `the tick before the rounds land (${tick - 1})`).toBe(REFILL_TICKS);
      expect(rows[tick - 1]!, `tick ${tick}`).toMatchObject({ ammo: REFILL_AMMO, count: 0 });
    }
    // The refilled rounds go on the ticks after the refill, one a RIFLE_PERIOD_TICKS.
    const refill = want.gains[0]![0];
    expect(rows.slice(refill - 1, refill + 4 * RIFLE_PERIOD_TICKS + 1).map((r) => r.ammo)).toEqual(
      Array.from({ length: 4 * RIFLE_PERIOD_TICKS + 2 }, (_, i) => (i === 0 ? REFILL_AMMO : REFILL_AMMO - RIFLE_AMMO * (1 + Math.floor((i - 1) / RIFLE_PERIOD_TICKS)))),
    );
  });

  it('the page’s seed (0) gives the replays’ seed’s (42) ticks', () => {
    const a = events(trace(createSim(SHIPPED, 42), 700, held(true)));
    expect(a).toEqual(heldEvents(700));
    expect(events(trace(createSim(SHIPPED, 0), 700, held(true)))).toEqual(a);
  });

  it('immortal mode changes nothing: the same ticks mortal and immortal, while a gunner’s hits land behind the player (lowering health only when mortal)', () => {
    // The gunner behind the player sees it and shoots it every GUNNER_COOLDOWN_TICKS + WARN_TICKS; it stays behind,
    // off the aim, so the rifle's rounds all go to the east wall.
    const things = ['player 3.5 2.5 0', 'gunner 1.5 2.5 0'];
    const mortal = createSim(room(things), 1);
    const immortal = createSim(room(things), 1);
    const m = trace(mortal, HELD_TICKS, held(false));
    const i = trace(immortal, HELD_TICKS, held(true));
    expect(events(m)).toEqual(heldEvents(HELD_TICKS));
    expect(events(i)).toEqual(events(m));
    expect(i.map((r) => r.count)).toEqual(m.map((r) => r.count));
    expect(i.map((r) => r.ammo)).toEqual(m.map((r) => r.ammo));
    // The hits landed in both, on the same ticks: they lower health only when mortal.
    const hits = (rows: readonly Row[]): number[] => rows.filter((r) => r.hurt > 0).map((r) => r.tick);
    expect(hits(m).length).toBeGreaterThan(10);
    expect(hits(i)).toEqual(hits(m));
    expect(i.every((r) => r.health === PLAYER_MAX_HEALTH)).toBe(true);
    expect(m[m.length - 1]!.health).toBeLessThan(PLAYER_MAX_HEALTH);
    expect(m.every((r) => r.health > 0)).toBe(true);
    expect([mortal.act.cState[0], immortal.act.cState[0]]).not.toContain(CreatureState.dead);
  });
});

describe('a dead player’s count stops where it was', () => {
  it('the shipped level, mortal, fire held: it runs dry, refills, runs dry again and dies at 0 rounds (the idle stream’s death tick), its count frozen and its rounds 0 for good', { timeout: REPLAY_TIMEOUT_MS }, () => {
    const s = createSim(SHIPPED, 42);
    const rows = trace(s, 683 + 1000, held(false));
    const death = rows.find((r) => r.health <= 0)!;
    expect(death.tick).toBe(683);
    const { empty, gains } = events(rows);
    expect(empty.length).toBe(2);
    expect(gains).toEqual([[empty[0]! + REFILL_TICKS, REFILL_AMMO]]);
    // It dies dry, inside its second count: the death tick does not count, and nothing does after it.
    expect(empty[1]).toBeLessThan(death.tick);
    expect(death.tick).toBeLessThan(empty[1]! + REFILL_TICKS);
    const before = rows[death.tick - 2]!;
    expect(before).toMatchObject({ ammo: 0, count: death.tick - empty[1]! });
    for (const r of rows.slice(death.tick - 1)) expect([r.tick, r.ammo, r.count], `tick ${r.tick}`).toEqual([r.tick, 0, before.count]);
  });

  it('control: the same stream, immortal, runs on through its third refill (the count goes on past where the mortal run stopped)', () => {
    const rows = trace(createSim(SHIPPED, 42), 683 + 1000, held(true));
    expect(events(rows)).toEqual(heldEvents(683 + 1000));
  });
});

describe('any ammo ends the count; spending back to 0 starts a fresh REFILL_TICKS', () => {
  /** The held stream, then from tick `walk` on a walk east, fire still held, until `stop(s)`. */
  const walkingFrom =
    (walk: number, stop: (s: Sim) => boolean) =>
    (k: number, s: Sim): TickIntent =>
      k === 0 ? IDLE_INTENT : k + 1 >= walk && !stop(s) ? intent({ fire: 1, move: 1 }) : FIRE;

  it('a pickup taken at 0 (tick 450): the count is 0 on that tick, so the state restores; its rounds run out again, and the refill lands REFILL_TICKS after that', () => {
    const things = ['player 3.5 2.5 0', 'ammo 8.5 2.5'];
    const walk = walkingFrom(394, (x) => x.act.kTaken[0] === 1);
    const rows = trace(createSim(room(things), 1), 1300, walk);
    const dry = heldEvents(0).empty[0]!;
    const { empty, gains } = events(rows);
    const take = gains[0]![0];
    expect(take).toBe(450);
    expect(empty[0]).toBe(dry);
    expect(take).toBeLessThan(dry + REFILL_TICKS);
    expect(gains[0]).toEqual([take, AMMO_PICKUP]);
    expect(rows[take - 2]).toMatchObject({ ammo: 0, count: take - dry });
    expect(rows[take - 1]).toMatchObject({ ammo: AMMO_PICKUP, count: 0 });
    // A fresh count from the next empty tick, not the first's: its refill lands REFILL_TICKS after it.
    expect(empty[1]).toBe(take + 1 + (AMMO_PICKUP / RIFLE_AMMO - 1) * RIFLE_PERIOD_TICKS);
    expect(gains[1]).toEqual([empty[1]! + REFILL_TICKS, REFILL_AMMO]);
    expect(rows.map((r) => r.count)).toEqual(counts(rows));
    // The state after the take's tick holds rounds with a count of 0, so a restore takes it (checkActors).
    const again = createSim(room(things), 1);
    trace(again, take, walk);
    expect([again.act.ammo, again.act.refillT]).toEqual([AMMO_PICKUP, 0]);
    expect(decodeSimInto(createSim(room(things), 1), encodeSim(again))).toEqual({ ok: true });
  });

  it('a drop taken at 0: the count is 0 on that tick; the next refill lands REFILL_TICKS after its rounds run out', () => {
    // The gunner in front, alerted by the first shot, dies to the rifle on the aim; its drop lies where it fell.
    const s = createSim(room(['player 3.5 2.5 0', 'gunner 6.5 2.5 0']), 1);
    const rows = trace(s, 1000, walkingFrom(400, (x) => x.act.cDrop[0] === 1));
    expect(s.act.cState[0]).toBe(CreatureState.dead);
    const dry = heldEvents(0).empty[0]!;
    const { empty, gains } = events(rows);
    const take = gains[0]![0];
    expect(empty[0]).toBe(dry);
    expect(take).toBeGreaterThan(dry);
    expect(take).toBeLessThan(dry + REFILL_TICKS);
    expect(gains[0]).toEqual([take, AMMO_DROP]);
    expect(rows[take - 2]).toMatchObject({ ammo: 0, count: take - dry });
    expect(rows[take - 1]).toMatchObject({ ammo: AMMO_DROP, count: 0 });
    expect(empty[1]).toBe(take + 1 + (AMMO_DROP / RIFLE_AMMO - 1) * RIFLE_PERIOD_TICKS);
    expect(gains[1]).toEqual([empty[1]! + REFILL_TICKS, REFILL_AMMO]);
    expect(rows.map((r) => r.count)).toEqual(counts(rows));
  });
});

describe('restores: the count is encoded, so a restore resumes it exactly', () => {
  it('restored at tick 500, inside a count, into a fresh sim: the rounds land on the same tick, and the run on is the run, hash for hash', () => {
    const at = held(true);
    const a = createSim(SHIPPED, 42);
    trace(a, 500, at);
    const dry = heldEvents(0).empty[0]!;
    expect([a.act.ammo, a.act.refillT]).toEqual([0, 500 - dry + 1]);
    const b = createSim(SHIPPED, 42);
    expect(decodeSimInto(b, encodeSim(a))).toEqual({ ok: true });
    expect(b.act.refillT).toBe(500 - dry + 1);
    const ra: Row[] = [];
    const rb: Row[] = [];
    for (let k = 500; k < HELD_TICKS; k++) {
      ra.push(...trace(a, 1, () => at(k)));
      rb.push(...trace(b, 1, () => at(k)));
      expect(simHash(b), `tick ${b.tick}`).toBe(simHash(a));
    }
    expect(events(rb, 0)).toEqual(events(ra, 0));
    expect(events(rb, 0).gains[0]).toEqual([dry + REFILL_TICKS, REFILL_AMMO]);
  });

  it('a state from before the count (out of ammo, count 0) restores with no count, and refills REFILL_TICKS + 1 ticks on: its first tick counts 1, as a spend’s own tick does', () => {
    const a = createSim(room(['player 3.5 2.5 0']), 1);
    trace(a, 400, held(false));
    expect(a.act.ammo).toBe(0);
    // The combat header's u16 @18 cleared: the count as a state from before it holds it.
    const bytes = encodeSim(a);
    const h = creatureByteOffset(a, 0) - ACTOR_HEADER_BYTES;
    bytes[h + 18] = 0;
    bytes[h + 19] = 0;
    const b = createSim(room(['player 3.5 2.5 0']), 1);
    expect(decodeSimInto(b, bytes)).toEqual({ ok: true });
    expect([b.act.ammo, b.act.refillT]).toEqual([0, 0]);
    const rows = trace(b, REFILL_TICKS + 1, () => FIRE);
    expect(rows.slice(0, REFILL_TICKS).every((r) => r.ammo === 0)).toBe(true);
    expect(rows[REFILL_TICKS - 1]!.count).toBe(REFILL_TICKS);
    expect(rows[REFILL_TICKS]).toMatchObject({ ammo: REFILL_AMMO, count: 0 });
  });
});

describe('only sim ticks count', () => {
  /** A Session on the shipped level, fire held from tick 2 (immortal), run to `to` ticks by `run`. */
  const open = (): Session => createSession({ level: SHIPPED_TEXT, seed: 42, layout: 'pixel4a-portrait' });
  const ammo = (s: Session): number => s.state().player.ammo;

  it('paused time runs no ticks: a paused lockstep clock runs none, and the rounds land as many ticks after the rounds ran out as unpaused', { timeout: REPLAY_TIMEOUT_MS }, () => {
    const s = open();
    let k = 0;
    const clock = createLockstepClock(s, () => held(true)(k++));
    const dry = heldEvents(0).empty[0]!;
    expect(clock.advance(dry + 100)).toBe(dry + 100);
    expect(ammo(s)).toBe(0);
    clock.pause();
    for (let p = 0; p < 10; p++) expect(clock.advance(REFILL_TICKS)).toBe(0);
    expect([s.tick, ammo(s)]).toEqual([dry + 100, 0]);
    clock.resume();
    expect(clock.advance(REFILL_TICKS - 101)).toBe(REFILL_TICKS - 101);
    expect([s.tick, ammo(s)]).toEqual([dry + REFILL_TICKS - 1, 0]);
    clock.advance(1);
    expect([s.tick, ammo(s)]).toEqual([dry + REFILL_TICKS, REFILL_AMMO]);
  });

  it('every step path counts the same: one tick a step, batches of 2 (the 30 Hz tier) and of 3 (a catch-up), typeset or not', { timeout: REPLAY_TIMEOUT_MS }, () => {
    const n = 700;
    const stream = Array.from({ length: n }, (_, k) => held(true)(k));
    const ammoAfter = (batch: number, render: 'every' | 'last' | 'none'): number[] => {
      const s = open();
      const out: number[] = [];
      for (let k = 0; k < n; k += batch) {
        s.step(stream.slice(k, k + batch), { render });
        out.push(ammo(s));
      }
      return out;
    };
    const one = ammoAfter(1, 'none');
    const want = events(trace(createSim(SHIPPED, 42), n, held(true)));
    expect(want).toEqual(heldEvents(n));
    const rows = one.map((a, i): Row => ({ tick: i + 1, ammo: a, count: 0, health: 0, hurt: 0 }));
    expect(events(rows)).toEqual(want);
    for (const [batch, render] of [
      [2, 'last'],
      [2, 'every'],
      [3, 'none'],
      [3, 'last'],
    ] as const) {
      expect(ammoAfter(batch, render), `batches of ${batch}, render ${render}`).toEqual(one.filter((_, i) => (i + 1) % batch === 0 || i === n - 1));
    }
  });
});
