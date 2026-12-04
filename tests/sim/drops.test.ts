// Kills drop ammo where the creature fell (sim/actors.ts; origin R24, at the
// user's request: killed creatures drop some ammo). Every death leaves one
// drop of AMMO_DROP rounds at the dead creature's point, whatever killed it:
// the rifle, a shell, a shell landing after the player died. The drop is the
// dead creature's own slot: it lies at dX, dY (the body's x and y at death;
// derived, never encoded: damageCreature writes them, and decodeActors from
// the decoded bodies, 0 for a live creature) while cState is dead and cDrop 0.
//
// takePickups takes it as it takes an ammo pickup, after the level pickups
// and in creature order, so at the cap the earlier one is taken: within
// PLAYER_RADIUS + PICKUP_RADIUS of the live player, in 2D (on a lift too);
// skipped at AMMO_MAX, so it stays on the floor; below it, clamped to
// AMMO_MAX; then cDrop is 1. It can be taken from the kill's own tick (step
// 9, after a kill in step 3 or 5), and it never expires. A drop in a shut
// door's cell waits for the door, and the take radius reaches a point just
// inside one. Only a restored state can hold one there: a door, once opened,
// stays open, and a drop lies where its creature fell, in an open cell.
// state().pickups lists the drops not yet taken, after the level pickups, so
// agents can find ammo.
//
// Some cases place a creature or the player by hand, and set a creature's
// health, the player's health or ammo, to script a kill or a take at a chosen
// point and moment.

import { describe, expect, it } from 'vitest';
import { createSession } from '../../src/core/dev-formats.ts';
import { parseLevel, type Level } from '../../src/core/level/format.ts';
import { expandReplay } from '../../src/core/replay/format.ts';
import { CreatureState } from '../../src/core/sim/actors.ts';
import { IDLE_INTENT, type TickIntent } from '../../src/core/sim/input.ts';
import { createSim, decodeSimInto, encodeSim, simHash, stepSim, type Sim } from '../../src/core/sim/state.ts';
import { isSolid, MoverPhase, useCell } from '../../src/core/sim/world.ts';
import {
  AMMO_DROP,
  AMMO_MAX,
  AMMO_PICKUP,
  GUNNER_HEALTH,
  LAUNCHER_AMMO,
  MAX_PROJECTILES,
  PICKUP_RADIUS,
  PLAYER_RADIUS,
  PLAYER_START_AMMO,
  RIFLE_AMMO,
  RIFLE_DAMAGE,
  RIFLE_PERIOD_TICKS,
  STEP_HEIGHT,
  WARN_TICKS,
} from '../../src/core/tuning.ts';
import { level as levelText, replay, REPLAY_NAMES, REPLAY_TIMEOUT_MS } from '../determinism/shared.ts';

const intent = (o: Partial<TickIntent>): TickIntent => ({ ...IDLE_INTENT, ...o });
const FIRE = intent({ fire: 1 });
const WALK = intent({ move: 1 });
const BACK = intent({ move: -1 });
const run = (s: Sim, n: number, i: TickIntent = IDLE_INTENT): void => {
  for (let t = 0; t < n; t++) stepSim(s, i);
};
const TAKE = PLAYER_RADIUS + PICKUP_RADIUS;

/** Level text: the plan's '#' cells solid, the rest ceiling digit 8 and floor 0 unless `floor` is given, with `tags` when given. */
function text(plan: readonly string[], things: readonly string[], tags?: readonly string[], floor?: readonly string[]): string {
  const fill = (d: string): string[] => plan.map((row) => [...row].map((c) => (c === '#' ? '0' : d)).join(''));
  return ['#level format=v1 id=t', '[plan]', ...plan, '[floor]', ...(floor ?? fill('0')), '[ceil]', ...fill('8'), ...(tags === undefined ? [] : ['[tags]', ...tags]), '[things]', ...things, ''].join('\n');
}
function parse(t: string): Level {
  const r = parseLevel(t);
  if (!r.ok) throw new Error(`${r.line}:${r.col}: ${r.reason}`);
  return r.level;
}
/** A room 12 by `rows` cells inside (x 1-12). */
const roomText = (rows: number, things: readonly string[]): string =>
  text(['#'.repeat(14), ...Array.from({ length: rows }, () => `#${'.'.repeat(12)}#`), '#'.repeat(14)], things);
