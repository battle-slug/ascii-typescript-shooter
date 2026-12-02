import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { HEIGHT_PER_DIGIT, parseLevel, type Level } from '../../src/core/level/format.ts';
import { Tag } from '../../src/core/render/contracts.ts';
import { createWorld, floorUnder, isSolid, moveBody, MoverPhase, tickWorld, useCell, useTarget, type Body, type World } from '../../src/core/sim/world.ts';
import { DOOR_SPEED, LIFT_SPEED, LIFT_WAIT_TICKS, PLAYER_HEIGHT, PLAYER_RADIUS, STEP_HEIGHT, USE_REACH } from '../../src/core/tuning.ts';

interface Spec {
  plan: string[];
  floor?: string[];
  ceil?: string[];
  tags?: string[];
  things?: string[];
  links?: string[];
}

/** Builds level text; floor defaults to 0 and ceil to 8 on open cells. */
function level(s: Spec): Level {
  const solid = (c: string): boolean => c === '#' || c === '%' || c === ' ';
  const fill = (d: string): string[] => s.plan.map((row) => [...row].map((c) => (solid(c) ? '0' : d)).join(''));
  const text = [
    '#level format=v1 id=t',
    '[plan]',
    ...s.plan,
    '[floor]',
    ...(s.floor ?? fill('0')),
    '[ceil]',
    ...(s.ceil ?? fill('8')),
    ...(s.tags === undefined ? [] : ['[tags]', ...s.tags]),
    '[things]',
    ...(s.things ?? ['player 1.5 1.5']),
    ...(s.links === undefined ? [] : ['[links]', ...s.links]),
    '',
  ].join('\n');
  const r = parseLevel(text);
  if (!r.ok) throw new Error(`level: ${r.line}:${r.col}: ${r.reason}`);
  return r.level;
}

const body = (x: number, y: number, z = 0): Body => ({ x, y, z, radius: PLAYER_RADIUS, height: PLAYER_HEIGHT });
const cellAt = (w: World, x: number, y: number): number => y * w.grid.w + x;
const ticks = (w: World, n: number, bodies: Body[] = []): void => {
  for (let i = 0; i < n; i++) tickWorld(w, bodies);
};

const ROOM = ['########', '#......#', '#......#', '#......#', '########'];

