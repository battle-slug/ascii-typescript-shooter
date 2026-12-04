// The bomb, weapon 4 (sim/actors.ts selectWeapon, playerFire, stepProjectiles and blast; R24, at the user's request:
// "Design explosive weapon, when thrown it explodes when hits the floor, and then it draws a baloon saying BOOM, and
// all creatures are wiped in a reasonable distance"):
// - selection: 4 picks it from BOMB_AMMO rounds; under that a press of 4 is refused and the weapon in hand stays; a
//   bomb left under BOMB_AMMO (by its own throw, or by a restore) becomes the rifle on the next live tick, and nothing
//   switches back to it;
// - the throw, behind the gate every weapon shares (fire held, the shared cooldown run out, the player alive): a
//   projectile of the player's (fromPlayer 2) from the eye along the aim at BOMB_SPEED with no damage, its start
//   falling just enough to land at the aim target's feet (the rifle's autoaim) and never rising; BOMB_AMMO rounds, the
//   cooldown at BOMB_PERIOD_TICKS, the shot report (weapon 4 and its slot), the strike bit cleared, a noise at the
//   thrower, and no muzzle light;
// - the flight: it falls BOMB_FALL faster every tick and passes every body; a cell it moves into that stops it (a wall,
//   a shut door, a riser) drops it at that cell's foot, and the floor of its own cell bursts it, so it bursts only on a
//   floor: a lift's counts, and over a ledge it falls to the floor below;
// - the blast: every live creature within BOMB_RADIUS of the burst, across the floor, dies through damageCreature, its
//   whole health taken, whatever stands between (no line of sight is asked); the dead and the spawners are untouched;
//   the boom is a noise there; the player is never hurt, nor counted hit in immortal mode.
// The weapon byte's 4 and a projectile's fromPlayer 2 are tests/sim/combat-bytes.test.ts's; the shot record's toss and
// boom tests/render/shot-record.test.ts's; the bomb in hand tests/session/bomb-view.test.ts's.
//
// The test level (levels/typesetter-test.txt) is read, never written: a case places the player, and any creature it
// adds, in an in-memory copy. Some cases set the rounds, the health or the projectile pool by hand, as the sim tests do.

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { parseLevel, type Level } from '../../src/core/level/format.ts';
import { CreatureState, killCount, SHOT_EYE_Z, SHOT_X, SHOT_Y } from '../../src/core/sim/actors.ts';
import { IDLE_INTENT, type TickIntent } from '../../src/core/sim/input.ts';
import { createSim, decodeSimInto, encodeSim, stepSim, type Sim } from '../../src/core/sim/state.ts';
import {
  BOMB_AMMO,
  BOMB_FALL,
  BOMB_PERIOD_TICKS,
  BOMB_RADIUS,
  BOMB_SPEED,
  EYE_HEIGHT,
  GUNNER_HEALTH,
  MAX_PROJECTILES,
  NOISE_RANGE,
  PLAYER_RADIUS,
  PLAYER_START_AMMO,
  RIFLE_AMMO,
  RIFLE_DAMAGE,
  RIFLE_PERIOD_TICKS,
  SPAWNER_PERIOD_TICKS,
} from '../../src/core/tuning.ts';
import { level } from '../render/scene.ts';

const intent = (o: Partial<TickIntent>): TickIntent => ({ ...IDLE_INTENT, ...o });
const BOMB = intent({ weapon: 4 });
const FIRE = intent({ fire: 1 });
const THROW = intent({ weapon: 4, fire: 1 });
const TOGGLE = intent({ toggleImmortal: 1 });
const run = (s: Sim, n: number, i: TickIntent = IDLE_INTENT): void => {
  for (let t = 0; t < n; t++) stepSim(s, i);
};

/** A room `w` cells wide and `h` deep inside (x 1..w, y 1..h). */
function room(w: number, h: number, things: readonly string[]): Level {
  const wall = '#'.repeat(w + 2);
  return level({ plan: [wall, ...Array.from({ length: h }, () => `#${'.'.repeat(w)}#`), wall], things: [...things] });
}
/** The player at (1.5, 6.5) facing east in a room 20 by 11 inside: a toss with no target bursts at (9.4, 6.5). */
const ROOM = (more: readonly string[] = []): Level => room(20, 11, ['player 1.5 6.5 0', ...more]);
/** Where a toss from (1.5, 6.5) east with no target bursts: 39 ticks of flight and half of the 40th, 7.9 cells out. */
const OUT = 39 * BOMB_SPEED + BOMB_SPEED / 2;

