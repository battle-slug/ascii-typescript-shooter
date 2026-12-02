// Every locked door has a key of its own that the player can reach (origin R24, at the user's request: "After
// opening the door the key should not be with the player anymore"). The use that opens a locked door takes its key
// (sim/world.ts useCell), and a key of a kind already held stays on the floor until the held one is used (sim/
// actors.ts takePickups), so each key pickup opens one door. A level strands the player where a locked door has no
// key left for it, or where a key lies behind a door the player cannot open. So, for every level in levels/:
//
// - every key pickup lies in a cell the player can stand in, by tests/level/reach.ts's flood from the player
//   thing's cell with every plain door open, every locked door shut and every lift at both heights: no key lies
//   behind a locked door, its own or another's. That is stricter than a level needs (a key behind a door whose own
//   key lies outside can be fine), but with keys used up a flood cannot tell a safe chain of keys from one that
//   strands the player, so a level that needs a chain needs a rule of its own first;
// - for each key kind, the locked doors of that kind (each one mover: a door's 4-connected cells with one tag) are
//   no more than its key pickups.
//
// A key in a cell the player can stand in is taken: from the cell's centre the player walks within PLAYER_RADIUS *
// sqrt(2) of every point of it, inside the take radius (tests/level/drop-reach.test.ts's premise).
//
// The planted levels are the controls. A second `!` door with one key 1 fails the count; a key 1 inside its own `!`
// closet fails the reach, and so does a key 2 behind key 1's door, the rule being stricter than the game. A key
// behind a plain door passes, as the player opens that door; so do two `!` doors with a key 1 each, and a `!` door
// two cells wide, one mover, with one key 1.

import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { parseLevel, type Level, type ThingKind } from '../../src/core/level/format.ts';
import { Tag } from '../../src/core/render/contracts.ts';
import { createWorld } from '../../src/core/sim/world.ts';
import { PICKUP_RADIUS, PLAYER_HEIGHT, PLAYER_RADIUS } from '../../src/core/tuning.ts';
import { level } from '../render/scene.ts';
import { flood, worldsOf } from './reach.ts';

const DIR = fileURLToPath(new URL('../../levels/', import.meta.url));
const LEVEL_FILES = readdirSync(DIR)
  .filter((f) => f.endsWith('.txt'))
  .sort();

function load(file: string): Level {
  const r = parseLevel(readFileSync(DIR + file, 'utf8'));
  if (!r.ok) throw new Error(`${file}:${r.line}:${r.col}: ${r.reason}`);
  return r.level;
}

/** Each key thing and the Tag bit its locked doors carry. */
const KEYS: readonly (readonly [ThingKind, number])[] = [
  ['key1', Tag.key1],
  ['key2', Tag.key2],
  ['key3', Tag.key3],
];

interface KeyLint {
  /** Per key kind the level holds: [its locked doors (movers), its key pickups]. */
  readonly kinds: Readonly<Record<string, readonly [number, number]>>;
  /** The key pickups in no cell the player can stand in while the locked doors are shut, as [kind, x, y]. */
  readonly unreached: readonly (readonly [string, number, number])[];
  /** The key kinds with more locked doors than key pickups. */
  readonly short: readonly string[];
}

function lint(lv: Level): KeyLint {
  const W = lv.grid.w;
  const cellOf = (x: number, y: number): number => Math.floor(y) * W + Math.floor(x);
  const player = lv.things.find((t) => t.kind === 'player')!;
  const reach = new Uint8Array(W * lv.grid.h);
  flood(worldsOf(lv, 'plain'), cellOf(player.x, player.y), PLAYER_RADIUS, PLAYER_HEIGHT, reach);
  const movers = createWorld(lv).movers;
  const kinds: Record<string, readonly [number, number]> = {};
  for (const [kind, bit] of KEYS) {
    const doors = movers.filter((m) => m.kind === 'door' && m.key === bit).length;
    const keys = lv.things.filter((t) => t.kind === kind).length;
    if (doors + keys > 0) kinds[kind] = [doors, keys];
  }
  const unreached = lv.things.filter((t) => KEYS.some(([k]) => k === t.kind) && reach[cellOf(t.x, t.y)] !== 1).map((t) => [t.kind, t.x, t.y] as const);
  const short = Object.entries(kinds).flatMap(([kind, [doors, keys]]) => (doors > keys ? [kind] : []));
  return { kinds, unreached, short };
}

/** Per level: other suites run beside this one. */
const LEVEL_TIMEOUT_MS = 60_000;

