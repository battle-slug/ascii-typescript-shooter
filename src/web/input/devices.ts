// DOM wiring for the keyboard, the only game input (plan: "Browser lifecycle
// and input", task 0.8). Thin by design: the input rules live in
// core/input/controls.ts and are tested in Node; this file translates events
// and filters them by pause and target (tests/gl/devices.browser.test.ts).
//
// - Keys: window keydown/keyup by KeyboardEvent.code, with the keydown's Shift
//   (Shift+I toggles immortal mode). A keydown with Ctrl, Meta or Alt is left
//   to the browser (Ctrl+Shift+I opens its DevTools); a keyup always counts.
//   Game keys prevent their default (arrow and Space scrolling).
// - Shift's level (core/input/controls.ts): every keydown the game takes (past
//   the chord, pause and target filters), Shift's own and repeats included,
//   sets it from its shiftKey (syncShift); every keyup, in any state, clears it
//   when it reports no Shift or is a Shift key's own, whatever it reports
//   (shiftUp). Either Shift key held turns and strafes at the full rates. Shift
//   is no game key: its own events keep their defaults.
// - Only while the game runs (`active`: main.ts passes the pause mask at 0, so
//   not behind the dialog, the copy fallback, a hidden page or a lost context)
//   and only for keys not aimed at a form field or a button: otherwise a key
//   latches nothing and keeps its default, so the fallback's textarea keeps its
//   arrows and a button its Space. A keyup still releases a held key, so a key
//   held into a pause or onto a button never sticks.
// - Release: blur, visibilitychange to hidden and pagehide release every held
//   key, and Shift.
// - No mouse, touch or gamepad input and no pointer lock: the cursor is never
//   captured or hidden (tests/lint/page-forbidden.test.ts), and buttons on the
//   page take clicks and taps as usual.

import { keyDown, keyUp, releaseControls, shiftUp, syncShift, type Controls } from '../../core/input/controls.ts';

export interface Devices {
  dispose(): void;
}

/** A form field or a button: a key aimed at it is its own, never the game's. */
function isControl(t: EventTarget | null): boolean {
  if (t instanceof HTMLInputElement || t instanceof HTMLTextAreaElement || t instanceof HTMLSelectElement || t instanceof HTMLButtonElement) return true;
  return t instanceof HTMLElement && t.isContentEditable;
}

/**
 * Attaches the keyboard and its release rules to the window. Game keys count
 * only while `active()` (main.ts: the pause mask is 0).
 */
export function attachDevices(c: Controls, active: () => boolean): Devices {
  const ac = new AbortController();
  const opts = { signal: ac.signal };

  // ---------------------------------------------------------------------------
  // Keyboard

  window.addEventListener(
    'keydown',
    (e) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (!active() || isControl(e.target)) return;
      syncShift(c, e.shiftKey);
      if (keyDown(c, e.code, e.repeat, e.shiftKey)) e.preventDefault();
    },
    opts,
  );
  window.addEventListener(
    'keyup',
    (e) => {
      shiftUp(c, e.code, e.shiftKey);
      if (keyUp(c, e.code) && active() && !isControl(e.target)) e.preventDefault();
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