const room = (rows: number, things: readonly string[]): Level => parse(roomText(rows, things));

/** The creatures whose drop is on the floor: dead, and not taken. */
function drops(s: Sim): number[] {
  const out: number[] = [];
  for (let i = 0; i < s.act.n; i++) if (s.act.cState[i] === CreatureState.dead && s.act.cDrop[i] === 0) out.push(i);
  return out;
}
const dropAt = (s: Sim, i: number): [number, number] => [s.act.dX[i]!, s.act.dY[i]!];
const bodyAt = (s: Sim, i: number): [number, number] => [s.act.cBody[i]!.x, s.act.cBody[i]!.y];
const distTo = (s: Sim, [x, y]: readonly [number, number]): number => Math.hypot(x - s.player.body.x, y - s.player.body.y);

/** The rifle room: the player at the west end facing east, one gunner on its aim line; the rifle kills it. */
const RIFLE_KILL_TICKS = (Math.ceil(GUNNER_HEALTH / RIFLE_DAMAGE) - 1) * RIFLE_PERIOD_TICKS + 1;
function killed(): { s: Sim; at: [number, number] } {
  const s = createSim(room(3, ['player 1.5 2.5 0', 'gunner 6.5 2.5 0']), 1);
  run(s, RIFLE_KILL_TICKS, FIRE);
  if (s.act.cState[0] !== CreatureState.dead) throw new Error('the gunner should be dead');
  return { s, at: bodyAt(s, 0) };
}

/** Walks the player with `i` until a drop it is over is taken, or `max` ticks; returns the ticks walked. */
function walkUntilTaken(s: Sim, i: number, max = 200, step: TickIntent = WALK): number {
  for (let t = 1; t <= max; t++) {
    stepSim(s, step);
    if (s.act.cDrop[i] === 1) return t;
  }
  return -1;
}

describe('every death leaves one drop where the creature fell, whatever killed it', () => {
  it('the rifle: the drop is at the body’s point on the kill tick, and stays there', () => {
    const s = createSim(room(3, ['player 1.5 2.5 0', 'gunner 6.5 2.5 0']), 1);
    run(s, RIFLE_KILL_TICKS - 1, FIRE);
    expect(drops(s)).toEqual([]);
    stepSim(s, FIRE);
    expect(s.act.cState[0]).toBe(CreatureState.dead);
    const at = bodyAt(s, 0);
    expect(drops(s)).toEqual([0]);
    expect(dropAt(s, 0)).toEqual(at);
    run(s, 300);
    expect(drops(s)).toEqual([0]);
    expect(dropAt(s, 0)).toEqual(at);
  });

  it('a shell: the launcher’s kill leaves its drop at the body', () => {
    const s = createSim(room(3, ['player 1.5 2.5 0', 'spitter 10.5 2.5 0']), 1);
    stepSim(s, intent({ weapon: 2 }));
    let t = 0;
    while (s.act.cState[0] !== CreatureState.dead && t++ < 60) stepSim(s, intent({ weapon: 2, fire: t === 1 ? 1 : 0 }));
    expect(s.act.cState[0]).toBe(CreatureState.dead);
    expect(s.act.ammo).toBe(PLAYER_START_AMMO - LAUNCHER_AMMO);
    expect(drops(s)).toEqual([0]);
    expect(dropAt(s, 0)).toEqual(bodyAt(s, 0));
  });

  it('a shell that lands after the player died: the player’s own shot, so its kill drops too', () => {
    // The gunner warns from tick 1 and its shot lands on tick 1 + WARN_TICKS, the player's death tick at 1 health;
    // the player fires a shell on that tick, before the creatures act (tests/sim/shot-report.test.ts).
    const s = createSim(room(5, ['player 1.5 3.5 0', 'gunner 8.5 3.5 180']), 1);
    s.act.health = 1;
    run(s, WARN_TICKS, intent({ weapon: 2 }));
    stepSim(s, intent({ weapon: 2, fire: 1 }));
    expect(s.act.health).toBeLessThanOrEqual(0);
    expect(s.act.cState[0]).not.toBe(CreatureState.dead);
    let t = 0;
    while (s.act.cState[0] !== CreatureState.dead && t++ < 100) stepSim(s, IDLE_INTENT);
    expect(s.act.cState[0]).toBe(CreatureState.dead);
    expect(drops(s)).toEqual([0]);
    expect(dropAt(s, 0)).toEqual(bodyAt(s, 0));
  });
});

