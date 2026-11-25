// The automatic switch (sim/actors.ts selectWeapon, step 1b; origin R24, at the
// user's request: "switching to the rifle automatically when the launcher
// can't fire"). The launcher cannot fire with fewer than LAUNCHER_AMMO rounds,
// so:
// - a launcher still selected with fewer than LAUNCHER_AMMO rounds becomes the
//   rifle at the start of the next live tick: the tick after the shell that
//   left it short (never the shell's own tick, whose frame draws the
//   launcher's kick), or the first tick after a restore;
// - a press of 2 with fewer than LAUNCHER_AMMO rounds is refused: the rifle,
//   or the fist (3), stays in hand;
// - it never switches back: 2 works again, pressed, from LAUNCHER_AMMO rounds;
// - it never picks the fist, and 3 is taken at any ammo, from either gun;
// - a full projectile pool is no reason to switch: the launcher stays and
//   fires when a slot frees (tests/sim/shot-report.test.ts);
// - a dead player's weapon never changes (a dead player skips steps 0 to 3).
// The rifle takes the shared cooldown, as after any switch: the launcher's
// period less the tick, so it is drawn lowered and rising
// (tests/session/weapon-view.test.ts).
//
// Some cases set the weapon and the rounds of a state by hand, as an agent's
// or an older build's state may hold them.

import { describe, expect, it } from 'vitest';
import type { Level } from '../../src/core/level/format.ts';
import { IDLE_INTENT, type TickIntent } from '../../src/core/sim/input.ts';
import { createSim, decodeSimInto, encodeSim, stepSim, type Sim } from '../../src/core/sim/state.ts';
import { FIST_PERIOD_TICKS, LAUNCHER_AMMO, LAUNCHER_PERIOD_TICKS, PLAYER_START_AMMO, REFILL_AMMO, REFILL_TICKS, RIFLE_AMMO, RIFLE_PERIOD_TICKS } from '../../src/core/tuning.ts';
import { level } from '../render/scene.ts';

const intent = (o: Partial<TickIntent>): TickIntent => ({ ...IDLE_INTENT, ...o });
const FIRE = intent({ fire: 1 });
const TWO = intent({ weapon: 2 });
const FIST = intent({ weapon: 3 });

/** A room 12 by 3 cells inside with only the player, at its west end facing east: every shot flies to the east wall. */
const ROOM: Level = (() => {
  const wall = '#'.repeat(14);
  return level({ plan: [wall, ...Array.from({ length: 3 }, () => `#${'.'.repeat(12)}#`), wall], things: ['player 1.5 2.5 0'] });
})();

interface Row {
  readonly tick: number;
  readonly weapon: number;
  readonly ammo: number;
  readonly cooldown: number;
}
/** Steps `s` n ticks, tick k (0-based) taking at(k); the state after each. */
function trace(s: Sim, n: number, at: (k: number) => TickIntent): Row[] {
  const rows: Row[] = [];
  for (let k = 0; k < n; k++) {
    stepSim(s, at(k));
    rows.push({ tick: s.tick, weapon: s.act.weapon, ammo: s.act.ammo, cooldown: s.act.fireCooldown });
  }
  return rows;
}
const row = (rows: readonly Row[], tick: number): Row => rows[tick - 1]!;

/**
 * Tick 1 idle, 2 on tick 2, fire held from tick 3: a shell every LAUNCHER_PERIOD_TICKS from tick 3 while the launcher
 * holds LAUNCHER_AMMO. The start's rounds are a whole number of shells (every source and cost is a multiple of
 * LAUNCHER_AMMO), so the last one leaves exactly 0: on tick 363 at today's tuning.
 */
const LAUNCH_FROM = 3;
const LAST_SHELL = LAUNCH_FROM + (PLAYER_START_AMMO / LAUNCHER_AMMO - 1) * LAUNCHER_PERIOD_TICKS;
const launching = (k: number): TickIntent => (k === 0 ? IDLE_INTENT : k === 1 ? TWO : FIRE);

