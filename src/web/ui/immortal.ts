// Immortal mode's indicator: a label at the top right of the 3D view while the
// mode is on, and a status line that tells a screen reader each change. Thin
// DOM glue: the text is core/input/immortal.ts, tested in Node; this module
// places it (tests/gl/immortal.browser.test.ts).
//
// - main.ts mounts it into #view at boot and calls show() with the Session's
//   observed mode (Session.immortal) on every frame it uploads, so the label
//   follows the sim, never the keydown: a latch dropped at a resume, two
//   presses that cancel, or a dead player's toggle show nothing.
// - show() writes the DOM only when the state changes: no per-frame DOM work.
// - The label (#glyph-immortal) is aria-hidden: the status line
//   (#glyph-immortal-status, role=status, visually hidden but read) says it.
//   It is in every build, production included.
// - Top right, not top centre: #shell is a stacking context (index.html), so
//   the dev HUD (fixed at the top left of the page, dev and preview builds)
//   paints over anything in the view where they meet; at the top right they
//   never meet from 320 CSS px wide up. z-index 15: over the stage and #hint,
//   under the start and pause dialog (20), the bottom dev bars (25), the copy
//   fallback (30) and the copy status line (40, which covers it for a moment
//   after a copy on a narrow screen). A ?perf=1 run's bar (top right) covers
//   it too, which a dev measurement run accepts.
// - Built with createElement and textContent and styled through the CSSOM, as
//   the CSP requires (no style attributes, no HTML strings).

import { IMMORTAL_LABEL, immortalMessage } from '../../core/input/immortal.ts';

export const IMMORTAL_ID = 'glyph-immortal';
export const IMMORTAL_STATUS_ID = 'glyph-immortal-status';

export interface ImmortalUi {
  /** Shows the mode: the label while on, and the status line's message on each change; nothing when it did not change. */
  show(on: boolean): void;
  dispose(): void;
}

/** Mounts the label (hidden: the mode is off at every start) and the status line into `host` (main.ts: #view). */
export function mountImmortal(host: HTMLElement): ImmortalUi {
  const doc = host.ownerDocument;
  const label = doc.createElement('div');
  label.id = IMMORTAL_ID;
  label.setAttribute('aria-hidden', 'true');
  label.hidden = true;
  label.textContent = IMMORTAL_LABEL;
  Object.assign(label.style, {
    position: 'absolute', top: '4px', right: '4px', zIndex: '15', padding: '0 6px', font: '12px/1.5 ui-monospace, monospace',
    color: '#ccc', background: '#000', border: '1px solid #ccc', pointerEvents: 'none', userSelect: 'none', webkitUserSelect: 'none',
  });
  const status = doc.createElement('div');
  status.id = IMMORTAL_STATUS_ID;
  status.setAttribute('role', 'status');
  Object.assign(status.style, { position: 'absolute', width: '1px', height: '1px', margin: '-1px', overflow: 'hidden', clipPath: 'inset(50%)', whiteSpace: 'nowrap' });
  host.append(label, status);
  let shown = false;
  return {
    show(on) {
      if (on === shown) return;
      shown = on;
      label.hidden = !on;
      status.textContent = immortalMessage(on);
    },
    dispose() {
      label.remove();
      status.remove();
    },
  };
}
