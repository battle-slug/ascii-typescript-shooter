// Every creature the player can hurt along a line of fire (the rifle, a shell,
// the fist) dies where its drop can be taken (origin R24, at the user's
// request: a killed creature drops ammo where it fell). A drop is taken in 2D,
// as a level pickup is, within PLAYER_RADIUS + PICKUP_RADIUS of the death
// point (sim/actors.ts takePickups). No sim rule moves or credits a drop the
// player cannot reach, so each level keeps every creature the player can hurt
// along a line of fire where the player can go, and this test checks every
// level in levels/:
//
// - the cells the player can stand in: a flood from the player thing's cell
//   with the real moveBody (sim/world.ts), cell centre to cell centre in
//   PLAYER_WALK_PER_TICK steps, with every door open and every lift at both
//   heights (a lift carries what stands on it up or down, and a switch can
//   move it while the player is elsewhere): tests/level/reach.ts, which
//   tests/level/keys.test.ts shares;
// - the cells a creature can stand in: the same flood from each creature
//   thing's cell, with a creature's body;
// - each cell a creature can stand in but the player cannot reach must be out
//   of the player's line of fire from every cell the player can stand in, in
//   both lift heights: the rifle's line (from the eye, EYE_HEIGHT over the
//   player's floor, to the creature's mid-height: sim/actors.ts aimTarget's
//   line of sight) and a shell's level flight (a launcher shot with no aim
//   target flies level at the eye, and hits a creature whose height spans it),
//   from the centre and the four inner corners of each cell (a body's radius
//   in from its edges) to a creature at the same five points of its cell. The
//   fist strikes only the rifle's aim target (sim/actors.ts strike), so it
//   reaches no creature the rifle's line does not.
//
// A bomb's blast is no line of fire (R24, at the user's request: "all
// creatures are wiped in a reasonable distance"): every live creature within
// BOMB_RADIUS of the burst dies, whatever stands between, so a creature it
// kills can lie where its drop cannot be taken. On the shipped level those are
// the crowd pen's 7: all 26 creatures can die, their drops add up to 260
// rounds, and the pen's 70 can never be taken. What this test holds of the
// bomb is where it bursts, on every level: every bomb the player can throw,
// from where the player can stand, bursts on a floor the player can reach
// (bombSurvey, solved as stepProjectiles flies a bomb, and checked against
// it), and the cells only creatures stand in that a burst reaches are pinned:
// on the shipped level, the pen's 24, from bursts in its room and doorways.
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
// So for the bomb: a sill under the eye, which a thrown bomb flies over to
// burst on it or behind it, fails; the sill over the eye keeps every bomb out
// of the pen, though not its blast, and passes.

import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { parseLevel, type Level, type ThingKind } from '../../src/core/level/format.ts';
import { BAM_TURN } from '../../src/core/math/angle.ts';
import { detSinCos } from '../../src/core/math/detrig.ts';
import { stepProjectiles } from '../../src/core/sim/actors.ts';
import { lineOfSight, LOS_SLOTS, LOS_X0, LOS_X1, LOS_Y0, LOS_Y1, LOS_Z0, LOS_Z1 } from '../../src/core/sim/los.ts';
import { createSim, type Sim } from '../../src/core/sim/state.ts';
import { createWorld, type World } from '../../src/core/sim/world.ts';
import {
  AMMO_DROP,
  BOMB_FALL,
  BOMB_RADIUS,
  BOMB_SPEED,
  CREATURE_HEIGHT,
  CREATURE_RADIUS,
  EYE_HEIGHT,
  PICKUP_RADIUS,
  PLAYER_HEIGHT,
  PLAYER_RADIUS,
  PROJECTILE_STEP,
  PROJECTILE_TTL_TICKS,
  STEP_HEIGHT,
} from '../../src/core/tuning.ts';
import { level, type Spec } from '../render/scene.ts';
import { fits, flood, worldsOf } from './reach.ts';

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

/** The yaws the bomb survey sweeps from each spot: on the shipped level the same cells as 360 and 720 (measured). */
const BOMB_YAWS = 180;

