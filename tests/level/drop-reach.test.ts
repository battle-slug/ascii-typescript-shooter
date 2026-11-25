// Every creature the player can hurt dies where its drop can be taken (origin
// R24, at the user's request: a killed creature drops ammo where it fell). A
// drop is taken in 2D, as a level pickup is, within PLAYER_RADIUS +
// PICKUP_RADIUS of the death point (sim/actors.ts takePickups). No sim rule
// moves or credits a drop the player cannot reach, so each level keeps every
// creature the player can hurt where the player can go, and this test checks
// every level in levels/:
//
// - the cells the player can stand in: a flood from the player thing's cell
//   with the real moveBody (sim/world.ts), cell centre to cell centre in
//   PLAYER_WALK_PER_TICK steps, with every door open and every lift at both
//   heights (a lift carries what stands on it up or down, and a switch can
//   move it while the player is elsewhere);
// - the cells a creature can stand in: the same flood from each creature
//   thing's cell, with a creature's body;
// - each cell a creature can stand in but the player cannot reach must be out
//   of the player's line of fire from every cell the player can stand in, in
//   both lift heights: the rifle's line (from the eye, EYE_HEIGHT over the
//   player's floor, to the creature's mid-height: sim/actors.ts aimTarget's
//   line of sight) and a shell's level flight (a launcher shot with no aim
//   target flies level at the eye, and hits a creature whose height spans it),
//   from the centre and the four inner corners of each cell (a body's radius
//   in from its edges) to a creature at the same five points of its cell.
//
// A cell the player can reach is enough for any drop in it: from the cell's
// centre the player can walk anywhere in it a radius in from its edges, and
// that comes within PLAYER_RADIUS * sqrt(2) of every point of the cell, inside
// the take radius. A drop in a door's cell is taken once the door opens.
//
// The planted levels are the controls. A creature behind a sill the player
// cannot climb but a shell flies over, behind a window, or on a ledge fails.
// A sill above the eye, like the shipped crowd pen's (levels/
// typesetter-test.txt), keeps its creatures out of every line of fire, and a
// ledge a lift reaches or a room behind a door is the player's, so they pass.

import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { parseLevel, type Level, type ThingKind } from '../../src/core/level/format.ts';
import { lineOfSight, LOS_SLOTS, LOS_X0, LOS_X1, LOS_Y0, LOS_Y1, LOS_Z0, LOS_Z1 } from '../../src/core/sim/los.ts';
import { createWorld, moveBody, type Body, type World } from '../../src/core/sim/world.ts';
import { CREATURE_HEIGHT, CREATURE_RADIUS, EYE_HEIGHT, PICKUP_RADIUS, PLAYER_HEIGHT, PLAYER_RADIUS, PLAYER_WALK_PER_TICK, STEP_HEIGHT } from '../../src/core/tuning.ts';
import { level, type Spec } from '../render/scene.ts';

const DIR = fileURLToPath(new URL('../../levels/', import.meta.url));
const LEVEL_FILES = readdirSync(DIR)
  .filter((f) => f.endsWith('.txt'))
  .sort();

function load(file: string): Level {
  const r = parseLevel(readFileSync(DIR + file, 'utf8'));
  if (!r.ok) throw new Error(`${file}:${r.line}:${r.col}: ${r.reason}`);
  return r.level;
}

const CREATURES: readonly ThingKind[] = ['gunner', 'spitter'];

/** The level's world with every door open, and every lift at its rest (up) or, with `down`, lowered. */
function worldWith(lv: Level, down: boolean): World {
  const w = createWorld(lv);
  for (const m of w.movers) {
    for (let k = 0; k < m.cells.length; k++) {
      const i = m.cells[k]!;
      if (m.kind === 'door') w.grid.ceilH[i] = m.away[k]!;
      else if (down) w.grid.floorH[i] = m.away[k]!;
    }
  }
  return w;
}

