// levels/typesetter-test.txt: the hand-written test level (plan task 0.5).
// Each playtest scene is a named rectangle in [scenes]; these tests check that
// each one holds the markers the plan lists.

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { parseLevel, type Level, type Scene, type Thing, type ThingKind } from '../../src/core/level/format.ts';
import { Mat, Tag } from '../../src/core/render/contracts.ts';
import { createWorld, isSolid } from '../../src/core/sim/world.ts';
import { MAX_RANGE, PLAYER_HEIGHT, STEP_HEIGHT } from '../../src/core/tuning.ts';

const PATH = fileURLToPath(new URL('../../levels/typesetter-test.txt', import.meta.url));

function load(): Level {
  const r = parseLevel(readFileSync(PATH, 'utf8'));
  if (!r.ok) throw new Error(`typesetter-test.txt:${r.line}:${r.col}: ${r.reason}`);
  return r.level;
}

const LV = load();
const G = LV.grid;
const W = G.w;
const idx = (x: number, y: number): number => y * W + x;
const open = (i: number): boolean => G.ceilH[i]! > G.floorH[i]!;
const CREATURES: readonly ThingKind[] = ['gunner', 'spitter'];

function scene(name: string): Scene {
  const s = LV.scenes.find((sc) => sc.name === name);
  if (s === undefined) throw new Error(`no scene '${name}'`);
  return s;
}
const inside = (s: Scene, t: Thing): boolean => t.x >= s.x0 && t.x < s.x1 + 1 && t.y >= s.y0 && t.y < s.y1 + 1;
const thingsIn = (name: string, kinds: readonly ThingKind[]): Thing[] => LV.things.filter((t) => kinds.includes(t.kind) && inside(scene(name), t));
function cellsIn(name: string): number[] {
  const s = scene(name);
  const out: number[] = [];
  for (let y = s.y0; y <= s.y1; y++) for (let x = s.x0; x <= s.x1; x++) out.push(idx(x, y));
  return out;
}
const openCellsIn = (name: string): number[] => cellsIn(name).filter(open);
/** 4-neighbours of a cell (the border is solid, so none fall off the grid for open cells). */
const neighbours = (i: number): number[] => [i - 1, i + 1, i - W, i + W];

const SCENES = [
  'lit', 'dim', 'dark', 'corridor', 'crowd', 'stairs', 'ledge', 'window', 'door', 'switch', 'lift', 'keys', 'pickups', 'lamp', 'stress', 'bakeoff',
];

