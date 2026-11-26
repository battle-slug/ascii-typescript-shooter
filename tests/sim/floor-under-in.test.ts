// The pickup view's floor height through a slot (sim/world.ts floorUnderIn,
// sim/actors.ts fillPickupView). fillPickupView writes each pickup's z, the
// highest open floor under it, on every tick, and code that runs every tick
// passes no double to a call (docs/agents.md, "Allocation check": the JIT
// boxes one whenever it does not inline the call). So floorUnderIn reads the
// circle's x, y and radius from f[0], f[1] and f[2], and floorUnder, which
// takes them as arguments for its callers at load and on a lift's move, is its
// wrapper. Both give exactly what floorUnder gave before, its body kept
// verbatim below as the reference: on 10,000 seeded circles over the four
// levels, with their doors and lifts at rest, part-way and all the way moved,
// and on every pickup row of the committed replays, on every tick.
//
// No closed cell of those worlds has a floor above 0, so there a closed cell's
// floor could never raise a result. So 10,000 more circles stand beside the
// closed cells of the same worlds with each given a raised floor, still closed
// (a shut door over a sill, a solid cell given a floor): the closed cell's
// floor never counts, and on hundreds of them it would be the result if it
// did. And no pickup row of the replays stands within reach of a raised floor,
// so a corridor with a step up holds level pickups and drops 0.01 within
// PICKUP_RADIUS of the step's edge, which stand on the step, and 0.01 beyond
// it, which stand on the floor below: fillPickupView's slot holds
// PICKUP_RADIUS, for both loops.

import { describe, expect, it } from 'vitest';
import { HEIGHT_PER_DIGIT, parseLevel, type Level } from '../../src/core/level/format.ts';
import { isClosed } from '../../src/core/render/contracts.ts';
import { expandReplay } from '../../src/core/replay/format.ts';
import { CreatureState, fillPickupView } from '../../src/core/sim/actors.ts';
import { createSim, stepSim, type Sim } from '../../src/core/sim/state.ts';
import { createWorld, floorUnder, floorUnderIn, type World } from '../../src/core/sim/world.ts';
import { CREATURE_RADIUS, PICKUP_RADIUS, PLAYER_RADIUS, PROJECTILE_RADIUS } from '../../src/core/tuning.ts';
import { level as levelText, replay, REPLAY_NAMES, REPLAY_TIMEOUT_MS } from '../determinism/shared.ts';
import { level as sceneLevel } from '../render/scene.ts';

/** sim/world.ts overlaps, verbatim: whether the circle overlaps cell (cx, cy) by more than touching. */
function overlaps(x: number, y: number, r: number, cx: number, cy: number): boolean {
  const px = x < cx ? cx : x > cx + 1 ? cx + 1 : x;
  const py = y < cy ? cy : y > cy + 1 ? cy + 1 : y;
  const dx = x - px;
  const dy = y - py;
  return dx * dx + dy * dy < r * r;
}

/** floorUnder's body before the slot, verbatim: the highest open floor under a circle (0 if it overlaps no open cell). */
function reference(world: World, x: number, y: number, r: number): number {
  const g = world.grid;
  let top = 0;
  for (let cy = Math.floor(y - r); cy <= Math.floor(y + r); cy++) {
    for (let cx = Math.floor(x - r); cx <= Math.floor(x + r); cx++) {
      if (cx < 0 || cy < 0 || cx >= g.w || cy >= g.h || !overlaps(x, y, r, cx, cy)) continue;
      const i = cy * g.w + cx;
      if (!isClosed(g, i) && (g.floorH[i] ?? 0) > top) top = g.floorH[i] ?? 0;
    }
  }
  return top;
}

/** The reference without its closed-cell test: the highest floor under a circle, closed cells' too. */
function everyFloor(world: World, x: number, y: number, r: number): number {
  const g = world.grid;
  let top = 0;
  for (let cy = Math.floor(y - r); cy <= Math.floor(y + r); cy++) {
    for (let cx = Math.floor(x - r); cx <= Math.floor(x + r); cx++) {
      if (cx < 0 || cy < 0 || cx >= g.w || cy >= g.h || !overlaps(x, y, r, cx, cy)) continue;
      if ((g.floorH[cy * g.w + cx] ?? 0) > top) top = g.floorH[cy * g.w + cx] ?? 0;
    }
  }
  return top;
}

