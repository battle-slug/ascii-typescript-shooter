// Span and sample goldens (task 0.6): unit-level characterizations of the
// caster on small scenes, outside the Session. Each dump is reviewed by eye;
// accept a reviewed change with `npm run golden:accept`.

import { describe, expect, it } from 'vitest';
import { simYaw, BAM_TURN } from '../../src/core/math/angle.ts';
import { castFrame, createCaster, type Pose } from '../../src/core/render/caster.ts';
import { Tag } from '../../src/core/render/contracts.ts';
import { createProjection, renderYawFor } from '../../src/core/render/projection.ts';
import { createWorld, MoverPhase, tickWorld, useCell } from '../../src/core/sim/world.ts';
import { LIFT_SPEED, MAX_RANGE } from '../../src/core/tuning.ts';
import type { WorldGrid } from '../../src/core/render/contracts.ts';
import { dumpFrame } from './dump.ts';
import { level, type Spec } from './scene.ts';

const EYE = 0.625;
const proj = createProjection(12, 6, 70);
/** Facing +x (east). */
const EAST = simYaw(0);

const ROOM = ['#########', '#.......#', '#.......#', '#.......#', '#########'];
const fl = (rows: string[]): string[] => rows;

interface Case {
  name: string;
  spec: Spec;
  pose: Pose;
  yaw?: number;
  /** Mutates the world before the cast (e.g. runs a lift). */
  prepare?: (grid: WorldGrid, spec: Spec) => WorldGrid;
}

const CASES: Case[] = [
  {
    name: 'step',
    // A one-digit (1/4 cell) step up from x = 4.
    spec: { plan: ROOM, floor: fl(['000000000', '000011110', '000011110', '000011110', '000000000']) },
    pose: { x: 1.5, y: 2.5, eyeZ: EYE },
  },
  {
    name: 'ledge',
    // A two-digit (1/2 cell) ledge from x = 4, below the eye.
    spec: { plan: ROOM, floor: fl(['000000000', '000022220', '000022220', '000022220', '000000000']) },
    pose: { x: 1.5, y: 2.5, eyeZ: EYE },
  },
  {
    name: 'window',
    // A wall at x = 4 with a window cell at (4,2): sill 3/4 cell, lintel 1.5 cells.
    spec: {
      plan: ['#########', '#...#...#', '#.......#', '#...#...#', '#########'],
      floor: fl(['000000000', '000000000', '000030000', '000000000', '000000000']),
      ceil: fl(['000000000', '088808880', '088868880', '088808880', '000000000']),
    },
    pose: { x: 1.5, y: 2.5, eyeZ: EYE },
  },
  {
    name: 'lift-mid',
    // A 1-cell lift at (4,2), its top 1 cell up; cast halfway down.
    spec: {
      plan: ROOM,
      floor: fl(['000000000', '000000000', '000040000', '000000000', '000000000']),
      tags: ['.........', '.........', '....~....', '.........', '.........'],
    },
    pose: { x: 1.5, y: 2.5, eyeZ: EYE },
    prepare: (_g, spec) => {
      const world = createWorld(level(spec));
      const cell = 2 * world.grid.w + 4;
      expect(world.grid.tags[cell]! & Tag.lift).toBe(Tag.lift);
      useCell(world, cell, 0);
      expect(world.movers[0]!.phase, 'the use starts the lift').toBe(MoverPhase.active);
      const half = world.movers[0]!.span / 2;
      for (let i = 0; i < half / LIFT_SPEED; i++) tickWorld(world, []);
      expect(world.grid.floorH[cell]).toBe(16 - half);
      return world.grid;
    },
  },
  {
    name: 'pillar',
    // A pillar at (4,2) in a room, seen at a slant.
    spec: { plan: ['#########', '#.......#', '#...#...#', '#.......#', '#########'] },
    pose: { x: 1.5, y: 1.5, eyeZ: EYE },
    yaw: BAM_TURN / 16,
  },
];

describe('caster goldens', () => {
  for (const cs of CASES) {
    it(`${cs.name} matches tests/golden/render/${cs.name}.caster.txt`, async () => {
      const lv = level(cs.spec);
      const grid = cs.prepare === undefined ? lv.grid : cs.prepare(lv.grid, cs.spec);
      const c = createCaster(proj);
      const ry = renderYawFor(proj, cs.yaw === undefined ? EAST : simYaw(cs.yaw));
      castFrame(c, grid, cs.pose, ry, MAX_RANGE);
      expect(c.stats.spanOverflow).toBe(0);
      await expect(dumpFrame(c, grid.w, cs.name, cs.pose, ry, MAX_RANGE)).toMatchFileSnapshot(`../golden/render/${cs.name}.caster.txt`);
    });
  }
});