describe('collision: a circle against the grid', () => {
  it('stops at a wall face, never inside it', () => {
    const w = createWorld(level({ plan: ROOM }));
    const b = body(2.5, 2.5);
    moveBody(w, b, 10, 0);
    expect(b.x).toBeLessThanOrEqual(7 - PLAYER_RADIUS);
    expect(b.x).toBeGreaterThan(7 - PLAYER_RADIUS - 1e-3);
    expect(b.y).toBe(2.5);
    moveBody(w, b, 0, -10);
    expect(b.y).toBeGreaterThanOrEqual(1 + PLAYER_RADIUS);
    expect(b.y).toBeLessThan(1 + PLAYER_RADIUS + 1e-3);
  });

  it('slides along a wall when moving into it at an angle', () => {
    const w = createWorld(level({ plan: ROOM }));
    const b = body(6.5, 2.5);
    moveBody(w, b, 1, 0.5);
    expect(b.x).toBeLessThanOrEqual(7 - PLAYER_RADIUS);
    expect(b.y).toBeCloseTo(3, 9);
  });

  it('cannot squeeze through a solid corner', () => {
    const w = createWorld(level({ plan: ['#####', '#.#.#', '##..#', '#####'] }));
    const b = body(1.5, 1.5);
    moveBody(w, b, 1, 1);
    expect(b.x).toBeLessThanOrEqual(2 - PLAYER_RADIUS);
    expect(b.y).toBeLessThanOrEqual(2 - PLAYER_RADIUS);
  });

  it('climbs steps up to STEP_HEIGHT and is stopped by a taller riser (a ledge)', () => {
    expect(HEIGHT_PER_DIGIT).toBeLessThanOrEqual(STEP_HEIGHT);
    expect(2 * HEIGHT_PER_DIGIT).toBeGreaterThan(STEP_HEIGHT);
    const w = createWorld(level({ plan: ['#######', '#.....#', '#######'], floor: ['0000000', '0012400', '0000000'], ceil: ['0000000', '0ccccc0', '0000000'] }));
    const b = body(1.5, 1.5);
    moveBody(w, b, 5, 0);
    expect(b.x).toBeLessThanOrEqual(4 - PLAYER_RADIUS);
    expect(b.x).toBeGreaterThan(4 - PLAYER_RADIUS - 1e-3);
    expect(b.z).toBe(2 * HEIGHT_PER_DIGIT);
    moveBody(w, b, -5, 0);
    expect(b.x).toBeCloseTo(1 + PLAYER_RADIUS, 2);
    expect(b.z).toBe(0);
  });

  it('is stopped by a ceiling lower than the body', () => {
    expect(3 * HEIGHT_PER_DIGIT).toBeLessThan(PLAYER_HEIGHT);
    const w = createWorld(level({ plan: ['######', '#....#', '######'], ceil: ['000000', '088380', '000000'] }));
    const b = body(1.5, 1.5);
    moveBody(w, b, 5, 0);
    expect(b.x).toBeLessThanOrEqual(3 - PLAYER_RADIUS);
  });

  it('floorUnder is the highest floor under the circle', () => {
    const w = createWorld(level({ plan: ['#####', '#...#', '#####'], floor: ['00000', '00100', '00000'] }));
    expect(floorUnder(w, 1.5, 1.5, PLAYER_RADIUS)).toBe(0);
    expect(floorUnder(w, 1.9, 1.5, PLAYER_RADIUS)).toBe(HEIGHT_PER_DIGIT);
  });
});

