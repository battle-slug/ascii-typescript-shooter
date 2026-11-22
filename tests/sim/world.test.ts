import { describe, expect, it } from 'vitest';
import { HEIGHT_PER_DIGIT, parseLevel, type Level } from '../../src/core/level/format.ts';
import { Tag } from '../../src/core/render/contracts.ts';
import { createWorld, floorUnder, isSolid, moveBody, tickWorld, useCell, useTarget, type Body, type World } from '../../src/core/sim/world.ts';
import { DOOR_SPEED, DOOR_WAIT_TICKS, LIFT_SPEED, LIFT_WAIT_TICKS, PLAYER_HEIGHT, PLAYER_RADIUS, STEP_HEIGHT, USE_REACH } from '../../src/core/tuning.ts';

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

  it('open at DOOR_SPEED per tick, wait DOOR_WAIT_TICKS, then close', () => {
    const w = createWorld(level(DOORWAY));
    const d = cellAt(w, 3, 1);
    const open = 8 * HEIGHT_PER_DIGIT;
    const travel = Math.ceil(open / DOOR_SPEED);
    expect(useCell(w, d, 0)).toBe('door');
    ticks(w, 1);
    expect(w.grid.ceilH[d]).toBe(DOOR_SPEED);
    ticks(w, travel - 1);
    expect(w.grid.ceilH[d]).toBe(open);
    expect(isSolid(w.grid, d)).toBe(false);
    ticks(w, DOOR_WAIT_TICKS);
    expect(w.grid.ceilH[d]).toBe(open);
    ticks(w, 1);
    expect(w.grid.ceilH[d]).toBe(open - DOOR_SPEED);
    ticks(w, travel);
    expect(w.grid.ceilH[d]).toBe(0);
    expect(isSolid(w.grid, d)).toBe(true);
  });

  it('let a body through once open, and reopen instead of closing on it', () => {
    const w = createWorld(level(DOORWAY));
    const d = cellAt(w, 3, 1);
    useCell(w, d, 0);
    ticks(w, 40);
    const b = body(1.5, 1.5);
    moveBody(w, b, 2, 0);
    expect(b.x).toBeCloseTo(3.5, 9);
    ticks(w, DOOR_WAIT_TICKS + 200, [b]);
    expect(w.grid.ceilH[d]! - w.grid.floorH[d]!).toBeGreaterThanOrEqual(PLAYER_HEIGHT);
    moveBody(w, b, 2, 0);
    expect(b.x).toBeCloseTo(5.5, 9);
    ticks(w, 400, [b]);
    expect(isSolid(w.grid, d)).toBe(true);
  });

  it('a multi-cell door opens as one', () => {
    const w = createWorld(level({ plan: ['#####', '#...#', '#...#', '#####'], tags: ['.....', '..=..', '..=..', '.....'], things: ['player 1.5 1.5'] }));
    useCell(w, cellAt(w, 2, 2), 0);
    ticks(w, 5);
    expect(w.grid.ceilH[cellAt(w, 2, 1)]).toBe(5 * DOOR_SPEED);
    expect(w.grid.ceilH[cellAt(w, 2, 2)]).toBe(5 * DOOR_SPEED);
  });

  it('key doors open only with their key', () => {
    const w = createWorld(level({ plan: ['#######', '#.....#', '#######'], tags: ['.......', '..!?&..', '.......'], things: ['player 1.5 1.5'] }));
    const [k1, k2, k3] = [cellAt(w, 2, 1), cellAt(w, 3, 1), cellAt(w, 4, 1)];
    expect(useCell(w, k1, Tag.key2 | Tag.key3)).toBe('locked');
    expect(useCell(w, k2, Tag.key1)).toBe('locked');
    ticks(w, 10);
    expect(isSolid(w.grid, k1)).toBe(true);
    expect(isSolid(w.grid, k2)).toBe(true);
    expect(useCell(w, k1, Tag.key1)).toBe('door');
    expect(useCell(w, k3, Tag.key1 | Tag.key2 | Tag.key3)).toBe('door');
    ticks(w, 10);
    expect(isSolid(w.grid, k1)).toBe(false);
    expect(isSolid(w.grid, k2)).toBe(true);
    expect(isSolid(w.grid, k3)).toBe(false);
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
    expect(useCell(w, cellAt(w, 2, 3), 0)).toBe('switch');
    ticks(w, 1);
    expect(w.grid.floorH[lift]).toBe(top - LIFT_SPEED);
    ticks(w, Math.ceil(top / LIFT_SPEED) - 1);
    expect(w.grid.floorH[lift]).toBe(0);
    ticks(w, LIFT_WAIT_TICKS);
    expect(w.grid.floorH[lift]).toBe(0);
    ticks(w, Math.ceil(top / LIFT_SPEED));
    expect(w.grid.floorH[lift]).toBe(top);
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