/** One open row (y = 1) between walls, a floor digit per cell, tags if any; the player at its west end facing east. */
function lane(floor: string, tags?: string, more: readonly string[] = []): Level {
  const w = floor.length;
  const wall = '#'.repeat(w + 2);
  const solid = '0'.repeat(w + 2);
  const dots = '.'.repeat(w + 2);
  return level({
    plan: [wall, `#${'.'.repeat(w)}#`, wall],
    floor: [solid, `0${floor}0`, solid],
    ceil: [solid, `0${'8'.repeat(w)}0`, solid],
    ...(tags === undefined ? {} : { tags: [dots, `.${tags}.`, dots] }),
    things: ['player 1.5 1.5 0', ...more],
  });
}

const TEST_LEVEL = readFileSync(fileURLToPath(new URL('../../levels/typesetter-test.txt', import.meta.url)), 'utf8');
/** The test level with the player at (x, y) facing `deg`, and `add` things first (so the first is creature 0). */
function testLevel(x: number, y: number, deg: number, add: readonly string[] = []): Level {
  let text = TEST_LEVEL.replace(/^player [^\n]*$/m, `player ${x} ${y} ${deg}`);
  if (add.length > 0) text = text.replace(/^\[things\]\n/m, `[things]\n${add.join('\n')}\n`);
  const r = parseLevel(text);
  if (!r.ok) throw new Error(`${r.line}:${r.col}: ${r.reason}`);
  return r.level;
}

interface Flight {
  /** The throw's tick, the bomb's slot, and where it left (the shot report's origin: x, y, eye z in 1/16 cell). */
  readonly thrown: number;
  readonly slot: number;
  readonly from: readonly [number, number, number];
  /** Its start vz (1/16 cell a tick): the vz stored after the throw's tick, less that tick's fall. */
  readonly vz0: number;
  /** After each tick of its flight, the throw's tick first: x, y, z (1/16 cell), vx, vy, vz. */
  readonly path: readonly (readonly number[])[];
  /** The burst's tick and point (the shot report's stop: x, y, z in 1/16 cell). */
  readonly tick: number;
  readonly at: readonly [number, number, number];
}

/** The stop of the player's projectile in `slot` this tick, from the shot report, or null. */
function stopOf(s: Sim, slot: number): [number, number, number] | null {
  for (let e = 0; e < s.act.endN; e++) if (s.act.endSlot[e] === slot) return [s.act.endAt[3 * e]!, s.act.endAt[3 * e + 1]!, s.act.endAt[3 * e + 2]!];
  return null;
}

/** Throws the bomb in hand on this tick (`x`, fire held) and steps until it bursts, `each` before every tick after the throw's. */
function fly(s: Sim, x: TickIntent = FIRE, each?: (s: Sim) => void): Flight {
  stepSim(s, x);
  expect(s.act.shotWeapon, `tick ${s.tick}: a throw`).toBe(4);
  const slot = s.act.shotSlot;
  const thrown = s.tick;
  const sa = s.act.shotAt;
  const from = [sa[SHOT_X]!, sa[SHOT_Y]!, sa[SHOT_EYE_Z]!] as const;
  const vz0 = s.act.pVZ[slot]! + BOMB_FALL;
  const path: number[][] = [];
  let at = stopOf(s, slot);
  while (at === null) {
    path.push([s.act.pX[slot]!, s.act.pY[slot]!, s.act.pZ[slot]!, s.act.pVX[slot]!, s.act.pVY[slot]!, s.act.pVZ[slot]!]);
    if (path.length > 600) throw new Error('the bomb never burst');
    each?.(s);
    stepSim(s, IDLE_INTENT);
    at = stopOf(s, slot);
  }
  return { thrown, slot, from, vz0, path, tick: s.tick, at };
}
/** Selects the bomb on one tick, then throws it (fly). */
const toss = (s: Sim, each?: (s: Sim) => void): Flight => {
  stepSim(s, BOMB);
  return fly(s, FIRE, each);
};

/** The smallest n with BOMB_FALL·n(n + 1)/2 at least `drop` (1/16 cell): the ticks of flight that fall `drop` from a level start. */
function ticksToFall(drop: number): number {
  let n = 1;
  while ((BOMB_FALL * n * (n + 1)) / 2 < drop) n++;
  return n;
}

const dead = (s: Sim): number[] => [...s.act.cState].flatMap((st, i) => (st === CreatureState.dead ? [i] : []));
/** Each creature's distance from (x, y) across the floor. */
const distances = (s: Sim, x: number, y: number): number[] => s.act.cBody.map((b) => Math.hypot(b.x - x, b.y - y));