describe('levels/typesetter-test.txt', () => {
  it('parses, has one player and every scene', () => {
    expect(LV.id).toBe('typesetter-test');
    expect(LV.things.filter((t) => t.kind === 'player')).toHaveLength(1);
    expect(LV.scenes.map((s) => s.name).sort()).toEqual([...SCENES].sort());
  });

  it('builds a world with every door closed', () => {
    const w = createWorld(LV);
    for (let i = 0; i < W * G.h; i++) if ((G.tags[i]! & Tag.door) !== 0) expect(isSolid(w.grid, i)).toBe(true);
  });

  it('has lit, dim and dark rooms, each with a creature', () => {
    const bands: [string, number, number][] = [
      ['lit', 200, 255],
      ['dim', 64, 160],
      ['dark', 0, 40],
    ];
    for (const [name, lo, hi] of bands) {
      const cells = openCellsIn(name);
      expect(cells.length, name).toBeGreaterThan(30);
      for (const i of cells) {
        expect(G.staticLight[i], name).toBeGreaterThanOrEqual(lo);
        expect(G.staticLight[i], name).toBeLessThanOrEqual(hi);
      }
      expect(thingsIn(name, CREATURES).length, name).toBeGreaterThanOrEqual(1);
    }
  });

  it('has a straight corridor longer than MAX_RANGE with a hitscan creature at one end', () => {
    const s = scene('corridor');
    expect(s.x1 - s.x0 + 1).toBeGreaterThan(MAX_RANGE + 2);
    expect(s.y1 - s.y0 + 1).toBeLessThanOrEqual(2);
    for (const i of cellsIn('corridor')) expect(open(i)).toBe(true);
    const gunners = thingsIn('corridor', ['gunner']);
    expect(gunners.length).toBeGreaterThanOrEqual(1);
    // A gunner within 2 cells of one end, with more than MAX_RANGE of corridor in front of it.
    const atEnd = gunners.filter((g) => Math.min(g.x - s.x0, s.x1 + 1 - g.x) <= 2);
    expect(atEnd.length).toBeGreaterThanOrEqual(1);
    const reach = Math.max(...atEnd.map((g) => Math.max(g.x - s.x0, s.x1 + 1 - g.x)));
    expect(reach).toBeGreaterThan(MAX_RANGE);
  });

  it('has a crowd pen holding 6-8 creatures', () => {
    const n = thingsIn('crowd', CREATURES).length;
    expect(n).toBeGreaterThanOrEqual(6);
    expect(n).toBeLessThanOrEqual(8);
  });

  it('has stairs: at least 4 rises in a row, each climbable', () => {
    let best = 0;
    for (const i of openCellsIn('stairs')) {
      for (const d of [1, -1, W, -W]) {
        let n = 0;
        let c = i;
        while (open(c + d) && G.floorH[c + d]! - G.floorH[c]! > 0 && G.floorH[c + d]! - G.floorH[c]! <= STEP_HEIGHT) {
          c += d;
          n += 1;
        }
        best = Math.max(best, n);
      }
    }
    expect(best).toBeGreaterThanOrEqual(4);
  });

  it('has a ledge: neighbouring open floors further apart than STEP_HEIGHT', () => {
    const found = openCellsIn('ledge').some((i) => neighbours(i).some((j) => open(j) && G.floorH[i]! - G.floorH[j]! > STEP_HEIGHT));
    expect(found).toBe(true);
  });

  it('has a window: a sill and a lintel in a wall, too small to walk through', () => {
    const isWindow = (i: number): boolean =>
      [
        [1, W],
        [W, 1],
      ].some(
        ([along, across]) =>
          !open(i - across!) &&
          !open(i + across!) &&
          [i - along!, i + along!].every((j) => open(j) && G.floorH[i]! - G.floorH[j]! > STEP_HEIGHT && G.ceilH[i]! < G.ceilH[j]!),
      );
    const windows = openCellsIn('window').filter(isWindow);
    expect(windows.length).toBeGreaterThanOrEqual(1);
    for (const i of windows) expect(G.ceilH[i]! - G.floorH[i]!).toBeLessThan(PLAYER_HEIGHT);
  });

  it('has a door, a switch and a lift the switch drives', () => {
    expect(openCellsIn('door').some((i) => G.tags[i] === Tag.door)).toBe(true);
    const switches = cellsIn('switch').filter((i) => (G.tags[i]! & Tag.switch) !== 0);
    expect(switches.length).toBeGreaterThanOrEqual(1);
    const lifts = cellsIn('lift').filter((i) => (G.tags[i]! & Tag.lift) !== 0);
    expect(lifts.length).toBeGreaterThanOrEqual(1);
    expect(LV.links.some((l) => switches.includes(l.from) && lifts.includes(l.to))).toBe(true);
  });

  it('has 3 key doors and their keys', () => {
    const tags = cellsIn('keys').map((i) => G.tags[i]!);
    for (const key of [Tag.key1, Tag.key2, Tag.key3]) expect(tags).toContain(Tag.door | key);
    for (const kind of ['key1', 'key2', 'key3'] as const) expect(LV.things.some((t) => t.kind === kind)).toBe(true);
  });

  it('has the 3 pickup kinds and a flickering lamp', () => {
    for (const kind of ['health', 'ammo', 'armor'] as const) expect(thingsIn('pickups', [kind]).length, kind).toBeGreaterThanOrEqual(1);
    expect(thingsIn('lamp', ['lamp'])).toHaveLength(1);
  });

  it('has a stress arena: 12 enemies, 20 projectile spawners, 4 dynamic lights', () => {
    expect(thingsIn('stress', CREATURES)).toHaveLength(12);
    expect(thingsIn('stress', ['spawner'])).toHaveLength(20);
    expect(thingsIn('stress', ['light'])).toHaveLength(4);
  });

  it('has the bakeoff scene: letters at 0°, ±2° and ±4° from fixed views, alone and in brick and tone flankers', () => {
    const views = thingsIn('bakeoff', ['view']);
    expect(views.length).toBeGreaterThanOrEqual(3);
    const letters = thingsIn('bakeoff', ['letter']);
    const backdrops = new Set<number>();
    for (const v of views) {
      const rad = (v.deg * Math.PI) / 180;
      const lane = letters
        .map((l) => {
          const dx = l.x - v.x;
          const dy = l.y - v.y;
          const along = dx * Math.cos(rad) + dy * Math.sin(rad);
          const across = -dx * Math.sin(rad) + dy * Math.cos(rad);
          return { l, along, bearing: (Math.atan2(across, along) * 180) / Math.PI };
        })
        .filter((e) => e.along > 0 && Math.abs(e.bearing) < 5 && e.along < 20);
      const bearings = lane.map((e) => e.bearing).sort((a, b) => a - b);
      expect(bearings.length, `view at ${v.x},${v.y}`).toBe(5);
      [-4, -2, 0, 2, 4].forEach((b, k) => expect(Math.abs(bearings[k]! - b)).toBeLessThan(0.05));
      for (const e of lane) expect(/^[a-z]$/i.test(e.l.glyph)).toBe(true);
      // What lies just behind the 0° letter: a brick or tone wall, or open floor ("alone").
      const centre = lane.find((e) => Math.abs(e.bearing) < 0.05)!.l;
      const bx = Math.floor(centre.x + Math.cos(rad) * 1.5);
      const by = Math.floor(centre.y + Math.sin(rad) * 1.5);
      const behind = idx(bx, by);
      backdrops.add(open(behind) ? Mat.void : G.wallMat[behind]!);
    }
    expect([...backdrops].sort()).toEqual([Mat.void, Mat.brick, Mat.tone].sort());
  });
});