describe('a launcher left under LAUNCHER_AMMO rounds becomes the rifle on the next live tick', () => {
  it('from the start’s rounds, 2 and fire held: the launcher through its last shell (its own tick), the rifle from the next tick with the cooldown LAUNCHER_PERIOD_TICKS - 1, and never the launcher again', () => {
    expect(PLAYER_START_AMMO % LAUNCHER_AMMO).toBe(0);
    const rows = trace(createSim(ROOM, 1), 1000, launching);
    // A shell on each LAUNCHER_PERIOD_TICKS from LAUNCH_FROM, the last on LAST_SHELL.
    const shells = rows.filter((r, i) => r.ammo < (i === 0 ? PLAYER_START_AMMO : rows[i - 1]!.ammo) && r.weapon === 2).map((r) => r.tick);
    expect(shells).toEqual(Array.from({ length: PLAYER_START_AMMO / LAUNCHER_AMMO }, (_, k) => LAUNCH_FROM + k * LAUNCHER_PERIOD_TICKS));
    expect(row(rows, LAST_SHELL)).toEqual({ tick: LAST_SHELL, weapon: 2, ammo: 0, cooldown: LAUNCHER_PERIOD_TICKS });
    expect(row(rows, LAST_SHELL + 1)).toEqual({ tick: LAST_SHELL + 1, weapon: 1, ammo: 0, cooldown: LAUNCHER_PERIOD_TICKS - 1 });
    // The weapon on every tick: the rifle, the launcher from the press to its last shell, then the rifle for good.
    expect(rows.map((r) => r.weapon)).toEqual(rows.map((r) => (r.tick < 2 || r.tick > LAST_SHELL ? 1 : 2)));
    // The rifle at 0 waits for the refill, then fires its rounds with fire held: still the rifle, though it holds
    // LAUNCHER_AMMO rounds on the refill's tick (only a press of 2 brings the launcher back).
    const refill = LAST_SHELL + REFILL_TICKS;
    expect(row(rows, refill)).toMatchObject({ weapon: 1, ammo: REFILL_AMMO });
    expect(REFILL_AMMO).toBeGreaterThanOrEqual(LAUNCHER_AMMO);
    expect(row(rows, refill + 1)).toMatchObject({ weapon: 1, ammo: REFILL_AMMO - RIFLE_AMMO, cooldown: RIFLE_PERIOD_TICKS });
  });

  it('a shell that leaves 1 to 4 rounds: the rifle on the next tick, with them, firing them once the shared cooldown runs out', () => {
    const left = 2;
    // The rifle spends down to LAUNCHER_AMMO + left (fire held from tick 1), then 2, then fire held: one shell.
    const rifleShots = (PLAYER_START_AMMO - LAUNCHER_AMMO - left) / RIFLE_AMMO;
    const lastRifle = 1 + (rifleShots - 1) * RIFLE_PERIOD_TICKS;
    const press = lastRifle + 1;
    const at = (k: number): TickIntent => (k + 1 < press ? FIRE : k + 1 === press ? TWO : FIRE);
    const rows = trace(createSim(ROOM, 1), press + 200, at);
    expect(row(rows, lastRifle)).toMatchObject({ weapon: 1, ammo: LAUNCHER_AMMO + left });
    expect(row(rows, press)).toMatchObject({ weapon: 2, ammo: LAUNCHER_AMMO + left });
    // The shell once the rifle's cooldown runs out.
    const shell = lastRifle + RIFLE_PERIOD_TICKS;
    expect(row(rows, shell)).toEqual({ tick: shell, weapon: 2, ammo: left, cooldown: LAUNCHER_PERIOD_TICKS });
    expect(row(rows, shell + 1)).toEqual({ tick: shell + 1, weapon: 1, ammo: left, cooldown: LAUNCHER_PERIOD_TICKS - 1 });
    // The rifle fires its rounds as the cooldown allows, and stays.
    const first = shell + LAUNCHER_PERIOD_TICKS;
    expect(row(rows, first - 1)).toMatchObject({ weapon: 1, ammo: left });
    expect(row(rows, first)).toMatchObject({ weapon: 1, ammo: left - RIFLE_AMMO });
    expect(row(rows, first + RIFLE_PERIOD_TICKS)).toMatchObject({ weapon: 1, ammo: 0 });
    expect(rows.slice(shell).every((r) => r.weapon === 1)).toBe(true);
  });
});