describe('the take', () => {
  it('walking over a drop gives AMMO_DROP rounds and marks it taken, on the first tick within the take radius; once', () => {
    const { s, at } = killed();
    const ammo = s.act.ammo;
    let before = distTo(s, at);
    for (let t = 0; t < 200 && s.act.cDrop[0] === 0; t++) {
      before = distTo(s, at);
      stepSim(s, WALK);
    }
    expect(s.act.cDrop[0]).toBe(1);
    expect(before).toBeGreaterThanOrEqual(TAKE);
    expect(distTo(s, at)).toBeLessThan(TAKE);
    expect(s.act.ammo).toBe(ammo + AMMO_DROP);
    expect(drops(s)).toEqual([]);
    run(s, 30, BACK);
    run(s, 30, WALK);
    expect(s.act.ammo).toBe(ammo + AMMO_DROP);
  });

  it('the take radius is PLAYER_RADIUS + PICKUP_RADIUS, bounded from both sides: put 0.01 beyond it, an idle tick takes nothing; put 0.01 within it, an idle tick takes the drop', () => {
    for (const [gap, taken] of [
      [TAKE + 0.01, false],
      [TAKE - 0.01, true],
    ] as const) {
      const { s, at } = killed();
      // Put by hand on the drop's row, west of it: an idle tick moves nobody (the room's one creature is dead).
      s.player.body.x = at[0] - gap;
      s.player.body.y = at[1];
      const ammo = s.act.ammo;
      stepSim(s, IDLE_INTENT);
      expect(distTo(s, at), `${gap} off: the player where it was put`).toBeCloseTo(gap, 12);
      expect([s.act.ammo, s.act.cDrop[0]], `${gap} off the drop`).toEqual(taken ? [ammo + AMMO_DROP, 1] : [ammo, 0]);
    }
  });

  it(`at AMMO_MAX the drop stays on the floor; at AMMO_MAX - 1 it is taken, up to AMMO_MAX`, () => {
    const { s, at } = killed();
    s.act.ammo = AMMO_MAX;
    for (let t = 0; t < 200 && distTo(s, at) >= TAKE / 2; t++) stepSim(s, WALK);
    expect(distTo(s, at)).toBeLessThan(TAKE / 2);
    run(s, 20);
    expect([s.act.ammo, s.act.cDrop[0]]).toEqual([AMMO_MAX, 0]);
    expect(drops(s)).toEqual([0]);
    // One rifle round spent while standing on it: the take that tick tops the ammo up to AMMO_MAX, the rest lost.
    stepSim(s, FIRE);
    expect(RIFLE_AMMO).toBe(1);
    expect([s.act.ammo, s.act.cDrop[0]]).toEqual([AMMO_MAX, 1]);
    expect(drops(s)).toEqual([]);
  });

  it('two kills at one spot leave two drops, both taken on one tick', () => {
    const s = createSim(room(3, ['player 1.5 2.5 0', 'gunner 6.5 2.5 0', 'gunner 10.5 2.5 0']), 1);
    run(s, RIFLE_KILL_TICKS, FIRE);
    expect(s.act.cState[0]).toBe(CreatureState.dead);
    const at = bodyAt(s, 0);
    // The second gunner stands where the first fell, at 1 health, on the tick the rifle is ready again: its shot
    // (step 3) kills it there, before any creature moves (step 7).
    run(s, RIFLE_PERIOD_TICKS - 1);
    const b = s.act.cBody[1]!;
    b.x = at[0];
    b.y = at[1];
    s.act.cHealth[1] = 1;
    stepSim(s, FIRE);
    expect(s.act.cState[1]).toBe(CreatureState.dead);
    expect(dropAt(s, 1)).toEqual(at);
    expect(drops(s)).toEqual([0, 1]);
    const ammo = s.act.ammo;
    const t = walkUntilTaken(s, 0);
    expect(t).toBeGreaterThan(0);
    expect([s.act.cDrop[0], s.act.cDrop[1]]).toEqual([1, 1]);
    expect(s.act.ammo).toBe(ammo + 2 * AMMO_DROP);
  });

  /** Puts gunner i at (x, y) at 1 health on the tick the rifle is ready, and shoots it there. */
  function shootAt(s: Sim, i: number, x: number, y: number): void {
    while (s.act.fireCooldown > 1) stepSim(s, IDLE_INTENT);
    const b = s.act.cBody[i]!;
    b.x = x;
    b.y = y;
    s.act.cHealth[i] = 1;
    stepSim(s, FIRE);
    if (s.act.cState[i] !== CreatureState.dead) throw new Error(`gunner ${i} should be dead`);
  }

  it('the level pickups first, then the drops in creature order: at the cap the earlier is taken and the later stays', () => {
    // A level ammo pickup with a drop on it, AMMO_PICKUP - 5 rounds short of AMMO_MAX: the pickup fills the ammo.
    const s = createSim(room(3, ['player 1.5 2.5 0', 'ammo 5.5 2.5', 'gunner 8.5 2.5 0']), 1);
    shootAt(s, 0, 5.5, 2.5);
    s.act.ammo = AMMO_MAX - AMMO_PICKUP + 5;
    for (let t = 0; t < 200 && s.act.kTaken[0] === 0; t++) stepSim(s, WALK);
    expect([s.act.ammo, s.act.kTaken[0], s.act.cDrop[0]]).toEqual([AMMO_MAX, 1, 0]);
    expect(drops(s)).toEqual([0]);
    // Two drops at one spot, 5 rounds short: the first creature's fills the ammo, and the second's stays.
    const t = createSim(room(3, ['player 1.5 2.5 0', 'gunner 8.5 2.5 0', 'gunner 10.5 2.5 0']), 1);
    shootAt(t, 0, 5.5, 2.5);
    shootAt(t, 1, 5.5, 2.5);
    t.act.ammo = AMMO_MAX - 5;
    expect(walkUntilTaken(t, 0)).toBeGreaterThan(0);
    expect([t.act.ammo, t.act.cDrop[0], t.act.cDrop[1]]).toEqual([AMMO_MAX, 1, 0]);
    expect(drops(t)).toEqual([1]);
  });

  it.each([
    ['the rifle', 1, RIFLE_AMMO],
    ['a shell', 2, LAUNCHER_AMMO],
  ] as const)('%s kills a creature within the take radius and the player takes its drop on the kill’s own tick', (_, weapon, cost) => {
    const s = createSim(room(3, ['player 1.5 2.5 0', 'gunner 6.5 2.5 0']), 1);
    stepSim(s, intent({ weapon }));
    const b = s.act.cBody[0]!;
    b.x = 1.5 + 0.45;
    b.y = 2.5;
    s.act.cHealth[0] = 1;
    const ammo = s.act.ammo;
    stepSim(s, intent({ weapon, fire: 1 }));
    expect(s.act.cState[0]).toBe(CreatureState.dead);
    expect(distTo(s, dropAt(s, 0))).toBeLessThan(TAKE);
    expect([s.act.ammo, s.act.cDrop[0]]).toEqual([ammo - cost + AMMO_DROP, 1]);
  });

  it('a drop never expires: 3,000 ticks after the kill it is still there, and taken', () => {
    const { s, at } = killed();
    run(s, 3000);
    expect(drops(s)).toEqual([0]);
    expect(dropAt(s, 0)).toEqual(at);
    const ammo = s.act.ammo;
    expect(walkUntilTaken(s, 0)).toBeGreaterThan(0);
    expect(s.act.ammo).toBe(ammo + AMMO_DROP);
  });

  it('a dead player takes nothing, even standing on a drop (control: alive, the same tick takes it)', () => {
    for (const alive of [false, true]) {
      const { s, at } = killed();
      // Put on it by hand: a dead player cannot walk there.
      s.player.body.x = at[0];
      s.player.body.y = at[1];
      s.act.health = alive ? 1 : 0;
      const ammo = s.act.ammo;
      stepSim(s, IDLE_INTENT);
      expect([s.act.ammo, s.act.cDrop[0]], `alive ${alive}`).toEqual(alive ? [ammo + AMMO_DROP, 1] : [ammo, 0]);
    }
  });
});