describe('doors', () => {
  const DOORWAY = { plan: ['#######', '#.....#', '#######'], tags: ['.......', '...=...', '.......'] };

  it('start closed (solid) without touching the parsed level', () => {
    const lv = level(DOORWAY);
    const w = createWorld(lv);
    const d = cellAt(w, 3, 1);
    expect(isSolid(w.grid, d)).toBe(true);
    expect(w.grid.ceilH[d]).toBe(w.grid.floorH[d]);
    expect(lv.grid.ceilH[d]).toBe(8 * HEIGHT_PER_DIGIT);
    const b = body(1.5, 1.5);
    moveBody(w, b, 5, 0);
    expect(b.x).toBeLessThanOrEqual(3 - PLAYER_RADIUS);
  });

  // A door, once opened, stays open for the rest of the session (origin R24, at the user's request: "The door once
  // opened by a player should never close"): it rises DOOR_SPEED a tick, and at its full travel it is open for good.
  it('open at DOOR_SPEED per tick, open for good at the full travel: 10,000 ticks on, with nobody in it, its ceiling has not moved', () => {
    const w = createWorld(level(DOORWAY));
    const d = cellAt(w, 3, 1);
    const m = w.movers[w.moverOf[d]!]!;
    const open = 8 * HEIGHT_PER_DIGIT;
    const travel = Math.ceil(open / DOOR_SPEED);
    expect(useCell(w, d, 0)).toBe(0);
    ticks(w, 1);
    expect([w.grid.ceilH[d], m.phase]).toEqual([DOOR_SPEED, MoverPhase.active]);
    ticks(w, travel - 2);
    expect([w.grid.ceilH[d], m.phase]).toEqual([open - DOOR_SPEED, MoverPhase.active]);
    ticks(w, 1);
    expect(w.grid.ceilH[d]).toBe(open);
    expect(isSolid(w.grid, d)).toBe(false);
    // Nobody in it: the ticks on which its ceiling left the open height.
    const fell: number[] = [];
    for (let t = 1; t <= 10_000; t++) {
      tickWorld(w, []);
      if (w.grid.ceilH[d] !== open && fell.length < 3) fell.push(t);
    }
    expect(fell, 'ticks its ceiling left the open height').toEqual([]);
    expect([m.travel, m.phase, m.timer]).toEqual([m.span, MoverPhase.open, 0]);
  });

  it('let a body through once open, and stay open once it has walked through and left', () => {
    const w = createWorld(level(DOORWAY));
    const d = cellAt(w, 3, 1);
    const m = w.movers[w.moverOf[d]!]!;
    useCell(w, d, 0);
    ticks(w, 40);
    const b = body(1.5, 1.5);
    moveBody(w, b, 2, 0);
    expect(b.x).toBeCloseTo(3.5, 9);
    ticks(w, 200, [b]);
    moveBody(w, b, 2, 0);
    expect(b.x).toBeCloseTo(5.5, 9);
    ticks(w, 400, [b]);
    expect(isSolid(w.grid, d)).toBe(false);
    expect([w.grid.ceilH[d]! - w.grid.floorH[d]!, m.phase]).toEqual([8 * HEIGHT_PER_DIGIT, MoverPhase.open]);
    // And back through it.
    moveBody(w, b, -4, 0);
    expect(b.x).toBeCloseTo(1.5, 9);
  });

  it('a use on an open door changes nothing, from in front of it or from inside one of a 2-cell door’s cells', () => {
    // A 2-cell door across the corridor, (3, 1) and (4, 1): one mover.
    const w = createWorld(level({ plan: ['#######', '#.....#', '#######'], tags: ['.......', '...==..', '.......'] }));
    const [a, b] = [cellAt(w, 3, 1), cellAt(w, 4, 1)];
    const m = w.movers[w.moverOf[a]!]!;
    expect(w.moverOf[b]).toBe(w.moverOf[a]);
    useCell(w, a, 0);
    ticks(w, m.span / DOOR_SPEED);
    const open = [m.travel, m.phase, m.timer, w.grid.ceilH[a], w.grid.ceilH[b]];
    expect(open).toEqual([m.span, MoverPhase.open, 0, 8 * HEIGHT_PER_DIGIT, 8 * HEIGHT_PER_DIGIT]);
    // From in front of it, facing it; then from inside its first cell, the use ray finds its second (useTarget skips the start cell).
    for (const [x, y] of [[2.5, 1.5], [3.5, 1.5]] as const) {
      const at = useTarget(w, x, y, 1, 0);
      expect(at, `from (${x}, ${y})`).toBe(x < 3 ? a : b);
      expect(useCell(w, at, 0)).toBe(0);
      ticks(w, 1_000);
      expect([m.travel, m.phase, m.timer, w.grid.ceilH[a], w.grid.ceilH[b]], `from (${x}, ${y})`).toEqual(open);
    }
  });

  it('a door a switch opens is open for good too: the press drives it, as the use key does', () => {
    // A switch on the corridor's south wall at (2, 2), linked to the door at (3, 1).
    const w = createWorld(level({ ...DOORWAY, tags: ['.......', '...=...', '..^....'], links: ['2 2 3 1'] }));
    const d = cellAt(w, 3, 1);
    const m = w.movers[w.moverOf[d]!]!;
    expect(useCell(w, cellAt(w, 2, 2), 0)).toBe(0);
    ticks(w, m.span / DOOR_SPEED);
    expect([m.travel, m.phase, w.grid.ceilH[d]]).toEqual([m.span, MoverPhase.open, 8 * HEIGHT_PER_DIGIT]);
    ticks(w, 10_000);
    expect(useCell(w, cellAt(w, 2, 2), 0)).toBe(0);
    ticks(w, 1_000);
    expect([m.travel, m.phase, m.timer, w.grid.ceilH[d]]).toEqual([m.span, MoverPhase.open, 0, 8 * HEIGHT_PER_DIGIT]);
  });

  it('a multi-cell door opens as one', () => {
    const w = createWorld(level({ plan: ['#####', '#...#', '#...#', '#####'], tags: ['.....', '..=..', '..=..', '.....'], things: ['player 1.5 1.5'] }));
    useCell(w, cellAt(w, 2, 2), 0);
    ticks(w, 5);
    expect(w.grid.ceilH[cellAt(w, 2, 1)]).toBe(5 * DOOR_SPEED);
    expect(w.grid.ceilH[cellAt(w, 2, 2)]).toBe(5 * DOOR_SPEED);
  });

  // Opening a locked door uses up its key (origin R24, at the user's request: "After opening the door the key should
  // not be with the player anymore"): useCell returns the key bits held after the use, and only the press that starts
  // a locked door from rest takes its key.
  it('key doors open only with their key, and the press that starts one returns the keys held without its key; a refused press returns them as they were and leaves the door at rest; a plain door takes no key', () => {
    const w = createWorld(level({ plan: ['#######', '#.....#', '#######'], tags: ['.......', '..!?&=.', '.......'], things: ['player 1.5 1.5'] }));
    const [k1, k2, k3, plain] = [cellAt(w, 2, 1), cellAt(w, 3, 1), cellAt(w, 4, 1), cellAt(w, 5, 1)];
    const phase = (c: number): number => w.movers[w.moverOf[c]!]!.phase;
    expect(useCell(w, k1, Tag.key2 | Tag.key3), 'refused: no key 1').toBe(Tag.key2 | Tag.key3);
    expect(useCell(w, k2, Tag.key1), 'refused: no key 2').toBe(Tag.key1);
    ticks(w, 10);
    expect([phase(k1), phase(k2), isSolid(w.grid, k1), isSolid(w.grid, k2)]).toEqual([MoverPhase.rest, MoverPhase.rest, true, true]);
    expect(useCell(w, k1, Tag.key1), "key 1's door takes key 1").toBe(0);
    expect(useCell(w, k3, Tag.key1 | Tag.key2 | Tag.key3), "key 3's door takes key 3 and no other").toBe(Tag.key1 | Tag.key2);
    expect(useCell(w, plain, Tag.key1 | Tag.key2 | Tag.key3), 'a plain door takes no key').toBe(Tag.key1 | Tag.key2 | Tag.key3);
    expect([phase(k1), phase(k2), phase(k3), phase(plain)]).toEqual([MoverPhase.active, MoverPhase.rest, MoverPhase.active, MoverPhase.active]);
    ticks(w, 10);
    expect([isSolid(w.grid, k1), isSolid(w.grid, k2), isSolid(w.grid, k3), isSolid(w.grid, plain)]).toEqual([false, true, false, false]);
  });

  it('a press on a rising or open locked door takes nothing, even with a second key of its kind held; once its key is gone a press on the open door is refused, which changes nothing', () => {
    const w = createWorld(level({ ...DOORWAY, tags: ['.......', '...!...', '.......'] }));
    const d = cellAt(w, 3, 1);
    const m = w.movers[w.moverOf[d]!]!;
    expect(useCell(w, d, Tag.key1 | Tag.key2)).toBe(Tag.key2);
    ticks(w, 1);
    expect([m.phase, m.travel]).toEqual([MoverPhase.active, DOOR_SPEED]);
    // A second key 1, held as a key taken after the first was used would be.
    expect(useCell(w, d, Tag.key1 | Tag.key2), 'rising').toBe(Tag.key1 | Tag.key2);
    ticks(w, m.span / DOOR_SPEED);
    expect([m.phase, m.travel]).toEqual([MoverPhase.open, m.span]);
    expect(useCell(w, d, Tag.key1), 'open').toBe(Tag.key1);
    expect(useCell(w, d, 0), 'open, no key held').toBe(0);
    ticks(w, 1_000);
    expect([m.phase, m.travel, m.timer, w.grid.ceilH[d]]).toEqual([MoverPhase.open, m.span, 0, 8 * HEIGHT_PER_DIGIT]);
  });

  it('a switch opens a key door linked to it and takes no key: it needs none', () => {
    // A switch on the corridor's south wall at (2, 2), linked to a `!` door (key 1's) at (3, 1).
    const spec = { ...DOORWAY, tags: ['.......', '...!...', '..^....'], links: ['2 2 3 1'] };
    for (const held of [Tag.key1, Tag.key1 | Tag.key3, 0]) {
      const w = createWorld(level(spec));
      const d = cellAt(w, 3, 1);
      const m = w.movers[w.moverOf[d]!]!;
      expect(useCell(w, cellAt(w, 2, 2), held), `keys ${held}: the switch returns them as they were`).toBe(held);
      expect(m.phase, `keys ${held}`).toBe(MoverPhase.active);
      ticks(w, m.span / DOOR_SPEED);
      expect([m.phase, w.grid.ceilH[d]], `keys ${held}`).toEqual([MoverPhase.open, 8 * HEIGHT_PER_DIGIT]);
    }
  });

  it('two `!` doors and one key 1: the first door opened takes it, and the second, refused, stays shut', () => {
    const w = createWorld(level({ ...DOORWAY, tags: ['.......', '..!.!..', '.......'] }));
    const [a, b] = [cellAt(w, 2, 1), cellAt(w, 4, 1)];
    expect(w.moverOf[a]).not.toBe(w.moverOf[b]);
    const left = useCell(w, a, Tag.key1);
    expect(left, 'the first takes key 1').toBe(0);
    expect(useCell(w, b, left), 'the second is refused').toBe(0);
    ticks(w, 1_000);
    expect([w.movers[w.moverOf[a]!]!.phase, w.movers[w.moverOf[b]!]!.phase]).toEqual([MoverPhase.open, MoverPhase.rest]);
    expect([isSolid(w.grid, a), isSolid(w.grid, b)]).toEqual([false, true]);
  });
});