describe('selection: 4 from BOMB_AMMO rounds; a bomb left under it becomes the rifle on the next live tick', () => {
  it.each([
    [BOMB_AMMO, 1, 4],
    [PLAYER_START_AMMO, 1, 4],
    [BOMB_AMMO, 2, 4],
    [BOMB_AMMO, 3, 4],
    [BOMB_AMMO - 1, 1, 1],
    [BOMB_AMMO - 1, 2, 2],
    [BOMB_AMMO - 1, 3, 3],
    [0, 1, 1],
  ] as const)('at %i rounds, from weapon %i, a press of 4 leaves weapon %i in hand', (rounds, from, want) => {
    const s = createSim(ROOM(), 1);
    s.act.ammo = rounds;
    if (from !== 1) stepSim(s, intent({ weapon: from }));
    expect(s.act.weapon).toBe(from);
    stepSim(s, BOMB);
    expect(s.act.weapon).toBe(want);
  });

  it(`a throw that leaves fewer than BOMB_AMMO rounds: the bomb stays in hand on the throw’s tick (its frame plays the throw), and the rifle takes over on the next live tick; from 2·BOMB_AMMO it stays`, () => {
    for (const [rounds, after] of [
      [2 * BOMB_AMMO - 1, 1],
      [2 * BOMB_AMMO, 4],
    ] as const) {
      const s = createSim(ROOM(), 1);
      s.act.ammo = rounds;
      stepSim(s, THROW);
      expect([s.act.shotWeapon, s.act.weapon, s.act.ammo], `${rounds} rounds: the throw`).toEqual([4, 4, rounds - BOMB_AMMO]);
      stepSim(s, IDLE_INTENT);
      expect(s.act.weapon, `${rounds} rounds: the next tick`).toBe(after);
      run(s, BOMB_PERIOD_TICKS);
      expect(s.act.weapon, `${rounds} rounds: later`).toBe(after);
    }
  });

  it('nothing switches back: rounds back over BOMB_AMMO leave the rifle in hand until 4 is pressed', () => {
    const s = createSim(ROOM(), 1);
    s.act.ammo = BOMB_AMMO + 1;
    stepSim(s, THROW);
    stepSim(s, IDLE_INTENT);
    expect(s.act.weapon).toBe(1);
    s.act.ammo = PLAYER_START_AMMO;
    run(s, BOMB_PERIOD_TICKS);
    expect(s.act.weapon).toBe(1);
    stepSim(s, BOMB);
    expect(s.act.weapon).toBe(4);
  });

  it('a restore that holds the bomb under BOMB_AMMO rounds gives the rifle on its first live tick', () => {
    const a = createSim(ROOM(), 1);
    stepSim(a, BOMB);
    a.act.ammo = BOMB_AMMO - 1;
    const b = createSim(ROOM(), 1);
    expect(decodeSimInto(b, encodeSim(a))).toEqual({ ok: true });
    expect(b.act.weapon).toBe(4);
    stepSim(b, IDLE_INTENT);
    expect(b.act.weapon).toBe(1);
  });

  it('a dead player’s weapon never changes: the bomb under BOMB_AMMO stays in hand, and 4 is not taken', () => {
    const s = createSim(ROOM(), 1);
    stepSim(s, BOMB);
    s.act.ammo = 1;
    s.act.health = 0;
    run(s, 3);
    expect(s.act.weapon).toBe(4);
    const r = createSim(ROOM(), 1);
    r.act.health = 0;
    stepSim(r, BOMB);
    expect(r.act.weapon).toBe(1);
  });
});

