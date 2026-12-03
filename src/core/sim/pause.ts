// The pause mask and the single rAF owner (plan: "Browser lifecycle and input").
//
// src/web/main.ts owns the one requestAnimationFrame chain. Only setPause()
// cancels or requests it: with the mask at 0 exactly one rAF is pending, with
// any bit set none is. Every 0 transition calls scheduler.resume(), which primes
// the pacing loop (sim/loop.ts resume): the first frame after it runs 0 ticks.
// Pure: the scheduler is injected, so Node tests drive it with a fake.

export const Pause = Object.freeze({
  /** The page is hidden (web/visibility.ts). */
  hidden: 0b00001,
  /** The WebGL context is lost, until the restore presents. */
  ctxLost: 0b00010,
  /** The start and pause dialog is up (web/ui/dialog.ts): from load until Start, and after Esc, a blur, a hide or a death. */
  user: 0b00100,
  /** The copy fallback is open (web/ui/copy.ts). */
  modal: 0b10000,
} as const);
export type PauseBit = (typeof Pause)[keyof typeof Pause];

export interface FrameScheduler {
  /** requestAnimationFrame for the owner's frame callback. */
  request(): void;
  /** cancelAnimationFrame of the pending request. */
  cancel(): void;
  /** The mask went back to 0: prime the pacing loop. */
  resume(): void;
}

export interface PauseMask {
  mask: number;
  /** A rAF is requested and has not fired. */
  pending: boolean;
}

export const createPauseMask = (): PauseMask => ({ mask: 0, pending: false });

/** Requests the next frame if unpaused and none is pending (the owner calls it at the end of a frame). */
export function kick(pm: PauseMask, sched: FrameScheduler): void {
  if (pm.mask === 0 && !pm.pending) {
    pm.pending = true;
    sched.request();
  }
}

/** Sets or clears one reason. Idempotent. */
export function setPause(pm: PauseMask, sched: FrameScheduler, bit: PauseBit, on: boolean): void {
  const before = pm.mask;
  pm.mask = on ? before | bit : before & ~bit;
  if (pm.mask !== 0 && pm.pending) {
    pm.pending = false;
    sched.cancel();
  } else if (pm.mask === 0 && before !== 0) {
    sched.resume();
    kick(pm, sched);
  }
}

/** Call first in the rAF callback: true when the frame should run. */
export function frameStarted(pm: PauseMask): boolean {
  pm.pending = false;
  return pm.mask === 0;
}
