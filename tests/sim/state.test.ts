// The sim state (task 0.9): one tick of the Phase 0 sim (player stand-in, use,
// doors and lifts), its deterministic snapshot bytes and simHash.

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { parseLevel, type Level } from '../../src/core/level/format.ts';
import { BAM_QUARTER, BAM_TURN, simYaw } from '../../src/core/math/angle.ts';
import { IDLE_INTENT, type TickIntent } from '../../src/core/sim/input.ts';
import { createPlayer, stepPlayer } from '../../src/core/sim/player.ts';
import { createSim, decodeSimInto, encodeSim, simHash, stepSim, type Sim } from '../../src/core/sim/state.ts';
import { createWorld, floorUnder, MoverPhase, tickWorld, useCell } from '../../src/core/sim/world.ts';
import { level } from '../render/scene.ts';
import { DOOR_SPEED, DOOR_WAIT_TICKS, KEY_TURN_BAM_PER_TICK, LIFT_SPEED, LIFT_WAIT_TICKS } from '../../src/core/tuning.ts';

const PATH = fileURLToPath(new URL('../../levels/typesetter-test.txt', import.meta.url));
function load(): Level {
  const r = parseLevel(readFileSync(PATH, 'utf8'));
  if (!r.ok) throw new Error(`typesetter-test.txt:${r.line}:${r.col}: ${r.reason}`);
  return r.level;
}
const LV = load();
const start = LV.things.find((t) => t.kind === 'player')!;

const intent = (o: Partial<TickIntent>): TickIntent => ({ ...IDLE_INTENT, ...o });
const USE = intent({ use: 1 });
const WALK = intent({ move: 1, turnBam: KEY_TURN_BAM_PER_TICK });

/** The mech-room door (scene `door`): the mover holding cell (7, 16). */
const doorOf = (s: Sim) => s.world.movers[s.world.moverOf[16 * s.world.grid.w + 7]!]!;

/** A sim with the player just north of the door, facing it (south). */
function atDoor(): Sim {
  const s = createSim(LV, 42);
  s.player.body.x = 7.5;
  s.player.body.y = 15.5;
  s.player.yaw = simYaw(BAM_QUARTER);
  return s;
}

describe('createSim', () => {
  it('puts the player on the player thing, facing its degrees, at tick 0', () => {
    const s = createSim(LV, 7);
    expect(s.tick).toBe(0);
    expect(s.seed).toBe(7);
    expect({ x: s.player.body.x, y: s.player.body.y }).toEqual({ x: start.x, y: start.y });
    expect(s.player.yaw).toBe(simYaw(Math.round((start.deg / 360) * BAM_TURN)));
  });

  it('leaves the parsed level pristine', () => {
    const before = LV.grid.ceilH.slice();
    const s = atDoor();
    for (let t = 0; t < 40; t++) stepSim(s, t === 0 ? USE : IDLE_INTENT);
    expect(LV.grid.ceilH).toEqual(before);
  });
});

describe('stepSim', () => {
  it('is stepPlayer then tickWorld, one tick at a time', () => {
    const s = createSim(LV, 1);
    const world = createWorld(LV);
    const pl = createPlayer(world, start.x, start.y, s.player.yaw);
    for (let t = 0; t < 90; t++) {
      stepSim(s, WALK);
      stepPlayer(world, pl, WALK);
      tickWorld(world, [pl.body]);
    }
    expect(s.tick).toBe(90);
    expect({ x: s.player.body.x, y: s.player.body.y, z: s.player.body.z, yaw: s.player.yaw }).toEqual({ x: pl.body.x, y: pl.body.y, z: pl.body.z, yaw: pl.yaw });
  });

  it('use opens the door the player faces', () => {
    const s = atDoor();
    expect(doorOf(s).phase).toBe(MoverPhase.rest);
    stepSim(s, USE);
    expect(doorOf(s).phase).toBe(MoverPhase.active);
    expect(doorOf(s).travel).toBe(DOOR_SPEED);
  });

  it('use is edge-triggered: holding it does not re-trigger the door', () => {
    const s = atDoor();
    const door = doorOf(s);
    let waited = 0;
    let lastTimer = Infinity;
    for (let t = 0; t < door.span / DOOR_SPEED + DOOR_WAIT_TICKS / 2; t++) {
      stepSim(s, USE);
      if (door.phase === MoverPhase.wait) {
        expect(door.timer).toBeLessThan(lastTimer);
        lastTimer = door.timer;
        waited++;
      }
    }
    expect(waited).toBeGreaterThan(0);
    // A fresh press while waiting re-arms the wait (world.ts activate).
    stepSim(s, IDLE_INTENT);
    stepSim(s, USE);
    expect(door.timer).toBe(DOOR_WAIT_TICKS - 1); // re-armed, then this tick's countdown
  });

  it('use facing away from anything usable changes nothing', () => {
    const s = createSim(LV, 1);
    const h = simHash(s);
    const s2 = createSim(LV, 1);
    stepSim(s, USE);
    stepSim(s2, IDLE_INTENT);
    expect(simHash(s)).not.toBe(h); // the tick moved
    stepSim(s, IDLE_INTENT); // release use: only useHeld differed
    stepSim(s2, IDLE_INTENT);
    expect(simHash(s)).toBe(simHash(s2));
  });
});