/** The worlds a body can meet: doors open with the lifts up, and with them down when the level has a lift. */
function worldsOf(lv: Level): World[] {
  const up = worldWith(lv, false);
  return up.movers.some((m) => m.kind === 'lift') ? [up, worldWith(lv, true)] : [up];
}

/** Whether a body `height` tall fits at cell i's centre, where it overlaps that cell alone. */
const fits = (w: World, i: number, height: number): boolean => w.grid.ceilH[i]! - w.grid.floorH[i]! >= height;

const STEPS = [
  [1, 0],
  [-1, 0],
  [0, 1],
  [0, -1],
] as const;
const WALK_STEPS = Math.ceil(1 / PLAYER_WALK_PER_TICK);

/** Walks `body` from cell c's centre towards its neighbour (dx, dy) with moveBody; whether it arrives at that cell's centre. */
function walks(w: World, body: Body, c: number, dx: number, dy: number): boolean {
  const W = w.grid.w;
  const cx = c % W;
  const cy = (c - cx) / W;
  body.x = cx + 0.5;
  body.y = cy + 0.5;
  body.z = w.grid.floorH[c]!;
  for (let s = 0; s < WALK_STEPS; s++) moveBody(w, body, dx / WALK_STEPS, dy / WALK_STEPS);
  return Math.abs(body.x - (cx + dx + 0.5)) < 1e-9 && Math.abs(body.y - (cy + dy + 0.5)) < 1e-9;
}

/**
 * Floods the cells a body (radius, height) can stand in from `start` into `reach`, and returns the cells it adds: a
 * reached cell counts in every world the body fits it in (a lift rides with the body, or moves while it is away), and
 * a walk from its centre that arrives at a neighbour's reaches that one. Cells already in `reach` are not walked
 * again, nor is anything they reach.
 */
function flood(worlds: readonly World[], start: number, radius: number, height: number, reach: Uint8Array): number[] {
  if (reach[start] === 1) return [];
  const W = worlds[0]!.grid.w;
  const body: Body = { x: 0, y: 0, z: 0, radius, height };
  const found = [start];
  reach[start] = 1;
  for (let q = 0; q < found.length; q++) {
    const c = found[q]!;
    for (const w of worlds) {
      if (!fits(w, c, height)) continue;
      for (const [dx, dy] of STEPS) {
        const n = c + dy * W + dx;
        if (reach[n] === 1 || !walks(w, body, c, dx, dy)) continue;
        reach[n] = 1;
        found.push(n);
      }
    }
  }
  return found;
}

/** Where a body's centre can be in a cell, from its corner: the centre, and the four corners a radius in from its edges. */
const spots = (r: number): readonly (readonly [number, number])[] => [
  [0.5, 0.5],
  [r, r],
  [1 - r, r],
  [r, 1 - r],
  [1 - r, 1 - r],
];

type Point = readonly [number, number, number];

interface Fire {
  /** The cell [x, y] a creature can stand in and the player cannot reach. */
  readonly cell: readonly [number, number];
  /** The index of the creature whose flood reached it first. */
  readonly creature: number;
  /** An eye with the rifle's line to a creature there, or null. */
  readonly rifle: Point | null;
  /** An eye whose level shell hits a creature there, or null. */
  readonly shell: Point | null;
}

interface Survey {
  /** The creatures (by index) whose thing stands where the player cannot reach. */
  readonly apart: readonly number[];
  /** The cells [x, y] a creature can stand in and the player cannot reach. */
  readonly theirs: readonly (readonly [number, number])[];
  /** The lines of fire into those cells: none may exist. */
  readonly fire: readonly Fire[];
}

