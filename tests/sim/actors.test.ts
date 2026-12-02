// The stand-in content and AI (sim/actors.ts, task 1.6; origin R24), driven
// through stepSim: two species (the hitscan gunner 'm' and the projectile
// spitter 'p'), unaware until sight or a gunshot within NOISE_RANGE, pathing
// through the shared flow field with separation; the player's two weapons,
// health, armor and ammo; three pickups and three keys; the ActorView filled
// every tick; and the actor bytes in the sim snapshot.
//
// Tests set the player's combat numbers (health, armor, ammo) only before the
// first tick, like placing the player.

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { parseLevel, type Level } from '../../src/core/level/format.ts';
import { AlertState, Species, Tag } from '../../src/core/render/contracts.ts';
import { CREATURE_STATE_AT, CreatureState, liveProjectiles } from '../../src/core/sim/actors.ts';
import { IDLE_INTENT, type TickIntent } from '../../src/core/sim/input.ts';
import { createSim, creatureByteOffset, decodeSimInto, encodeSim, simHash, stepSim, type Sim } from '../../src/core/sim/state.ts';
import { isSolid } from '../../src/core/sim/world.ts';
import {
  AMMO_PICKUP,
  ARMOR_ABSORB_DIVISOR,
  ARMOR_PICKUP,
  CREATURE_HEIGHT,
  CREATURE_RADIUS,
  FLOW_REFRESH_TICKS,
  GUNNER_COOLDOWN_TICKS,
  GUNNER_DAMAGE,
  GUNNER_HEALTH,
  HEALTH_PICKUP,
  KEY_TURN_BAM_PER_TICK,
  LAUNCHER_AMMO,
  LAUNCHER_DAMAGE,
  LAUNCHER_PERIOD_TICKS,
  LAUNCHER_SPEED,
  NOISE_RANGE,
  PLAYER_MAX_HEALTH,
  PLAYER_RADIUS,
  PLAYER_START_AMMO,
  RIFLE_AMMO,
  RIFLE_DAMAGE,
  RIFLE_PERIOD_TICKS,
  SPIT_DAMAGE,
  SPIT_SPEED,
  SPITTER_HEALTH,
  SPITTER_WINDUP_TICKS,
  WARN_TICKS,
} from '../../src/core/tuning.ts';
import { level } from '../render/scene.ts';

const intent = (o: Partial<TickIntent>): TickIntent => ({ ...IDLE_INTENT, ...o });
const FIRE = intent({ fire: 1 });
const run = (s: Sim, n: number, i: TickIntent = IDLE_INTENT): void => {
  for (let t = 0; t < n; t++) stepSim(s, i);
};
const dist = (a: { x: number; y: number }, b: { x: number; y: number }): number => Math.sqrt((a.x - b.x) * (a.x - b.x) + (a.y - b.y) * (a.y - b.y));

/** An open room, 12 by `rows` cells inside. */
const room = (rows: number, things: string[]) => {
  const wall = '#'.repeat(14);
  return level({ plan: [wall, ...Array.from({ length: rows }, () => `#${'.'.repeat(12)}#`), wall], things });
};

const PATH = fileURLToPath(new URL('../../levels/typesetter-test.txt', import.meta.url));
function testLevel(): Level {
  const r = parseLevel(readFileSync(PATH, 'utf8'));
  if (!r.ok) throw new Error(r.reason);
  return r.level;
}

const alertOf = (s: Sim, k: number): number => s.actors.alert[k]!;