describe('the throw', () => {
  it('a projectile of the player’s (fromPlayer 2), from the eye along the aim at BOMB_SPEED with no damage: BOMB_AMMO rounds, the cooldown at BOMB_PERIOD_TICKS, the report (weapon 4, its slot, the eye), the strike bit cleared; no muzzle light', () => {
    const s = createSim(ROOM(), 1);
    // A strike first, so the throw clears its bit; the bomb, fire held, throws once the fist's cooldown runs out.
    stepSim(s, intent({ weapon: 3, fire: 1 }));
    expect(s.act.struck).toBe(1);
    let t = 0;
    while (s.act.shotWeapon === 0 && t++ < 100) stepSim(s, THROW);
    const k = s.act.shotSlot;
    const p = s.player.body;
    expect([s.act.shotWeapon, s.act.weapon, s.act.ammo, s.act.fireCooldown, s.act.struck]).toEqual([4, 4, PLAYER_START_AMMO - BOMB_AMMO, BOMB_PERIOD_TICKS, 0]);
    expect([s.act.pAlive[k], s.act.pFromPlayer[k], s.act.pDamage[k]]).toEqual([1, 2, 0]);
    expect([...s.act.shotAt.subarray(0, 3)]).toEqual([p.x, p.y, p.z + EYE_HEIGHT]);
    expect(Math.hypot(s.act.pVX[k]!, s.act.pVY[k]!)).toBeCloseTo(BOMB_SPEED, 12);
    // Along the aim (east), one tick out, BOMB_FALL lower: its first tick of flight is the throw's.
    expect(s.act.pVX[k]).toBeCloseTo(BOMB_SPEED, 12);
    expect([s.act.pX[k]! - p.x, s.act.pZ[k]!]).toEqual([expect.closeTo(BOMB_SPEED, 12), expect.closeTo(p.z + EYE_HEIGHT - BOMB_FALL, 12)]);
    expect(s.lights.muzzle).toBe(0);
    for (let n = 0; n < BOMB_PERIOD_TICKS; n++) {
      stepSim(s, IDLE_INTENT);
      expect(s.lights.muzzle, `tick ${s.tick}`).toBe(0);
    }
  });

  it('held fire throws once every BOMB_PERIOD_TICKS while BOMB_AMMO rounds last: the start’s 50 give two throws and leave 10, then the rifle, which fires once the shared cooldown runs out', () => {
    const s = createSim(ROOM(), 1);
    const shots: [number, number, number][] = [];
    for (let t = 1; t <= 2 * BOMB_PERIOD_TICKS + 1; t++) {
      stepSim(s, THROW);
      if (s.act.shotWeapon !== 0) shots.push([s.tick, s.act.shotWeapon, s.act.ammo]);
      if (t === 2 + BOMB_PERIOD_TICKS) expect(s.act.weapon, 'the rifle from the tick after the second throw').toBe(1);
    }
    expect(shots).toEqual([
      [1, 4, PLAYER_START_AMMO - BOMB_AMMO],
      [1 + BOMB_PERIOD_TICKS, 4, PLAYER_START_AMMO - 2 * BOMB_AMMO],
      [1 + 2 * BOMB_PERIOD_TICKS, 1, PLAYER_START_AMMO - 2 * BOMB_AMMO - RIFLE_AMMO],
    ]);
  });

  it('with every projectile slot in use nothing is thrown (no rounds, no cooldown, no report); held fire throws on the first tick a slot is free', () => {
    const s = createSim(ROOM(), 1);
    // Every slot a creature-side projectile hanging still in the room's far corner, gone after 5 ticks.
    for (let k = 0; k < MAX_PROJECTILES; k++) {
      s.act.pAlive[k] = 1;
      s.act.pFromPlayer[k] = 0;
      s.act.pX[k] = 19.5;
      s.act.pY[k] = 1.5;
      s.act.pZ[k] = 8;
      s.act.pTtl[k] = 5;
    }
    for (let t = 1; t <= 5; t++) {
      stepSim(s, THROW);
      expect([s.act.shotWeapon, s.act.ammo, s.act.fireCooldown], `tick ${t}`).toEqual([0, PLAYER_START_AMMO, 0]);
    }
    stepSim(s, THROW);
    expect([s.act.shotWeapon, s.act.ammo, s.act.fireCooldown]).toEqual([4, PLAYER_START_AMMO - BOMB_AMMO, BOMB_PERIOD_TICKS]);
  });

  it('a dead player throws nothing', () => {
    const s = createSim(ROOM(), 1);
    stepSim(s, BOMB);
    s.act.health = 0;
    run(s, 3, FIRE);
    expect([s.act.shotWeapon, s.act.ammo, s.act.fireCooldown]).toEqual([0, PLAYER_START_AMMO, 0]);
  });
});

