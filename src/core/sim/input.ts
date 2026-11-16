// TickIntent and the frame-to-tick input contract.
//
// src/web/input/devices.ts reduces keyboard, mouse and touch to a PendingInput:
// held levels, OR-latched press edges, a latched weapon selection, and the mouse
// delta in BAM with its fractional remainder carried. Per rAF, pace() says how
// many ticks run; intentsForFrame() then builds one TickIntent per tick:
// - the first tick takes the press edges, the weapon selection and the whole
//   mouse delta, so a key pressed and released between two ticks still counts;
// - later ticks in the same frame see held levels only;
// - a rAF that runs 0 ticks consumes nothing.
// The sim reads only TickIntents, never devices.

import { clampInt32 } from '../math/angle.ts';
import { KEY_TURN_BAM_PER_TICK } from '../tuning.ts';

/** The TickIntent schema version (`intent=` in replay headers). */
export const INTENT_VERSION = 'v1';

export interface TickIntent {
  readonly move: -1 | 0 | 1;
  readonly strafe: -1 | 0 | 1;
  /** Int32 BAM delta: keyboard turn plus, on a frame's first tick, the mouse. */
  readonly turnBam: number;
  /** Fire held this tick, or pressed since the previous first tick. */
  readonly fire: 0 | 1;
  readonly use: 0 | 1;
  /** Weapon selected this tick (0 = no change). */
  readonly weapon: 0 | 1 | 2;
}

export const IDLE_INTENT: TickIntent = Object.freeze({ move: 0, strafe: 0, turnBam: 0, fire: 0, use: 0, weapon: 0 });

/** Button bits. Turning right raises the bearing (screen-right). */
export const Button = Object.freeze({
  Forward: 1,
  Back: 2,
  StrafeLeft: 4,
  StrafeRight: 8,
  TurnLeft: 16,
  TurnRight: 32,
  Fire: 64,
  Use: 128,
});
export type ButtonBit = (typeof Button)[keyof typeof Button];

export interface PendingInput {
  /** Buttons down now (levels). */
  held: number;
  /** Buttons pressed since the last first tick (OR-latched). */
  pressed: number;
  /** Whole BAM of mouse turn not yet consumed. */
  mouseBam: number;
  /** Fractional BAM carried to the next mouse event. */
  mouseRemainder: number;
  /** Latched weapon selection (0 = none). */
  weapon: 0 | 1 | 2;
}

export function createPendingInput(): PendingInput {
  return { held: 0, pressed: 0, mouseBam: 0, mouseRemainder: 0, weapon: 0 };
}

export function press(p: PendingInput, button: ButtonBit): void {
  p.held |= button;
  p.pressed |= button;
}

export function release(p: PendingInput, button: ButtonBit): void {
  p.held &= ~button;
}

/** Releases every held button (blur, hide, pointer-lock loss). Latched edges are kept. */
export function releaseAll(p: PendingInput): void {
  p.held = 0;
}

/** Adds a mouse movement of `counts` at `bamPerCount`; the fractional BAM is carried. */
export function addMouse(p: PendingInput, counts: number, bamPerCount: number): void {
  const total = p.mouseRemainder + counts * bamPerCount;
  const whole = Math.trunc(total);
  p.mouseRemainder = total - whole;
  p.mouseBam += whole;
}

export function selectWeapon(p: PendingInput, weapon: 1 | 2): void {
  p.weapon = weapon;
}

const axis = (bits: number, plus: number, minus: number): -1 | 0 | 1 => {
  const v = ((bits & plus) !== 0 ? 1 : 0) - ((bits & minus) !== 0 ? 1 : 0);
  return v === 1 ? 1 : v === -1 ? -1 : 0;
};

/** Builds one tick's intent. `first` marks the first tick of a frame, which consumes the latches. */
export function takeIntent(p: PendingInput, first: boolean): TickIntent {
  const bits = first ? p.held | p.pressed : p.held;
  const keyTurn = axis(bits, Button.TurnRight, Button.TurnLeft) * KEY_TURN_BAM_PER_TICK;
  const intent: TickIntent = {
    move: axis(bits, Button.Forward, Button.Back),
    strafe: axis(bits, Button.StrafeRight, Button.StrafeLeft),
    turnBam: clampInt32(keyTurn + (first ? p.mouseBam : 0)),
    fire: (bits & Button.Fire) !== 0 ? 1 : 0,
    use: (bits & Button.Use) !== 0 ? 1 : 0,
    weapon: first ? p.weapon : 0,
  };
  if (first) {
    p.pressed = 0;
    p.mouseBam = 0;
    p.weapon = 0;
  }
  return intent;
}

/** The intents for a frame that runs `ticks` ticks (0 consumes nothing). */
export function intentsForFrame(p: PendingInput, ticks: number): TickIntent[] {
  const out: TickIntent[] = [];
  for (let i = 0; i < ticks; i++) out.push(takeIntent(p, i === 0));
  return out;
}
