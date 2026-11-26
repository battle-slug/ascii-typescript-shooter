// Sim lights (task 1.3; plan: "Lighting and visibility"). The sim owns what
// lights exist and how bright they are; the typesetter's light pass
// (typeset/light.ts) decides what they do to the frame. Nothing here reads a
// layout, the options or the render state.
//
// - Static cell light is the WorldGrid's staticLight (staticLightAt reads it
//   under a point, for the visibility rule).
// - Each `lamp` thing is a flickering lamp: LAMP_INTENSITY or LAMP_DIM_INTENSITY,
//   held for LAMP_FLICKER_TICKS, picked by a hash of (seed, lamp, period), so
//   it is a pure function of the tick and needs no sim state.
// - Each `light` thing is a steady point light.
// - The placeholder muzzle light: each shot the player's weapon fires
//   (sim/actors.ts playerFire; fire held with no ammo is no shot) lights
//   MUZZLE_TICKS ticks at the player, fading; held fire relights it at every
//   shot. Its tick count is sim state (sim/state.ts encodes it).
//
// Every tick, emitLights rewrites the preallocated LightEvent records (one per
// source, plus the muzzle) and their count. They are layout-free: world cells
// and 0–255 intensities, stamped with the tick. No allocation per tick.

import type { Level } from '../level/format.ts';
import type { WorldGrid } from '../render/contracts.ts';
import {
  LAMP_DIM_CHANCE,
  LAMP_DIM_INTENSITY,
  LAMP_FLICKER_TICKS,
  LAMP_INTENSITY,
  LAMP_RADIUS,
  MUZZLE_INTENSITY,
  MUZZLE_RADIUS,
  MUZZLE_TICKS,
  POINT_LIGHT_INTENSITY,
  POINT_LIGHT_RADIUS,
} from '../tuning.ts';

export const LightKind = Object.freeze({
  lamp: 0,
  point: 1,
  muzzle: 2,
} as const);
export type LightKindId = (typeof LightKind)[keyof typeof LightKind];

/** One dynamic light on one tick. Position in cells, radius in cells, intensity 0–255. */
export interface LightEvent {
  tick: number;
  x: number;
  y: number;
  radius: number;
  intensity: number;
  kind: LightKindId;
}

/** A level light: a lamp or a point light. */
export interface LightSource {
  readonly kind: LightKindId;
  readonly x: number;
  readonly y: number;
}

export interface Lights {
  readonly sources: readonly LightSource[];
  /** Preallocated records, sources.length + 1 (the muzzle); the first `count` are this tick's. */
  readonly events: readonly LightEvent[];
  count: number;
  /** Muzzle light ticks left (0..MUZZLE_TICKS). */
  muzzle: number;
}

const newEvent = (): LightEvent => ({ tick: 0, x: 0, y: 0, radius: 0, intensity: 0, kind: LightKind.point });

export function createLights(level: Level): Lights {
  const sources: LightSource[] = [];
  for (const t of level.things) {
    if (t.kind === 'lamp') sources.push(Object.freeze({ kind: LightKind.lamp, x: t.x, y: t.y }));
    else if (t.kind === 'light') sources.push(Object.freeze({ kind: LightKind.point, x: t.x, y: t.y }));
  }
  const events: LightEvent[] = [];
  for (let i = 0; i <= sources.length; i++) events.push(newEvent());
  return { sources: Object.freeze(sources), events, count: 0, muzzle: 0 };
}

/** The static light (0–255) of the cell under (x, y); 0 off the grid. */
export function staticLightAt(g: WorldGrid, x: number, y: number): number {
  const cx = Math.floor(x);
  const cy = Math.floor(y);
  return cx < 0 || cy < 0 || cx >= g.w || cy >= g.h ? 0 : (g.staticLight[cy * g.w + cx] ?? 0);
}

/**
 * A 32-bit mix of three integers (murmur3's finalizer over a combined key),
 * as an Int32: the bits of the uint32 hash, kept signed so the per-tick return
 * stays a small integer (a uint32 above 2^30 returned from a call the JIT does
 * not inline is boxed). Callers use its low bits.
 */
function mix3(a: number, b: number, c: number): number {
  let h = Math.imul(a ^ 0x9e3779b9, 0x85ebca6b) ^ Math.imul(b + 0x7f4a7c15, 0xc2b2ae35) ^ Math.imul(c + 0x165667b1, 0x27d4eb2f);
  h ^= h >>> 16;
  h = Math.imul(h, 0x85ebca6b);
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35);
  h ^= h >>> 16;
  return h | 0;
}

/** Lamp `index`'s intensity at `tick`: a pure function of seed, lamp and flicker period. */
export const lampIntensity = (seed: number, index: number, tick: number): number =>
  (mix3(seed | 0, index, Math.floor(tick / LAMP_FLICKER_TICKS)) & 255) < LAMP_DIM_CHANCE ? LAMP_DIM_INTENSITY : LAMP_INTENSITY;

/** One tick of the muzzle light: it fades, and a shot (shot = 1) relights it. */
export function stepMuzzle(l: Lights, shot: number): void {
  if (l.muzzle > 0) l.muzzle -= 1;
  if (shot === 1) l.muzzle = MUZZLE_TICKS;
}

/** Writes one event, its position read from its holder (a light source, the player's body): no double crosses the call. */
function put(e: LightEvent, tick: number, at: { readonly x: number; readonly y: number }, radius: number, intensity: number, kind: LightKindId): void {
  e.tick = tick;
  e.x = at.x;
  e.y = at.y;
  e.radius = radius;
  e.intensity = intensity;
  e.kind = kind;
}

/**
 * Rewrites the events for of.tick from the sources, of.seed and the muzzle
 * state (the player at `at`). The seed, tick and position are read from their
 * holders (the sim and the player's body), and put reads each light's position
 * from its source: a double or a uint32 above 2^30 passed to a call the JIT
 * does not inline is boxed (a lamp's put, left uninlined, boxed two a tick).
 */
export function emitLights(l: Lights, of: { readonly seed: number; readonly tick: number }, at: { readonly x: number; readonly y: number }): void {
  const seed = of.seed;
  const tick = of.tick;
  let n = 0;
  let lamp = 0;
  for (let i = 0; i < l.sources.length; i++) {
    const s = l.sources[i] as LightSource;
    const e = l.events[n++] as LightEvent;
    if (s.kind === LightKind.lamp) put(e, tick, s, LAMP_RADIUS, lampIntensity(seed, lamp++, tick), LightKind.lamp);
    else put(e, tick, s, POINT_LIGHT_RADIUS, POINT_LIGHT_INTENSITY, LightKind.point);
  }
  if (l.muzzle > 0) put(l.events[n++] as LightEvent, tick, at, MUZZLE_RADIUS, ((MUZZLE_INTENSITY * l.muzzle) / MUZZLE_TICKS) | 0, LightKind.muzzle);
  l.count = n;
}