describe('the flight: it falls faster every tick, never rises, and bursts only on a floor', () => {
  it(`on level ground: thrown on tick 2, it bursts on tick 41, the ${ticksToFall(EYE_HEIGHT)}th tick of its flight, on the floor ${OUT.toFixed(1)} cells out along the aim; vz falls by BOMB_FALL a tick and z never rises over the eye`, () => {
    const s = createSim(ROOM(), 1);
    const f = toss(s);
    const n = ticksToFall(EYE_HEIGHT);
    expect([f.thrown, f.tick, f.tick - f.thrown + 1]).toEqual([2, 41, n]);
    expect(f.vz0).toBe(0);
    expect(f.at[0]).toBeCloseTo(1.5 + OUT, 9);
    expect([f.at[1], f.at[2]]).toEqual([6.5, 0]);
    f.path.forEach(([, , z, , , vz], j) => {
      expect(vz, `tick ${f.thrown + j}`).toBeCloseTo(-(j + 1) * BOMB_FALL, 9);
      expect(z, `tick ${f.thrown + j}`).toBeLessThan(f.from[2]);
    });
  });

  it.each([
    ['a wall', '.....', undefined, 6, 0],
    ['a shut door', '..........', '.....=....', 6, 0],
    ['a riser (a step up of a quarter cell it meets below its top)', '0000000111', undefined, 8, 0],
  ] as const)('%s in its way drops it at the foot: it moves no farther from the tick it met it, and bursts on the floor of its own cell', (_, row, tags, foot, floor) => {
    const lv = row.startsWith('.') ? lane('0'.repeat(row.length), tags) : lane(row, tags);
    const s = createSim(lv, 1);
    const f = toss(s);
    const met = f.path.findIndex(([, , , vx]) => vx === 0);
    expect(met, 'it met it in flight').toBeGreaterThanOrEqual(0);
    for (const [x, , , vx, vy] of f.path.slice(met)) expect([x, vx, vy]).toEqual([f.at[0], 0, 0]);
    expect(f.at[0]).toBeLessThan(foot);
    expect(f.at[0]).toBeGreaterThanOrEqual(foot - BOMB_SPEED / 2 - 1e-9);
    expect(f.at[2]).toBe(floor);
  });

  it('a step up it clears it lands on: a quarter cell up from 4 cells out, it bursts on the raised floor', () => {
    const s = createSim(lane('0000111111'), 1);
    const f = toss(s);
    expect(f.path.every(([, , , vx]) => vx !== 0)).toBe(true);
    expect(f.at[0]).toBeGreaterThan(5);
    expect(f.at[2]).toBe(4);
  });

  it('over a ledge it falls to the floor below: thrown from a platform 2 digits up, it bursts on the lower floor, falling the eye and the platform’s height', () => {
    const s = createSim(lane('2222000000000000'), 1);
    const f = toss(s);
    const n = ticksToFall(EYE_HEIGHT + 8);
    expect(f.from[2]).toBe(8 + EYE_HEIGHT);
    expect(f.tick - f.thrown + 1).toBe(n);
    expect(f.at[0]).toBeGreaterThan(5);
    expect(f.at[0]).toBeCloseTo(1.5 + (n - 1) * BOMB_SPEED + BOMB_SPEED / 2, 9);
    expect(f.at[2]).toBe(0);
  });

  it('a lift’s floor counts: over a lift at rest a quarter cell up, it bursts on the lift’s floor', () => {
    const s = createSim(lane('00000111000000', '.....~~~......'), 1);
    expect(s.world.movers.map((m) => m.kind)).toEqual(['lift']);
    const f = toss(s);
    expect(Math.floor(f.at[0])).toBeGreaterThanOrEqual(6);
    expect(Math.floor(f.at[0])).toBeLessThanOrEqual(8);
    expect(f.at[2]).toBe(4);
    const cell = Math.floor(f.at[1]) * s.world.grid.w + Math.floor(f.at[0]);
    expect(s.world.grid.floorH[cell]).toBe(4);
  });

  it('it passes every body: a creature 3 cells along the aim, off the aim line by more than its radius, is flown by and the bomb bursts beyond it', () => {
    // The gunner is off the line by 0.35, more than CREATURE_RADIUS, so autoaim takes none and the toss is level.
    const s = createSim(ROOM(['gunner 4.5 6.85 0']), 1);
    const f = toss(s);
    expect(f.vz0).toBe(0);
    expect(f.at[0]).toBeCloseTo(1.5 + OUT, 9);
  });
});

describe('autoaim: to the target’s feet within reach, never up', () => {
  it('a creature 5 cells along the aim: the bomb starts falling just enough to land at its feet, where it stood at the throw', () => {
    const s = createSim(ROOM(['gunner 6.5 6.5 0']), 1);
    stepSim(s, BOMB);
    const at = [s.act.cBody[0]!.x, s.act.cBody[0]!.y];
    const f = fly(s);
    const d = at[0]! - f.from[0];
    expect(f.vz0).toBeLessThan(0);
    expect(f.vz0).toBeCloseTo(((0 - f.from[2]) * BOMB_SPEED) / d + (BOMB_FALL * (d / BOMB_SPEED + 1)) / 2, 12);
    expect(Math.hypot(f.at[0] - at[0]!, f.at[1] - at[1]!)).toBeLessThanOrEqual(BOMB_SPEED / 2);
    expect(f.at[2]).toBe(0);
    expect(s.act.cState[0]).toBe(CreatureState.dead);
  });

  it(`past its reach it falls short: a creature 14 cells along the aim gives no upward start, and the bomb bursts ${OUT.toFixed(1)} cells out, as with none; the creature lives`, () => {
    const s = createSim(ROOM(['gunner 15.5 6.5 0']), 1);
    const f = toss(s);
    expect(f.vz0).toBe(0);
    expect(f.at[0]).toBeCloseTo(1.5 + OUT, 9);
    expect(s.act.cState[0]).not.toBe(CreatureState.dead);
    expect(distances(s, f.at[0], f.at[1])[0]).toBeGreaterThan(BOMB_RADIUS);
  });

  it('aimed at a creature on a raised floor it never rises: from below the test level’s balcony it meets the riser and drops at its foot', () => {
    const s = createSim(testLevel(20.5, 20.5, 0, ['gunner 25.5 20.5 180']), 0);
    const f = toss(s);
    expect(f.vz0).toBe(0);
    for (const [, , z] of f.path) expect(z).toBeLessThan(f.from[2]);
    expect(f.at[0]).toBeLessThan(24);
    expect(f.at[0]).toBeCloseTo(23.9, 9);
    expect(f.at[2]).toBe(0);
  });
});