describe('a press of 2 under LAUNCHER_AMMO rounds is refused', () => {
  /** The rifle spends down to `rounds` (fire held from tick 1), then rests until its cooldown is 0; the sim then. */
  function spentTo(rounds: number): Sim {
    const s = createSim(ROOM, 1);
    const shots = (PLAYER_START_AMMO - rounds) / RIFLE_AMMO;
    trace(s, 1 + (shots - 1) * RIFLE_PERIOD_TICKS, () => FIRE);
    trace(s, RIFLE_PERIOD_TICKS, () => IDLE_INTENT);
    expect([s.act.weapon, s.act.ammo, s.act.fireCooldown]).toEqual([1, rounds, 0]);
    return s;
  }

  it.each([LAUNCHER_AMMO - 1, 0])('at %i rounds: the rifle stays in hand, on the press’s tick and while 2 is held', (rounds) => {
    const s = spentTo(rounds);
    const rows = trace(s, 100, () => TWO);
    expect(rows.every((r) => r.weapon === 1 && r.ammo === rounds && r.cooldown === 0)).toBe(true);
  });

  it('at LAUNCHER_AMMO - 1 rounds, 2 and fire on one tick: the press is refused, so the rifle fires', () => {
    const s = spentTo(LAUNCHER_AMMO - 1);
    const [r] = trace(s, 1, () => intent({ weapon: 2, fire: 1 }));
    expect(r).toMatchObject({ weapon: 1, ammo: LAUNCHER_AMMO - 1 - RIFLE_AMMO, cooldown: RIFLE_PERIOD_TICKS });
  });

  it('control: at LAUNCHER_AMMO rounds it is taken, and the launcher fires its last shell', () => {
    const s = spentTo(LAUNCHER_AMMO);
    expect(trace(s, 1, () => TWO)[0]).toMatchObject({ weapon: 2, ammo: LAUNCHER_AMMO });
    expect(trace(s, 1, () => FIRE)[0]).toMatchObject({ weapon: 2, ammo: 0, cooldown: LAUNCHER_PERIOD_TICKS });
    expect(trace(s, 1, () => FIRE)[0]).toMatchObject({ weapon: 1, ammo: 0, cooldown: LAUNCHER_PERIOD_TICKS - 1 });
  });

  it.each([LAUNCHER_AMMO - 1, 0])('from the fist, at %i rounds: the fist stays in hand, on the press’s tick and while 2 is held', (rounds) => {
    const s = spentTo(rounds);
    expect(trace(s, 1, () => FIST)[0]).toMatchObject({ weapon: 3, ammo: rounds });
    const rows = trace(s, 100, () => TWO);
    expect(rows.every((r) => r.weapon === 3 && r.ammo === rounds && r.cooldown === 0)).toBe(true);
  });

  it('from the fist at 0 rounds, 2 and fire on one tick: the press is refused, so the fist strikes; control: at LAUNCHER_AMMO the press is taken and the launcher fires', () => {
    const s = spentTo(0);
    trace(s, 1, () => FIST);
    expect(trace(s, 1, () => intent({ weapon: 2, fire: 1 }))[0]).toMatchObject({ weapon: 3, ammo: 0, cooldown: FIST_PERIOD_TICKS });
    expect(s.act.struck).toBe(1);
    const full = spentTo(LAUNCHER_AMMO);
    trace(full, 1, () => FIST);
    expect(trace(full, 1, () => intent({ weapon: 2, fire: 1 }))[0]).toMatchObject({ weapon: 2, ammo: 0, cooldown: LAUNCHER_PERIOD_TICKS });
  });
});