describe('spawning and the ActorView', () => {
  it('one creature per gunner and spitter thing: species, ids, bodies, unaware, in the view at tick 0', () => {
    const s = createSim(room(5, ['player 1.5 3.5 0', 'gunner 10.5 3.5 180', 'spitter 10.5 1.5 180']), 1);
    const a = s.act;
    expect(a.n).toBe(2);
    const v = s.actors;
    expect(v.count).toBe(2);
    expect([...v.species.subarray(0, 2)]).toEqual([Species.hitscan, Species.projectile]);
    expect([...v.alert.subarray(0, 2)]).toEqual([AlertState.unaware, AlertState.unaware]);
    const ids = [...v.entity.subarray(0, 2)];
    expect(new Set(ids).size).toBe(2);
    expect(ids.every((id) => id > 0)).toBe(true);
    expect([v.x[0], v.y[0], v.z[0]]).toEqual([10.5, 3.5, 0]);
    expect(v.radius[0]).toBe(CREATURE_RADIUS);
    expect(v.height[0]).toBe(CREATURE_HEIGHT / 16);
    expect(s.bodies).toHaveLength(3); // the player and both creatures: doors and lifts respect them
    expect([a.cHealth[0], a.cHealth[1]]).toEqual([GUNNER_HEALTH, SPITTER_HEALTH]);
    expect(a.health).toBe(PLAYER_MAX_HEALTH);
    expect(a.ammo).toBe(PLAYER_START_AMMO);
    expect(a.weapon).toBe(1);
  });

  it('the test level spawns every gunner and spitter, and the ActorView follows the bodies every tick', () => {
    const lv = testLevel();
    const s = createSim(lv, 42);
    expect(s.act.n).toBe(lv.things.filter((t) => t.kind === 'gunner' || t.kind === 'spitter').length);
    for (let t = 0; t < 240; t++) {
      stepSim(s, intent({ move: t < 120 ? 1 : 0, fire: t % 3 === 0 ? 1 : 0, turnBam: t > 120 ? KEY_TURN_BAM_PER_TICK : 0 }));
      let k = 0;
      for (let i = 0; i < s.act.n; i++) {
        if (s.act.cState[i] === CreatureState.dead) continue;
        const b = s.act.cBody[i]!;
        expect([s.actors.x[k], s.actors.y[k], s.actors.z[k]]).toEqual([b.x, b.y, b.z / 16]);
        expect(s.actors.entity[k]).toBe(s.act.cId[i]);
        const st = s.act.cState[i];
        expect(s.actors.alert[k]).toBe(st === CreatureState.unaware ? AlertState.unaware : st === CreatureState.attacking ? AlertState.attacking : AlertState.alerted);
        k++;
      }
      expect(s.actors.count).toBe(k);
    }
  });
});

describe('awareness', () => {
  it('a creature facing the player in line of sight is alerted on the first tick; one facing away is not', () => {
    const s = createSim(room(5, ['player 1.5 3.5 0', 'gunner 8.5 2.5 180', 'gunner 8.5 4.5 0']), 1);
    stepSim(s, IDLE_INTENT);
    expect(alertOf(s, 0)).not.toBe(AlertState.unaware);
    expect(alertOf(s, 1)).toBe(AlertState.unaware);
    run(s, 10);
    expect(s.act.cState[1]).toBe(CreatureState.unaware);
  });

  it('a wall between keeps a creature facing the player unaware', () => {
    const s = createSim(level({ plan: ['#########', '#...#...#', '#########'], things: ['player 1.5 1.5 0', 'spitter 6.5 1.5 180'] }), 1);
    run(s, 30);
    expect(s.act.cState[0]).toBe(CreatureState.unaware);
  });

  it(`a gunshot alerts unaware creatures within NOISE_RANGE, not beyond`, () => {
    const len = NOISE_RANGE + 6;
    const wall = '#'.repeat(len + 2);
    const near = 2.5 + NOISE_RANGE - 1;
    const far = 2.5 + NOISE_RANGE + 1;
    const lv = level({ plan: [wall, `#${'.'.repeat(len)}#`, wall], things: ['player 2.5 1.5 180', `gunner ${near} 1.5 0`, `gunner ${far} 1.5 0`] });
    const s = createSim(lv, 1);
    run(s, 5);
    expect([s.act.cState[0], s.act.cState[1]]).toEqual([CreatureState.unaware, CreatureState.unaware]);
    stepSim(s, FIRE); // into the west wall
    expect(s.act.cState[0]).not.toBe(CreatureState.unaware);
    expect(s.act.cState[1]).toBe(CreatureState.unaware);
    expect(s.act.cHealth[0]).toBe(GUNNER_HEALTH);
  });
});

