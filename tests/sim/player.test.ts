import { describe, expect, it } from 'vitest';
import { parseLevel, type Level } from '../../src/core/level/format.ts';
import { BAM_QUARTER, simYaw } from '../../src/core/math/angle.ts';
import { IDLE_INTENT } from '../../src/core/sim/input.ts';
import { createPlayer, playerPose, stepPlayer } from '../../src/core/sim/player.ts';
import { createWorld } from '../../src/core/sim/world.ts';
import { EYE_HEIGHT, PLAYER_RADIUS, PLAYER_WALK_PER_TICK } from '../../src/core/tuning.ts';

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
