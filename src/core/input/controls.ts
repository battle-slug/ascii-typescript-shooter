// Keyboard input reduced to a PendingInput (sim/input.ts), plus the release
// rule. The keyboard is the only game input: no mouse, touch or gamepad.
//
// Pure: src/web/input/devices.ts translates DOM events into these calls.
// - WASD move and strafe, the arrows turn (up and down move), Space fires, E
//   uses, 1 and 2 pick a weapon, by KeyboardEvent.code.
// - PendingInput.held is the OR of the held keys' buttons, and a button whose
//   OR rises latches a press edge, so two keys on one button (W and Up) never
//   double an edge.
// - Key repeat is ignored: a repeat never latches an edge, and one for a key
//   the game does not hold (after a blur release) does not bring the level back.
// - releaseControls (blur, hide, and the start of every pause) drops every
//   held key. Edges already latched for the next tick are kept.
// - dropControls (every resume: the pause mask back to 0) drops all queued
//   input, held keys, latched edges and the weapon, so nothing pressed before
//   or during a pause reaches the first tick after it (the plan's open item
//   "input queued while paused": it is dropped). A key still down must be
//   pressed again.

import { Button, createPendingInput, selectWeapon, type ButtonBit, type PendingInput } from '../sim/input.ts';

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
}

export const createControls = (): Controls => ({ pending: createPendingInput(), keys: [] });

function keyBits(c: Controls): number {
  let bits = 0;
  for (const code of c.keys) bits |= KEY_BUTTONS.get(code) ?? 0;
  return bits;
}

/** Recombines the held keys into pending.held, latching rising buttons. */
function sync(c: Controls): void {
  const p = c.pending;
  const held = keyBits(c);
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

/** Blur, hide or a pause: releases every held key. Latched edges are kept. */
export function releaseControls(c: Controls): void {
  c.keys.length = 0;
  sync(c);
}

/** A resume: drops all queued input, everything takeIntent would take (held keys, latched edges, the weapon). */
export function dropControls(c: Controls): void {
  c.keys.length = 0;
  Object.assign(c.pending, createPendingInput());
}