/**
 * A bomb's flight (sim/actors.ts stepProjectiles), solved for every start vz in (lo, hi] at once: thrown from (x0, y0)
 * at height `eye` along `yaw` (the sim's own detSinCos) at BOMB_SPEED, after substep m of the k-th tick of its flight a
 * bomb thrown at vz0 is at a + b·vz0, with a = eye − BOMB_FALL·((k − 1)k/2 + k·m/steps) and b = k − 1 + m/steps (the
 * sim's sum of vz − BOMB_FALL·k, a substep at a time), so each cell's open span, floorH < z < ceilH, passes an interval
 * of vz0, and those still in flight shrink to one. At each substep where some of them stop, `burst` gets the point they
 * burst on and its cell: in their own cell, the floor met there; stopped by the cell they move into (a wall, a shut
 * door, a riser, off the grid), the point they came from, in that cell's foot, where they fall and burst.
 */
function flight(g: World['grid'], x0: number, y0: number, eye: number, yaw: number, lo: number, hi: number, burst: (x: number, y: number, cell: number) => void, sc: Float64Array): void {
  detSinCos(yaw, BAM_TURN, sc);
  const vx = sc[1]! * BOMB_SPEED;
  const vy = sc[0]! * BOMB_SPEED;
  const steps = Math.max(1, Math.ceil(Math.sqrt(vx * vx + vy * vy) / PROJECTILE_STEP));
  let x = x0;
  let y = y0;
  let prev = Math.floor(y0) * g.w + Math.floor(x0);
  let px = x0;
  let py = y0;
  for (let k = 1; lo < hi; k++) {
    for (let m = 1; m <= steps && lo < hi; m++) {
      x += vx / steps;
      y += vy / steps;
      const cx = Math.floor(x);
      const cy = Math.floor(y);
      const i = cy * g.w + cx;
      const out = cx < 0 || cy < 0 || cx >= g.w || cy >= g.h;
      const a = eye - BOMB_FALL * (((k - 1) * k) / 2 + (k * m) / steps);
      const b = k - 1 + m / steps;
      const floorAt = out ? Infinity : (g.floorH[i]! - a) / b;
      const ceilAt = out ? -Infinity : (g.ceilH[i]! - a) / b;
      // Those at or under this cell's floor (vz0 <= floorAt) or at or over its ceiling (vz0 >= ceilAt) stop here.
      if (Math.min(hi, floorAt) > lo || Math.max(lo, ceilAt) < hi || (ceilAt <= hi && ceilAt > lo)) {
        if (out || i !== prev) burst(px, py, prev);
        else burst(x, y, i);
      }
      lo = Math.max(lo, floorAt);
      hi = Math.min(hi, ceilAt);
      prev = i;
      px = x;
      py = y;
    }
  }
}

interface Bursts {
  /** The cells the player can reach. */
  readonly reach: number;
  /** The throws surveyed: the five spots of every cell the player can stand in, BOMB_YAWS yaws each, in every world. */
  readonly throws: number;
  /** The cells [x, y] a bomb bursts in, and those of them the player cannot reach. */
  readonly cells: readonly (readonly [number, number])[];
  readonly out: readonly (readonly [number, number])[];
  /** The cells a bomb bursts in on a floor lower than the throw's: it fell over a ledge. */
  readonly ledge: readonly (readonly [number, number])[];
  /** The cells only creatures can stand in; those a burst's blast reaches; and the cells of those bursts. */
  readonly theirs: readonly (readonly [number, number])[];
  readonly into: readonly (readonly [number, number])[];
  readonly from: readonly (readonly [number, number])[];
}

/**
 * Every bomb the player can throw on a level, and where it bursts: from the eye (EYE_HEIGHT over the floor) at the five
 * spots of every cell the player can stand in, along BOMB_YAWS yaws, with every start vz playerFire can give (any
 * vz0 <= 0: a throw never rises), in the level as it starts (doors shut, lifts at rest) and in each world of the flood
 * (every door open, every lift up and down): flight(), from (−∞, 0] (a hair over 0, for the float wiggle of a flat
 * throw's summed heights against the closed form, a flight that grazes a floor exactly). A burst point within
 * BOMB_RADIUS of one of the five spots (a creature's radius in) of a cell only creatures can stand in reaches that cell.
 */