describe('pathing and separation', () => {
  it('an alerted creature follows the flow field around a corner to the player', () => {
    // The player's corridor (row 1) and the creature's (row 4) join at x = 6.
    const lv = level({ plan: ['########', '#......#', '######.#', '######.#', '#......#', '########'], things: ['player 1.5 1.5 180', 'spitter 1.5 4.5 180'] });
    const s = createSim(lv, 1);
    s.act.health = 1_000_000;
    stepSim(s, FIRE); // heard
    expect(s.act.cState[0]).not.toBe(CreatureState.unaware);
    const b = s.act.cBody[0]!;
    let maxX = 0;
    let minY = Infinity;
    for (let t = 0; t < 400; t++) {
      stepSim(s, IDLE_INTENT);
      maxX = Math.max(maxX, b.x);
      minY = Math.min(minY, b.y);
    }
    expect(maxX).toBeGreaterThan(6);
    expect(minY).toBeLessThan(2);
  });

  it('the flow field is rebuilt on multiples of FLOW_REFRESH_TICKS only', () => {
    const s = createSim(room(3, ['player 1.5 2.5 0', 'gunner 12.5 2.5 0']), 1);
    const g = s.world.grid;
    const cell = (x: number, y: number): number => Math.floor(y) * g.w + Math.floor(x);
    const f = s.act.flow;
    expect(f.dist[cell(1.5, 2.5)]).toBe(0);
    // Walk east until the player crosses into another cell between refreshes.
    let seenStale = false;
    for (let t = 0; t < 4 * FLOW_REFRESH_TICKS; t++) {
      stepSim(s, intent({ move: 1 }));
      const here = f.dist[cell(s.player.body.x, s.player.body.y)];
      if ((s.tick - 1) % FLOW_REFRESH_TICKS === 0) expect(here).toBe(0);
      else if (here !== 0) seenStale = true;
    }
    expect(seenStale).toBe(true);
  });

  it('a horde chasing the player does not stack: separation keeps creatures apart, and off the player', () => {
    const things = ['player 1.5 3.5 0', ...[1, 2, 3, 4, 5, 6].map((k) => `spitter 11.5 ${k}.5 180`), ...[1, 2, 3, 4, 5, 6].map((k) => `gunner 10.5 ${k}.5 180`)];
    const s = createSim(room(6, things), 1);
    s.act.health = 1_000_000;
    run(s, 600);
    const bs = s.act.cBody;
    let minPair = Infinity;
    for (let i = 0; i < bs.length; i++) for (let j = i + 1; j < bs.length; j++) minPair = Math.min(minPair, dist(bs[i]!, bs[j]!));
    expect(minPair).toBeGreaterThanOrEqual(CREATURE_RADIUS);
    for (const b of bs) expect(dist(b, s.player.body)).toBeGreaterThanOrEqual(PLAYER_RADIUS + CREATURE_RADIUS / 2);
    // And they did close in.
    const mean = bs.reduce((m, b) => m + dist(b, s.player.body), 0) / bs.length;
    expect(mean).toBeLessThan(4);
  });
});