describe('a shut door holds a drop in its cell (a state only a restore can hold: a door, once opened, stays open)', () => {
  /** A corridor 13 cells long (x 1-13 on y = 1), its cell x = 7 a door; the player at x 2.5 facing east, an unaware gunner beyond the door. */
  const corridor = (): Level =>
    parse(text(['#'.repeat(15), `#${'.'.repeat(13)}#`, '#'.repeat(15)], ['player 2.5 1.5 0', 'gunner 11.5 1.5 0'], ['.'.repeat(15), `${'.'.repeat(7)}=${'.'.repeat(7)}`, '.'.repeat(15)]));

  it('a gunner killed just inside an open door, the door then set back to rest by hand, as a restored state can hold it: shut, the door keeps its drop from the player pressed against it; opened, the player takes it', () => {
    const s = createSim(corridor(), 1);
    const g = s.world.grid;
    const door = g.w + 7;
    useCell(s.world, door, 0);
    run(s, 20);
    expect(isSolid(g, door)).toBe(false);
    // The gunner stands 0.1 inside the open door, its circle over the door's cell and the one before it: one shot kills it.
    const b = s.act.cBody[0]!;
    b.x = 7.1;
    b.y = 1.5;
    s.act.cHealth[0] = 1;
    stepSim(s, FIRE);
    expect(s.act.cState[0]).toBe(CreatureState.dead);
    expect(dropAt(s, 0)).toEqual([7.1, 1.5]);
    // Shut over the drop by hand, through a restore: the door's record at rest (travel 0, timer 0) and its cell's
    // ceiling at its floor, as sim/world.ts applyMover leaves a door at travel 0 (encodeSim's layout: a 60-byte header,
    // 24 bytes a mover, then the grid's floorH and ceilH, an int16 a cell). The restore check takes it.
    const bytes = encodeSim(s);
    const v = new DataView(bytes.buffer);
    v.setFloat64(60, 0, true);
    v.setFloat64(60 + 8, 0, true);
    v.setUint8(60 + 16, MoverPhase.rest);
    v.setInt16(60 + 24 + 2 * g.w * g.h + 2 * door, g.floorH[door]!, true);
    expect(decodeSimInto(s, bytes)).toEqual({ ok: true });
    expect([s.world.movers[0]!.phase, isSolid(g, door), drops(s)]).toEqual([MoverPhase.rest, true, [0]]);
    // Pressed against the shut door, the player is within the take radius of the drop, and does not take it.
    const ammo = s.act.ammo;
    run(s, 80, WALK);
    expect(s.player.body.x).toBeCloseTo(7 - PLAYER_RADIUS, 3);
    expect(distTo(s, [7.1, 1.5])).toBeLessThan(TAKE);
    expect([s.act.ammo, s.act.cDrop[0]]).toEqual([ammo, 0]);
    expect(drops(s)).toEqual([0]);
    // The player opens the door: on that tick its ceiling leaves the floor, and the drop is taken.
    stepSim(s, intent({ use: 1 }));
    expect(isSolid(g, door)).toBe(false);
    expect([s.act.ammo, s.act.cDrop[0]]).toEqual([ammo + AMMO_DROP, 1]);
  });
});