/** Floods the player's cells and every creature's, then looks for lines of fire into the cells only creatures reach. */
function survey(lv: Level): Survey {
  const worlds = worldsOf(lv);
  const g = worlds[0]!.grid;
  const W = g.w;
  const cellOf = (x: number, y: number): number => Math.floor(y) * W + Math.floor(x);
  const player = lv.things.find((t) => t.kind === 'player')!;
  const mine = new Uint8Array(W * g.h);
  flood(worlds, cellOf(player.x, player.y), PLAYER_RADIUS, PLAYER_HEIGHT, mine);
  const creatures = lv.things.filter((t) => CREATURES.includes(t.kind));
  const reached = new Uint8Array(W * g.h);
  const owner = new Int32Array(W * g.h).fill(-1);
  creatures.forEach((t, i) => {
    for (const c of flood(worlds, cellOf(t.x, t.y), CREATURE_RADIUS, CREATURE_HEIGHT, reached)) owner[c] = i;
  });
  const apart = creatures.flatMap((t, i) => (mine[cellOf(t.x, t.y)] === 1 ? [] : [i]));
  const only: number[] = [];
  for (let c = 0; c < reached.length; c++) if (reached[c] === 1 && mine[c] !== 1) only.push(c);
  const p = new Float64Array(LOS_SLOTS);
  const clear = (e: Point, x: number, y: number, z: number, w: World): boolean => {
    p[LOS_X0] = e[0];
    p[LOS_Y0] = e[1];
    p[LOS_Z0] = e[2];
    p[LOS_X1] = x;
    p[LOS_Y1] = y;
    p[LOS_Z1] = z;
    return lineOfSight(w.grid, p);
  };
  // Every eye, per world: the five spots of every cell the player can stand in, EYE_HEIGHT over its floor there.
  const eyes = worlds.map((w) => {
    const out: Point[] = [];
    for (let c = 0; c < mine.length; c++) {
      if (mine[c] !== 1 || !fits(w, c, PLAYER_HEIGHT)) continue;
      for (const [ox, oy] of spots(PLAYER_RADIUS)) out.push([(c % W) + ox, Math.floor(c / W) + oy, w.grid.floorH[c]! + EYE_HEIGHT]);
    }
    return out;
  });
  const fire: Fire[] = [];
  for (const c of only) {
    let rifle: Point | null = null;
    let shell: Point | null = null;
    worlds.forEach((w, k) => {
      if (!fits(w, c, CREATURE_HEIGHT)) return;
      const feet = w.grid.floorH[c]!;
      for (const [ox, oy] of spots(CREATURE_RADIUS)) {
        const x = (c % W) + ox;
        const y = Math.floor(c / W) + oy;
        for (const e of eyes[k]!) {
          if (rifle === null && clear(e, x, y, feet + CREATURE_HEIGHT / 2, w)) rifle = e;
          if (shell === null && feet <= e[2] && e[2] <= feet + CREATURE_HEIGHT && clear(e, x, y, e[2], w)) shell = e;
          if (rifle !== null && shell !== null) return;
        }
      }
    });
    if (rifle !== null || shell !== null) fire.push({ cell: [c % W, Math.floor(c / W)], creature: owner[c]!, rifle, shell });
  }
  return { apart, theirs: only.map((c) => [c % W, Math.floor(c / W)] as const), fire };
}

/** Each level's survey, made once (the shipped level's floods and lines take a while). */
const SURVEYS = new Map<string, Survey>();
function surveyOf(file: string): Survey {
  let s = SURVEYS.get(file);
  if (s === undefined) SURVEYS.set(file, (s = survey(load(file))));
  return s;
}
/** Per level: other suites run beside this one. */
const LEVEL_TIMEOUT_MS = 60_000;

