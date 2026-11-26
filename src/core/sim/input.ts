// TickIntent and the frame-to-tick input contract.
//
// src/web/input/devices.ts reduces the keyboard (through core/input/controls.ts)
// to a PendingInput: held levels, OR-latched press edges, a latched weapon
// selection and a latched immortal toggle. Per rAF, pace() says how many ticks
// run; intentsForFrame() then builds one TickIntent per tick:
// - the first tick takes the press edges, the weapon selection and the toggle,
//   so a key pressed and released between two ticks still counts;
// - later ticks in the same frame see held levels only;
// - a rAF that runs 0 ticks consumes nothing.
// The toggle is an XOR latch: each press flips it, so two presses before a tick
// cancel (a toggle's last press wins). The sim flips immortal mode on the
// toggle's rising edge (sim/state.ts), so a batch that repeats one intent
// (Session.step with a list, the lockstep clock's advance, a replay's xN)
// toggles once.
// The sim reads only TickIntents, never devices.

import { KEY_TURN_BAM_PER_TICK } from '../tuning.ts';

/**
 * The TickIntent schema versions (`intent=` in replay headers, replay/format.ts), each the one before it plus one thing:
 * v1 the six fields; v2 added toggleImmortal; v3 added weapon 3, the fist; v4 a fractional strafe, an eighth of a walk.
 * A replay is written at the lowest version that holds it: v4 only when some tick strafes a fraction of a walk, v3 only
 * when some tick selects the fist, v2 only when some tick toggles, so every other stream stays v1.
 */
export const INTENT_VERSIONS = Object.freeze(['v1', 'v2', 'v3', 'v4'] as const);
export type IntentVersion = (typeof INTENT_VERSIONS)[number];
/** The current TickIntent schema version. */
export const INTENT_VERSION = 'v4';

export interface TickIntent {
  readonly move: -1 | 0 | 1;
  /**
   * The step along the screen-right perpendicular this tick, as an amount: a multiple of 1/8 from −1 to 1 of
   * PLAYER_WALK_PER_TICK (negative is left), so ±1 is a walk, as it always was. The keyboard strafes ±1; a replay or an
   * agent may give any eighth.
   */
  readonly strafe: number;
  /** Int32 BAM delta. The keyboard turns KEY_TURN_BAM_PER_TICK a tick; a replay or an agent may give any Int32. */
  readonly turnBam: number;
  /** Fire held this tick, or pressed since the previous first tick. */
  readonly fire: 0 | 1;
  readonly use: 0 | 1;
  /** Weapon selected this tick (0 = no change; 1 the rifle, 2 the launcher, 3 the fist). */
  readonly weapon: 0 | 1 | 2 | 3;
  /**
   * Immortal mode's toggle, edge-triggered like use: a tick with 1 after a tick with 0 turns the mode on or off
   * (sim/state.ts). Optional, absent meaning 0, so an intent from before it stays valid; takeIntent always sets it.
   */
  readonly toggleImmortal?: 0 | 1;
}

export const IDLE_INTENT: TickIntent = Object.freeze({ move: 0, strafe: 0, turnBam: 0, fire: 0, use: 0, weapon: 0, toggleImmortal: 0 });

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
  /** Latched weapon selection (0 = none). */
  weapon: 0 | 1 | 2 | 3;
  /** Latched immortal toggle: each press flips it, so two presses before a tick cancel (1 = toggle on the next first tick). */
  immortal: 0 | 1;
}

export function createPendingInput(): PendingInput {
  return { held: 0, pressed: 0, weapon: 0, immortal: 0 };
}

export function press(p: PendingInput, button: ButtonBit): void {
  p.held |= button;
  p.pressed |= button;
}

export function release(p: PendingInput, button: ButtonBit): void {
  p.held &= ~button;
}

/** Releases every held button (blur, hide). Latched edges are kept. */
export function releaseAll(p: PendingInput): void {
  p.held = 0;
}

export function selectWeapon(p: PendingInput, weapon: 1 | 2 | 3): void {
  p.weapon = weapon;
}

/** A press of the immortal toggle: flips the latch (two presses before a tick cancel). */
export function toggleImmortal(p: PendingInput): void {
  p.immortal = p.immortal === 1 ? 0 : 1;
}

const axis = (bits: number, plus: number, minus: number): -1 | 0 | 1 => {
  const v = ((bits & plus) !== 0 ? 1 : 0) - ((bits & minus) !== 0 ? 1 : 0);
  return v === 1 ? 1 : v === -1 ? -1 : 0;
};

/** Builds one tick's intent. `first` marks the first tick of a frame, which consumes the latches. */
export function takeIntent(p: PendingInput, first: boolean): TickIntent {
  const bits = first ? p.held | p.pressed : p.held;
  const intent: TickIntent = {
    move: axis(bits, Button.Forward, Button.Back),
    strafe: axis(bits, Button.StrafeRight, Button.StrafeLeft),
    turnBam: axis(bits, Button.TurnRight, Button.TurnLeft) * KEY_TURN_BAM_PER_TICK,
    fire: (bits & Button.Fire) !== 0 ? 1 : 0,
    use: (bits & Button.Use) !== 0 ? 1 : 0,
    weapon: first ? p.weapon : 0,
    toggleImmortal: first ? p.immortal : 0,
  };
  if (first) {
    p.pressed = 0;
    p.weapon = 0;
    p.immortal = 0;
  }
  return intent;
}

/** The intents for a frame that runs `ticks` ticks (0 consumes nothing). */
export function intentsForFrame(p: PendingInput, ticks: number): TickIntent[] {
  const out: TickIntent[] = [];
  for (let i = 0; i < ticks; i++) out.push(takeIntent(p, i === 0));
  return out;
}
