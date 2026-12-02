// The sim state (task 0.9): one tick of the Phase 0 sim (player stand-in, use,
// doors and lifts), its deterministic snapshot bytes and simHash.

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { createSession } from '../../src/core/dev-formats.ts';
import { parseLevel, type Level } from '../../src/core/level/format.ts';
import { BAM_QUARTER, BAM_TURN, simYaw } from '../../src/core/math/angle.ts';
import { Tag } from '../../src/core/render/contracts.ts';
import { IDLE_INTENT, type TickIntent } from '../../src/core/sim/input.ts';
import { createPlayer, stepPlayer } from '../../src/core/sim/player.ts';
import { createSim, decodeSimInto, encodeSim, simHash, stepSim, type Sim } from '../../src/core/sim/state.ts';
import { createWorld, floorUnder, isSolid, MoverPhase, tickWorld, useCell } from '../../src/core/sim/world.ts';
import { level } from '../render/scene.ts';
import { DOOR_SPEED, KEY_TURN_BAM_PER_TICK, LIFT_SPEED, LIFT_WAIT_TICKS } from '../../src/core/tuning.ts';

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

// A platform (floor digit 2) east of a lift cell (3, 1), both under ceiling 8+; the player west of the lift, facing it (east).
const LIFT = {
  plan: ['#######', '#.....#', '#.....#', '#######'],
  floor: ['0000000', '0002220', '0000000', '0000000'],
  ceil: ['0000000', '0888cc0', '0888880', '0000000'],
  tags: ['.......', '...~...', '.......', '.......'],
  things: ['player 2.5 1.5'],
};
const LIFT_CELL = 1 * 7 + 3;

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

  it('use is edge-triggered: holding it does not re-trigger the lift; a fresh press while it waits re-arms LIFT_WAIT_TICKS', () => {
    // The player at (2.5, 1.5) facing east, the lift cell (3, 1) half a cell ahead (the lifts' level below).
    const s = createSim(level(LIFT), 1);
    const lift = s.world.movers[s.world.moverOf[LIFT_CELL]!]!;
    let waited = 0;
    let lastTimer = Infinity;
    for (let t = 0; t < lift.span / LIFT_SPEED + LIFT_WAIT_TICKS / 2; t++) {
      stepSim(s, USE);
      if (lift.phase === MoverPhase.wait) {
        expect(lift.timer).toBeLessThan(lastTimer);
        lastTimer = lift.timer;
        waited++;
      }
    }
    expect(waited).toBeGreaterThan(0);
    // A fresh press while it waits re-arms the wait (world.ts activate).
    stepSim(s, IDLE_INTENT);
    stepSim(s, USE);
    expect(lift.timer).toBe(LIFT_WAIT_TICKS - 1); // re-armed, then this tick's countdown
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

// Opening a locked door uses up its key (origin R24, at the user's request: "After opening the door the key should
// not be with the player anymore"): the use that starts it takes the key in step 2, before step 4's first rise.
describe('stepSim: the use that opens a locked door takes its key', () => {
  /** A corridor with a `!` door (key 1's) at (3, 1), the player at (2.5, 1.5) facing it (east), and key 1 under the player. */
  const KEY_DOOR = ['#level format=v1 id=t', '[plan]', '#######', '#.....#', '#######', '[floor]', '0000000', '0000000', '0000000', '[ceil]', '0000000', '0888880', '0000000', '[tags]', '.......', '...!...', '.......', '[things]', 'player 2.5 1.5 0', 'key1 2.5 1.5', ''].join('\n');
  const parsed = parseLevel(KEY_DOOR);
  if (!parsed.ok) throw new Error(parsed.reason);
  const KEY_LV = parsed.level;
  const DOOR = 1 * 7 + 3;
  const door = (s: Sim) => s.world.movers[s.world.moverOf[DOOR]!]!;

  it('on the tick of the press the key’s bit is gone, in sim.keys and in state().player.keys, and the door is active at DOOR_SPEED', () => {
    const s = createSim(KEY_LV, 1);
    stepSim(s, IDLE_INTENT); // step 9 takes key 1
    expect([s.keys, door(s).phase, door(s).travel]).toEqual([Tag.key1, MoverPhase.rest, 0]);
    stepSim(s, USE);
    expect([s.keys, door(s).phase, door(s).travel]).toEqual([0, MoverPhase.active, DOOR_SPEED]);
    // The Session's dev summary reads the same state.
    const session = createSession({ level: KEY_DOOR, seed: 1, layout: 'pixel4a-portrait' });
    session.step(IDLE_INTENT);
    expect(session.state().player.keys).toBe(Tag.key1);
    expect(session.state().movers).toEqual([{ kind: 'door', phase: 'rest', travel: 0, span: 32, at: [3, 1] }]);
    session.step(USE);
    expect(session.state().player.keys).toBe(0);
    expect(session.state().movers).toEqual([{ kind: 'door', phase: 'active', travel: DOOR_SPEED, span: 32, at: [3, 1] }]);
  });

  it('a key taken on the tick of its door’s press comes after the press (step 9), which is refused as before; the next press opens the door and takes it', () => {
    const s = createSim(KEY_LV, 1);
    stepSim(s, USE);
    expect([s.keys, door(s).phase], 'refused, then key 1 taken').toEqual([Tag.key1, MoverPhase.rest]);
    stepSim(s, IDLE_INTENT);
    stepSim(s, USE);
    expect([s.keys, door(s).phase, door(s).travel]).toEqual([0, MoverPhase.active, DOOR_SPEED]);
  });

  it('two key 1 pickups under the player: step 9 takes one and leaves the other on the floor (a key of a kind already held); the press uses the held key in step 2, so step 9 of the same tick takes the other', () => {
    const two = parseLevel(KEY_DOOR.replace('key1 2.5 1.5\n', 'key1 2.5 1.5\nkey1 2.5 1.5\n'));
    if (!two.ok) throw new Error(two.reason);
    const s = createSim(two.level, 1);
    stepSim(s, IDLE_INTENT);
    expect([s.keys, [...s.act.kTaken], door(s).phase], 'one taken, one on the floor').toEqual([Tag.key1, [1, 0], MoverPhase.rest]);
    stepSim(s, USE);
    expect([s.keys, [...s.act.kTaken], door(s).phase, door(s).travel], 'the held key used at the door, then the other taken').toEqual([Tag.key1, [1, 1], MoverPhase.active, DOOR_SPEED]);
  });

  it('a state from the tick of the press restores with the key gone, re-encodes byte for byte, and runs on as its twin', () => {
    const s = createSim(KEY_LV, 1);
    stepSim(s, IDLE_INTENT);
    stepSim(s, USE);
    const bytes = encodeSim(s);
    const t = createSim(KEY_LV, 1);
    expect(decodeSimInto(t, bytes)).toEqual({ ok: true });
    expect([t.keys, door(t).phase, door(t).travel]).toEqual([0, MoverPhase.active, DOOR_SPEED]);
    expect(encodeSim(t)).toEqual(bytes);
    for (let k = 0; k < 40; k++) {
      stepSim(s, k % 2 === 0 ? USE : IDLE_INTENT);
      stepSim(t, k % 2 === 0 ? USE : IDLE_INTENT);
    }
    expect(simHash(t)).toBe(simHash(s));
    expect([t.keys, door(t).phase]).toEqual([0, MoverPhase.open]);
  });
});

describe('stepSim: lifts carry the player', () => {
  const lift = LIFT_CELL;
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

// The movers' records in a restored state (sim/state.ts decodeSimInto): a door, once opened, stays open (origin R24, at
// the user's request), so a door's phases are rest, active and open, never wait or returning, and its timer is never
// set; a lift's are rest, active, wait and returning. A record holding what no tick can give is refused as `bad mover
// k`, the sim untouched: a travel outside 0..span, a phase over open, a lift open, a door waiting or returning, open
// short of its span, at rest with travel, a door's timer, or a cell whose restored height is not the one its travel
// gives (world.ts applyMover: a door's ceiling, a lift's floor). Each planted record below breaks one rule alone.
describe('restoring the movers', () => {
  /** encodeSim's layout: a 60-byte header, 24 bytes a mover (travel, timer, then the phase at 16), then the grid's floorH and ceilH, an int16 a cell. */
  const HEADER = 60;
  const MOVER = 24;
  /** The level's movers: the mech-room door (2 cells) and the lift beside the mech room (2 cells). */
  const DOOR = 0;
  const LIFT_MOVER = 1;
  /** A door's countdown in a state from before doors stayed open (2.5 s). */
  const PRE_LATCH_WAIT = 150;
  /** A cell's height for a travel: a door's ceiling, a lift's floor (world.ts applyMover). */
  const heightAt = (kind: 'door' | 'lift', travel: number) => (rest: number, away: number): number => (kind === 'door' ? rest + Math.min(travel, away - rest) : rest - Math.min(travel, rest - away));
  /** `bytes` (encodeSim of `s`) with mover k's record set, and its cells at the heights `height` gives. */
  function planted(s: Sim, bytes: Uint8Array, k: number, rec: { travel: number; timer: number; phase: number }, height: (rest: number, away: number) => number): Uint8Array {
    const out = bytes.slice();
    const v = new DataView(out.buffer);
    const m = s.world.movers[k]!;
    const o = HEADER + MOVER * k;
    // The layout, read back against the sim the bytes hold.
    expect([v.getFloat64(o, true), v.getFloat64(o + 8, true), v.getUint8(o + 16)]).toEqual([m.travel, m.timer, m.phase]);
    v.setFloat64(o, rec.travel, true);
    v.setFloat64(o + 8, rec.timer, true);
    v.setUint8(o + 16, rec.phase);
    const g = s.world.grid;
    const floorAt = HEADER + MOVER * s.world.movers.length;
    const at = m.kind === 'door' ? floorAt + 2 * g.w * g.h : floorAt;
    m.cells.forEach((i, c) => {
      expect(v.getInt16(at + 2 * i, true)).toBe(m.kind === 'door' ? g.ceilH[i] : g.floorH[i]);
      v.setInt16(at + 2 * i, height(m.rest[c] ?? 0, m.away[c] ?? 0), true);
    });
    return out;
  }
  const kindOf = (k: number): 'door' | 'lift' => createSim(LV, 42).world.movers[k]!.kind;
  const spanOf = (k: number): number => createSim(LV, 42).world.movers[k]!.span;

  it('the level holds the door and the lift these cases plant', () => {
    const s = createSim(LV, 42);
    expect([kindOf(DOOR), kindOf(LIFT_MOVER)]).toEqual(['door', 'lift']);
    expect(doorOf(s)).toBe(s.world.movers[DOOR]);
    expect([s.world.movers[DOOR]!.cells.length, s.world.movers[LIFT_MOVER]!.cells.length]).toEqual([2, 2]);
  });

  it('an open door round-trips, and stays open as its twin runs on; so does a door set back to rest by hand (travel 0, timer 0, its cells at their floor), shut', () => {
    const a = atDoor();
    stepSim(a, USE);
    for (let t = 0; t < 40; t++) stepSim(a, IDLE_INTENT);
    const door = doorOf(a);
    expect([door.phase, door.travel, door.timer]).toEqual([MoverPhase.open, door.span, 0]);
    const bytes = encodeSim(a);
    const b = createSim(LV, 42);
    expect(decodeSimInto(b, bytes)).toEqual({ ok: true });
    expect(encodeSim(b)).toEqual(bytes);
    for (let t = 0; t < 400; t++) {
      stepSim(a, IDLE_INTENT);
      stepSim(b, IDLE_INTENT);
    }
    expect(simHash(b)).toBe(simHash(a));
    expect([doorOf(b).phase, doorOf(b).travel]).toEqual([MoverPhase.open, door.span]);
    // Set back to rest by hand: the record of a door that was never opened, its cells shut (applyMover at travel 0).
    const rest = planted(a, encodeSim(a), DOOR, { travel: 0, timer: 0, phase: MoverPhase.rest }, heightAt('door', 0));
    const c = createSim(LV, 42);
    expect(decodeSimInto(c, rest)).toEqual({ ok: true });
    expect(encodeSim(c)).toEqual(rest);
    expect([doorOf(c).phase, doorOf(c).travel, isSolid(c.world.grid, 16 * c.world.grid.w + 7)]).toEqual([MoverPhase.rest, 0, true]);
  });

  const REFUSED: readonly [string, number, (span: number) => { travel: number; timer: number; phase: number }, (span: number) => number][] = [
    ['a phase over open (5)', DOOR, () => ({ travel: 0, timer: 0, phase: 5 }), () => 0],
    ['a lift open (4: a door’s phase alone)', LIFT_MOVER, (span) => ({ travel: span, timer: 0, phase: MoverPhase.open }), (span) => span],
    ['an open door short of its span', DOOR, (span) => ({ travel: span - DOOR_SPEED, timer: 0, phase: MoverPhase.open }), (span) => span - DOOR_SPEED],
    ['a door waiting (2)', DOOR, (span) => ({ travel: span, timer: 0, phase: MoverPhase.wait }), (span) => span],
    ['a door returning (3)', DOOR, (span) => ({ travel: span - DOOR_SPEED, timer: 0, phase: MoverPhase.returning }), (span) => span - DOOR_SPEED],
    ['a door waiting as it did before doors stayed open: at its full travel, its countdown running', DOOR, (span) => ({ travel: span, timer: PRE_LATCH_WAIT, phase: MoverPhase.wait }), (span) => span],
    ['a travel past the span', DOOR, (span) => ({ travel: span + DOOR_SPEED, timer: 0, phase: MoverPhase.active }), (span) => span + DOOR_SPEED],
    ['a travel under 0', DOOR, () => ({ travel: -DOOR_SPEED, timer: 0, phase: MoverPhase.active }), () => -DOOR_SPEED],
    ['a door at rest with travel', DOOR, () => ({ travel: DOOR_SPEED, timer: 0, phase: MoverPhase.rest }), () => DOOR_SPEED],
    ['a lift at rest with travel', LIFT_MOVER, () => ({ travel: LIFT_SPEED, timer: 0, phase: MoverPhase.rest }), () => LIFT_SPEED],
    ['a door at rest with a timer', DOOR, () => ({ travel: 0, timer: PRE_LATCH_WAIT, phase: MoverPhase.rest }), () => 0],
    ['an open door with a timer', DOOR, (span) => ({ travel: span, timer: PRE_LATCH_WAIT, phase: MoverPhase.open }), (span) => span],
    ['a door at rest with its cells open', DOOR, () => ({ travel: 0, timer: 0, phase: MoverPhase.rest }), (span) => span],
    ['an open door with its cells shut', DOOR, (span) => ({ travel: span, timer: 0, phase: MoverPhase.open }), () => 0],
    ['a lift at rest with its cells lowered by LIFT_SPEED, off its travel’s floor', LIFT_MOVER, () => ({ travel: 0, timer: 0, phase: MoverPhase.rest }), () => LIFT_SPEED],
  ];

  it.each(REFUSED)('refused as `bad mover k`, the sim untouched: %s', (_, k, rec, cells) => {
    const a = createSim(LV, 42);
    const span = spanOf(k);
    const bytes = planted(a, encodeSim(a), k, rec(span), heightAt(kindOf(k), cells(span)));
    const b = atDoor();
    stepSim(b, USE);
    const before = encodeSim(b);
    expect(decodeSimInto(b, bytes)).toEqual({ ok: false, reason: `bad mover ${k}` });
    expect(encodeSim(b)).toEqual(before);
  });
});