describe('creature attacks', () => {
  it('the gunner winds up for exactly WARN_TICKS, attacking, then the hitscan shot lands; then it cools down', () => {
    const s = createSim(room(5, ['player 1.5 3.5 0', 'gunner 8.5 3.5 180']), 1);
    const health: number[] = [];
    const alert: number[] = [];
    for (let t = 0; t < WARN_TICKS + GUNNER_COOLDOWN_TICKS + 40; t++) {
      stepSim(s, IDLE_INTENT);
      health[s.tick] = s.act.health;
      alert[s.tick] = alertOf(s, 0);
    }
    const t0 = alert.indexOf(AlertState.attacking);
    expect(t0).toBe(1);
    for (let t = t0; t < t0 + WARN_TICKS; t++) {
      expect(alert[t], `tick ${t}`).toBe(AlertState.attacking);
      expect(health[t], `tick ${t}`).toBe(PLAYER_MAX_HEALTH);
    }
    expect(health[t0 + WARN_TICKS]).toBe(PLAYER_MAX_HEALTH - GUNNER_DAMAGE);
    expect(alert[t0 + WARN_TICKS]).toBe(AlertState.alerted);
    const t1 = alert.indexOf(AlertState.attacking, t0 + WARN_TICKS);
    expect(t1).toBe(t0 + WARN_TICKS + GUNNER_COOLDOWN_TICKS);
  });

  it('breaking line of sight during the wind-up cancels the shot', () => {
    // A doorway at x = 1: the player steps south out of the gunner's row.
    const lv = level({ plan: ['#########', '#.......#', '#.#######', '#.......#', '#########'], things: ['player 1.5 1.5 90', 'gunner 7.5 1.5 180'] });
    const s = createSim(lv, 1);
    const seen: number[] = [];
    for (let t = 0; t < WARN_TICKS + 10; t++) {
      stepSim(s, intent({ move: t < 20 ? 1 : 0 }));
      seen.push(alertOf(s, 0));
    }
    expect(seen[0]).toBe(AlertState.attacking);
    expect(seen.slice(0, WARN_TICKS)).toContain(AlertState.alerted); // cancelled before it fired
    expect(s.act.health).toBe(PLAYER_MAX_HEALTH);
  });

  it('the spitter throws a projectile that flies at SPIT_SPEED and hits a player who stands still', () => {
    const s = createSim(room(7, ['player 1.5 1.5 0', 'spitter 9.5 1.5 180']), 1);
    run(s, SPITTER_WINDUP_TICKS);
    expect(liveProjectiles(s.act)).toBe(0);
    stepSim(s, IDLE_INTENT);
    expect(liveProjectiles(s.act)).toBe(1);
    const a = s.act;
    const k = a.pAlive.indexOf(1);
    const x0 = a.pX[k]!;
    stepSim(s, IDLE_INTENT);
    expect(x0 - a.pX[k]!).toBeCloseTo(SPIT_SPEED, 6);
    run(s, Math.ceil(8 / SPIT_SPEED));
    expect(s.act.health).toBe(PLAYER_MAX_HEALTH - SPIT_DAMAGE);
    expect(a.pAlive[k]).toBe(0);
  });

  it('a strafing player dodges the projectile; it dies on the far wall', () => {
    const s = createSim(room(7, ['player 1.5 1.5 0', 'spitter 9.5 1.5 180']), 1);
    run(s, SPITTER_WINDUP_TICKS + 1);
    expect(liveProjectiles(s.act)).toBe(1);
    const k = s.act.pAlive.indexOf(1);
    run(s, Math.ceil(10 / SPIT_SPEED), intent({ strafe: 1 })); // facing east, screen-right is south
    expect(s.act.pAlive[k]).toBe(0);
    expect(s.act.health).toBe(PLAYER_MAX_HEALTH);
  });
});

