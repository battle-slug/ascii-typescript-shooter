// This tick's player shot and the stops of the player's shells (sim/actors.ts):
// a report the sim derives every tick and never encodes, like hitBy/hitN. The
// Session's shot record (render/shot-record.ts) reads it after every stepSim.
// Only playerFire holds a shot's target and its along-aim distance (later in
// the tick the creatures move, and a kill takes the target out of `bodies`),
// and only stepProjectiles sees where a shell stops (a creature's projectile
// may take its slot later in the same tick).
//
// - The shot: the weapon that fired (0 none, 1 the rifle, 2 the launcher), its
//   aim target's creature index (−1 for none), the launcher shell's slot (−1
//   for the rifle) and, in shotAt, the shooter's x, y and eye z, the target's
//   along-aim distance and its mid-height (z in 1/16 cell; 0 without a target).
// - The stops: every shell of the player's that stops this tick, whatever
//   stops it (a wall, a floor above or a ceiling below it, a creature, its time
//   running out), with its slot and the point where it stopped.
// - stepSim clears the report first, before the alive gate, so it holds this
//   tick's facts only, a dead player's ticks included. decodeSimInto clears it,
//   and encodeSim never writes it, so simHash and every committed hash stay.
// - A launcher shot that finds every projectile slot in use is not fired: no
//   ammo is spent, no cooldown starts, there is no muzzle light and no report,
//   and a held fire tries again on the next tick.

import { describe, expect, it } from 'vitest';
import type { Level } from '../../src/core/level/format.ts';
import { BAM_TURN } from '../../src/core/math/angle.ts';
import { detSinCos } from '../../src/core/math/detrig.ts';
import { CreatureState, liveProjectiles, SHOT_ALONG, SHOT_AT_SLOTS, SHOT_EYE_Z, SHOT_TARGET_Z, SHOT_X, SHOT_Y } from '../../src/core/sim/actors.ts';
import { IDLE_INTENT, type TickIntent } from '../../src/core/sim/input.ts';
import { createSim, decodeSimInto, encodeSim, simHash, simStateBytes, stepSim, type Sim } from '../../src/core/sim/state.ts';
import {
  CREATURE_HEIGHT,
  CREATURE_RADIUS,
  EYE_HEIGHT,
  LAUNCHER_AMMO,
  LAUNCHER_PERIOD_TICKS,
  MAX_PROJECTILES,
  MUZZLE_TICKS,
  PLAYER_START_AMMO,
  PROJECTILE_RADIUS,
  PROJECTILE_TTL_TICKS,
  RIFLE_AMMO,
  RIFLE_PERIOD_TICKS,
  WARN_TICKS,
} from '../../src/core/tuning.ts';
import { level } from '../render/scene.ts';

const intent = (o: Partial<TickIntent>): TickIntent => ({ ...IDLE_INTENT, ...o });
const FIRE = intent({ fire: 1 });
const LAUNCH = intent({ weapon: 2, fire: 1 });

/** An open room, 12 by `rows` cells inside (tests/sim/actors.test.ts). */
const room = (rows: number, things: string[]): Level => {
  const wall = '#'.repeat(14);
  return level({ plan: [wall, ...Array.from({ length: rows }, () => `#${'.'.repeat(12)}#`), wall], things });
};

/**
 * One open row (y = 1) between walls: `row` is its plan, `.` open and `#` a wall cell, with optional floor and
 * ceiling digit rows for it (a wall cell's digit is 0).
 */
const corridor = (row: string, things: string[], floor?: string, ceil?: string): Level => {
  const wall = '#'.repeat(row.length + 2);
  const solid = '0'.repeat(row.length + 2);
  return level({
    plan: [wall, `#${row}#`, wall],
    ...(floor === undefined ? {} : { floor: [solid, `0${floor}0`, solid] }),
    ...(ceil === undefined ? {} : { ceil: [solid, `0${ceil}0`, solid] }),
    things,
  });
};
/** A corridor whose wall cell at x = 6 cuts it 4.5 cells east of the player at x = 1.5. */
const SHORT = (): Level => corridor('.....#....', ['player 1.5 1.5 0']);

/** This tick's report, as plain data. */
function report(s: Sim): { weapon: number; target: number; slot: number; at: number[]; ends: { slot: number; at: number[] }[] } {
  const a = s.act;
  const ends: { slot: number; at: number[] }[] = [];
  for (let n = 0; n < a.endN; n++) ends.push({ slot: a.endSlot[n]!, at: [...a.endAt.subarray(3 * n, 3 * n + 3)] });
  return { weapon: a.shotWeapon, target: a.shotTarget, slot: a.shotSlot, at: [...a.shotAt], ends };
}

