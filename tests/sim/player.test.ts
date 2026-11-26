import { describe, expect, it } from 'vitest';
import { parseLevel, type Level } from '../../src/core/level/format.ts';
import { BAM_QUARTER, simYaw } from '../../src/core/math/angle.ts';
import { IDLE_INTENT } from '../../src/core/sim/input.ts';
import { createPlayer, playerPose, stepPlayer } from '../../src/core/sim/player.ts';
import { createWorld } from '../../src/core/sim/world.ts';
import { EYE_HEIGHT, KEY_STRAFE_SLOW, PLAYER_RADIUS, PLAYER_WALK_PER_TICK } from '../../src/core/tuning.ts';

const ROOM = ['##########', '#........#', '#........#', '#........#', '#........#', '##########'];

function room(floorDigit = '0'): Level {
  const fill = (d: string): string[] => ROOM.map((r) => [...r].map((c) => (c === '#' ? '0' : d)).join(''));
  const text = ['#level format=v1 id=t', '[plan]', ...ROOM, '[floor]', ...fill(floorDigit), '[ceil]', ...fill('9'), '[things]', 'player 4.5 2.5', ''].join('\n');
  const r = parseLevel(text);
  if (!r.ok) throw new Error(`level: ${r.line}:${r.col}: ${r.reason}`);
  return r.level;
}

describe('player stand-in', () => {
  it('turns by turnBam before moving', () => {
    const w = createWorld(room());
    const p = createPlayer(w, 4.5, 2.5, simYaw(0));
    stepPlayer(w, p, { ...IDLE_INTENT, turnBam: BAM_QUARTER });
    expect(p.yaw).toBe(BAM_QUARTER);
    stepPlayer(w, p, { ...IDLE_INTENT, turnBam: -2 * BAM_QUARTER });
    expect(p.yaw).toBe(simYaw(-BAM_QUARTER));
  });

  it('forward follows the yaw: 0 is east (+x), a quarter turn right is south (+y)', () => {
    const w = createWorld(room());
    const p = createPlayer(w, 4.5, 2.5, simYaw(0));
    stepPlayer(w, p, { ...IDLE_INTENT, move: 1 });
    expect(p.body.x).toBeCloseTo(4.5 + PLAYER_WALK_PER_TICK, 12);
    expect(p.body.y).toBeCloseTo(2.5, 12);
    p.yaw = simYaw(BAM_QUARTER);
    stepPlayer(w, p, { ...IDLE_INTENT, move: -1 });
    expect(p.body.y).toBeCloseTo(2.5 - PLAYER_WALK_PER_TICK, 12);
  });

  it('strafe right is screen-right: south when facing east', () => {
    const w = createWorld(room());
    const p = createPlayer(w, 4.5, 2.5, simYaw(0));
    stepPlayer(w, p, { ...IDLE_INTENT, strafe: 1 });
    expect(p.body.x).toBeCloseTo(4.5, 12);
    expect(p.body.y).toBeCloseTo(2.5 + PLAYER_WALK_PER_TICK, 12);
  });

  it('a diagonal is no faster than a straight walk', () => {
    const w = createWorld(room());
    const p = createPlayer(w, 4.5, 2.5, simYaw(0));
    stepPlayer(w, p, { ...IDLE_INTENT, move: 1, strafe: 1 });
    const d = Math.sqrt((p.body.x - 4.5) * (p.body.x - 4.5) + (p.body.y - 2.5) * (p.body.y - 2.5));
    expect(d).toBeCloseTo(PLAYER_WALK_PER_TICK, 12);
  });

  it('collides with walls through moveBody', () => {
    const w = createWorld(room());
    const p = createPlayer(w, 4.5, 2.5, simYaw(0));
    for (let i = 0; i < 200; i++) stepPlayer(w, p, { ...IDLE_INTENT, move: 1 });
    expect(p.body.x).toBeLessThanOrEqual(9 - PLAYER_RADIUS);
    expect(p.body.x).toBeGreaterThan(9 - PLAYER_RADIUS - 1e-3);
  });

  it('the pose puts the eye EYE_HEIGHT above the floor it stands on', () => {
    const w = createWorld(room('2'));
    const p = createPlayer(w, 4.5, 2.5, simYaw(0));
    const pose = playerPose(p);
    expect(pose.x).toBe(4.5);
    expect(pose.y).toBe(2.5);
    expect(pose.eyeZ).toBe((p.body.z + EYE_HEIGHT) / 16);
    expect(p.body.z).toBeGreaterThan(0);
  });
});

