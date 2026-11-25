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
// and on every pickup row of the 8 committed replays, on every tick.

import { describe, expect, it } from 'vitest';
import { parseLevel, type Level } from '../../src/core/level/format.ts';
import { isClosed } from '../../src/core/render/contracts.ts';
import { expandReplay } from '../../src/core/replay/format.ts';
import { createSim, stepSim, type Sim } from '../../src/core/sim/state.ts';
import { createWorld, floorUnder, floorUnderIn, type World } from '../../src/core/sim/world.ts';
import { CREATURE_RADIUS, PICKUP_RADIUS, PLAYER_RADIUS, PROJECTILE_RADIUS } from '../../src/core/tuning.ts';
import { level as levelText, replay, REPLAY_NAMES, REPLAY_TIMEOUT_MS } from '../determinism/shared.ts';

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