const EMPTY = { weapon: 0, target: -1, slot: -1, at: [0, 0, 0, 0, 0], ends: [] };

/** The player's live shells' slots. */
const playerShells = (s: Sim): number[] => [...s.act.pAlive].flatMap((alive, k) => (alive === 1 && s.act.pFromPlayer[k] === 1 ? [k] : []));

/** [sin, cos] of the player's yaw, as playerFire takes them. */
function aimOf(s: Sim): { s: number; c: number } {
  const sc = new Float64Array(2);
  detSinCos(s.player.yaw, BAM_TURN, sc);
  return { s: sc[0]!, c: sc[1]! };
}

/** Steps until the player's shell in `slot` has stopped; returns the report of every tick run, by tick. */
function untilStopped(s: Sim, slot: number, limit: number): Map<number, ReturnType<typeof report>> {
  const out = new Map<number, ReturnType<typeof report>>();
  for (let t = 0; t < limit && s.act.pAlive[slot] === 1; t++) {
    stepSim(s, IDLE_INTENT);
    out.set(s.tick, report(s));
  }
  expect(s.act.pAlive[slot], 'the shell stopped').toBe(0);
  return out;
}

/** The one tick whose report has stops, and those stops. */
function stopsIn(ticks: Map<number, ReturnType<typeof report>>): { tick: number; ends: { slot: number; at: number[] }[] } {
  const withEnds = [...ticks].filter(([, r]) => r.ends.length > 0);
  expect(withEnds.map(([t]) => t), 'ticks with a stop').toHaveLength(1);
  const [tick, r] = withEnds[0]!;
  return { tick, ends: r.ends };
}

describe('the shot report', () => {
  it('a rifle hit: the weapon, its target, no shell, and where autoaim aimed (the along-aim distance and mid-height), for this tick only', () => {
    // The gunner stands 0.1 off the aim line, on a floor 8/16 up: horizontally off the aim point, vertically off the eye.
    const plan = ['#'.repeat(14), ...Array.from({ length: 5 }, () => `#${'.'.repeat(12)}#`), '#'.repeat(14)];
    const floor = plan.map((row, y) => [...row].map((_, x) => (x === 6 && y === 3 ? '2' : '0')).join(''));
    const s = createSim(level({ plan, floor, things: ['player 1.5 3.5 0', 'gunner 6.6 3.6 180'] }), 1);
    // Where the gunner stood when the shot was fired (it may move later in the tick).
    const { x: gx, y: gy, z: gz } = { ...s.act.cBody[0]! };
    expect(gz).toBe(8);
    stepSim(s, FIRE);
    const { s: sn, c } = aimOf(s);
    expect(report(s)).toEqual({
      weapon: 1,
      target: 0,
      slot: -1,
      at: [1.5, 3.5, EYE_HEIGHT, (gx - 1.5) * c + (gy - 3.5) * sn, gz + CREATURE_HEIGHT / 2],
      ends: [],
    });
    expect(gy).not.toBe(3.5);
    expect(gz + CREATURE_HEIGHT / 2).not.toBe(EYE_HEIGHT);
    expect(s.act.ammo).toBe(PLAYER_START_AMMO - RIFLE_AMMO);
    // Held fire in the cooldown: no shot, an empty report.
    stepSim(s, FIRE);
    expect(report(s)).toEqual(EMPTY);
    for (let t = 2; t < RIFLE_PERIOD_TICKS; t++) stepSim(s, FIRE);
    expect(report(s)).toEqual(EMPTY);
    stepSim(s, FIRE);
    expect(report(s).weapon).toBe(1);
  });

  it('a miss reports no target: the shooter only, eye z included', () => {
    const s = createSim(room(5, ['player 1.5 2.5 0', 'gunner 10.5 4.5 180']), 1);
    stepSim(s, FIRE);
    expect(report(s)).toEqual({ weapon: 1, target: -1, slot: -1, at: [1.5, 2.5, EYE_HEIGHT, 0, 0], ends: [] });
  });

  it('a kill keeps its target in the report, though the creature has left the bodies', () => {
    const s = createSim(room(3, ['player 1.5 2.5 0', 'gunner 6.5 2.5 0']), 1);
    const shots: number[] = [];
    for (let t = 0; t < 4 * RIFLE_PERIOD_TICKS && s.act.cState[0] !== CreatureState.dead; t++) {
      stepSim(s, FIRE);
      if (s.act.shotWeapon !== 0) shots.push(s.act.shotTarget);
    }
    expect(s.act.cState[0]).toBe(CreatureState.dead);
    expect(s.bodies).not.toContain(s.act.cBody[0]);
    expect(shots).toEqual([0, 0, 0, 0]);
  });

  it('a launcher shot reports its shell’s slot, the next free one', () => {
    const s = createSim(room(5, ['player 1.5 2.5 0', 'gunner 8.6 2.4 180']), 1);
    // Another shell already holds slot 0 (parked far off, motionless), so the player's takes slot 1.
    park(s, 0, 11.5, 5.5, PROJECTILE_TTL_TICKS);
    const { x: gx, y: gy } = { ...s.act.cBody[0]! };
    stepSim(s, LAUNCH);
    const { s: sn, c } = aimOf(s);
    expect(report(s)).toEqual({ weapon: 2, target: 0, slot: 1, at: [1.5, 2.5, EYE_HEIGHT, (gx - 1.5) * c + (gy - 2.5) * sn, CREATURE_HEIGHT / 2], ends: [] });
    expect(playerShells(s)).toEqual([1]);
    expect(s.act.ammo).toBe(PLAYER_START_AMMO - LAUNCHER_AMMO);
  });
});

