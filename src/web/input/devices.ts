// DOM wiring for the keyboard, the only game input (plan: "Browser lifecycle
// and input", task 0.8). Thin by design: every rule lives in
// core/input/controls.ts and is tested in Node; this file only translates events.
//
// - Keys: window keydown/keyup by KeyboardEvent.code. A keydown with Ctrl, Meta
//   or Alt is left to the browser; a keyup always counts. Game keys prevent
//   their default (arrow and Space scrolling).
// - Release: blur, visibilitychange to hidden and pagehide release every held
//   key.
// - No mouse, touch or gamepad input and no pointer lock: the cursor is never
//   captured or hidden (tests/lint/page-forbidden.test.ts), and buttons on the
//   page take clicks and taps as usual.

import { keyDown, keyUp, releaseControls, type Controls } from '../../core/input/controls.ts';

export interface Devices {
  dispose(): void;
}

/** Attaches the keyboard and its release rules to the window. */
export function attachDevices(c: Controls): Devices {
  const ac = new AbortController();
  const opts = { signal: ac.signal };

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
