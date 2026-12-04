// TickIntent and the frame-to-tick input contract.
//
// src/web/input/devices.ts reduces the keyboard (through core/input/controls.ts)
// to a PendingInput: held levels, OR-latched press edges, a latched weapon
// selection, a latched immortal toggle and the turn key's hold. Per rAF,
// pace() says how many ticks run; intentsForFrame() then builds one TickIntent
// per tick:
// - the first tick takes the press edges, the weapon selection and the toggle,
//   so a key pressed and released between two ticks still counts;
// - later ticks in the same frame see held levels only;
// - a rAF that runs 0 ticks consumes nothing.
// The keyboard turns and strafes at two rates (R22, at the user's request: "Turn
// and strafe should be done slower to be able to aim to the monsters far away,
// adding shift should allow to do it faster"). With Button.Fast held (either
// Shift key: a level read at each tick, never a latched edge) a turn is
// KEY_TURN_BAM_PER_TICK a tick and a strafe a whole walk, as they always were.
// Without it the turn starts fine and speeds up by the ticks the turn key has
// been held (keyTurnBam), and the strafe is KEY_STRAFE_SLOW of a walk. The hold
// is counted a tick at a time, so a 2-tick frame of the 30 Hz tier, or a
// catch-up frame, turns the same profile as 60 one-tick frames.
// The toggle is an XOR latch: each press flips it, so two presses before a tick
// cancel (a toggle's last press wins). The sim flips immortal mode on the
// toggle's rising edge (sim/state.ts), so a batch that repeats one intent
// (Session.step with a list, the lockstep clock's advance, a replay's xN)
// toggles once.
// The sim reads only TickIntents, never devices.

import { KEY_FINE_TURN_BAM_PER_TICK, KEY_FINE_TURN_TICKS, KEY_SLOW_TURN_BAM_PER_TICK, KEY_STRAFE_SLOW, KEY_TURN_BAM_PER_TICK, KEY_TURN_RAMP_TICKS } from '../tuning.ts';

/**
 * The TickIntent schema versions (`intent=` in replay headers, replay/format.ts), each the one before it plus one thing:
 * v1 the six fields; v2 added toggleImmortal; v3 added weapon 3, the fist; v4 a fractional strafe, an eighth of a walk;
 * v5 weapon 4, the bomb. A replay is written at the lowest version that holds it: v5 only when some tick selects the
 * bomb, v4 only when some tick strafes a fraction of a walk, v3 only when some tick selects the fist, v2 only when some
 * tick toggles, so every other stream stays v1.
 */
export const INTENT_VERSIONS = Object.freeze(['v1', 'v2', 'v3', 'v4', 'v5'] as const);
export type IntentVersion = (typeof INTENT_VERSIONS)[number];
/** The current TickIntent schema version. */
export const INTENT_VERSION = 'v5';

export interface TickIntent {
  readonly move: -1 | 0 | 1;
  /**
   * The step along the screen-right perpendicular this tick, as an amount: a multiple of 1/8 from −1 to 1 of
   * PLAYER_WALK_PER_TICK (negative is left), so ±1 is a walk, as it always was. The keyboard strafes ±1 with Shift held
   * and ±KEY_STRAFE_SLOW without it; a replay or an agent may give any eighth.
   */
  readonly strafe: number;
  /**
   * Int32 BAM delta. The keyboard turns keyTurnBam a tick: KEY_TURN_BAM_PER_TICK with Shift held; without it a fine
   * start that speeds up to a slow cruise. A replay or an agent may give any Int32.
   */
  readonly turnBam: number;
  /** Fire held this tick, or pressed since the previous first tick. */
  readonly fire: 0 | 1;
  readonly use: 0 | 1;
  /** Weapon selected this tick (0 = no change; 1 the rifle, 2 the launcher, 3 the fist, 4 the bomb). */
  readonly weapon: 0 | 1 | 2 | 3 | 4;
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
  /** Either Shift key down: a level in PendingInput.held, never a press edge. The keyboard turns and strafes fast. */
  Fast: 256,
});
export type ButtonBit = (typeof Button)[keyof typeof Button];

export interface PendingInput {
  /** Buttons down now (levels), Button.Fast among them while either Shift key is. */
  held: number;
  /** Buttons pressed since the last first tick (OR-latched). Never Button.Fast: Shift is a level only. */
  pressed: number;
  /** Latched weapon selection (0 = none). */
  weapon: 0 | 1 | 2 | 3 | 4;
  /** Latched immortal toggle: each press flips it, so two presses before a tick cancel (1 = toggle on the next first tick). */
  immortal: 0 | 1;
  /**
   * The turn key's hold: the ticks in a row takeIntent has turned one way, signed (negative is left), 0 after a tick
   * with no turn. A count of ticks, not a turn: no turn carries from one tick to the next. Page input state, as the
   * held keys are: no Session, sim state or snapshot holds it.
   */
  turn: number;
}

export function createPendingInput(): PendingInput {
  return { held: 0, pressed: 0, weapon: 0, immortal: 0, turn: 0 };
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

export function selectWeapon(p: PendingInput, weapon: 1 | 2 | 3 | 4): void {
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

/**
 * The keyboard's turn in BAM on the `hold`th tick the turn key has been held (1 its first): with Shift (`fast`)
 * KEY_TURN_BAM_PER_TICK on every tick; without it KEY_FINE_TURN_BAM_PER_TICK for the first KEY_FINE_TURN_TICKS ticks,
 * then a straight ramp over KEY_TURN_RAMP_TICKS ticks to KEY_SLOW_TURN_BAM_PER_TICK, which it keeps. Whole BAM.
 */
export function keyTurnBam(hold: number, fast: boolean): number {
  if (fast) return KEY_TURN_BAM_PER_TICK;
  const j = hold - KEY_FINE_TURN_TICKS;
  if (j <= 0) return KEY_FINE_TURN_BAM_PER_TICK;
  if (j >= KEY_TURN_RAMP_TICKS) return KEY_SLOW_TURN_BAM_PER_TICK;
  return KEY_FINE_TURN_BAM_PER_TICK + Math.floor(((KEY_SLOW_TURN_BAM_PER_TICK - KEY_FINE_TURN_BAM_PER_TICK) * j) / KEY_TURN_RAMP_TICKS);
}

/** Builds one tick's intent. `first` marks the first tick of a frame, which consumes the latches. */
export function takeIntent(p: PendingInput, first: boolean): TickIntent {
  const bits = first ? p.held | p.pressed : p.held;
  // Shift's level at this tick, from the held levels only: a Shift tap between two ticks changes nothing.
  const fast = (p.held & Button.Fast) !== 0;
  const turn = axis(bits, Button.TurnRight, Button.TurnLeft);
  // The hold goes on while the turn keeps its way; no turn, or a reversal, starts it again. Shift never resets it.
  p.turn = turn === 0 ? 0 : p.turn * turn > 0 ? p.turn + turn : turn;
  const intent: TickIntent = {
    move: axis(bits, Button.Forward, Button.Back),
    strafe: axis(bits, Button.StrafeRight, Button.StrafeLeft) * (fast ? 1 : KEY_STRAFE_SLOW),
    turnBam: turn * keyTurnBam(p.turn * turn, fast),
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