describe('the stops of the player’s shells', () => {
  it('a shell that hits a wall reports its slot and the point where it stopped, on that tick only', () => {
    const s = createSim(SHORT(), 1);
    stepSim(s, LAUNCH);
    expect(report(s).ends).toEqual([]);
    const { tick, ends } = stopsIn(untilStopped(s, 0, 100));
    expect(tick).toBeGreaterThan(1);
    expect(ends).toEqual([{ slot: 0, at: [s.act.pX[0]!, s.act.pY[0]!, s.act.pZ[0]!] }]);
    expect(Math.floor(ends[0]!.at[0]!)).toBe(6);
    expect(ends[0]!.at[2]).toBeCloseTo(EYE_HEIGHT, 12);
  });

  it('a shell that hits a creature reports where it hit, inside the creature grown by the shell’s radius', () => {
    const s = createSim(room(3, ['player 1.5 2.5 0', 'spitter 7.5 2.5 0']), 1);
    stepSim(s, LAUNCH);
    const b = s.act.cBody[0]!;
    const { ends } = stopsIn(untilStopped(s, 0, 100));
    expect(s.act.cState[0]).toBe(CreatureState.dead);
    expect(ends).toHaveLength(1);
    const [x, y] = ends[0]!.at as [number, number, number];
    expect(Math.hypot(x - b.x, y - b.y)).toBeLessThan(CREATURE_RADIUS + PROJECTILE_RADIUS);
  });

  it('a floor above the shell (a sill over the eye) and a ceiling below it (a low lintel) stop it there', () => {
    // Digits are 4/16 cell: a floor of 3 is 12/16, over the eye's 10/16; a ceiling of 2 is 8/16, under it.
    const open = '..........';
    const sill = createSim(corridor(open, ['player 1.5 1.5 0'], '0000030000', '8888888888'), 1);
    const lintel = createSim(corridor(open, ['player 1.5 1.5 0'], '0000000000', '8888828888'), 1);
    for (const [s, cell] of [[sill, 6], [lintel, 6]] as const) {
      stepSim(s, LAUNCH);
      const { ends } = stopsIn(untilStopped(s, 0, 100));
      expect(ends).toHaveLength(1);
      expect(Math.floor(ends[0]!.at[0]!)).toBe(cell);
      expect(ends[0]!.at.slice(0, 3)).toEqual([s.act.pX[0], s.act.pY[0], s.act.pZ[0]]);
    }
  });

  it('a shell whose time runs out reports its last position', () => {
    // 200 cells: the shell flies PROJECTILE_TTL_TICKS − 1 steps of 0.3 cells (about 180) and expires short of the wall.
    const s = createSim(corridor('.'.repeat(200), ['player 1.5 1.5 0']), 1);
    stepSim(s, LAUNCH);
    const launched = s.tick;
    const { tick, ends } = stopsIn(untilStopped(s, 0, PROJECTILE_TTL_TICKS + 5));
    expect(tick - launched).toBe(PROJECTILE_TTL_TICKS - 1);
    expect(ends).toEqual([{ slot: 0, at: [s.act.pX[0]!, s.act.pY[0]!, s.act.pZ[0]!] }]);
    expect(ends[0]!.at[0]).toBeGreaterThan(170);
    expect(ends[0]!.at[0]).toBeLessThan(200);
  });

  it('a creature’s projectile that stops is never reported', () => {
    // The spitter's throws hit the player who stands still (tests/sim/actors.test.ts); the player never fires.
    const s = createSim(room(7, ['player 1.5 1.5 0', 'spitter 9.5 1.5 180']), 1);
    let thrown = 0;
    for (let t = 0; t < 400; t++) {
      stepSim(s, IDLE_INTENT);
      thrown = Math.max(thrown, liveProjectiles(s.act));
      expect(report(s), `tick ${s.tick}`).toEqual(EMPTY);
    }
    expect(thrown).toBeGreaterThan(0);
    expect(s.act.health).toBeLessThan(100);
  });
});