const LEVEL_IDS = ['alloc-range', 'bakeoff', 'stress-arena', 'typesetter-test'] as const;

function load(id: string): Level {
  const r = parseLevel(levelText(id));
  if (!r.ok) throw new Error(`${id}: ${r.reason}`);
  return r.level;
}

/** The level's world with every door and lift moved `part` of the way from rest (0 at rest: doors shut, lifts up). */
function moved(lv: Level, part: number): World {
  const w = createWorld(lv);
  for (const m of w.movers) {
    for (let k = 0; k < m.cells.length; k++) {
      const i = m.cells[k]!;
      const rest = m.rest[k]!;
      const to = Math.round(rest + (m.away[k]! - rest) * part);
      if (m.kind === 'door') w.grid.ceilH[i] = to;
      else w.grid.floorH[i] = to;
    }
  }
  return w;
}

/** `w` with every closed cell's floor raised to 1-8 digits (4-32 units, by cell), still closed: its ceiling stays at most its floor. */
function closedRaised(w: World): World {
  const g = w.grid;
  for (let i = 0; i < g.w * g.h; i++) if (isClosed(g, i)) g.floorH[i] = Math.max(g.floorH[i] ?? 0, HEIGHT_PER_DIGIT * (1 + (i % 8)));
  return w;
}

/** The closed cells of `w` beside an open one (4-neighbours): where a circle can overlap both. */
function closedBesideOpen(w: World): number[] {
  const g = w.grid;
  const open = (x: number, y: number): boolean => x >= 0 && y >= 0 && x < g.w && y < g.h && !isClosed(g, y * g.w + x);
  const out: number[] = [];
  for (let i = 0; i < g.w * g.h; i++) {
    const x = i % g.w;
    const y = Math.floor(i / g.w);
    if (isClosed(g, i) && (open(x - 1, y) || open(x + 1, y) || open(x, y - 1) || open(x, y + 1))) out.push(i);
  }
  return out;
}

