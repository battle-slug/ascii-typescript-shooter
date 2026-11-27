// Checks of the map plate (src/core/render/map-plate.ts) that its own tests and the Session's share
// (tests/render/map-plate.test.ts, tests/session/map.test.ts):
// - the plate point of a world point, written out here on its own (an oracle of drawMap's transform, the same IEEE
//   operations in the same order, so the same doubles);
// - a mark's ink as drawMap stamps it, and what of it a drawn plate keeps;
// - the plate lint: every value one of the map's, the rim on its ring and nothing in the frame border's band, the
//   creatures' colours only on their dots and the keys' only on their signs (a key's, or its locked door's), the
//   pickups' green only on a pickup's mark and the white only on the arrowhead;
// - each plate cell's weight, the cap's measure;
// - a level from a plan, as tests/render/map-rooms.test.ts builds its synthetic levels.

import { parseLevel, type Level } from '../../src/core/level/format.ts';
import { BAM_TURN } from '../../src/core/math/angle.ts';
import { detSinCos } from '../../src/core/math/detrig.ts';
import { KEY_MASK, PickupKind, Tag, type WorldGrid } from '../../src/core/render/contracts.ts';
import { BORDER_FONT_PX } from '../../src/core/render/pixel-map.ts';
import { MAP_CREATURE, MAP_DOOR, MAP_KEY, MAP_PICKUP, MAP_PLAYER, MAP_RIM, MAP_VALUES, MAP_WALL, MARK_BARS, MARK_ENEMY, MARK_PICKUP, MARK_PLAYER, type MapMark } from '../../src/core/render/map-plate.ts';

/** Font px a world cell on a plate of side `size`: 3, and 2 under 72 px. */
export const scaleOf = (size: number): number => (size < 72 ? 2 : 3);
/** The disc's radius in font px: inside the rim, which lies BORDER_FONT_PX px in from the square's edges. */
export const radiusOf = (size: number): number => size / 2 - BORDER_FONT_PX - 1;

/** The squared distance of pixel (u, t)'s centre from the plate's centre. */
export const dist2 = (size: number, u: number, t: number): number => (u + 0.5 - size / 2) * (u + 0.5 - size / 2) + (t + 0.5 - size / 2) * (t + 0.5 - size / 2);
/** Whether pixel (u, t) lies on the disc, where drawMap draws. */
export const onDisc = (size: number, u: number, t: number): boolean => dist2(size, u, t) <= radiusOf(size) * radiusOf(size);
/** Whether pixel (u, t) lies on the rim, the ring just outside the disc. */
export const onRim = (size: number, u: number, t: number): boolean => {
  const r = radiusOf(size);
  const d = dist2(size, u, t);
  return d > r * r && d <= (r + 1) * (r + 1);
};

/** sin and cos of a uint32 yaw (2^32 a turn), from math/detrig.ts as the sim takes them. */
export function sinCos(yaw: number): [number, number] {
  const out = new Float64Array(2);
  detSinCos(yaw, BAM_TURN, out);
  return [out[0] ?? 0, out[1] ?? 0];
}

/** The yaw of `deg` degrees (0 east, 90 south: clockwise on the map). */
export const yawOfDeg = (deg: number): number => Math.round((deg / 360) * BAM_TURN) >>> 0;

/** Where the plate of side `size` draws world point (x, y) for a player at (px, py) with `yaw`: ahead is up, the player's right is right. */
export function platePoint(size: number, px: number, py: number, yaw: number, x: number, y: number): [number, number] {
  const [sn, cs] = sinCos(yaw);
  const k = scaleOf(size);
  const dx = x - px;
  const dy = y - py;
  return [size / 2 + k * (dy * cs - dx * sn), size / 2 - k * (dx * cs + dy * sn)];
}

/** The pixels of mark m stamped centred on plate point (u, t): its ink, and its box with the one-pixel halo. */
export function stamped(m: MapMark, u: number, t: number): { ink: [number, number][]; u0: number; t0: number } {
  const u0 = Math.round(u - m.w / 2);
  const t0 = Math.round(t - m.h / 2);
  const ink: [number, number][] = [];
  for (let r = 0; r < m.h; r++) for (let c = 0; c < m.w; c++) if (m.ink[r * m.w + c] === 1) ink.push([u0 + c, t0 + r]);
  return { ink, u0, t0 };
}

/** Whether pixel (u, t) lies in mark m's box or its halo, stamped at origin (u0, t0). */
export const inHalo = (m: MapMark, u0: number, t0: number, u: number, t: number): boolean => u >= u0 - 1 && u <= u0 + m.w && t >= t0 - 1 && t <= t0 + m.h;

/** A shut locked door's two marks (its bars in door brown, then its key's sign in the key's colour), for key 1-3. */
export const doorMarks = (key: number): readonly [MapMark, number][] => [
  [MARK_BARS[key - 1]!, MAP_DOOR],
  [MARK_PICKUP[PickupKind.key1 + key - 1]!, MAP_KEY[key - 1]!],
];

/** The mark and the value a pickup of `kind` draws. */
export const pickupMark = (kind: number): [MapMark, number] => [MARK_PICKUP[kind]!, kind >= PickupKind.key1 ? MAP_KEY[kind - PickupKind.key1]! : MAP_PICKUP];

/** One frame's things, as the plate lint reads them. */
export interface LintFrame {
  readonly size: number;
  readonly player: { readonly x: number; readonly y: number; readonly yaw: number };
  /** The live creatures (species 0 the gunner, 1 the spitter). */
  readonly creatures: readonly { readonly x: number; readonly y: number; readonly species: number }[];
  /** The untaken pickups and drops (PickupKind). */
  readonly pickups: readonly { readonly x: number; readonly y: number; readonly kind: number }[];
  /** The level's locked doors, shut or not (an open one draws nothing). */
  readonly keyDoors: readonly { readonly cx: number; readonly cy: number; readonly key: number }[];
}