describe('derived and never encoded', () => {
  it('encodeSim never writes the report: whatever it holds, the bytes and simHash are the same', () => {
    const s = createSim(room(5, ['player 1.5 2.5 0', 'gunner 8.5 2.5 180']), 1);
    stepSim(s, LAUNCH);
    const bytes = encodeSim(s);
    const size = simStateBytes(s);
    const h = simHash(s);
    const a = s.act;
    a.shotWeapon = 1;
    a.shotTarget = 0;
    a.shotSlot = 17;
    a.shotAt.fill(1234.5);
    a.endN = 3;
    a.endSlot.fill(9);
    a.endAt.fill(-7.25);
    expect(simStateBytes(s)).toBe(size);
    expect(encodeSim(s)).toEqual(bytes);
    expect(simHash(s)).toBe(h);
    expect(a.shotAt).toHaveLength(SHOT_AT_SLOTS);
    expect(a.endSlot).toHaveLength(MAX_PROJECTILES);
    expect(a.endAt).toHaveLength(3 * MAX_PROJECTILES);
  });

  it('decodeSimInto clears it, at a shot tick and at a stop tick', () => {
    const lv = SHORT();
    const s = createSim(lv, 1);
    stepSim(s, LAUNCH);
    expect(report(s).weapon).toBe(2);
    for (const target of [s, createSim(lv, 1)]) {
      expect(decodeSimInto(target, encodeSim(s))).toEqual({ ok: true });
      expect(report(target)).toEqual(EMPTY);
    }
    const ticks = untilStopped(s, 0, 100);
    stopsIn(ticks);
    expect(report(s).ends).toHaveLength(1);
    expect(decodeSimInto(s, encodeSim(s))).toEqual({ ok: true });
    expect(report(s)).toEqual(EMPTY);
  });

  it('stepSim clears it first, a dead player’s ticks included; a dead player’s shell still reports its stop', () => {
    // The gunner of tests/sim/actors.test.ts:202 warns from tick 1 and its shot lands on tick 1 + WARN_TICKS, the
    // player's death tick at 1 health. The player shoots on that tick, before the creatures act.
    const death = 1 + WARN_TICKS;
    for (const weapon of [1, 2] as const) {
      const s = createSim(room(5, ['player 1.5 3.5 0', 'gunner 8.5 3.5 180']), 1);
      s.act.health = 1;
      for (let t = 1; t < death; t++) stepSim(s, intent({ weapon }));
      stepSim(s, intent({ weapon, fire: 1 }));
      expect(s.act.health, `weapon ${weapon}`).toBeLessThanOrEqual(0);
      expect(report(s).weapon).toBe(weapon);
      stepSim(s, intent({ weapon, fire: 1 }));
      expect(report(s), `weapon ${weapon}: the tick after the death`).toEqual(EMPTY);
      if (weapon === 2) {
        const { ends } = stopsIn(untilStopped(s, 0, 100));
        expect(ends).toHaveLength(1);
        expect(s.act.cState[0]).toBe(CreatureState.dead); // 40 damage on a 20-health gunner
      }
    }
  });
});

/** Parks a creature-side shell, motionless, in slot k at (x, y) at eye height, with `ttl` ticks to live. */
function park(s: Sim, k: number, x: number, y: number, ttl: number): void {
  const a = s.act;
  a.pAlive[k] = 1;
  a.pFromPlayer[k] = 0;
  a.pX[k] = x;
  a.pY[k] = y;
  a.pZ[k] = EYE_HEIGHT;
  a.pVX[k] = 0;
  a.pVY[k] = 0;
  a.pVZ[k] = 0;
  a.pTtl[k] = ttl;
  a.pDamage[k] = 0;
}