describe('floorUnderIn: the highest open floor under a circle, its x, y and radius in a slot', () => {
  it('equals floorUnder before the slot, and so does floorUnder, on 10,000 seeded circles over the four levels', () => {
    const worlds = LEVEL_IDS.flatMap((id) => [0, 0.5, 1].map((part) => moved(load(id), part)));
    // Per world, its open cells over floor 0: the stairs, ledges, sills and lifts.
    const raisedCells = worlds.map((w) => [...w.grid.floorH.keys()].filter((i) => !isClosed(w.grid, i) && w.grid.floorH[i]! > 0));
    const withRaised = worlds.flatMap((_, k) => (raisedCells[k]!.length > 0 ? [k] : []));
    const radii = [PICKUP_RADIUS, PLAYER_RADIUS, CREATURE_RADIUS, PROJECTILE_RADIUS, 0, 0.5, 1.25];
    let seed = 20261125;
    const rnd = (): number => (seed = (Math.imul(seed, 1103515245) + 12345) >>> 0) / 2 ** 32;
    const f = new Float64Array(3);
    let raised = 0;
    let nextToClosed = 0;
    let offGrid = 0;
    let mismatches = 0;
    let first = '';
    let slotWritten = 0;
    expect(withRaised.length).toBeGreaterThan(0);
    for (let n = 0; n < 10_000; n++) {
      // A quarter of the circles stand beside a raised floor, where the highest floor under them changes.
      const beside = n % 4 === 1;
      const k = beside ? withRaised[n % withRaised.length]! : n % worlds.length;
      const w = worlds[k]!;
      const g = w.grid;
      const r = n % 3 === 0 ? rnd() * 1.5 : radii[Math.floor(rnd() * radii.length)]!;
      let x: number;
      let y: number;
      if (beside) {
        const cells = raisedCells[k]!;
        const c = cells[Math.floor(rnd() * cells.length)]!;
        x = (c % g.w) - 1 + rnd() * 3;
        y = Math.floor(c / g.w) - 1 + rnd() * 3;
      } else if (rnd() < 0.4) {
        // A radius from a cell's edge, give or take a hair: where an overlap starts or stops.
        const e = (rnd() < 0.5 ? r : 1 - r) + (rnd() - 0.5) * 1e-9;
        x = Math.floor(rnd() * g.w) + (rnd() < 0.5 ? e : rnd());
        y = Math.floor(rnd() * g.h) + (rnd() < 0.5 ? e : rnd());
      } else {
        x = -1.5 + rnd() * (g.w + 3);
        y = -1.5 + rnd() * (g.h + 3);
      }
      const want = reference(w, x, y, r);
      f[0] = x;
      f[1] = y;
      f[2] = r;
      const got = floorUnderIn(w, f);
      if (f[0] !== x || f[1] !== y || f[2] !== r) slotWritten++;
      const wrapped = floorUnder(w, x, y, r);
      if ((got !== want || wrapped !== want) && mismatches++ === 0) first = `(${x}, ${y}, r ${r}): ${got} and ${wrapped}, want ${want}`;
      if (want > 0) raised++;
      if (x - r < 0 || y - r < 0 || x + r >= g.w || y + r >= g.h) offGrid++;
      let closed = false;
      for (let cy = Math.floor(y - r); cy <= Math.floor(y + r); cy++)
        for (let cx = Math.floor(x - r); cx <= Math.floor(x + r); cx++)
          if (cx >= 0 && cy >= 0 && cx < g.w && cy < g.h && overlaps(x, y, r, cx, cy) && isClosed(g, cy * g.w + cx)) closed = true;
      if (closed) nextToClosed++;
    }
    expect(mismatches, first).toBe(0);
    // The inputs reach every branch, hundreds of times each.
    expect(raised).toBeGreaterThan(300);
    expect(nextToClosed).toBeGreaterThan(300);
    expect(offGrid).toBeGreaterThan(300);
    // floorUnderIn only reads its slot.
    expect(slotWritten).toBe(0);
  });

  it('never counts a closed cell’s floor: on 10,000 seeded circles beside the closed cells of the same worlds, each given a raised floor and still closed, floorUnderIn and floorUnder equal the reference, and on hundreds the closed cell’s floor would be the highest under the circle', () => {
    const worlds = LEVEL_IDS.flatMap((id) => [0, 0.5, 1].map((part) => closedRaised(moved(load(id), part))));
    const beside = worlds.map(closedBesideOpen);
    for (const [k, w] of worlds.entries()) {
      expect(beside[k]!.length, `world ${k}: closed cells beside open ones`).toBeGreaterThan(0);
      expect(beside[k]!.every((i) => isClosed(w.grid, i) && w.grid.floorH[i]! > 0), `world ${k}: each still closed, over floor 0`).toBe(true);
    }
    const radii = [PICKUP_RADIUS, PLAYER_RADIUS, CREATURE_RADIUS, PROJECTILE_RADIUS, 0, 0.5, 1.25];
    let seed = 20261126;
    const rnd = (): number => (seed = (Math.imul(seed, 1103515245) + 12345) >>> 0) / 2 ** 32;
    const f = new Float64Array(3);
    let decided = 0;
    let mismatches = 0;
    let first = '';
    for (let n = 0; n < 10_000; n++) {
      const k = n % worlds.length;
      const w = worlds[k]!;
      const g = w.grid;
      const cells = beside[k]!;
      const c = cells[Math.floor(rnd() * cells.length)]!;
      const r = n % 3 === 0 ? rnd() * 1.5 : radii[Math.floor(rnd() * radii.length)]!;
      const x = (c % g.w) - 1 + rnd() * 3;
      const y = Math.floor(c / g.w) - 1 + rnd() * 3;
      const want = reference(w, x, y, r);
      f[0] = x;
      f[1] = y;
      f[2] = r;
      const got = floorUnderIn(w, f);
      const wrapped = floorUnder(w, x, y, r);
      if ((got !== want || wrapped !== want) && mismatches++ === 0) first = `world ${k}, (${x}, ${y}, r ${r}): ${got} and ${wrapped}, want ${want}`;
      if (everyFloor(w, x, y, r) !== want) decided++;
    }
    expect(mismatches, first).toBe(0);
    // The closed-cell test decides hundreds of them: without it, the closed cell's floor would be the result.
    expect(decided).toBeGreaterThan(300);
  });

  it.each(REPLAY_NAMES)('%s: every pickup row on every tick stands on floorUnder’s height before the slot', { timeout: REPLAY_TIMEOUT_MS }, (name) => {
    const rp = replay(name);
    const s: Sim = createSim(load(rp.header.level), rp.header.seed);
    let rows = 0;
    let mismatches = 0;
    let first = '';
    const check = (): void => {
      const v = s.pickups;
      for (let k = 0; k < v.count; k++) {
        rows++;
        const want = reference(s.world, v.x[k]!, v.y[k]!, PICKUP_RADIUS) / 16;
        if (v.z[k] !== want && mismatches++ === 0) first = `tick ${s.tick}, row ${k}: ${v.z[k]}, want ${want}`;
      }
    };
    check();
    for (const x of expandReplay(rp)) {
      stepSim(s, x);
      check();
    }
    expect(mismatches, first).toBe(0);
    expect(rows).toBeGreaterThan(0);
  });
});

