// The pointer-lock state machine (plan: "Browser lifecycle and input").
//
// Pure: src/web/input/devices.ts feeds it DOM events and performs what it asks.
//
//   unlocked ──gesture──▶ requesting ──pointerlockchange(locked)──▶ locked
//       ▲                     │                                       │
//       └──── rejected / pointerlockerror ◀──┘    pointerlockchange(unlocked): 'lost'
//
// - A lock is requested only from a gesture (a click or pointerup): lockGesture()
//   answers with the request to make, or null. Nothing ever re-locks by itself.
// - The first request asks for { unadjustedMovement: true }. A Promise that
//   rejects with NotSupportedError falls back to a plain lock, once, and every
//   later request is plain. Any other rejection (the browser's post-Esc cooldown,
//   a lost gesture) returns to unlocked, and the next click tries again.
// - Browsers whose requestPointerLock returns no Promise report failure with
//   pointerlockerror only; for a promised request the Promise decides, so a
//   pointerlockerror that races it is ignored.
// - pointerlockchange reports 'locked' or 'lost'; the caller clears or sets
//   PAUSE_LOCK_LOST and, on 'lost', releases every held input.
// - The first mousemove after each lock is dropped, and movementX is clamped to
//   ±MOUSE_MAX_COUNTS, so the view never jumps.

import { MOUSE_MAX_COUNTS } from '../tuning.ts';

export type LockPhase = 'unlocked' | 'requesting' | 'locked';

/** A lock request to make: with or without { unadjustedMovement: true }. */
export interface LockRequest {
  readonly unadjusted: boolean;
}

export interface LockState {
  phase: LockPhase;
  /** unadjustedMovement is known to be unsupported: request plain locks. */
  plainOnly: boolean;
  /** The request in flight asked for unadjustedMovement. */
  unadjusted: boolean;
  /** requestPointerLock returned a Promise for the request in flight. */
  promised: boolean;
  /** Drop the next mousemove (the first after a lock). */
  dropNextMove: boolean;
}

export type LockChange = 'locked' | 'lost' | 'none';

export const createLockState = (): LockState => ({ phase: 'unlocked', plainOnly: false, unadjusted: false, promised: false, dropNextMove: false });

function request(s: LockState, unadjusted: boolean): LockRequest {
  s.phase = 'requesting';
  s.unadjusted = unadjusted;
  s.promised = false;
  return { unadjusted };
}

/**
 * A click or pointerup on the stage: the lock to request, or null. A legacy
 * request (no Promise) that never answered may be retried; a promised one may not.
 */
export function lockGesture(s: LockState): LockRequest | null {
  if (s.phase === 'locked') return null;
  if (s.phase === 'requesting' && s.promised) return null;
  return request(s, !s.plainOnly);
}

/** The request was made; `promised` when requestPointerLock returned a Promise. */
export function lockIssued(s: LockState, promised: boolean): void {
  if (s.phase === 'requesting') s.promised = promised;
}

/**
 * The request's Promise rejected (or requestPointerLock threw) with a
 * DOMException of this name: the fallback request to make, or null.
 */
export function lockRejected(s: LockState, errorName: string): LockRequest | null {
  if (s.phase !== 'requesting') return null;
  if (s.unadjusted && errorName === 'NotSupportedError') {
    s.plainOnly = true;
    return request(s, false);
  }
  s.phase = 'unlocked';
  return null;
}

/** pointerlockerror: ends a legacy request; a promised one waits for its Promise. */
export function lockError(s: LockState): void {
  if (s.phase === 'requesting' && !s.promised) s.phase = 'unlocked';
}

/** pointerlockchange: `locked` when the stage now holds the lock. */
export function lockChanged(s: LockState, locked: boolean): LockChange {
  if (locked) {
    if (s.phase === 'locked') return 'none';
    s.phase = 'locked';
    s.dropNextMove = true;
    return 'locked';
  }
  if (s.phase !== 'locked') return 'none';
  s.phase = 'unlocked';
  s.dropNextMove = false;
  return 'lost';
}

/** A mousemove's movementX: the counts to turn by (0 unless locked; the first move after a lock is dropped). */
export function lockMove(s: LockState, movementX: number): number {
  if (s.phase !== 'locked' || !Number.isFinite(movementX)) return 0;
  if (s.dropNextMove) {
    s.dropNextMove = false;
    return 0;
  }
  return movementX > MOUSE_MAX_COUNTS ? MOUSE_MAX_COUNTS : movementX < -MOUSE_MAX_COUNTS ? -MOUSE_MAX_COUNTS : movementX;
}