describe('the player weapons', () => {
  it('weapon 1 (rapid-fire hitscan) shoots every RIFLE_PERIOD_TICKS while held, costs ammo and kills the nearest creature on the line', () => {
    const s = createSim(room(3, ['player 1.5 2.5 0', 'gunner 6.5 2.5 0', 'gunner 9.5 2.5 0']), 1);
    const shots = Math.ceil(GUNNER_HEALTH / RIFLE_DAMAGE);
    const hp: number[] = [];
    for (let t = 0; t < (shots - 1) * RIFLE_PERIOD_TICKS + 1; t++) {
      stepSim(s, FIRE);
      hp.push(s.act.cHealth[0]!);
    }
    // A hit on the first tick, then one every RIFLE_PERIOD_TICKS.
    expect(hp[0]).toBe(GUNNER_HEALTH - RIFLE_DAMAGE);
    expect(hp[RIFLE_PERIOD_TICKS - 1]).toBe(GUNNER_HEALTH - RIFLE_DAMAGE);
    expect(hp[RIFLE_PERIOD_TICKS]).toBe(GUNNER_HEALTH - 2 * RIFLE_DAMAGE);
    expect(s.act.ammo).toBe(PLAYER_START_AMMO - shots * RIFLE_AMMO);
    expect(s.act.cState[0]).toBe(CreatureState.dead);
    expect(s.act.cHealth[1]).toBe(GUNNER_HEALTH); // the far one is behind it
    expect(s.actors.count).toBe(1);
    expect(s.bodies).toHaveLength(2);
    expect(s.bodies).not.toContain(s.act.cBody[0]);
  });

  it('a wall stops the hitscan shot (the creature only hears it)', () => {
    const s = createSim(level({ plan: ['########', '#..#...#', '########'], things: ['player 1.5 1.5 0', 'gunner 5.5 1.5 0'] }), 1);
    run(s, 5 * RIFLE_PERIOD_TICKS, FIRE);
    expect(s.act.cHealth[0]).toBe(GUNNER_HEALTH);
    expect(s.act.cState[0]).not.toBe(CreatureState.unaware);
  });

  it('weapon 2 launches a projectile at LAUNCHER_SPEED that hits for LAUNCHER_DAMAGE; one shot per LAUNCHER_PERIOD_TICKS', () => {
    const s = createSim(room(3, ['player 1.5 2.5 0', 'spitter 10.5 2.5 0']), 1);
    stepSim(s, intent({ weapon: 2 }));
    expect(s.act.weapon).toBe(2);
    stepSim(s, FIRE);
    expect(s.act.ammo).toBe(PLAYER_START_AMMO - LAUNCHER_AMMO);
    expect(liveProjectiles(s.act)).toBe(1);
    const k = s.act.pAlive.indexOf(1);
    const x0 = s.act.pX[k]!;
    stepSim(s, FIRE);
    expect(s.act.pX[k]! - x0).toBeCloseTo(LAUNCHER_SPEED, 6);
    run(s, LAUNCHER_PERIOD_TICKS - 2, FIRE);
    expect(s.act.ammo).toBe(PLAYER_START_AMMO - LAUNCHER_AMMO); // not yet
    expect(LAUNCHER_DAMAGE).toBeGreaterThanOrEqual(SPITTER_HEALTH);
    expect(s.act.cState[0]).toBe(CreatureState.dead); // 9 cells at LAUNCHER_SPEED: hit within the period
    expect(s.act.pAlive[k]).toBe(0);
    stepSim(s, FIRE);
    expect(s.act.ammo).toBe(PLAYER_START_AMMO - 2 * LAUNCHER_AMMO);
  });

  it('the ProjectileView marks the player’s shells fromPlayer, row for row with their entities, and a restore re-derives it', () => {
    // The spitter throws at the player on tick SPITTER_WINDUP_TICKS + 1; the player's launcher shell, fired the tick
    // before, flies north, clear of it.
    const s = createSim(room(7, ['player 1.5 6.5 270', 'spitter 9.5 6.5 180']), 1);
    run(s, SPITTER_WINDUP_TICKS - 1, intent({ weapon: 2 }));
    stepSim(s, intent({ weapon: 2, fire: 1 }));
    run(s, 2);
    const v = s.projectiles;
    expect(v.count).toBe(2);
    const rows = Array.from({ length: v.count }, (_, k) => [v.entity[k], v.fromPlayer[k]]);
    const bySlot = [...s.act.pAlive].flatMap((alive, slot) => (alive === 1 ? [[1 + s.act.n + slot, s.act.pFromPlayer[slot]]] : []));
    expect(rows).toEqual(bySlot);
    expect(rows.map(([, p]) => p).sort()).toEqual([0, 1]);
    const t = createSim(room(7, ['player 1.5 6.5 270', 'spitter 9.5 6.5 180']), 1);
    expect(decodeSimInto(t, encodeSim(s))).toEqual({ ok: true });
    expect([...t.projectiles.fromPlayer.subarray(0, t.projectiles.count)]).toEqual([...v.fromPlayer.subarray(0, v.count)]);
    expect(v.fromPlayer).toHaveLength(v.capacity);
  });

  it('with no ammo, fire does nothing: no shot, no muzzle light, no damage', () => {
    const s = createSim(room(3, ['player 1.5 2.5 0', 'gunner 6.5 2.5 0']), 1);
    s.act.ammo = 0;
    run(s, 3 * RIFLE_PERIOD_TICKS, FIRE);
    expect(s.act.cHealth[0]).toBe(GUNNER_HEALTH);
    expect(s.lights.muzzle).toBe(0);
    expect(s.act.ammo).toBe(0);
  });

  it('a dead player stops moving and shooting', () => {
    const s = createSim(room(3, ['player 1.5 2.5 0', 'gunner 8.5 2.5 180']), 1);
    s.act.health = 1;
    run(s, WARN_TICKS + 1);
    expect(s.act.health).toBeLessThanOrEqual(0);
    const { x, y } = s.player.body;
    const ammo = s.act.ammo;
    run(s, 20, intent({ move: 1, fire: 1 }));
    expect([s.player.body.x, s.player.body.y, s.act.ammo]).toEqual([x, y, ammo]);
  });
});