// The strafe is an amount (TickIntent.strafe, a multiple of 1/8 from −1 to 1): the keyboard's slow strafe without
// Shift is half a walk (KEY_STRAFE_SLOW), with Shift a whole one, and the sim steps whatever the intent says.
describe('player stand-in: the strafe as an amount', () => {
  /**
   * One tick from (4.5, 2.5) facing east (yaw 0): the exact step stepPlayer hands moveBodyIn (its scratch, [forward,
   * screen-right]), after checking the body moved by it.
   */
  const step = (move: -1 | 0 | 1, strafe: number): [number, number] => {
    const w = createWorld(room());
    const p = createPlayer(w, 4.5, 2.5, simYaw(0));
    stepPlayer(w, p, { ...IDLE_INTENT, move, strafe });
    const moved = move !== 0 || strafe !== 0;
    const d: [number, number] = moved ? [p.sc[0] ?? NaN, p.sc[1] ?? NaN] : [0, 0];
    expect(p.body.x).toBeCloseTo(4.5 + d[0], 12);
    expect(p.body.y).toBeCloseTo(2.5 + d[1], 12);
    return d;
  };

  it('a strafe of ±½ (KEY_STRAFE_SLOW) steps exactly half a walk sideways, 0.04 cells, and nothing forward', () => {
    expect(PLAYER_WALK_PER_TICK * KEY_STRAFE_SLOW).toBe(0.04);
    expect(step(0, 0.5)).toEqual([0, 0.04]);
    expect(step(0, -0.5)).toEqual([0, -0.04]);
  });

  it('every eighth from −1 to 1 steps exactly its fraction of a walk sideways', () => {
    for (let k = -8; k <= 8; k++) expect(step(0, k / 8), `${k}/8`).toEqual([0, (k / 8) * PLAYER_WALK_PER_TICK]);
  });

  it('a strafe of ±1 steps a whole walk as before, alone and with W (√½ of a walk on each axis)', () => {
    expect(step(0, 1)).toEqual([0, PLAYER_WALK_PER_TICK]);
    expect(step(0, -1)).toEqual([0, -PLAYER_WALK_PER_TICK]);
    expect(step(1, 1)).toEqual([PLAYER_WALK_PER_TICK * Math.SQRT1_2, PLAYER_WALK_PER_TICK * Math.SQRT1_2]);
    expect(step(1, -1)).toEqual([PLAYER_WALK_PER_TICK * Math.SQRT1_2, -PLAYER_WALK_PER_TICK * Math.SQRT1_2]);
  });

  it('W with a strafe of ±½ keeps exactly the forward step of W with ±1 and is slower than a walk; the control: a vector-normalised diagonal moves the forward step with the strafe', () => {
    for (const s of [0.5, -0.5]) {
      const [forward, side] = step(1, s);
      expect(forward, String(s)).toBe(step(1, Math.sign(s) as -1 | 1)[0]);
      expect(side, String(s)).toBe(PLAYER_WALK_PER_TICK * Math.SQRT1_2 * s);
      expect(Math.hypot(forward, side), String(s)).toBeLessThan(PLAYER_WALK_PER_TICK);
    }
    // k·(move, strafe)/|(move, strafe)|: the same for ±1, another forward step for ±½.
    const normalised = (strafe: number): number => PLAYER_WALK_PER_TICK / Math.hypot(1, strafe);
    expect(normalised(1)).toBeCloseTo(step(1, 1)[0], 15);
    expect(normalised(0.5)).not.toBeCloseTo(step(1, 0.5)[0], 6);
  });

  it('a strafe of −0 steps as 0 does', () => {
    expect(step(0, -0)).toEqual([0, 0]);
    expect(step(1, -0)).toEqual(step(1, 0));
  });
});