describe('a drop on a lift', () => {
  /** The corridor with a lift at x = 7 instead of a door: its floor digit 2 at rest, too high to climb, lowered to 0. */
  const lifted = (): Level =>
    parse(
      text(
        ['#'.repeat(15), `#${'.'.repeat(13)}#`, '#'.repeat(15)],
        ['player 2.5 1.5 0', 'gunner 11.5 1.5 0'],
        ['.'.repeat(15), `${'.'.repeat(7)}~${'.'.repeat(7)}`, '.'.repeat(15)],
        ['0'.repeat(15), `0${'0'.repeat(6)}2${'0'.repeat(6)}0`, '0'.repeat(15)],
      ),
    );

  it('a gunner killed on the lowered lift: the lift rises back without it, and the drop is taken in 2D from the floor beside it', () => {
    const s = createSim(lifted(), 1);
    const g = s.world.grid;
    const lift = g.w + 7;
    const top = g.floorH[lift]!;
    expect(top).toBeGreaterThan(STEP_HEIGHT);
    useCell(s.world, lift, 0);
    for (let t = 0; t < 40 && g.floorH[lift] !== 0; t++) stepSim(s, IDLE_INTENT);
    expect(g.floorH[lift]).toBe(0);
    const b = s.act.cBody[0]!;
    b.x = 7.1;
    b.y = 1.5;
    b.z = 0;
    s.act.cHealth[0] = 1;
    stepSim(s, FIRE);
    expect(s.act.cState[0]).toBe(CreatureState.dead);
    expect(dropAt(s, 0)).toEqual([7.1, 1.5]);
    // A dead body neither holds nor rides a lift: it rises back to its top, the body left at 0.
    for (let t = 0; t < 400 && g.floorH[lift] !== top; t++) stepSim(s, IDLE_INTENT);
    expect(g.floorH[lift]).toBe(top);
    expect(b.z).toBe(0);
    // The player walks up to the raised lift, a step too high to climb: within the take radius in 2D, it takes the drop.
    const ammo = s.act.ammo;
    expect(walkUntilTaken(s, 0)).toBeGreaterThan(0);
    expect(s.player.body.x).toBeLessThan(7 - PLAYER_RADIUS + 1e-9);
    expect(s.player.body.z).toBe(0);
    expect(s.act.ammo).toBe(ammo + AMMO_DROP);
  });
});