describe('pickups and keys', () => {
  it('armor absorbs 1/ARMOR_ABSORB_DIVISOR of a hit', () => {
    const s = createSim(room(3, ['player 1.5 2.5 0', 'armor 1.5 2.5', 'gunner 8.5 2.5 180']), 1);
    stepSim(s, IDLE_INTENT);
    expect(s.act.armor).toBe(ARMOR_PICKUP);
    run(s, WARN_TICKS);
    const absorbed = Math.floor(GUNNER_DAMAGE / ARMOR_ABSORB_DIVISOR);
    expect(s.act.armor).toBe(ARMOR_PICKUP - absorbed);
    expect(s.act.health).toBe(PLAYER_MAX_HEALTH - GUNNER_DAMAGE + absorbed);
  });

  it('health is left on the floor at full health and taken when hurt; ammo is taken up to its cap', () => {
    const s = createSim(room(3, ['player 1.5 2.5 0', 'health 2.5 2.5', 'ammo 3.5 2.5']), 1);
    run(s, 25, intent({ move: 1 }));
    expect(s.act.kTaken[0]).toBe(0);
    expect(s.act.kTaken[1]).toBe(1);
    expect(s.act.ammo).toBe(PLAYER_START_AMMO + AMMO_PICKUP);
    const t = createSim(room(3, ['player 1.5 2.5 0', 'health 2.5 2.5']), 1);
    t.act.health = PLAYER_MAX_HEALTH - 1;
    run(t, 25, intent({ move: 1 }));
    expect(t.act.kTaken[0]).toBe(1);
    expect(t.act.health).toBe(Math.min(PLAYER_MAX_HEALTH, PLAYER_MAX_HEALTH - 1 + HEALTH_PICKUP));
  });

  it('a key opens its key door, and the use that opens it takes the key; without it the door stays locked', () => {
    const spec = (things: string[]) => level({ plan: ['########', '#......#', '########'], tags: ['........', '....!...', '........'], things });
    const doorCell = 8 + 4;
    for (const withKey of [false, true]) {
      const s = createSim(spec(['player 1.5 1.5 0', ...(withKey ? ['key1 2.5 1.5'] : [])]), 1);
      run(s, 30, intent({ move: 1 }));
      expect(s.keys & Tag.key1).toBe(withKey ? Tag.key1 : 0);
      stepSim(s, intent({ use: 1 }));
      expect(s.keys, `withKey ${withKey}: no key held after the use`).toBe(0);
      run(s, 20);
      expect(isSolid(s.world.grid, doorCell), `withKey ${withKey}`).toBe(!withKey);
    }
  });

  it('all three keys are taken by walking over them', () => {
    const s = createSim(room(3, ['player 1.5 2.5 0', 'key1 2.5 2.5', 'key2 3.5 2.5', 'key3 4.5 2.5']), 1);
    run(s, 50, intent({ move: 1 }));
    expect(s.keys).toBe(Tag.key1 | Tag.key2 | Tag.key3);
  });

  // A key of a kind already held stays on the floor until the held one is used, as health stays at full health
  // (origin R24, at the user's request: the use that opens a locked door takes its key, so a second key of the kind
  // waits for a door of its own instead of being lost). Immortal mode takes keys as normal mode does.
  it.each([
    ['normal mode', false],
    ['immortal mode', true],
  ] as const)('%s: a key walked over while one of its kind is held stays on the floor, and is taken once the held one is used', (_, immortal) => {
    // A corridor east to a `!` door at (8, 1), key 1 at (2.5, 1.5) and a second key 1 at (5.5, 1.5) on the way.
    const s = createSim(level({ plan: ['##########', '#........#', '##########'], tags: ['..........', '........!.', '..........'], things: ['player 1.5 1.5 0', 'key1 2.5 1.5', 'key1 5.5 1.5'] }), 1);
    const doorCell = 10 + 8;
    if (immortal) stepSim(s, intent({ toggleImmortal: 1 }));
    expect(s.act.immortal).toBe(immortal ? 1 : 0);
    run(s, 90, intent({ move: 1 }));
    expect(s.player.body.x, "at the door's face").toBeCloseTo(8 - PLAYER_RADIUS, 2);
    expect([s.keys, s.act.kTaken[0], s.act.kTaken[1]], 'the first taken, the second left on the floor').toEqual([Tag.key1, 1, 0]);
    stepSim(s, intent({ use: 1 }));
    expect([s.keys, s.act.kTaken[1]], 'the use takes key 1; the second still on the floor').toEqual([0, 0]);
    run(s, 50, intent({ move: -1 }));
    expect(s.player.body.x, 'walked back past the second').toBeLessThan(5);
    expect([s.keys, s.act.kTaken[1]], 'the second taken').toEqual([Tag.key1, 1]);
    expect(isSolid(s.world.grid, doorCell)).toBe(false);
    expect(s.act.immortal).toBe(immortal ? 1 : 0);
  });
});