/** The key doors of a grid: each cell tagged door and a key, with its key 1-3. */
export function keyDoorsOf(g: WorldGrid): { cx: number; cy: number; key: number }[] {
  const out: { cx: number; cy: number; key: number }[] = [];
  for (let i = 0; i < g.w * g.h; i++) {
    const tag = g.tags[i] ?? 0;
    if ((tag & Tag.door) === 0 || (tag & KEY_MASK) === 0) continue;
    out.push({ cx: i % g.w, cy: Math.floor(i / g.w), key: tag & Tag.key1 ? 1 : tag & Tag.key2 ? 2 : 3 });
  }
  return out;
}

/**
 * The plate lint: a list of what breaks it (empty when the plate holds). Every value is black or one of the map's
 * (MAP_VALUES); the rim colour lies on the rim and nothing else outside the disc, so nothing in the frame border's
 * band; a creature's colour only on the ink of a live creature's dot of that species, a key's only on the ink of its
 * sign (a key pickup's, or a key door's), the pickups' green only on a health, ammo or armor mark's ink, and the white
 * only on the arrowhead's.
 */
export function plateLint(px: Uint8Array, f: LintFrame): string[] {
  const s = f.size;
  const out: string[] = [];
  const allowed = new Map<number, Set<number>>();
  const allow = (v: number, m: MapMark, x: number, y: number): void => {
    const [u, t] = platePoint(s, f.player.x, f.player.y, f.player.yaw, x, y);
    const set = allowed.get(v) ?? new Set<number>();
    for (const [a, b] of stamped(m, u, t).ink) if (a >= 0 && b >= 0 && a < s && b < s) set.add(b * s + a);
    allowed.set(v, set);
  };
  for (const c of f.creatures) allow(MAP_CREATURE[c.species]!, MARK_ENEMY, c.x, c.y);
  for (const p of f.pickups) {
    const [m, v] = pickupMark(p.kind);
    allow(v, m, p.x, p.y);
  }
  for (const d of f.keyDoors) allow(MAP_KEY[d.key - 1]!, MARK_PICKUP[PickupKind.key1 + d.key - 1]!, d.cx + 0.5, d.cy + 0.5);
  allow(MAP_PLAYER, MARK_PLAYER, f.player.x, f.player.y);
  const values = new Set([0, ...MAP_VALUES]);
  for (let t = 0; t < s; t++) {
    for (let u = 0; u < s; u++) {
      const v = px[t * s + u] ?? 0;
      if (v === 0) continue;
      const at = `(${u}, ${t}) value ${v}`;
      if (!values.has(v)) out.push(`${at}: not a map value`);
      else if (v === MAP_RIM) {
        if (!onRim(s, u, t)) out.push(`${at}: the rim off its ring`);
      } else if (!onDisc(s, u, t)) out.push(`${at}: off the disc`);
      else if (v !== MAP_WALL && v !== MAP_DOOR && !(allowed.get(v)?.has(t * s + u) ?? false)) out.push(`${at}: not on a mark of its colour`);
      if (out.length >= 20) return out;
    }
  }
  return out;
}

/** The heaviest plate cell (6 × 12 font px, the checker's cell over the map) as its summed weights over 72 px, per mille / 1000. */
export function heaviestCell(px: Uint8Array, size: number, wt: ArrayLike<number>): number {
  let worst = 0;
  for (let cy = 0; cy < size / 12; cy++) {
    for (let cx = 0; cx < size / 6; cx++) {
      let sum = 0;
      for (let t = cy * 12; t < cy * 12 + 12; t++) for (let u = cx * 6; u < cx * 6 + 6; u++) sum += wt[px[t * size + u] ?? 0] ?? 0;
      worst = Math.max(worst, sum);
    }
  }
  return worst / 72_000;
}

// ---------------------------------------------------------------------------
// Levels from plans

const DOORS = '=!?&';

/**
 * A level's text from a plan: '#' solid, '=' '!' '?' '&' a door (plain, key 1-3), anything else open floor; `things`
 * are [things] lines, the player first (with no player line, the player stands on the first open cell that is no
 * door).
 */
export function planText(plan: readonly string[], things: readonly string[] = []): string {
  const rows = plan.map((r) => r.replace(/[^#]/g, '.'));
  const tags = plan.map((r) => [...r].map((c) => (DOORS.includes(c) ? c : '.')).join(''));
  const heights = (open: string): string[] => rows.map((r) => r.replace(/\./g, open).replace(/#/g, '0'));
  let lines = things;
  if (!things.some((t) => t.startsWith('player '))) {
    const y = plan.findIndex((r) => /[^#=!?&]/.test(r));
    const x = (plan[y] ?? '').search(/[^#=!?&]/);
    lines = [`player ${x}.5 ${y}.5 0`, ...things];
  }
  return ['#level format=v1 id=plan', '[plan]', ...rows, '[floor]', ...heights('0'), '[ceil]', ...heights('8'), '[tags]', ...tags, '[things]', ...lines, ''].join('\n');
}

/** planText's level, through the parser. */
export function planLevel(plan: readonly string[], things: readonly string[] = []): Level {
  const r = parseLevel(planText(plan, things));
  if (!r.ok) throw new Error(`level ${r.line}:${r.col}: ${r.reason}`);
  return r.level;
}