describe('a launcher shot with every projectile slot in use', () => {
  /** The slot whose shell runs out first: on tick FREE_TICK (its stepProjectiles, after that tick's playerFire). */
  const FREED = 37;
  const FREE_TICK = 5;
  /** The test room: the player in the west, an unaware gunner facing away within NOISE_RANGE, and every slot full. */
  function crowded(fill: boolean): Sim {
    const s = createSim(room(5, ['player 1.5 2.5 0', 'gunner 11.5 1.5 0']), 1);
    if (fill) for (let k = 0; k < MAX_PROJECTILES; k++) park(s, k, 11.5, 5.5, k === FREED ? FREE_TICK : PROJECTILE_TTL_TICKS);
    return s;
  }

  it('is not fired: no ammo spent, no cooldown, no muzzle light, no report, no noise; held fire fires on the tick after a slot frees', () => {
    const s = crowded(true);
    for (let t = 1; t <= FREE_TICK; t++) {
      stepSim(s, LAUNCH);
      expect(s.act.ammo, `tick ${t}: ammo`).toBe(PLAYER_START_AMMO);
      expect(s.act.fireCooldown, `tick ${t}: cooldown`).toBe(0);
      expect(s.lights.muzzle, `tick ${t}: muzzle`).toBe(0);
      expect(report(s), `tick ${t}: report`).toEqual(EMPTY);
      expect(playerShells(s), `tick ${t}: shells`).toEqual([]);
      expect(s.act.cState[0], `tick ${t}: the gunner heard nothing`).toBe(CreatureState.unaware);
    }
    expect(liveProjectiles(s.act)).toBe(MAX_PROJECTILES - 1);
    stepSim(s, LAUNCH);
    expect(s.act.ammo).toBe(PLAYER_START_AMMO - LAUNCHER_AMMO);
    expect(s.act.fireCooldown).toBe(LAUNCHER_PERIOD_TICKS);
    expect(s.lights.muzzle).toBe(MUZZLE_TICKS);
    expect(report(s)).toMatchObject({ weapon: 2, target: -1, slot: FREED });
    expect(playerShells(s)).toEqual([FREED]);
    expect(s.act.cState[0]).not.toBe(CreatureState.unaware);
  });

  // The launcher can fire here, rounds in hand, so it is no case for the automatic switch (sim/actors.ts
  // selectWeapon): a full pool is a momentary refusal. 2 is pressed once and then fire held alone, so no press
  // re-selects the launcher.
  it('is no reason to switch: with 2 pressed once and fire held alone, the launcher stays through the refused ticks and fires once a slot frees', () => {
    const s = crowded(true);
    stepSim(s, LAUNCH);
    for (let t = 2; t <= FREE_TICK; t++) {
      stepSim(s, FIRE);
      expect([s.act.weapon, s.act.ammo, s.act.fireCooldown], `tick ${t}`).toEqual([2, PLAYER_START_AMMO, 0]);
    }
    expect(report(s)).toEqual(EMPTY);
    stepSim(s, FIRE);
    expect([s.act.weapon, s.act.ammo, s.act.fireCooldown]).toEqual([2, PLAYER_START_AMMO - LAUNCHER_AMMO, LAUNCHER_PERIOD_TICKS]);
    expect(report(s)).toMatchObject({ weapon: 2, slot: FREED });
    for (let t = 0; t < LAUNCHER_PERIOD_TICKS; t++) stepSim(s, FIRE);
    expect(s.act.weapon).toBe(2);
  });

  it('controls: with a free slot the launcher fires on the first tick, and the rifle fires with the pool full', () => {
    const free = crowded(false);
    stepSim(free, LAUNCH);
    expect([free.act.ammo, free.act.fireCooldown, free.lights.muzzle]).toEqual([PLAYER_START_AMMO - LAUNCHER_AMMO, LAUNCHER_PERIOD_TICKS, MUZZLE_TICKS]);
    expect(report(free)).toMatchObject({ weapon: 2, slot: 0 });
    const rifle = crowded(true);
    stepSim(rifle, FIRE);
    expect([rifle.act.ammo, rifle.act.fireCooldown, rifle.lights.muzzle]).toEqual([PLAYER_START_AMMO - RIFLE_AMMO, RIFLE_PERIOD_TICKS, MUZZLE_TICKS]);
    expect(report(rifle)).toMatchObject({ weapon: 1, slot: -1 });
  });
});

// The slot constants are positions in shotAt.
it('shotAt holds x, y, eye z, the along-aim distance and the target’s mid-height, in that order', () => {
  expect([SHOT_X, SHOT_Y, SHOT_EYE_Z, SHOT_ALONG, SHOT_TARGET_Z, SHOT_AT_SLOTS]).toEqual([0, 1, 2, 3, 4, 5]);
});