describe('every creature the player can hurt dies where its drop can be taken', () => {
  it('the premise: the player reaches within the take radius of every point of a cell it can stand in', () => {
    expect(PLAYER_RADIUS * Math.SQRT2).toBeLessThan(PLAYER_RADIUS + PICKUP_RADIUS);
    // A creature's body needs at least the player's room: the player fits in any cell a creature fits in, so only
    // reach, never size, keeps the player out of a creature's cell.
    expect(CREATURE_RADIUS).toBeGreaterThanOrEqual(PLAYER_RADIUS);
    expect(CREATURE_HEIGHT).toBeGreaterThanOrEqual(PLAYER_HEIGHT);
  });

  it('levels/ holds the four levels this test was written against, and any added since', () => {
    expect(LEVEL_FILES).toEqual(expect.arrayContaining(['alloc-range.txt', 'bakeoff.txt', 'stress-arena.txt', 'typesetter-test.txt']));
  });

  it.each(LEVEL_FILES)('%s: no line of fire reaches a cell a creature can stand in and the player cannot', { timeout: LEVEL_TIMEOUT_MS }, (file) => {
    const s = surveyOf(file);
    expect(s.fire, `${file}: lines of fire into cells out of the player's reach`).toEqual([]);
  });

  it('typesetter-test.txt: the crowd pen’s 7 are the only creatures out of reach, held in its interior, under a sill no line of fire crosses', { timeout: LEVEL_TIMEOUT_MS }, () => {
    const lv = load('typesetter-test.txt');
    const crowd = lv.scenes.find((sc) => sc.name === 'crowd')!;
    const creatures = lv.things.filter((t) => CREATURES.includes(t.kind));
    const penned = creatures.flatMap((t, i) => (t.x >= crowd.x0 && t.x < crowd.x1 + 1 && t.y >= crowd.y0 && t.y < crowd.y1 + 1 ? [i] : []));
    const s = surveyOf('typesetter-test.txt');
    expect(penned).toHaveLength(7);
    expect(s.apart).toEqual(penned);
    expect(creatures.length - s.apart.length).toBe(19);
    // The cells out of reach are the pen's floor inside its sill, all of it, the sill excluded.
    expect(s.theirs).toHaveLength((crowd.x1 - crowd.x0 - 1) * (crowd.y1 - crowd.y0 - 1));
    for (const [x, y] of s.theirs) {
      expect(x > crowd.x0 && x < crowd.x1 && y > crowd.y0 && y < crowd.y1, `cell ${x},${y}`).toBe(true);
      expect(lv.grid.floorH[y * lv.grid.w + x]).toBe(0);
    }
    expect(s.fire).toEqual([]);
  });
});

