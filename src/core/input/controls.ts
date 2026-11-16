// Device input reduced to a PendingInput (sim/input.ts): keyboard, pointer-locked
// mouse and the debug touch scheme, plus the release rules.
//
// Pure: src/web/input/devices.ts translates DOM events into these calls.
// - Each source keeps its own held buttons (keys, the mouse button, the move
//   pointers). PendingInput.held is their OR, and a button whose OR rises
//   latches a press edge, so two sources on one button never double an edge.
// - Keyboard: WASD move and strafe, the arrows turn (up and down move), Space
//   fires, E uses, 1 and 2 pick a weapon. Key repeat is ignored: a repeat
//   never latches an edge, and one for a key the game does not hold (after a
//   blur release) does not bring the level back.
// - Mouse: only while pointer-locked (input/pointer-lock.ts), movementX turns
//   at MOUSE_BAM_PER_COUNT and the primary button fires.
// - Touch (input/touch.ts): move pointers hold levels, turn pointers turn at
//   TOUCH_TURN_BAM_PER_PX, and a tap latches a fire edge with no level.
// - releaseControls (blur, hide, pointer-lock loss) drops every held input of
//   every source. Edges and mouse turn already latched for the next tick are kept.

import { addMouse, Button, createPendingInput, selectWeapon, type ButtonBit, type PendingInput } from '../sim/input.ts';
import { MOUSE_BAM_PER_COUNT, TOUCH_TURN_BAM_PER_PX } from '../tuning.ts';
import { createLockState, lockChanged, lockGesture, lockMove, type LockChange, type LockRequest, type LockState } from './pointer-lock.ts';
import { createTouchState, touchClear, touchDown, touchDrop, touchHeld, touchMove, touchUp, type TouchState } from './touch.ts';

/** KeyboardEvent.code → button. */
const KEY_BUTTONS: ReadonlyMap<string, ButtonBit> = new Map([
  ['KeyW', Button.Forward],
  ['ArrowUp', Button.Forward],
  ['KeyS', Button.Back],
  ['ArrowDown', Button.Back],
  ['KeyA', Button.StrafeLeft],
  ['KeyD', Button.StrafeRight],
  ['ArrowLeft', Button.TurnLeft],
  ['ArrowRight', Button.TurnRight],
  ['Space', Button.Fire],
  ['KeyE', Button.Use],
]);

/** KeyboardEvent.code → weapon selection. */
const KEY_WEAPONS: ReadonlyMap<string, 1 | 2> = new Map([
  ['Digit1', 1],
  ['Digit2', 2],
]);

export interface Controls {
  readonly pending: PendingInput;
  /** Game key codes the game holds, in press order. */
  readonly keys: string[];
  /** Buttons held by the mouse (Fire while the primary button is down and locked). */
  mouseBits: number;
  readonly lock: LockState;
  readonly touch: TouchState;
}

export const createControls = (): Controls => ({
  pending: createPendingInput(),
  keys: [],
  mouseBits: 0,
  lock: createLockState(),
  touch: createTouchState(),
});

function keyBits(c: Controls): number {
  let bits = 0;
  for (const code of c.keys) bits |= KEY_BUTTONS.get(code) ?? 0;
  return bits;
}

/** Recombines the sources into pending.held, latching rising buttons. */
function sync(c: Controls): void {
  const p = c.pending;
  const held = keyBits(c) | c.mouseBits | touchHeld(c.touch);
  p.pressed |= held & ~p.held;
  p.held = held;
}

/** True when `code` is a game key (the caller then prevents its default). */
export const isGameKey = (code: string): boolean => KEY_BUTTONS.has(code) || KEY_WEAPONS.has(code);

/** keydown. Returns isGameKey(code). */
export function keyDown(c: Controls, code: string, repeat: boolean): boolean {
  if (!isGameKey(code)) return false;
  if (repeat) return true;
  const weapon = KEY_WEAPONS.get(code);
  if (weapon !== undefined) selectWeapon(c.pending, weapon);
  else if (!c.keys.includes(code)) {
    c.keys.push(code);
    sync(c);
  }
  return true;
}

/** keyup. Returns isGameKey(code). */
export function keyUp(c: Controls, code: string): boolean {
  if (!isGameKey(code)) return false;
  const i = c.keys.indexOf(code);
  if (i >= 0) {
    c.keys.splice(i, 1);
    sync(c);
  }
  return true;
}

/** mousedown or mouseup of `button` (0 = primary). Presses count only while locked. */
export function mouseButton(c: Controls, button: number, down: boolean): void {
  if (button !== 0 || (down && c.lock.phase !== 'locked')) return;
  c.mouseBits = down ? Button.Fire : 0;
  sync(c);
}

/** mousemove: turns by movementX while locked (see lockMove). */
export function mouseMove(c: Controls, movementX: number): void {
  const counts = lockMove(c.lock, movementX);
  if (counts !== 0) addMouse(c.pending, counts, MOUSE_BAM_PER_COUNT);
}

/** A click or pointerup from a mouse: the lock request to make, or null. */
export const lockGestureFor = (c: Controls): LockRequest | null => lockGesture(c.lock);

/** pointerlockchange. On 'lost' every held input is released. */
export function pointerLockChanged(c: Controls, locked: boolean): LockChange {
  const change = lockChanged(c.lock, locked);
  if (change === 'lost') releaseControls(c);
  return change;
}

/** A touch or pen pointerdown, in stage CSS px, at event time t (ms). */
export function touchStart(c: Controls, id: number, x: number, y: number, t: number, width: number): void {
  touchDown(c.touch, id, x, y, t, width);
}

/** A touch or pen pointermove. */
export function touchMoveTo(c: Controls, id: number, x: number, y: number): void {
  const dx = touchMove(c.touch, id, x, y);
  if (dx !== 0) addMouse(c.pending, dx, TOUCH_TURN_BAM_PER_PX);
  sync(c);
}

/** A touch or pen pointerup: a tap latches a fire edge. */
export function touchEnd(c: Controls, id: number, t: number): void {
  const tap = touchUp(c.touch, id, t);
  sync(c);
  if (tap) c.pending.pressed |= Button.Fire;
}

/** pointercancel or lostpointercapture of a touch or pen pointer. */
export function touchDropped(c: Controls, id: number): void {
  touchDrop(c.touch, id);
  sync(c);
}

/** Blur, hide or pointer-lock loss: releases every held input. Latched edges are kept. */
export function releaseControls(c: Controls): void {
  c.keys.length = 0;
  c.mouseBits = 0;
  touchClear(c.touch);
  sync(c);
}