describe('point blank: thrown at the wall or the shut door the player stands against', () => {
  it.each([
    ['the lit room’s west wall', 4.5, 6.5, 180],
    ['the shut mech-room door', 7.5, 14.5, 90],
  ] as const)('walked into %s, a throw drops at the foot, 0.2 cells from the eye, within PLAYER_RADIUS, and bursts there; nothing hurts the player on the burst’s tick and nothing dies', (_, x, y, deg) => {
    const s = createSim(testLevel(x, y, deg), 0);
    run(s, 40, intent({ move: 1 }));
    stepSim(s, BOMB);
    const kills = killCount(s.act);
    let before = { health: 0, armor: 0 };
    const f = fly(s, FIRE, (x2) => {
      before = { health: x2.act.health, armor: x2.act.armor };
    });
    const d = Math.hypot(f.at[0] - f.from[0], f.at[1] - f.from[1]);
    expect(d).toBeCloseTo(0.2, 9);
    expect(d).toBeLessThanOrEqual(PLAYER_RADIUS);
    expect(f.at[2]).toBe(0);
    expect({ health: s.act.health, armor: s.act.armor, hurt: s.act.hurtN }).toEqual({ ...before, hurt: 0 });
    expect(killCount(s.act)).toBe(kills);
  });

  it('the player is never hurt: thrown at the wall it stands against, with armor, its health and armor stay on every tick and no hit counts, in immortal mode too; a spitter sealed in behind that wall dies', () => {
    // A lane 5 cells long, its east wall, then a closet cell no one can leave or see out of.
    const lv = level({ plan: ['#########', '#.....#.#', '#########'], things: ['player 4.5 1.5 0', 'spitter 7.5 1.5 0'] });
    for (const immortal of [false, true]) {
      const s = createSim(lv, 1);
      if (immortal) stepSim(s, TOGGLE);
      s.act.armor = 30;
      run(s, 20, intent({ move: 1 }));
      expect(s.player.body.x, 'against the wall').toBeCloseTo(6 - PLAYER_RADIUS, 3);
      const hits: number[] = [];
      const f = toss(s, (x) => hits.push(x.act.hurtN));
      hits.push(s.act.hurtN);
      expect(Math.hypot(f.at[0] - f.from[0], f.at[1] - f.from[1])).toBeLessThanOrEqual(PLAYER_RADIUS);
      expect(s.act.cState[0], `immortal ${immortal}: the spitter behind the wall`).toBe(CreatureState.dead);
      expect({ health: s.act.health, armor: s.act.armor, hits: hits.filter((h) => h > 0) }, `immortal ${immortal}`).toEqual({ health: 100, armor: 30, hits: [] });
    }
  });
});

