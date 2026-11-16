// The debug touch scheme (plan task 0.8; the R22 stand-in for a gamepad).
//
// - A pointer's role is fixed at pointerdown by where it starts: the left half
//   moves and strafes, the right half (the centre included) turns. It keeps
//   that role for its whole life, wherever it is dragged.
// - Move: the drag from the start point, past TOUCH_DEAD_PX per axis, holds
//   Forward (up), Back (down), StrafeLeft or StrafeRight.
// - Turn: each move reports its horizontal delta in px since the last one.
// - Tap: a touch lifted within TOUCH_TAP_MS that never strayed further than
//   TOUCH_TAP_SLOP_PX from its start, on either half, is a fire edge.
// - Release rules: pointercancel and lostpointercapture drop their pointer with
//   no tap (touchDrop); blur and hide drop them all (touchClear). Events for a
//   dropped pointer are ignored until a new pointerdown.
// Pure: coordinates are CSS px relative to the stage, times are event times in ms.

import { Button } from '../sim/input.ts';
import { EDGE_GUARD_PX, TOUCH_DEAD_PX, TOUCH_TAP_MS, TOUCH_TAP_SLOP_PX } from '../tuning.ts';

export type TouchRole = 'move' | 'turn';

export interface TouchPointer {
  readonly id: number;
  readonly role: TouchRole;
  readonly x0: number;
  readonly y0: number;
  readonly t0: number;
  x: number;
  y: number;
  /** Strayed further than TOUCH_TAP_SLOP_PX from the start at some point. */
  strayed: boolean;
}

export interface TouchState {
  readonly pointers: TouchPointer[];
}

export const createTouchState = (): TouchState => ({ pointers: [] });

const find = (s: TouchState, id: number): TouchPointer | undefined => s.pointers.find((p) => p.id === id);

/** pointerdown at (x, y) on a stage `width` px wide. A live pointerId keeps its role. */
export function touchDown(s: TouchState, id: number, x: number, y: number, t: number, width: number): void {
  if (find(s, id) !== undefined) return;
  s.pointers.push({ id, role: x < width / 2 ? 'move' : 'turn', x0: x, y0: y, t0: t, x, y, strayed: false });
}

/** pointermove: the turn delta in px (0 for a move pointer or an unknown one). */
export function touchMove(s: TouchState, id: number, x: number, y: number): number {
  const p = find(s, id);
  if (p === undefined) return 0;
  const dx = x - p.x;
  p.x = x;
  p.y = y;
  const ox = x - p.x0;
  const oy = y - p.y0;
  if (ox * ox + oy * oy > TOUCH_TAP_SLOP_PX * TOUCH_TAP_SLOP_PX) p.strayed = true;
  return p.role === 'turn' ? dx : 0;
}

/** pointerup: removes the pointer; true when it was a tap. */
export function touchUp(s: TouchState, id: number, t: number): boolean {
  const p = find(s, id);
  if (p === undefined) return false;
  touchDrop(s, id);
  return !p.strayed && t - p.t0 <= TOUCH_TAP_MS;
}

/** pointercancel or lostpointercapture: removes the pointer, with no tap. */
export function touchDrop(s: TouchState, id: number): void {
  const i = s.pointers.findIndex((p) => p.id === id);
  if (i >= 0) s.pointers.splice(i, 1);
}

/** Blur or hide: removes every pointer. */
export function touchClear(s: TouchState): void {
  s.pointers.length = 0;
}

/** The buttons the move pointers hold now. */
export function touchHeld(s: TouchState): number {
  let bits = 0;
  for (const p of s.pointers) {
    if (p.role !== 'move') continue;
    const dx = p.x - p.x0;
    const dy = p.y - p.y0;
    if (dy < -TOUCH_DEAD_PX) bits |= Button.Forward;
    else if (dy > TOUCH_DEAD_PX) bits |= Button.Back;
    if (dx > TOUCH_DEAD_PX) bits |= Button.StrafeRight;
    else if (dx < -TOUCH_DEAD_PX) bits |= Button.StrafeLeft;
  }
  return bits;
}

/** A touch starting at x on a viewport `width` px wide is inside the back-swipe edge guard. */
export const inEdgeGuard = (x: number, width: number): boolean => x < EDGE_GUARD_PX || x > width - EDGE_GUARD_PX;
