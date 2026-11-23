// The shared flow field (sim/flow.ts, task 1.6) and heightfield line of sight
// (sim/los.ts): a multi-source BFS from the cells the player overlaps, with
// directed edges (a creature drops off a ledge but cannot climb it), and a
// line between two eye points that floors, ceilings and walls block.

import { describe, expect, it } from 'vitest';
import { buildFlowField, canStep, createFlowField, FLOW_UNREACHED, flowStep } from '../../src/core/sim/flow.ts';
import { lineOfSight } from '../../src/core/sim/los.ts';
import { CREATURE_HEIGHT, EYE_HEIGHT, PLAYER_RADIUS, STEP_HEIGHT } from '../../src/core/tuning.ts';
import { HEIGHT_PER_DIGIT } from '../../src/core/level/format.ts';
import { grid } from '../render/scene.ts';

// A corridor whose east half is a ledge two digits up: more than STEP_HEIGHT.
const LEDGE = { plan: ['########', '#......#', '########'], floor: ['00000000', '00002220', '00000000'], ceil: ['00000000', '0cccccc0', '00000000'] };

describe('flow field', () => {
  const g = grid(LEDGE);
  const at = (x: number): number => 1 * g.w + x;

  it('the ledge is taller than a step, and a drop is a one-way edge', () => {
    expect(2 * HEIGHT_PER_DIGIT).toBeGreaterThan(STEP_HEIGHT);
    expect(canStep(g, at(4), at(3), CREATURE_HEIGHT)).toBe(true); // drop down
    expect(canStep(g, at(3), at(4), CREATURE_HEIGHT)).toBe(false); // climb up
    expect(canStep(g, at(1), at(2), CREATURE_HEIGHT)).toBe(true);
    expect(canStep(g, at(1), at(0), CREATURE_HEIGHT)).toBe(false); // into a wall
  });

  it('counts steps from the cells the player overlaps (multi-source); the ledge reaches the low side', () => {
    const f = createFlowField(g.w, g.h);
    buildFlowField(f, g, { x: 1.5, y: 1.5, radius: PLAYER_RADIUS }, CREATURE_HEIGHT);
    expect([1, 2, 3, 4, 5, 6].map((x) => f.dist[at(x)])).toEqual([0, 1, 2, 3, 4, 5]);
    expect(f.dist[0]).toBe(FLOW_UNREACHED);
    // Straddling two cells: both are sources.
    buildFlowField(f, g, { x: 3, y: 1.5, radius: PLAYER_RADIUS }, CREATURE_HEIGHT);
    expect([2, 3, 4].map((x) => f.dist[at(x)])).toEqual([0, 0, 1]);
  });

  it('a player on the ledge cannot be reached from below: the low side is unreached', () => {
    const f = createFlowField(g.w, g.h);
    buildFlowField(f, g, { x: 5.5, y: 1.5, radius: PLAYER_RADIUS }, CREATURE_HEIGHT);
    expect([4, 5, 6].map((x) => f.dist[at(x)])).toEqual([1, 0, 1]);
    expect([1, 2, 3].every((x) => f.dist[at(x)] === FLOW_UNREACHED)).toBe(true);
  });

  it('flowStep picks a reachable neighbour one step nearer, or -1', () => {
    const f = createFlowField(g.w, g.h);
    buildFlowField(f, g, { x: 1.5, y: 1.5, radius: PLAYER_RADIUS }, CREATURE_HEIGHT);
    expect(flowStep(f, g, at(5), CREATURE_HEIGHT)).toBe(at(4));
    expect(flowStep(f, g, at(1), CREATURE_HEIGHT)).toBe(-1); // already at a source
    buildFlowField(f, g, { x: 5.5, y: 1.5, radius: PLAYER_RADIUS }, CREATURE_HEIGHT);
    expect(flowStep(f, g, at(2), CREATURE_HEIGHT)).toBe(-1); // unreached
  });

  it('a closed cell (a wall or a shut door) blocks the field; headroom too', () => {
    const low = grid({ plan: ['######', '#....#', '######'], ceil: ['000000', '088380', '000000'] });
    expect(3 * HEIGHT_PER_DIGIT).toBeLessThan(CREATURE_HEIGHT);
    const f = createFlowField(low.w, low.h);
    buildFlowField(f, low, { x: 1.5, y: 1.5, radius: PLAYER_RADIUS }, CREATURE_HEIGHT);
    expect(f.dist[low.w + 2]).toBe(1);
    expect(f.dist[low.w + 3]).toBe(FLOW_UNREACHED); // a ceiling lower than a creature
    expect(f.dist[low.w + 4]).toBe(FLOW_UNREACHED);
  });
});

describe('line of sight', () => {
  const f = new Float64Array(6);
  const los = (g: ReturnType<typeof grid>, x0: number, y0: number, z0: number, x1: number, y1: number, z1: number): boolean => {
    f.set([x0, y0, z0, x1, y1, z1]);
    return lineOfSight(g, f);
  };

  it('open room: yes; a wall between: no; symmetric', () => {
    const g = grid({ plan: ['#######', '#.....#', '#..#..#', '#.....#', '#######'] });
    expect(los(g, 1.5, 1.5, EYE_HEIGHT, 5.5, 1.5, EYE_HEIGHT)).toBe(true);
    expect(los(g, 1.5, 2.5, EYE_HEIGHT, 5.5, 2.5, EYE_HEIGHT)).toBe(false);
    expect(los(g, 5.5, 2.5, EYE_HEIGHT, 1.5, 2.5, EYE_HEIGHT)).toBe(false);
    expect(los(g, 1.5, 1.5, EYE_HEIGHT, 5.5, 3.5, EYE_HEIGHT)).toBe(false); // through the pillar
    expect(los(g, 1.5, 1.5, EYE_HEIGHT, 1.5, 3.5, EYE_HEIGHT)).toBe(true);
  });

  it('a sill taller than both eyes blocks; a low one does not; a low lintel blocks', () => {
    const sill = (d: string) => grid({ plan: ['#######', '#.....#', '#######'], floor: ['0000000', `000${d}000`, '0000000'], ceil: ['0000000', '0ccccc0', '0000000'] });
    expect(los(sill('3'), 1.5, 1.5, EYE_HEIGHT, 5.5, 1.5, EYE_HEIGHT)).toBe(false); // 12 > 10
    expect(los(sill('2'), 1.5, 1.5, EYE_HEIGHT, 5.5, 1.5, EYE_HEIGHT)).toBe(true); // 8 < 10
    const lintel = grid({ plan: ['#######', '#.....#', '#######'], ceil: ['0000000', '0882880', '0000000'] });
    expect(los(lintel, 1.5, 1.5, EYE_HEIGHT, 5.5, 1.5, EYE_HEIGHT)).toBe(false);
  });
});