describe('the blast: every live creature within BOMB_RADIUS, whatever stands between', () => {
  /**
   * The room with three sealed closets round the toss's burst at (9.4, 6.5): a gunner 3.99 cells east behind walls, a
   * gunner 4.01 cells south behind walls, and a spitter 3 cells north behind a shut door. Woken by the throw, none can
   * leave its closet or see the player, so each stands where it was placed.
   */
  function closets(): Level {
    const W = 22;
    const H = 13;
    const g = Array.from({ length: H }, (_, y) => Array.from({ length: W }, (_, x) => (x === 0 || y === 0 || x === W - 1 || y === H - 1 ? '#' : '.')));
    for (const [x, y] of [[12, 6], [14, 6], [13, 5], [13, 7], [8, 10], [10, 10], [9, 9], [9, 11], [8, 3], [10, 3], [9, 2], [8, 4], [10, 4]] as const) g[y]![x] = '#';
    const tags = Array.from({ length: H }, (_, y) => Array.from({ length: W }, (_, x) => (x === 9 && y === 4 ? '=' : '.')).join(''));
    return level({ plan: g.map((r) => r.join('')), tags, things: ['player 1.5 6.5 0', `gunner ${(9.4 + 3.99).toFixed(2)} 6.5 0`, `gunner 9.4 ${(6.5 + 4.01).toFixed(2)} 0`, 'spitter 9.5 3.5 0'] });
  }

  it('round a burst at (9.4, 6.5): a gunner 3.99 cells off behind walls dies, one 4.01 off lives, a spitter 3 off behind a shut door dies; each death on the burst’s tick, its drop where it fell', () => {
    const s = createSim(closets(), 1);
    const at = s.act.cBody.map((b) => [b.x, b.y]);
    const f = toss(s);
    expect([f.at[0], f.at[1]]).toEqual([expect.closeTo(9.4, 9), 6.5]);
    expect(s.act.cBody.map((b) => [b.x, b.y]), 'none left its place').toEqual(at);
    expect(distances(s, f.at[0], f.at[1]).map((d) => d.toFixed(2))).toEqual(['3.99', '4.01', '3.00']);
    expect(dead(s)).toEqual([0, 2]);
    expect([...s.act.cHealth]).toEqual([0, GUNNER_HEALTH, 0]);
    for (const i of [0, 2]) expect([s.act.dX[i], s.act.dY[i], s.act.cDrop[i]]).toEqual([at[i]![0], at[i]![1], 0]);
    expect(killCount(s.act)).toBe(2);
  });

  it('at the crowd pen’s sill, facing it: the bomb meets the sill and bursts at (58.5, 19.9), 39 ticks after the throw; the pen’s creatures within BOMB_RADIUS die, 5 of its 7, their drops in the pen, where the player cannot go', () => {
    const s = createSim(testLevel(58.5, 18.6, 90), 0);
    /** The pen: the 6 by 4 cells inside its sill (x 56-61, y 21-24), which no player can climb. */
    const inPen = (x: number, y: number): boolean => x >= 56 && x < 62 && y >= 21 && y < 25;
    const pen = s.act.cBody.flatMap((b, i) => (inPen(b.x, b.y) ? [i] : []));
    expect(pen).toHaveLength(7);
    let near: number[] = [];
    const f = toss(s, (x) => {
      // Where each stood when the bomb burst: nothing moves a creature before projectiles in a tick.
      near = x.act.cBody.flatMap((b, i) => (x.act.cState[i] !== CreatureState.dead && Math.hypot(b.x - 58.5, b.y - 19.9) <= BOMB_RADIUS ? [i] : []));
    });
    expect([f.tick - f.thrown, f.at[0], f.at[1], f.at[2]]).toEqual([39, 58.5, expect.closeTo(19.9, 9), 0]);
    expect(near).toHaveLength(5);
    expect(near.every((i) => pen.includes(i))).toBe(true);
    expect(dead(s)).toEqual(near);
    for (const i of near) expect(inPen(s.act.dX[i]!, s.act.dY[i]!), `creature ${i}'s drop`).toBe(true);
  });

  it('from below the balcony: the bomb meets its riser and bursts at (23.9, 20.5); a gunner on the balcony’s edge, 0.6 cells off and 1.5 cells up, dies there, its drop on the balcony, which the stairs reach', () => {
    const s = createSim(testLevel(20.5, 20.5, 0, ['gunner 25.5 20.5 180']), 0);
    const f = toss(s);
    expect([f.at[0], f.at[1]]).toEqual([expect.closeTo(23.9, 9), 20.5]);
    const g = s.act.cBody[0]!;
    expect(Math.hypot(g.x - f.at[0], g.y - f.at[1])).toBeCloseTo(0.6, 9);
    expect([g.z - f.at[2], s.act.cState[0]]).toEqual([24, CreatureState.dead]);
    // Its drop on the balcony's floor (6 digits up, the stairs' top), x 24 and over.
    expect(s.act.dX[0]).toBeGreaterThanOrEqual(24);
    expect(s.world.grid.floorH[Math.floor(s.act.dY[0]!) * s.world.grid.w + Math.floor(s.act.dX[0]!)]).toBe(24);
  });

  it('the dead are untouched: a creature the rifle killed lies within the radius and keeps its health, its drop and its place; the kill count counts it once', () => {
    // The rifle kills the gunner on the aim line (its fourth shot, on tick 19), then the bomb, thrown once the shared
    // cooldown runs out, flies over it (a dead creature is no target) and bursts 7.9 cells out, beside both gunners.
    const s = createSim(ROOM(['gunner 8.5 6.5 0', 'gunner 9.4 9.5 0']), 1);
    run(s, (GUNNER_HEALTH / RIFLE_DAMAGE - 1) * RIFLE_PERIOD_TICKS + 1, FIRE);
    expect(dead(s)).toEqual([0]);
    const was = { health: s.act.cHealth[0], x: s.act.dX[0], y: s.act.dY[0], drop: s.act.cDrop[0] };
    run(s, RIFLE_PERIOD_TICKS);
    const f = fly(s, THROW);
    expect(f.vz0).toBe(0);
    expect(distances(s, f.at[0], f.at[1]).map((d) => d < BOMB_RADIUS)).toEqual([true, true]);
    expect(dead(s)).toEqual([0, 1]);
    expect({ health: s.act.cHealth[0], x: s.act.dX[0], y: s.act.dY[0], drop: s.act.cDrop[0] }).toEqual(was);
    expect(killCount(s.act)).toBe(2);
  });

  it('spawners are untouched: one within the radius throws on its schedule after the burst, as a twin’s that never threw', () => {
    const lv = ROOM(['spawner 10.5 6.5 180']);
    const a = createSim(lv, 1);
    const b = createSim(lv, 1);
    // Immortal mode in both, so the spawner keeps throwing at the live player.
    stepSim(a, TOGGLE);
    stepSim(b, TOGGLE);
    const f = toss(a);
    run(b, f.tick - b.tick);
    expect(Math.hypot(10.5 - f.at[0], 6.5 - f.at[1])).toBeLessThan(BOMB_RADIUS);
    /** The creature-side projectiles alive after each of n idle ticks. */
    const live = (s: Sim, n: number): number[] =>
      Array.from({ length: n }, () => {
        stepSim(s, IDLE_INTENT);
        return s.act.pAlive.reduce((m, v, k) => m + (v === 1 && s.act.pFromPlayer[k] === 0 ? 1 : 0), 0);
      });
    const got = live(a, 2 * SPAWNER_PERIOD_TICKS);
    expect(got.some((c, t) => c > (got[t - 1] ?? 0)), 'it threw after the burst').toBe(true);
    expect(got).toEqual(live(b, 2 * SPAWNER_PERIOD_TICKS));
  });

  it('a bomb that bursts after the player died still kills: the blast is the player’s, as a shell landing after a death is', () => {
    const s = createSim(ROOM(['gunner 9.4 8.5 0']), 1);
    const f = toss(s, (x) => {
      if (x.tick === 10) x.act.health = 0;
    });
    expect(s.act.health).toBe(0);
    expect(f.at[0]).toBeCloseTo(1.5 + OUT, 9);
    expect(dead(s)).toEqual([0]);
  });

  it(`the boom is a noise at the burst: an unaware creature within NOISE_RANGE (${NOISE_RANGE}) of it, beyond the thrower’s, wakes on the burst’s tick; one beyond it stays unaware; the throw wakes one near the thrower`, () => {
    // A lane 40 cells long; the burst 7.9 cells out at x 9.4. All face away (east), so none sees the player.
    const near = 1.5 + NOISE_RANGE - 1;
    const woken = 9.4 + NOISE_RANGE - 1;
    const far = 9.4 + NOISE_RANGE + 1;
    const s = createSim(lane('0'.repeat(40), undefined, [`gunner ${near} 1.5 0`, `gunner ${woken} 1.5 0`, `gunner ${far} 1.5 0`]), 1);
    expect(woken - 1.5, 'beyond the thrower’s noise').toBeGreaterThan(NOISE_RANGE);
    stepSim(s, BOMB);
    let before: number[] = [];
    const f = fly(s, FIRE, (x) => {
      before = [...x.act.cState];
    });
    expect(f.at[0]).toBeCloseTo(1.5 + OUT, 9);
    expect(before.slice(1)).toEqual([CreatureState.unaware, CreatureState.unaware]);
    expect(before[0]).not.toBe(CreatureState.unaware);
    // Woken, the second sees the player down the lane at once and winds up its attack on that tick.
    expect(s.act.cState[1]).not.toBe(CreatureState.unaware);
    expect(s.act.cState[2]).toBe(CreatureState.unaware);
  });
});

describe('every death through damageCreature: the kill count, the drop, the summary', () => {
  it('the start’s throw on the test level kills the lit room’s pair on the burst’s tick (41): the kill count rises by 2 on that tick, each at 0 health, each drop where its creature fell, untaken', () => {
    const s = createSim(testLevel(3.5, 6.5, 0), 0);
    const counts: number[] = [];
    const f = toss(s, (x) => counts.push(killCount(x.act)));
    expect([f.thrown, f.tick]).toEqual([2, 41]);
    expect(counts.every((c) => c === 0)).toBe(true);
    expect(killCount(s.act)).toBe(2);
    const both = dead(s);
    expect(both).toHaveLength(2);
    for (const i of both) {
      expect(s.act.cHealth[i]).toBe(0);
      expect([s.act.dX[i], s.act.dY[i], s.act.cDrop[i]]).toEqual([s.act.cBody[i]!.x, s.act.cBody[i]!.y, 0]);
      expect(Math.hypot(s.act.cBody[i]!.x - f.at[0], s.act.cBody[i]!.y - f.at[1])).toBeLessThanOrEqual(BOMB_RADIUS);
    }
  });
});