function bombSurvey(lv: Level): Bursts {
  const flooded = worldsOf(lv);
  const worlds = [createWorld(lv), ...flooded];
  const W = flooded[0]!.grid.w;
  const H = flooded[0]!.grid.h;
  const cellOf = (x: number, y: number): number => Math.floor(y) * W + Math.floor(x);
  const player = lv.things.find((t) => t.kind === 'player')!;
  const mine = new Uint8Array(W * H);
  flood(flooded, cellOf(player.x, player.y), PLAYER_RADIUS, PLAYER_HEIGHT, mine);
  const reached = new Uint8Array(W * H);
  for (const t of lv.things) if (CREATURES.includes(t.kind)) flood(flooded, cellOf(t.x, t.y), CREATURE_RADIUS, CREATURE_HEIGHT, reached);
  const theirs = reached.map((v, c) => (v === 1 && mine[c] !== 1 ? 1 : 0));
  const targets: (readonly [number, number, number])[] = [];
  for (let c = 0; c < W * H; c++) if (theirs[c] === 1) for (const [ox, oy] of spots(CREATURE_RADIUS)) targets.push([(c % W) + ox, Math.floor(c / W) + oy, c]);
  // Their box, widened by the blast's reach: a burst outside it reaches none of them.
  const R = BOMB_RADIUS;
  let [bx0, by0, bx1, by1] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const [x, y] of targets) [bx0, by0, bx1, by1] = [Math.min(bx0, x - R), Math.min(by0, y - R), Math.max(bx1, x + R), Math.max(by1, y + R)];
  const burstIn = new Uint8Array(W * H);
  const ledge = new Uint8Array(W * H);
  const into = new Uint8Array(W * H);
  const from = new Uint8Array(W * H);
  // A burst point in the box is judged once per world and 1/100 of a cell (the first there), not once per throw.
  const judged = new Set<number>();
  const sc = new Float64Array(2);
  let throws = 0;
  worlds.forEach((w, wk) => {
    const g = w.grid;
    for (let c = 0; c < W * H; c++) {
      if (mine[c] !== 1 || !fits(w, c, PLAYER_HEIGHT)) continue;
      const floor = g.floorH[c]!;
      const burst = (x: number, y: number, cell: number): void => {
        burstIn[cell] = 1;
        if (g.floorH[cell]! < floor) ledge[cell] = 1;
        if (x < bx0 || x > bx1 || y < by0 || y > by1) return;
        const key = (wk * H * 100 + Math.round(y * 100)) * W * 100 + Math.round(x * 100);
        if (judged.has(key)) return;
        judged.add(key);
        for (const [tx, ty, tc] of targets) {
          if ((tx - x) * (tx - x) + (ty - y) * (ty - y) > R * R) continue;
          into[tc] = 1;
          from[cell] = 1;
        }
      };
      for (const [ox, oy] of spots(PLAYER_RADIUS)) {
        for (let d = 0; d < BOMB_YAWS; d++) {
          throws++;
          flight(g, (c % W) + ox, Math.floor(c / W) + oy, floor + EYE_HEIGHT, Math.round((d * BAM_TURN) / BOMB_YAWS), -Infinity, 1e-9, burst, sc);
        }
      }
    }
  });
  const cells = (a: Uint8Array): [number, number][] => [...a.keys()].filter((c) => a[c] === 1).map((c) => [c % W, Math.floor(c / W)]);
  return {
    reach: mine.reduce((n, v) => n + v, 0),
    throws,
    cells: cells(burstIn),
    out: cells(burstIn.map((v, c) => (v === 1 && mine[c] !== 1 ? 1 : 0))),
    ledge: cells(ledge),
    theirs: cells(theirs),
    into: cells(into),
    from: cells(from),
  };
}

/** Each level's bomb survey, made once. */
const BOMB_SURVEYS = new Map<string, Bursts>();
function bombSurveyOf(file: string): Bursts {
  let s = BOMB_SURVEYS.get(file);
  if (s === undefined) BOMB_SURVEYS.set(file, (s = bombSurvey(load(file))));
  return s;
}