describe('switches and lifts', () => {
  // A platform (floor 2 digits) with a lift cell in front of it, and a switch on the wall.
  const LIFT = {
    plan: ['#######', '#.....#', '#.....#', '#######'],
    floor: ['0000000', '0002220', '0000000', '0000000'],
    ceil: ['0000000', '0888cc0', '0888880', '0000000'],
    tags: ['.......', '...~...', '.......', '..^....'],
    things: ['player 1.5 1.5'],
    links: ['2 3 3 1'],
  };
  const top = 2 * HEIGHT_PER_DIGIT;

  it('a switch lowers its linked lift to the lowest neighbouring floor, which waits and rises back', () => {
    const w = createWorld(level(LIFT));
    const lift = cellAt(w, 3, 1);
    expect(w.grid.floorH[lift]).toBe(top);
    expect(useCell(w, cellAt(w, 2, 3), 0)).toBe(0);
    ticks(w, 1);
    expect(w.grid.floorH[lift]).toBe(top - LIFT_SPEED);
    ticks(w, Math.ceil(top / LIFT_SPEED) - 1);
    expect(w.grid.floorH[lift]).toBe(0);
    ticks(w, LIFT_WAIT_TICKS);
    expect(w.grid.floorH[lift]).toBe(0);
    ticks(w, Math.ceil(top / LIFT_SPEED));
    expect(w.grid.floorH[lift]).toBe(top);
  });

  // Lifts are as they were: a door stays open once opened, a lift still lowers, waits and rises back.
  it('a lift still runs its whole cycle, rest → active → wait → returning → rest; a use while it waits re-arms LIFT_WAIT_TICKS; and it lowers again rather than rise into a body', () => {
    const w = createWorld(level(LIFT));
    const lift = cellAt(w, 3, 1);
    const m = w.movers[w.moverOf[lift]!]!;
    const phases: number[] = [m.phase];
    const run = (n: number, bodies: Body[] = []): void => {
      for (let t = 0; t < n; t++) {
        tickWorld(w, bodies);
        if (phases.at(-1) !== m.phase) phases.push(m.phase);
      }
    };
    const down = Math.ceil(top / LIFT_SPEED);
    expect(useCell(w, lift, 0)).toBe(0);
    expect(m.phase).toBe(MoverPhase.active);
    run(down);
    expect([m.travel, m.phase, m.timer, w.grid.floorH[lift]]).toEqual([m.span, MoverPhase.wait, LIFT_WAIT_TICKS, 0]);
    run(LIFT_WAIT_TICKS / 2);
    expect(m.timer).toBe(LIFT_WAIT_TICKS / 2);
    expect(useCell(w, lift, Tag.key1), 'a lift takes no key').toBe(Tag.key1);
    expect([m.phase, m.timer], 're-armed').toEqual([MoverPhase.wait, LIFT_WAIT_TICKS]);
    run(LIFT_WAIT_TICKS);
    expect(m.phase).toBe(MoverPhase.returning);
    run(down);
    expect([m.travel, m.phase, w.grid.floorH[lift]]).toEqual([0, MoverPhase.rest, top]);
    expect(phases).toEqual([MoverPhase.rest, MoverPhase.active, MoverPhase.wait, MoverPhase.returning, MoverPhase.rest]);
    // Under a ceiling 4 digits up, a body on the lowered lift does not fit at the top: the lift lowers again (returning,
    // then active) instead of rising, and waits at the bottom again.
    const low = createWorld(level({ ...LIFT, ceil: ['0000000', '0884cc0', '0888880', '0000000'] }));
    const n = low.movers[low.moverOf[lift]!]!;
    const seen: number[] = [n.phase];
    useCell(low, lift, 0);
    const b = body(3.5, 1.5);
    for (let t = 0; t < down + LIFT_WAIT_TICKS + 10; t++) {
      tickWorld(low, [b]);
      if (seen.at(-1) !== n.phase) seen.push(n.phase);
    }
    expect(seen).toEqual([MoverPhase.rest, MoverPhase.active, MoverPhase.wait, MoverPhase.returning, MoverPhase.active, MoverPhase.wait]);
    expect([n.travel, low.grid.floorH[lift]]).toEqual([n.span, 0]);
  });

  it('carries a body up to the platform', () => {
    const w = createWorld(level(LIFT));
    useCell(w, cellAt(w, 3, 1), 0);
    ticks(w, Math.ceil(top / LIFT_SPEED));
    const b = body(2.5, 1.5);
    moveBody(w, b, 1, 0);
    expect(b.x).toBeCloseTo(3.5, 9);
    expect(b.z).toBe(0);
    // tickWorld itself carries the body: no manual z sync.
    ticks(w, LIFT_WAIT_TICKS + 2 * Math.ceil(top / LIFT_SPEED), [b]);
    expect(b.z).toBe(top);
    moveBody(w, b, 1, 0);
    expect(b.x).toBeCloseTo(4.5, 9);
    expect(b.z).toBe(top);
  });

  it('a lift never rises into a body that would not fit under the ceiling', () => {
    const low = { ...LIFT, ceil: ['0000000', '0884cc0', '0888880', '0000000'] };
    const w = createWorld(level(low));
    const lift = cellAt(w, 3, 1);
    // ceil 4 digits over a lowered lift fits a body; at the top it would not.
    expect(4 * HEIGHT_PER_DIGIT - top).toBeLessThan(PLAYER_HEIGHT);
    useCell(w, lift, 0);
    ticks(w, Math.ceil(top / LIFT_SPEED));
    const b = body(3.5, 1.5);
    ticks(w, LIFT_WAIT_TICKS + 200, [b]);
    expect(w.grid.ceilH[lift]! - w.grid.floorH[lift]!).toBeGreaterThanOrEqual(PLAYER_HEIGHT);
  });

  // The lift headroom follow-up (docs/solutions/logic-errors/moving-lift-floor-
  // not-carrying-bodies-sim-20261116.md, Prevention 5): the rise check scans
  // every cell the body overlaps, not only the lift's own. Was it.fails.
  it('a lift never rises a body into a lower ceiling on a neighbouring cell', () => {
    const lowNeighbour = { ...LIFT, ceil: ['0000000', '0848cc0', '0888880', '0000000'] };
    const w = createWorld(level(lowNeighbour));
    const lift = cellAt(w, 3, 1);
    useCell(w, lift, 0);
    ticks(w, Math.ceil(top / LIFT_SPEED));
    const b = body(2.5, 1.5);
    moveBody(w, b, 0.6, 0); // straddle the lift (3, 1) and the low-ceiling cell (2, 1)
    ticks(w, LIFT_WAIT_TICKS + 200, [b]);
    expect(w.grid.ceilH[cellAt(w, 2, 1)]! - b.z).toBeGreaterThanOrEqual(PLAYER_HEIGHT);
  });
});

