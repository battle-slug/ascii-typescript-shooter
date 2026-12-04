// Keyboard input reduced to a PendingInput (sim/input.ts), plus the release
// rule. The keyboard is the only game input: no mouse, touch or gamepad.
//
// Pure: src/web/input/devices.ts translates DOM events into these calls.
// - WASD move and strafe, the arrows turn (up and down move), Space fires, E
//   uses, 1, 2, 3 and 4 pick a weapon (3 the fist, which Space strikes with,
//   and 4 the bomb, which it throws), and Shift+I toggles immortal mode, by
//   KeyboardEvent.code. The bindings are exported frozen data (KEY_BUTTONS,
//   KEY_WEAPONS, IMMORTAL_KEY): the key legend (input/legend.ts) is generated
//   from them, so it never disagrees.
// - Shift+I latches the toggle (sim/input.ts toggleImmortal), and I holds
//   nothing; plain I latches nothing but is a game key, so its default is
//   prevented while playing, as W's is. On a layout that prints another letter
//   on KeyI (C on Dvorak) it is still that key: the labels name US positions.
// - Shift, either key (FAST_KEYS), turns and strafes at the full rates,
//   KEY_TURN_BAM_PER_TICK and a whole walk; without it the turn starts fine and
//   the strafe is half (sim/input.ts takeIntent; R22, at the user's request).
//   It changes no other key: Shift+W moves like W. Shift is a level, not a game
//   key: every keydown the game takes sets it from its shiftKey (syncShift,
//   Shift's own keydown and repeats included), and every keyup clears it when
//   it reports no Shift, or when it is a Shift key's own, whatever it reports
//   (shiftUp). So a Shift held through Start or a pause counts from the next
//   key, a lost Shift keyup heals on the next key event that reports no Shift,
//   and no keyup leaves the fast rates on. While it is set, PendingInput.held
//   carries Button.Fast; a press edge never does, so Shift is read at each
//   tick, never latched.
// - PendingInput.held is the OR of the held keys' buttons, and a button whose
//   OR rises latches a press edge, so two keys on one button (W and Up) never
//   double an edge.
// - Key repeat is ignored: a repeat never latches an edge, and one for a key
//   the game does not hold (after a blur release) does not bring the level back.
// - releaseControls (blur, hide, and the start of every pause) drops every
//   held key, and Shift. Edges already latched for the next tick are kept.
// - dropControls (every resume: the pause mask back to 0) drops all queued
//   input, held keys and Shift, latched edges, the weapon, the immortal toggle
//   and the turn key's hold, so nothing pressed before or during a pause
//   reaches the first tick after it (the plan's open item "input queued while
//   paused": it is dropped). A key still down must be pressed again; Shift
//   counts again from the next key that reports it.

import { Button, createPendingInput, selectWeapon, toggleImmortal, type ButtonBit, type PendingInput } from '../sim/input.ts';

/** A game key that drives a button. */
export interface ButtonKey {
  /** KeyboardEvent.code: a physical key position, whatever the layout prints on it. */
  readonly code: string;
  readonly button: ButtonBit;
}

/** A game key that picks a weapon: 1 the rifle, 2 the launcher, 3 the fist, 4 the bomb. */
export interface WeaponKey {
  /** KeyboardEvent.code. */
  readonly code: string;
  readonly weapon: 1 | 2 | 3 | 4;
}

/** The keys that drive a button, in the legend's order (a button's keys, then the next button's). */
export const KEY_BUTTONS: readonly ButtonKey[] = Object.freeze(
  ([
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
  ] as const).map(([code, button]): ButtonKey => Object.freeze({ code, button })),
);

/** The keys that pick a weapon, in the legend's order (the guns' keys, then the fist's, then the bomb's). */
export const KEY_WEAPONS: readonly WeaponKey[] = Object.freeze(
  ([
    ['Digit1', 1],
    ['Digit2', 2],
    ['Digit3', 3],
    ['Digit4', 4],
  ] as const).map(([code, weapon]): WeaponKey => Object.freeze({ code, weapon })),
);

/** The immortal mode toggle: KeyboardEvent.code KeyI, held with Shift (Shift+I). */
export const IMMORTAL_KEY: { readonly code: string; readonly shift: boolean } = Object.freeze({ code: 'KeyI', shift: true });

/** The keys that hold Button.Fast, by KeyboardEvent.code: either Shift key, a modifier level, never a game key. */
export const FAST_KEYS: readonly string[] = Object.freeze(['ShiftLeft', 'ShiftRight']);

/** The lookups: KeyboardEvent.code → button, and → weapon. */
const BUTTON_OF: ReadonlyMap<string, ButtonBit> = new Map(KEY_BUTTONS.map((k) => [k.code, k.button]));
const WEAPON_OF: ReadonlyMap<string, 1 | 2 | 3 | 4> = new Map(KEY_WEAPONS.map((k) => [k.code, k.weapon]));

export interface Controls {
  readonly pending: PendingInput;
  /** Game key codes the game holds, in press order. */
  readonly keys: string[];
  /** Shift's level: either Shift key down, as the last key event reported it (syncShift, shiftUp). */
  shift: boolean;
}

export const createControls = (): Controls => ({ pending: createPendingInput(), keys: [], shift: false });

function keyBits(c: Controls): number {
  let bits = 0;
  for (const code of c.keys) bits |= BUTTON_OF.get(code) ?? 0;
  return bits;
}

/** Recombines the held keys and Shift's level into pending.held, latching the keys' rising buttons (Fast never latches). */
function sync(c: Controls): void {
  const p = c.pending;
  const held = keyBits(c);
  p.pressed |= held & ~p.held;
  p.held = c.shift ? held | Button.Fast : held;
}

/** Sets Shift's level from a key event's shiftKey: devices.ts calls it on every keydown the game takes, repeats too. */
export function syncShift(c: Controls, shift: boolean): void {
  c.shift = shift;
  sync(c);
}

/**
 * A keyup's Shift: it clears the level when the event reports no Shift, or when the key is a Shift key, whatever its
 * shiftKey says (a platform may report the state from before the release). So with both Shift keys held, releasing
 * one turns slow until the next key event that reports Shift.
 */
export function shiftUp(c: Controls, code: string, shift: boolean): void {
  if (!shift || FAST_KEYS.includes(code)) syncShift(c, false);
}

/** True when `code` is a game key (the caller then prevents its default). */
export const isGameKey = (code: string): boolean => BUTTON_OF.has(code) || WEAPON_OF.has(code) || code === IMMORTAL_KEY.code;

/** keydown, `shift` its Shift state (read only for the immortal toggle). Returns isGameKey(code). */
export function keyDown(c: Controls, code: string, repeat: boolean, shift = false): boolean {
  if (!isGameKey(code)) return false;
  if (repeat) return true;
  if (code === IMMORTAL_KEY.code) {
    if (shift) toggleImmortal(c.pending);
    return true;
  }
  const weapon = WEAPON_OF.get(code);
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

/** Blur, hide or a pause: releases every held key, and Shift. Latched edges are kept. */
export function releaseControls(c: Controls): void {
  c.keys.length = 0;
  c.shift = false;
  sync(c);
}

/**
 * A resume: drops all queued input, everything takeIntent would take (held keys and Shift, latched edges, the weapon,
 * the immortal toggle, the turn key's hold).
 */
export function dropControls(c: Controls): void {
  c.keys.length = 0;
  c.shift = false;
  Object.assign(c.pending, createPendingInput());
}