describe('3, the fist, is taken at any ammo, from either gun, and never by the switch', () => {
  it.each([PLAYER_START_AMMO, LAUNCHER_AMMO - 1, 0])('from the rifle at %i rounds, and back to the rifle', (rounds) => {
    const s = createSim(ROOM, 1);
    s.act.ammo = rounds;
    expect(trace(s, 1, () => FIST)[0]).toMatchObject({ weapon: 3, ammo: rounds });
    expect(trace(s, 1, () => intent({ weapon: 1 }))[0]).toMatchObject({ weapon: 1, ammo: rounds });
  });

  it('from the launcher, and back to it with LAUNCHER_AMMO rounds or more', () => {
    const s = createSim(ROOM, 1);
    expect(trace(s, 1, () => TWO)[0]).toMatchObject({ weapon: 2 });
    expect(trace(s, 1, () => FIST)[0]).toMatchObject({ weapon: 3 });
    expect(trace(s, 1, () => TWO)[0]).toMatchObject({ weapon: 2 });
  });

  it('the fist at 0 rounds stays the fist through the refill: its LAUNCHER_AMMO rounds pick nothing', () => {
    const s = createSim(ROOM, 1);
    s.act.ammo = 0;
    const rows = trace(s, REFILL_TICKS + 60, (k) => (k === 0 ? FIST : IDLE_INTENT));
    expect(rows.some((r) => r.ammo === REFILL_AMMO)).toBe(true);
    expect(rows.every((r) => r.weapon === 3)).toBe(true);
  });

  it('a launcher left under LAUNCHER_AMMO rounds becomes the rifle, never the fist, even with the fist picked before', () => {
    const s = createSim(ROOM, 1);
    trace(s, 1, () => FIST);
    s.act.weapon = 2;
    s.act.ammo = LAUNCHER_AMMO - 1;
    expect(trace(s, 1, () => IDLE_INTENT)[0]).toMatchObject({ weapon: 1, ammo: LAUNCHER_AMMO - 1 });
  });
});

describe('a restored launcher under LAUNCHER_AMMO rounds', () => {
  /** A state of the room with the launcher selected and `rounds` (and `health`), set by hand, encoded. */
  function launcherState(rounds: number, health?: number): Uint8Array {
    const s = createSim(ROOM, 1);
    s.act.weapon = 2;
    s.act.ammo = rounds;
    if (health !== undefined) s.act.health = health;
    return encodeSim(s);
  }

  it.each([LAUNCHER_AMMO - 1, 1, 0])('with %i rounds: restored as the launcher, the rifle from the first live tick, its rounds and cooldown unchanged', (rounds) => {
    const s = createSim(ROOM, 1);
    expect(decodeSimInto(s, launcherState(rounds))).toEqual({ ok: true });
    expect(s.act.weapon).toBe(2);
    expect(trace(s, 1, () => IDLE_INTENT)[0]).toMatchObject({ weapon: 1, ammo: rounds, cooldown: 0 });
  });

  it('control: with LAUNCHER_AMMO rounds it stays the launcher', () => {
    const s = createSim(ROOM, 1);
    expect(decodeSimInto(s, launcherState(LAUNCHER_AMMO))).toEqual({ ok: true });
    expect(trace(s, 60, () => IDLE_INTENT).every((r) => r.weapon === 2)).toBe(true);
  });

  it.each([0, LAUNCHER_AMMO - 1])('a dead player’s launcher stays, with %i rounds', (rounds) => {
    const s = createSim(ROOM, 1);
    expect(decodeSimInto(s, launcherState(rounds, 0))).toEqual({ ok: true });
    expect(trace(s, 600, () => IDLE_INTENT).every((r) => r.weapon === 2 && r.ammo === rounds)).toBe(true);
  });
});