describe('useTarget', () => {
  it('finds the switch, door or lift within USE_REACH in front of a point', () => {
    const w = createWorld(level({ plan: ['#######', '#.....#', '#######'], tags: ['.......', '...=...', '.......'], things: ['player 1.5 1.5'] }));
    expect(useTarget(w, 2.5, 1.5, 1, 0)).toBe(cellAt(w, 3, 1));
    expect(useTarget(w, 2.5, 1.5, -1, 0)).toBe(-1);
    expect(useTarget(w, 3 - USE_REACH - 0.1, 1.5, 1, 0)).toBe(-1);
  });
});

describe('opening a door allocates nothing', () => {
  const CALLS = fileURLToPath(new URL('./door-open-calls.ts', import.meta.url));
  type Run = { minorGc: number; otherGc: number; heapGrowth: number };
  type Result = { doors: number; opened: number; latched: number; keyDoors: number; keysLeft: number; runs: Run[]; baseline: number };
  const measure = (control: boolean): Result => JSON.parse(execFileSync(process.execPath, ['--expose-gc', CALLS, ...(control ? ['--control'] : [])], { encoding: 'utf8' }));
  /** The least growth of the measured runs over the measurement's own cost. */
  const least = (r: Result): number => Math.min(...r.runs.map((x) => x.heapGrowth)) - r.baseline;
  let cached: Result | undefined;
  const result = (): Result => (cached ??= measure(false));

  it('1,000 openings in their own process, three times over after 1,000 in the warm-up, each door to its full travel, three in four of them locked doors opened with their keys: no minor GC, and the heap flat (under 1 KB over the measurement’s own cost)', () => {
    const r = result();
    expect(r.doors).toBeGreaterThanOrEqual(4_000);
    expect(r.opened).toBe(4_000);
    expect(r.runs.map((x) => x.minorGc)).toEqual([0, 0, 0]);
    expect(least(r)).toBeLessThan(1024);
  }, 120_000);

  it('and every door they opened is open for good at the end, at its full travel', () => {
    expect(result().latched).toBe(4_000);
  }, 120_000);

  it('and each opening of a locked door took its own key and no other, of the three held; a plain door’s took none', () => {
    const r = result();
    expect(r.keyDoors).toBe(3_000);
    expect(r.keysLeft).toBe(4_000);
  }, 120_000);

  it('the control: a fresh object kept per opening is caught in every run (a minor GC, or 1 KB or more over the measurement’s own cost)', () => {
    const r = measure(true);
    expect(r.opened).toBe(4_000);
    expect(r.runs.every((x) => x.minorGc > 0 || x.heapGrowth - r.baseline >= 1024)).toBe(true);
    expect(least(r)).toBeGreaterThanOrEqual(1024);
  }, 120_000);
});
