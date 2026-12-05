// Immortal mode's indicator: a label at the top right of the 3D view while the
// mode is on, with the stats in it, and a status line that tells a screen
// reader each change of the mode. Thin DOM glue: the text is
// core/input/immortal.ts, tested in Node; this module places it
// (tests/gl/immortal.browser.test.ts).
//
// - main.ts mounts it into #view at boot and calls show() with the Session's
//   observed mode, hits and would-be health (Session.immortal, .immortalHits,
//   .wouldHealth) on every frame it uploads, so the label follows the sim,
//   never the keydown: a latch dropped at a resume, two presses that cancel, or
//   a dead player's toggle show nothing.
// - The stats (requirement R22's immortal mode, at the user's request: "the
//   alternative stats should be shown with number of hits taken and health
//   going negative accordingly", "where the indicator of immortal mode is
//   shown, not shown in the normal mode"): #glyph-immortal-stats, a span after
//   IMMORTAL and a line feed, HITS n over HP n while the mode is on, the hits
//   taken since the switch-on and the health at the switch-on less what they
//   would have taken. Empty while the mode is off: cleared at the switch-off,
//   so no stint's numbers stay in the hidden box, and the next switch-on writes
//   its own.
// - show() writes the DOM only when something changed: the label's hidden and
//   the status line on a change of the mode, the stats on a change of a number
//   while on (at most a few times a second). No per-frame DOM work.
// - The label (#glyph-immortal) is a plain element, read on demand: neither it
//   nor its stats is aria-hidden or live, so a screen reader finds IMMORTAL
//   HITS n HP n in browse mode and never hears it per hit; the status line
//   (#glyph-immortal-status, role=status, visually hidden but read) says each
//   change of the mode. `hidden` takes the box out of the accessibility tree
//   while the mode is off. It is in every build, production included.
// - Top right, not top centre: the top line (ui/status.ts) holds the view's
//   top left, and at the top right they never meet from 254 CSS px wide up,
//   both at their widest (under it, narrower than every phone in the device
//   matrix, the widest line may reach into the box: a measured exception the
//   user accepted on 2026-12-04, tests/gl/status.browser.test.ts, by up to
//   17 px in WebKit and 10.6 px in Chromium at 236x420; narrower still, where
//   #hint already asks to rotate or enlarge, the reach grows by 1 px for each
//   CSS px narrower, about 23 px in WebKit and 16.7 in Chromium at 230x420,
//   and from 234 px wide in WebKit, about 228 in Chromium, even the start
//   text meets the box). z-index 15:
//   over the stage and #hint, under the start and pause dialog (20), the bottom
//   dev bars (25), the copy fallback (30) and the copy status line (40, which
//   covers it for a moment after a copy on a narrow screen). A ?perf=1 run's
//   bar (top right) covers it too, which a dev measurement run accepts.
// - IMMORTAL is 12 px, and from 1600 CSS px wide the size of the kill counter
//   and the out-of-ammo signal (ui/status.ts, which share its style:
//   index.html's --status-font, 16 px, and 20 px from 2400), so on a large view
//   the three labels match. The stats are the labels' size (9 px under 360 CSS
//   px wide, 10 px to 599, 12 px to 1599) up to 16 px, where they stop, on
//   their own 1.25 line pitch (an inline block, on IMMORTAL's baseline): the
//   box and the out-of-ammo signal together then stay under WCAG's flash area
//   in any 10° window (tests/gl/status.browser.test.ts).
// - Three lines from a viewport 300 CSS px tall; below it index.html's
//   --status-ws makes the line feeds spaces, and the box one line. The text is
//   left-aligned in a box anchored at the right, so as the numbers gain digits
//   the box widens to the left.
// - Built with createElement, text nodes and textContent and styled through
//   the CSSOM, as the CSP requires (no style attributes, no HTML strings).

import { IMMORTAL_LABEL, immortalMessage, immortalStats } from '../../core/input/immortal.ts';

export const IMMORTAL_ID = 'glyph-immortal';
export const IMMORTAL_STATUS_ID = 'glyph-immortal-status';
export const IMMORTAL_STATS_ID = 'glyph-immortal-stats';

/**
 * The labels over the 3D view (this one, and ui/status.ts's top line, kill counter and out-of-ammo signal): #ccc on black in a
 * 1 px border, monospace, no pointer events, no selection; z-index 15. Each places itself and sets its font size.
 */
export const LABEL_STYLE = Object.freeze({
  position: 'absolute', zIndex: '15', padding: '0 6px', fontFamily: 'ui-monospace, monospace',
  color: '#ccc', background: '#000', border: '1px solid #ccc', pointerEvents: 'none', userSelect: 'none', webkitUserSelect: 'none',
});
/** A status line for screen readers (role=status): visually hidden by a 1 px clip, but read. */
export const STATUS_STYLE = Object.freeze({ position: 'absolute', width: '1px', height: '1px', margin: '-1px', overflow: 'hidden', clipPath: 'inset(50%)', whiteSpace: 'nowrap' });

export interface ImmortalUi {
  /**
   * Shows the mode, and while it is on its stats, `hits` (Session.immortalHits) and `health` (Session.wouldHealth): the
   * label and the status line's message on each change of the mode, the stats on each change of a number while on,
   * cleared at the switch-off; nothing when nothing changed.
   */
  show(on: boolean, hits: number, health: number): void;
  dispose(): void;
}

/** Mounts the label (hidden, its stats empty: the mode is off at every start) and the status line into `host` (main.ts: #view). */
export function mountImmortal(host: HTMLElement): ImmortalUi {
  const doc = host.ownerDocument;
  const label = doc.createElement('div');
  label.id = IMMORTAL_ID;
  label.hidden = true;
  label.textContent = IMMORTAL_LABEL;
  // 12 px below 1600 CSS px wide; from there the labels' size (index.html's --status-font), so the three match. Three
  // lines, or one under 300 px tall (--status-ws).
  Object.assign(label.style, LABEL_STYLE, { top: '4px', right: '4px', fontSize: 'max(12px, var(--status-font, 12px))', lineHeight: '1.5', whiteSpace: 'var(--status-ws, pre)' });
  const stats = doc.createElement('span');
  stats.id = IMMORTAL_STATS_ID;
  // The labels' size up to 16 px, on its own pitch: an inline block, so IMMORTAL's line does not set its lines.
  Object.assign(stats.style, { display: 'inline-block', lineHeight: '1.25', fontSize: 'min(var(--status-font, 12px), 16px)' });
  label.append('\n', stats);
  const status = doc.createElement('div');
  status.id = IMMORTAL_STATUS_ID;
  status.setAttribute('role', 'status');
  Object.assign(status.style, STATUS_STYLE);
  host.append(label, status);
  let shown = false;
  /** The numbers the stats show; -1 hits while they are empty (the mode off), so the next switch-on writes its own. */
  let shownHits = -1;
  let shownHealth = 0;
  return {
    show(on, hits, health) {
      if (on && (hits !== shownHits || health !== shownHealth)) {
        shownHits = hits;
        shownHealth = health;
        stats.textContent = immortalStats(hits, health);
      }
      if (on === shown) return;
      shown = on;
      label.hidden = !on;
      status.textContent = immortalMessage(on);
      if (on) return;
      stats.textContent = '';
      shownHits = -1;
    },
    dispose() {
      label.remove();
      status.remove();
    },
  };
}