/**
 * The burst of a bomb thrown from (x0, y0) at height `eye` along `yaw` at start vz `vz0`, as the sim flies it: a bomb
 * of the player's (fromPlayer 2) set in slot 0 of `sim`, its grid that of the world to fly in, and stepped by
 * stepProjectiles itself until it stops. [x, y, cell].
 */
function flown(sim: Sim, x0: number, y0: number, eye: number, yaw: number, vz0: number, sc: Float64Array): readonly [number, number, number] {
  const a = sim.act;
  detSinCos(yaw, BAM_TURN, sc);
  a.pAlive[0] = 1;
  a.pFromPlayer[0] = 2;
  a.pTtl[0] = PROJECTILE_TTL_TICKS;
  a.pDamage[0] = 0;
  a.pX[0] = x0;
  a.pY[0] = y0;
  a.pZ[0] = eye;
  a.pVX[0] = sc[1]! * BOMB_SPEED;
  a.pVY[0] = sc[0]! * BOMB_SPEED;
  a.pVZ[0] = vz0;
  for (let t = 0; t < PROJECTILE_TTL_TICKS; t++) {
    a.endN = 0;
    stepProjectiles(a, sim.world, sim.player.body, sim.bodies);
    if (a.endN > 0) return [a.endAt[0]!, a.endAt[1]!, Math.floor(a.endAt[1]!) * sim.world.grid.w + Math.floor(a.endAt[0]!)];
  }
  throw new Error('the bomb never burst');
}