describe('restores', () => {
  it('a state with a drop on the floor restores it where the creature fell, and the restored sim takes it on the tick the run does', () => {
    const { s, at } = killed();
    const bytes = encodeSim(s);
    const t = createSim(s.level, 1);
    expect(decodeSimInto(t, bytes)).toEqual({ ok: true });
    expect(drops(t)).toEqual([0]);
    expect(dropAt(t, 0)).toEqual(at);
    for (let k = 0; k < 120; k++) {
      stepSim(s, WALK);
      stepSim(t, WALK);
      expect(simHash(t)).toBe(simHash(s));
      expect(t.act.cDrop[0]).toBe(s.act.cDrop[0]);
    }
    expect([s.act.cDrop[0], t.act.cDrop[0]]).toEqual([1, 1]);
    // The state from before the take, restored over the sim that took it, puts the drop back.
    expect(decodeSimInto(s, bytes)).toEqual({ ok: true });
    expect(drops(s)).toEqual([0]);
    expect(walkUntilTaken(s, 0)).toBeGreaterThan(0);
  });

  it('a state with the drop taken restores it taken: walking over the point gives nothing', () => {
    const { s, at } = killed();
    expect(walkUntilTaken(s, 0)).toBeGreaterThan(0);
    const bytes = encodeSim(s);
    const t = createSim(s.level, 1);
    expect(decodeSimInto(t, bytes)).toEqual({ ok: true });
    expect([t.act.cState[0], t.act.cDrop[0]]).toEqual([CreatureState.dead, 1]);
    expect(drops(t)).toEqual([]);
    // The player stopped short of the point, at the edge of the take radius: on, over it.
    const ammo = t.act.ammo;
    let near = Infinity;
    for (let k = 0; k < 60; k++) {
      stepSim(t, WALK);
      near = Math.min(near, distTo(t, at));
    }
    expect(near).toBeLessThan(TAKE);
    expect(t.act.ammo).toBe(ammo);
  });

  it('the death point is derived from the restored state: a state from before the kill, restored after it, has the creature alive at 0, 0', () => {
    const lv = room(3, ['player 1.5 2.5 0', 'gunner 6.5 2.5 0']);
    const s = createSim(lv, 1);
    run(s, 5, FIRE);
    const early = encodeSim(s);
    run(s, RIFLE_KILL_TICKS - 5, FIRE);
    expect(drops(s)).toEqual([0]);
    expect(decodeSimInto(s, early)).toEqual({ ok: true });
    expect(s.act.cState[0]).not.toBe(CreatureState.dead);
    expect(dropAt(s, 0)).toEqual([0, 0]);
    expect(drops(s)).toEqual([]);
  });
});