describe('snapshot bytes', () => {
  const script = (t: number): TickIntent => intent({ move: t % 90 < 60 ? 1 : 0, turnBam: t % 120 < 30 ? KEY_TURN_BAM_PER_TICK : 0, fire: t % 4 === 0 ? 1 : 0, weapon: t === 100 ? 2 : t === 160 ? 1 : 0 });

  it('a mid-fight snapshot round-trips: creatures, projectiles, pickups, the flow field and the combat state', () => {
    const lv = testLevel();
    const a = createSim(lv, 42);
    for (let t = 0; t < 211; t++) stepSim(a, script(t));
    expect(a.act.cState.some((st) => st !== CreatureState.unaware)).toBe(true);
    const bytes = encodeSim(a);
    const b = createSim(lv, 42);
    expect(decodeSimInto(b, bytes)).toEqual({ ok: true });
    expect(encodeSim(b)).toEqual(bytes);
    expect(b.actors.count).toBe(a.actors.count);
    expect(b.bodies.length).toBe(a.bodies.length);
    for (let t = 211; t < 450; t++) {
      stepSim(a, script(t));
      stepSim(b, script(t));
      expect(simHash(b)).toBe(simHash(a));
    }
  });

  it('decode rejects a bad creature state and leaves the sim untouched', () => {
    const lv = testLevel();
    const a = createSim(lv, 42);
    run(a, 10);
    const bytes = encodeSim(a);
    const bad = bytes.slice();
    bad[creatureByteOffset(a, 0) + CREATURE_STATE_AT] = 0xee;
    const b = createSim(lv, 42);
    const h = simHash(b);
    expect(decodeSimInto(b, bad)).toMatchObject({ ok: false });
    expect(simHash(b)).toBe(h);
  });
});