describe('every locked door has a key of its own that the player can reach', () => {
  it('the premise: the player reaches within the take radius of every point of a cell it can stand in', () => {
    expect(PLAYER_RADIUS * Math.SQRT2).toBeLessThan(PLAYER_RADIUS + PICKUP_RADIUS);
  });

  it('levels/ holds the four levels this test was written against, and any added since', () => {
    expect(LEVEL_FILES).toEqual(expect.arrayContaining(['alloc-range.txt', 'bakeoff.txt', 'stress-arena.txt', 'typesetter-test.txt']));
  });

  it.each(LEVEL_FILES)('%s: every key pickup within reach while the locked doors are shut, and no key kind with more locked doors than key pickups', { timeout: LEVEL_TIMEOUT_MS }, (file) => {
    const r = lint(load(file));
    expect(r.unreached, `${file}: keys out of reach while the locked doors are shut`).toEqual([]);
    expect(r.short, `${file}: key kinds with more locked doors than key pickups`).toEqual([]);
  });

  it('typesetter-test.txt: one locked door and one key pickup of each kind, every key within reach while the doors are shut', { timeout: LEVEL_TIMEOUT_MS }, () => {
    const r = lint(load('typesetter-test.txt'));
    expect(r.kinds).toEqual({ key1: [1, 1], key2: [1, 1], key3: [1, 1] });
    expect(r.unreached).toEqual([]);
    expect(r.short).toEqual([]);
  });
});

describe('the planted levels (the controls)', () => {
  /**
   * A room 12 by 3 cells inside (y 1-3), the player at its west end facing east, over a wall (y 4) with a doorway
   * into each of three closets (y 5-6: x 1-3, 5-7 and 9-11), at x 2, 6 and 10 unless `wall` says otherwise; `doors`
   * tags doorway cells (x: a door glyph), the others staying open, and `things` are added.
   */
  const planted = (doors: Record<number, string>, things: string[], wall = '##.###.###.###'): Level =>
    level({
      plan: ['#'.repeat(14), ...Array.from({ length: 3 }, () => `#${'.'.repeat(12)}#`), wall, '#...#...#...##', '#...#...#...##', '#'.repeat(14)],
      tags: ['.'.repeat(14), '.'.repeat(14), '.'.repeat(14), '.'.repeat(14), [...'.'.repeat(14)].map((c, x) => doors[x] ?? c).join(''), '.'.repeat(14), '.'.repeat(14), '.'.repeat(14)],
      things: ['player 1.5 1.5 0', ...things],
    });

  it('fails: a second `!` door with one key 1 (the first door opened takes it)', () => {
    const r = lint(planted({ 2: '!', 6: '!' }, ['key1 7.5 2.5']));
    expect(r.kinds).toEqual({ key1: [2, 1] });
    expect(r.short).toEqual(['key1']);
    expect(r.unreached).toEqual([]);
  });

  it('fails: a key 1 inside its own `!` closet', () => {
    const r = lint(planted({ 2: '!' }, ['key1 2.5 5.5']));
    expect(r.kinds).toEqual({ key1: [1, 1] });
    expect(r.unreached).toEqual([['key1', 2.5, 5.5]]);
    expect(r.short).toEqual([]);
  });

  it('fails, the rule being stricter than the game: a key 2 behind key 1’s door, though key 1 lies outside (a chain of keys needs a rule of its own)', () => {
    const r = lint(planted({ 2: '!', 6: '?' }, ['key1 7.5 2.5', 'key2 2.5 5.5']));
    expect(r.kinds).toEqual({ key1: [1, 1], key2: [1, 1] });
    expect(r.unreached).toEqual([['key2', 2.5, 5.5]]);
  });

  it('passes: a key behind a plain door, which the player opens', () => {
    const r = lint(planted({ 2: '=', 6: '!' }, ['key1 2.5 5.5']));
    expect(r.kinds).toEqual({ key1: [1, 1] });
    expect(r.unreached).toEqual([]);
    expect(r.short).toEqual([]);
  });

  it('passes: two `!` doors with a key 1 each (a second key 1 waits on the floor while one is held)', () => {
    const r = lint(planted({ 2: '!', 6: '!' }, ['key1 3.5 2.5', 'key1 7.5 2.5']));
    expect(r.kinds).toEqual({ key1: [2, 2] });
    expect(r.unreached).toEqual([]);
    expect(r.short).toEqual([]);
  });

  it('passes: a `!` door two cells wide, one mover, with one key 1', () => {
    const r = lint(planted({ 2: '!', 3: '!' }, ['key1 7.5 2.5'], '##..##.###.###'));
    expect(r.kinds).toEqual({ key1: [1, 1] });
    expect(r.unreached).toEqual([]);
    expect(r.short).toEqual([]);
  });
});
