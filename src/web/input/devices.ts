// DOM wiring for keyboard, pointer-locked mouse and the debug touch scheme
// (plan: "Browser lifecycle and input", task 0.8). Thin by design: every rule
// lives in core/input (controls.ts, pointer-lock.ts, touch.ts) and is tested in
// Node; this file only translates events and performs lock requests.
//
// - Keys: window keydown/keyup by KeyboardEvent.code. A keydown with Ctrl, Meta
//   or Alt is left to the browser; a keyup always counts. Game keys prevent
//   their default (arrow and Space scrolling).
// - Mouse: a primary-button pointerup on the stage is the lock gesture. While
//   locked, document mousemove turns and the primary button fires.
// - Touch and pen: pointer events on the stage, captured to it, in stage CSS px.
//   pointercancel and lostpointercapture drop their pointer.
// - Release: blur, visibilitychange to hidden and pagehide release every held
//   input; so does pointer-lock loss (in controls.ts).
// - touch-action: none is set in index.html (html, body, #stage, canvas). A
//   non-passive touchstart cancels touches within EDGE_GUARD_PX of either edge,
//   so the iOS back-swipe does not start.
// - No gamepad: the debug touch scheme is the R22 stand-in.

import {
  keyDown,
  keyUp,
  lockGestureFor,
  mouseButton,
  mouseMove,
  pointerLockChanged,
  releaseControls,
  touchDropped,
  touchEnd,
  touchMoveTo,
  touchStart,
  type Controls,
} from '../../core/input/controls.ts';
import { lockError, lockIssued, lockRejected, type LockChange, type LockRequest } from '../../core/input/pointer-lock.ts';
import { inEdgeGuard } from '../../core/input/touch.ts';

export interface Devices {
  dispose(): void;
}

/**
 * Attaches input listeners. `stage` receives pointer events and holds the lock
 * (it survives a canvas replacement). `onLock` hears 'locked' and 'lost'.
 */
export function attachDevices(stage: HTMLElement, c: Controls, onLock: (change: LockChange) => void): Devices {
  const ac = new AbortController();
  const opts = { signal: ac.signal };
  const isTouchLike = (e: PointerEvent): boolean => e.pointerType !== 'mouse';

  // ---------------------------------------------------------------------------
  // Pointer lock

  function requestLock(req: LockRequest): void {
    // Typed as a Promise, but older engines return undefined (they report pointerlockerror only).
    let result: Promise<void> | undefined;
    try {
      result = req.unadjusted ? stage.requestPointerLock({ unadjustedMovement: true }) : stage.requestPointerLock();
    } catch (err) {
      rejected(err);
      return;
    }
    const promised = result instanceof Promise;
    lockIssued(c.lock, promised);
    if (result instanceof Promise) result.then(undefined, rejected);
  }
  function rejected(err: unknown): void {
    const next = lockRejected(c.lock, err instanceof DOMException ? err.name : '');
    if (next !== null) requestLock(next);
  }
  document.addEventListener(
    'pointerlockchange',
    () => {
      const change = pointerLockChanged(c, document.pointerLockElement === stage);
      if (change !== 'none') onLock(change);
    },
    opts,
  );
  document.addEventListener('pointerlockerror', () => lockError(c.lock), opts);

  // ---------------------------------------------------------------------------
  // Mouse (turn and fire only while locked; see controls.ts)

  document.addEventListener('mousemove', (e) => mouseMove(c, e.movementX), opts);
  document.addEventListener('mousedown', (e) => mouseButton(c, e.button, true), opts);
  document.addEventListener('mouseup', (e) => mouseButton(c, e.button, false), opts);

  // ---------------------------------------------------------------------------
  // Stage pointers: the lock gesture (mouse) and the debug touch scheme

  stage.addEventListener(
    'pointerdown',
    (e) => {
      if (!isTouchLike(e)) return;
      e.preventDefault();
      try {
        stage.setPointerCapture(e.pointerId);
      } catch {
        // The pointer is already gone: its pointercancel follows.
      }
      const r = stage.getBoundingClientRect();
      touchStart(c, e.pointerId, e.clientX - r.left, e.clientY - r.top, e.timeStamp, r.width);
    },
    opts,
  );
  stage.addEventListener(
    'pointermove',
    (e) => {
      if (!isTouchLike(e)) return;
      const r = stage.getBoundingClientRect();
      touchMoveTo(c, e.pointerId, e.clientX - r.left, e.clientY - r.top);
    },
    opts,
  );
  stage.addEventListener(
    'pointerup',
    (e) => {
      if (isTouchLike(e)) touchEnd(c, e.pointerId, e.timeStamp);
      else if (e.button === 0) {
        const req = lockGestureFor(c);
        if (req !== null) requestLock(req);
      }
    },
    opts,
  );
  const drop = (e: PointerEvent): void => {
    if (isTouchLike(e)) touchDropped(c, e.pointerId);
  };
  stage.addEventListener('pointercancel', drop, opts);
  stage.addEventListener('lostpointercapture', drop, opts);
  stage.addEventListener('contextmenu', (e) => e.preventDefault(), opts);

  // The iOS back-swipe guard: must be non-passive to cancel.
  document.addEventListener(
    'touchstart',
    (e) => {
      for (const t of e.changedTouches) {
        if (inEdgeGuard(t.clientX, window.innerWidth)) {
          e.preventDefault();
          return;
        }
      }
    },
    { signal: ac.signal, passive: false },
  );

  // ---------------------------------------------------------------------------
  // Keyboard

  window.addEventListener(
    'keydown',
    (e) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (keyDown(c, e.code, e.repeat)) e.preventDefault();
    },
    opts,
  );
  window.addEventListener(
    'keyup',
    (e) => {
      if (keyUp(c, e.code)) e.preventDefault();
    },
    opts,
  );

  // ---------------------------------------------------------------------------
  // Release rules

  const release = (): void => releaseControls(c);
  window.addEventListener('blur', release, opts);
  window.addEventListener('pagehide', release, opts);
  document.addEventListener(
    'visibilitychange',
    () => {
      if (document.hidden) release();
    },
    opts,
  );

  return { dispose: () => ac.abort() };
}