describe('stepSim: lifts carry the player', () => {
  // A platform (floor digit 2) east of a lift cell (3, 1), both under ceiling 8+.
  const LIFT = {
    plan: ['#######', '#.....#', '#.....#', '#######'],
    floor: ['0000000', '0002220', '0000000', '0000000'],
    ceil: ['0000000', '0888cc0', '0888880', '0000000'],
    tags: ['.......', '...~...', '.......', '.......'],
    things: ['player 2.5 1.5'],
  };
  const lift = 1 * 7 + 3;
  const travel = Math.ceil(8 / LIFT_SPEED);

  it('rides a rising lift up and can then walk onto the platform', () => {
    const s = createSim(level(LIFT), 1);
    const b = s.player.body;
    useCell(s.world, lift, 0);
    for (let t = 0; t < travel; t++) stepSim(s, IDLE_INTENT);
    expect(s.world.grid.floorH[lift]).toBe(0);
    // Walk east onto the lowered lift, up to the platform's edge.
    for (let t = 0; t < 20; t++) stepSim(s, intent({ move: 1 }));
    expect(b.x).toBeGreaterThan(3 + b.radius);
    expect(b.z).toBe(0);
    for (let t = 0; t < LIFT_WAIT_TICKS + travel + 10; t++) stepSim(s, IDLE_INTENT);
    expect(s.world.grid.floorH[lift]).toBe(8);
    expect(b.z).toBe(floorUnder(s.world, b.x, b.y, b.radius));
    expect(b.z).toBe(8);
    const x0 = b.x;
    for (let t = 0; t < 20; t++) stepSim(s, intent({ move: 1 }));
    expect(b.x).toBeGreaterThan(Math.max(x0, 4 + b.radius));
  });

  it('follows a lowering lift down while standing still', () => {
    const s = createSim(level({ ...LIFT, things: ['player 3.5 1.5'] }), 1);
    const b = s.player.body;
    expect(b.z).toBe(8);
    useCell(s.world, lift, 0);
    for (let t = 0; t < travel; t++) {
      stepSim(s, IDLE_INTENT);
      expect(b.z).toBe(s.world.grid.floorH[lift]);
    }
    expect(b.z).toBe(0);
  });
});

describe('snapshot bytes and simHash', () => {
  const script = (t: number): TickIntent => intent({ move: t % 50 < 30 ? 1 : 0, strafe: t % 70 < 20 ? -1 : 0, turnBam: ((t * 7919) % 41) * 1_000_000 - 20_000_000, use: t % 37 === 0 ? 1 : 0 });

  it('simHash is a pure function of the state', () => {
    const a = createSim(LV, 3);
    const b = createSim(LV, 3);
    for (let t = 0; t < 120; t++) {
      stepSim(a, script(t));
      stepSim(b, script(t));
      expect(simHash(a)).toBe(simHash(b));
    }
    expect(simHash(createSim(LV, 4))).not.toBe(simHash(createSim(LV, 3)));
  });

  it('encode → decode round-trips, and the run continues identically', () => {
    const a = atDoor();
    for (let t = 0; t < 77; t++) stepSim(a, t === 3 ? USE : script(t));
    const bytes = encodeSim(a);
    const b = createSim(LV, 42);
    expect(decodeSimInto(b, bytes)).toEqual({ ok: true });
    expect(b.tick).toBe(77);
    expect(simHash(b)).toBe(simHash(a));
    expect(encodeSim(b)).toEqual(bytes);
    for (let t = 77; t < 200; t++) {
      stepSim(a, script(t));
      stepSim(b, script(t));
    }
    expect(simHash(b)).toBe(simHash(a));
  });

  it('decode rejects bad magic, truncation, another seed and another level, leaving the sim untouched', () => {
    const a = createSim(LV, 1);
    stepSim(a, WALK);
    const good = encodeSim(a);
    const b = createSim(LV, 1);
    const h = simHash(b);
    const bad = good.slice();
    bad[0] = 0;
    expect(decodeSimInto(b, bad)).toMatchObject({ ok: false });
    expect(decodeSimInto(b, good.slice(0, good.length - 1))).toMatchObject({ ok: false });
    expect(decodeSimInto(b, new Uint8Array(0))).toMatchObject({ ok: false });
    expect(decodeSimInto(createSim(LV, 2), good)).toMatchObject({ ok: false, reason: expect.stringContaining('seed') });
    const other = level({ plan: ['###', '#.#', '###'] });
    expect(decodeSimInto(createSim(other, 1), good)).toMatchObject({ ok: false });
    expect(simHash(b)).toBe(h);
  });
});