describe('state().pickups lists the drops not yet taken', () => {
  it('after the level pickups, by creature: kind ammo at the death point, from the creature’s id, untaken; gone once taken; the same after a restore', () => {
    const level = roomText(3, ['player 1.5 2.5 0', 'ammo 1.5 3.5', 'gunner 6.5 2.5 0']);
    const s = createSession({ level, seed: 1, layout: 'pixel4a-portrait' });
    for (let t = 0; t < RIFLE_KILL_TICKS; t++) s.step(FIRE, { render: 'none' });
    const st = s.state();
    const gunner = st.actors[0]!;
    expect(gunner.state).toBe('dead');
    // Entity ids: pickup j is 1 + n + MAX_PROJECTILES + j, and creature i's drop continues the range at nPickups + i.
    expect(st.pickups).toEqual([
      { id: 1 + 1 + MAX_PROJECTILES, kind: 'ammo', x: 1.5, y: 3.5, taken: false },
      { id: 1 + 1 + MAX_PROJECTILES + 1, kind: 'ammo', x: gunner.x, y: gunner.y, taken: false, from: gunner.id },
    ]);
    expect(st.pickups[0]).not.toHaveProperty('from');
    const snap = s.snapshot();
    for (let t = 0; t < 120; t++) s.step(WALK, { render: 'none' });
    expect(s.state().player.ammo).toBe(st.player.ammo + AMMO_DROP);
    expect(s.state().pickups).toEqual([st.pickups[0]]);
    const r = createSession({ level, seed: 1, layout: 'pixel4a-portrait' });
    r.restore(snap);
    expect(r.state().pickups).toEqual(st.pickups);
  });
});

describe('in the committed replays', () => {
  /** Kills per replay (the rifle's, but the dry run's shell kill and fist kill, and bomb-throw's: each burst kills a pair). */
  const KILLS: Readonly<Record<string, number>> = { 'bomb-throw': 4, 'crowd-alert': 4, 'dry-run': 4, 'stress-arena': 12, 'weapon-switch': 1 };
  /**
   * The drops taken, by creature index: the dry run's fist kill's alone (tools/bots/dry-run.ts walks the player on into
   * the dim-room gunner, its third creature, as the blows land). No other player comes within the take radius of a
   * death point: bomb-throw's stands at the start, more than 6 cells from each of its four.
   */
  const TAKEN: Readonly<Record<string, readonly number[]>> = { 'dry-run': [2] };

  it.each(REPLAY_NAMES)('%s: every death leaves its drop at the point the creature fell, and none is taken but the dry run’s fist kill’s', { timeout: REPLAY_TIMEOUT_MS }, (name) => {
    const rp = replay(name);
    const s = createSim(parse(levelText(rp.header.level)), rp.header.seed);
    const fell: ([number, number] | null)[] = Array.from({ length: s.act.n }, () => null);
    for (const x of expandReplay(rp)) {
      const live = [...s.act.cState].map((st) => st !== CreatureState.dead);
      stepSim(s, x);
      for (let i = 0; i < s.act.n; i++) if (live[i] && s.act.cState[i] === CreatureState.dead) fell[i] = bodyAt(s, i);
    }
    const dead = fell.flatMap((p, i) => (p === null ? [] : [i]));
    expect(dead).toHaveLength(KILLS[name] ?? 0);
    const taken = TAKEN[name] ?? [];
    expect(drops(s)).toEqual(dead.filter((i) => !taken.includes(i)));
    expect(dead.filter((i) => s.act.cDrop[i] === 1)).toEqual(taken);
    for (const i of dead) expect(dropAt(s, i), `creature ${i}`).toEqual(fell[i]);
  });
});