describe('every creature the player can hurt along a line of fire dies where its drop can be taken', () => {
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

  it('typesetter-test.txt: the crowd pen’s 7 are the only creatures out of reach, held in its interior, under a sill no line of fire crosses (a bomb’s blast reaches them: below)', { timeout: LEVEL_TIMEOUT_MS }, () => {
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

describe('every bomb the player can throw bursts on a floor the player can reach', () => {
  it.each(LEVEL_FILES)('%s: from every spot the player can stand on, along every yaw of the sweep, at every start the throw can take, in every world, the bomb bursts on a floor the player can reach', { timeout: LEVEL_TIMEOUT_MS }, (file) => {
    const s = bombSurveyOf(file);
    expect(s.throws).toBeGreaterThan(0);
    expect(s.cells.length).toBeGreaterThan(0);
    expect(s.out, `${file}: bursts out of the player's reach`).toEqual([]);
  });

  it('typesetter-test.txt: bursts on all 1,844 cells the player can reach and on no other, 200 of them below a ledge the bomb fell over; the blast reaches the crowd pen’s 24 interior cells, the only cells only creatures stand in, from bursts on 92 cells within 3 of the pen (its room and two doorways): all 26 creatures can die, and the pen’s 7 drops, 70 rounds, can never be taken', { timeout: LEVEL_TIMEOUT_MS }, () => {
    const lv = load('typesetter-test.txt');
    const crowd = lv.scenes.find((sc) => sc.name === 'crowd')!;
    const s = bombSurveyOf('typesetter-test.txt');
    expect([s.reach, s.cells.length, s.out.length, s.ledge.length]).toEqual([1844, 1844, 0, 200]);
    // The pen's interior, its sill excluded.
    const inPen = ([x, y]: readonly [number, number]): boolean => x > crowd.x0 && x < crowd.x1 && y > crowd.y0 && y < crowd.y1;
    expect(s.theirs).toHaveLength((crowd.x1 - crowd.x0 - 1) * (crowd.y1 - crowd.y0 - 1));
    expect(s.theirs.every(inPen)).toBe(true);
    expect(s.into).toEqual(s.theirs);
    expect(s.from).toHaveLength(92);
    for (const [x, y] of s.from) expect(x >= crowd.x0 - 3 && x <= crowd.x1 + 3 && y >= crowd.y0 - 3 && y <= crowd.y1 + 3 && !inPen([x, y]), `burst cell ${x},${y}`).toBe(true);
    const creatures = lv.things.filter((t) => CREATURES.includes(t.kind));
    const penned = creatures.filter((t) => inPen([Math.floor(t.x), Math.floor(t.y)]));
    expect([creatures.length, penned.length, penned.length * AMMO_DROP]).toEqual([26, 7, 70]);
  });

  it.each(['alloc-range.txt', 'bakeoff.txt', 'stress-arena.txt'])('%s: no cell only creatures stand in, so no burst reaches one', { timeout: LEVEL_TIMEOUT_MS }, (file) => {
    expect(bombSurveyOf(file)).toMatchObject({ theirs: [], into: [], from: [] });
  });

  it('the survey flies a bomb as the sim does: on sampled throws on every level (every seventh cell the player can stand in, one of its spots, five yaws, five start vz from flat to steep, in each world), stepProjectiles bursts each where flight() does', { timeout: LEVEL_TIMEOUT_MS }, () => {
    const sc = new Float64Array(2);
    const bad: string[] = [];
    let n = 0;
    for (const file of LEVEL_FILES) {
      const lv = load(file);
      const flooded = worldsOf(lv);
      const W = flooded[0]!.grid.w;
      const player = lv.things.find((t) => t.kind === 'player')!;
      const mine = new Uint8Array(W * flooded[0]!.grid.h);
      flood(flooded, Math.floor(player.y) * W + Math.floor(player.x), PLAYER_RADIUS, PLAYER_HEIGHT, mine);
      for (const w of [createWorld(lv), ...flooded]) {
        const sim = createSim(lv, 1);
        sim.world.grid.floorH.set(w.grid.floorH);
        sim.world.grid.ceilH.set(w.grid.ceilH);
        for (let c = 0; c < mine.length; c += 7) {
          if (mine[c] !== 1 || !fits(w, c, PLAYER_HEIGHT)) continue;
          const [ox, oy] = spots(PLAYER_RADIUS)[c % 5]!;
          const [x0, y0, eye] = [(c % W) + ox, Math.floor(c / W) + oy, w.grid.floorH[c]! + EYE_HEIGHT];
          for (const turn of [0, 0.1, 0.35, 0.6, 0.85]) {
            const yaw = Math.round(((turn + c / 997) % 1) * BAM_TURN);
            for (const vz0 of [0, -0.0731, -0.2113, -0.6271, -1.9337]) {
              const solved: (readonly [number, number, number])[] = [];
              flight(w.grid, x0, y0, eye, yaw, vz0 - 1e-12, vz0, (x, y, cell) => solved.push([x, y, cell]), sc);
              const [x, y, cell] = flown(sim, x0, y0, eye, yaw, vz0, sc);
              n++;
              const same = solved.length === 1 && solved[0]![2] === cell && Math.abs(solved[0]![0] - x) < 1e-9 && Math.abs(solved[0]![1] - y) < 1e-9;
              if (!same && bad.length < 5) bad.push(`${file} cell ${c} yaw ${yaw} vz0 ${vz0}: solved ${JSON.stringify(solved)}, flown [${x}, ${y}, ${cell}]`);
            }
          }
        }
      }
    }
    expect(bad).toEqual([]);
    expect(n).toBeGreaterThan(30_000);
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

  it('fails for the bomb: the sill under the eye, which a bomb thrown from the room flies over, to burst on the sill ring or in the pen behind it: 25 cells out of reach', () => {
    const s = bombSurvey(pen('2'));
    expect(s.theirs).toEqual([[9, 4]]);
    expect(s.out).toHaveLength(25);
    expect(s.out.every(([x, y]) => x >= 7 && x <= 11 && y >= 2 && y <= 6)).toBe(true);
    expect(s.out).toContainEqual([9, 4]);
  });

  it('passes for the bomb: the sill over the eye keeps every bomb out of the pen, and its blast still reaches the penned cell from 29 cells outside (the shipped crowd pen’s case)', () => {
    const s = bombSurvey(pen('3'));
    expect(s.out).toEqual([]);
    expect(s.into).toEqual([[9, 4]]);
    expect(s.from).toHaveLength(29);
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
