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
// - 12 px text, and from 1600 CSS px wide the size of the kill counter and
//   the out-of-ammo signal (ui/status.ts, which share its style: index.html's
//   --status-font, 16 px, and 20 px from 2400), so on a large view the three
//   labels match.
// - Built with createElement and textContent and styled through the CSSOM, as
//   the CSP requires (no style attributes, no HTML strings).

import { IMMORTAL_LABEL, immortalMessage } from '../../core/input/immortal.ts';

export const IMMORTAL_ID = 'glyph-immortal';
export const IMMORTAL_STATUS_ID = 'glyph-immortal-status';

/**
 * The labels over the 3D view (this one, and ui/status.ts's kill counter and out-of-ammo signal): #ccc on black in a
 * 1 px border, monospace, no pointer events, no selection; z-index 15. Each places itself and sets its font size.
 */
export const LABEL_STYLE = Object.freeze({
  position: 'absolute', zIndex: '15', padding: '0 6px', fontFamily: 'ui-monospace, monospace',
  color: '#ccc', background: '#000', border: '1px solid #ccc', pointerEvents: 'none', userSelect: 'none', webkitUserSelect: 'none',
});
/** A status line for screen readers (role=status): visually hidden by a 1 px clip, but read. */
export const STATUS_STYLE = Object.freeze({ position: 'absolute', width: '1px', height: '1px', margin: '-1px', overflow: 'hidden', clipPath: 'inset(50%)', whiteSpace: 'nowrap' });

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
  // 12 px below 1600 CSS px wide; from there the labels' size (index.html's --status-font), so the three match.
  Object.assign(label.style, LABEL_STYLE, { top: '4px', right: '4px', fontSize: 'max(12px, var(--status-font, 12px))', lineHeight: '1.5' });
  const status = doc.createElement('div');
  status.id = IMMORTAL_STATUS_ID;
  status.setAttribute('role', 'status');
  Object.assign(status.style, STATUS_STYLE);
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