describe('fillPickupView: each row stands on the highest open floor within PICKUP_RADIUS of its point', () => {
  // A corridor, x 1-8 on row 1, whose cells from x STEP on are a step up: floor digit 4, a cell over the ones before.
  const STEP = 5;
  const STEP_Z = (4 * HEIGHT_PER_DIGIT) / 16;
  /** On the corridor's row, 0.01 within PICKUP_RADIUS of the step's edge, and 0.01 beyond it (the level text's 3 decimals). */
  const NEAR = Number((STEP - PICKUP_RADIUS + 0.01).toFixed(3));
  const FAR = Number((STEP - PICKUP_RADIUS - 0.01).toFixed(3));
  const corridor = (): Sim =>
    createSim(
      sceneLevel({
        plan: ['##########', '#........#', '##########'],
        floor: ['0000000000', '0000044440', '0000000000'],
        ceil: ['0000000000', '0888888880', '0000000000'],
        things: ['player 1.5 1.5 0', `ammo ${NEAR} 1.5`, `ammo ${FAR} 1.5`, 'gunner 2.5 1.5 0', 'gunner 3.5 1.5 0'],
      }),
      1,
    );

  it('a level pickup and a drop 0.01 within PICKUP_RADIUS of a step up stand on the step, and 0.01 beyond it on the floor below: a radius 0.01 off either way moves one of them', () => {
    expect(STEP - NEAR).toBeCloseTo(PICKUP_RADIUS - 0.01, 9);
    expect(STEP - FAR).toBeCloseTo(PICKUP_RADIUS + 0.01, 9);
    const s = corridor();
    const v = s.pickups;
    expect(v.count).toBe(2);
    expect([...v.x.subarray(0, 2), ...v.y.subarray(0, 2)]).toEqual([NEAR, FAR, 1.5, 1.5]);
    expect([...v.z.subarray(0, 2)], 'the level pickups: on the step, then on the floor below').toEqual([STEP_Z, 0]);
    // The two gunners dead by hand at the same two points: their drops are the view's next rows.
    for (const [i, x] of [NEAR, FAR].entries()) {
      s.act.cState[i] = CreatureState.dead;
      s.act.dX[i] = x;
      s.act.dY[i] = 1.5;
    }
    fillPickupView(s.act, s.world, v);
    expect(v.count).toBe(4);
    expect([...v.x.subarray(2, 4)]).toEqual([NEAR, FAR]);
    expect([...v.z.subarray(0, 4)], 'the drops too').toEqual([STEP_Z, 0, STEP_Z, 0]);
    // Each is the reference's height at PICKUP_RADIUS.
    for (let k = 0; k < v.count; k++) expect(v.z[k], `row ${k}`).toBe(reference(s.world, v.x[k]!, v.y[k]!, PICKUP_RADIUS) / 16);
  });
});