describe('the planted levels (the controls)', () => {
  /** A room 12 by 7 cells inside, the player at its west end facing east, and `things` added. */
  const room = (floor: string[], things: string[], extra: Partial<Spec> = {}): Level =>
    level({ plan: ['#'.repeat(14), ...Array.from({ length: 7 }, () => `#${'.'.repeat(12)}#`), '#'.repeat(14)], floor, things: ['player 1.5 4.5 0', ...things], ...extra });
  const SOLID = '0'.repeat(14);
  /** A floor row: the open cells at 0, with `marks` (x: digit) raised. */
  const row = (marks: Record<number, string> = {}): string => [...SOLID].map((d, x) => marks[x] ?? d).join('');

  it('the heights the controls rest on: a 2-digit sill is too high to climb and under the eye; a 3-digit one is over it', () => {
    expect(8).toBeGreaterThan(STEP_HEIGHT);
    expect(8).toBeLessThan(EYE_HEIGHT);
    expect(12).toBeGreaterThan(EYE_HEIGHT);
    expect(CREATURE_HEIGHT / 2).toBeLessThan(8);
  });

  /** A pen of one floor cell at (9, 4) inside a sill ring two cells thick, of `digit`, with a gunner in it. */
  function pen(digit: string): Level {
    const ring = (x0: number, x1: number): Record<number, string> => Object.fromEntries(Array.from({ length: x1 - x0 + 1 }, (_, k) => [x0 + k, digit]));
    const full = row(ring(7, 11));
    const sides = row({ ...ring(7, 8), ...ring(10, 11) });
    return room([SOLID, row(), full, full, sides, full, full, row(), SOLID], ['gunner 9.5 4.5 180']);
  }

  it('fails: a creature behind a sill the player cannot climb, which a shell at the eye flies over (the rifle’s line to its middle is blocked)', () => {
    const s = survey(pen('2'));
    expect(s.apart).toEqual([0]);
    expect(s.theirs).toEqual([[9, 4]]);
    expect(s.fire).toHaveLength(1);
    expect(s.fire[0]).toMatchObject({ cell: [9, 4], creature: 0, rifle: null });
    expect(s.fire[0]!.shell).not.toBeNull();
  });

  it('passes: the same pen behind a sill over the eye, which no line of fire crosses (the shipped crowd pen’s case)', () => {
    const s = survey(pen('3'));
    expect(s.apart).toEqual([0]);
    expect(s.theirs).toEqual([[9, 4]]);
    expect(s.fire).toEqual([]);
  });

  it('fails: a creature on a ledge above STEP_HEIGHT, in the rifle’s line from below (a level shell passes under its feet)', () => {
    const ledge = row(Object.fromEntries([9, 10, 11, 12].map((x) => [x, '3'])));
    const s = survey(room([SOLID, ...Array.from({ length: 7 }, () => ledge), SOLID], ['gunner 11.5 4.5 180']));
    expect(s.apart).toEqual([0]);
    expect(s.fire.length).toBeGreaterThan(0);
    expect(s.fire.every((f) => f.shell === null)).toBe(true);
    expect(s.fire.some((f) => f.cell[0] === 11 && f.cell[1] === 4 && f.rifle !== null)).toBe(true);
  });

  it('passes: the same ledge with a lift up to it, which the player rides', () => {
    const ledge = row(Object.fromEntries([9, 10, 11, 12].map((x) => [x, '3'])));
    const lift = row({ 8: '3', 9: '3', 10: '3', 11: '3', 12: '3' });
    const tags = ['.'.repeat(14), ...Array.from({ length: 7 }, (_, y) => (y === 3 ? `${'.'.repeat(8)}~${'.'.repeat(5)}` : '.'.repeat(14))), '.'.repeat(14)];
    const lv = room([SOLID, ledge, ledge, ledge, lift, ledge, ledge, ledge, SOLID], ['gunner 11.5 4.5 180'], { tags });
    expect(worldsOf(lv)).toHaveLength(2);
    const s = survey(lv);
    expect(s.apart).toEqual([]);
    expect(s.fire).toEqual([]);
  });

  /** Two rooms split by a wall at x = 5, with a window (a sill and a lintel no body fits through) at (5, 5), and a door at (5, 2) when `door`. */
  function rooms(door: boolean): Level {
    const plan = ['#'.repeat(14), ...Array.from({ length: 7 }, (_, y) => (y === 1 && door) || y === 4 ? `#....${'.'}.......#` : `#....#.......#`), '#'.repeat(14)];
    const floor = plan.map((r, y) => [...r].map((ch, x) => (ch === '#' ? '0' : x === 5 && y === 5 ? '2' : '0')).join(''));
    const ceil = plan.map((r, y) => [...r].map((ch, x) => (ch === '#' ? '0' : x === 5 && y === 5 ? '4' : '8')).join(''));
    const tags = plan.map((r, y) => [...r].map((_, x) => (door && x === 5 && y === 2 ? '=' : '.')).join(''));
    return level({ plan, floor, ceil, tags, things: ['player 1.5 5.5 0', 'gunner 9.5 5.5 180'] });
  }

  it('fails: a creature behind a window the player cannot pass, in both lines of fire through it', () => {
    const s = survey(rooms(false));
    expect(s.apart).toEqual([0]);
    const at = s.fire.find((f) => f.cell[0] === 9 && f.cell[1] === 5);
    expect(at?.rifle).not.toBeNull();
    expect(at?.shell).not.toBeNull();
  });

  it('passes: the same rooms with a door between them, which the player opens', () => {
    const s = survey(rooms(true));
    expect(s.apart).toEqual([]);
    expect(s.theirs).toEqual([]);
    expect(s.fire).toEqual([]);
  });
});
