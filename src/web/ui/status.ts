// The kill counter and the out-of-ammo signal (origin R24, at the user's
// request: "Add a counter of monsters killed", and a clear "out of ammo"
// signal): two labels over the 3D view's bottom corners, and a status line
// that tells a screen reader the signal's changes. Thin DOM glue: the text,
// the state and the status line's rule are core/input/status.ts, tested in
// Node; this module places them (tests/gl/status.browser.test.ts).
//
// - main.ts mounts it into #view at boot, after IMMORTAL, and calls show()
//   with the Session's kills and ammoState on every frame it uploads, so the
//   labels follow the sim. show() compares two integers and writes the DOM
//   only when one changed: one text write per change, none per frame.
// - The counter (#glyph-kills), bottom left: KILLS n, mounted as KILLS 0 so it
//   reads that before the first upload (behind the start dialog). A plain
//   element, not aria-hidden and not live: a screen reader finds it on demand
//   and never hears it per kill.
// - The signal (#glyph-ammo), bottom right: bold white on black in a white
//   border, its lines centred; aria-hidden, and hidden while off and dead. Its
//   status line (#glyph-ammo-status, role=status, visually hidden but read)
//   says what the rule says, by dry spell, never the countdown. The refill
//   turns OUT OF AMMO into LOW AMMO in place: the box never blinks off.
// - Their style is IMMORTAL's (ui/immortal.ts LABEL_STYLE), at index.html's
//   --status-font (9 px under 360 CSS px wide up to 20 px from 2400) and
//   line-height 1.25; under 300 px tall --status-ws makes the signal one line.
//   Grey and white on black only (R = G = B): never red, and never part of the
//   frame border's red cue. Every build, production included.
// - Above #hint: while it shows (fewer than LAYOUT_HINT_COLS columns) it covers
//   the view's bottom, so a ResizeObserver on its box (through a probe
//   inside it, below) sets --status-bottom on the host to its height + 4 px,
//   which both labels' bottom reads; hidden, it measures 0 and they are 4 px
//   in again. It runs when the hint's box changes, never per frame, and so
//   also follows a re-wrap of its text at a width that keeps the grid.
// - z-index 15, IMMORTAL's layer: over the stage and #hint, under the start
//   and pause dialog (20), the bottom dev bars (25, dev and preview builds) and
//   the copy UI (30 and 40). The top left stays the dev HUD's.
// - Built with createElement and textContent and styled through the CSSOM, as
//   the CSP requires (no style attributes, no HTML strings).

import { AMMO_OFF, ammoShown, ammoText, killsText, SAID_NONE, statusSaid, statusSays } from '../../core/input/status.ts';
import { LABEL_STYLE, STATUS_STYLE } from './immortal.ts';

export const KILLS_ID = 'glyph-kills';
export const AMMO_ID = 'glyph-ammo';
export const AMMO_STATUS_ID = 'glyph-ammo-status';

/** The labels' gap from the view's edges, and above #hint, in CSS px. */
const INSET = 4;

export interface StatusUi {
  /** Shows the kill count and the signal's state (Session.kills, Session.ammoState); writes only what changed. */
  show(kills: number, ammoState: number): void;
  dispose(): void;
}

/** Mounts the counter (KILLS 0), the signal (hidden) and its status line into `host` (main.ts: #view), and lifts the labels above `hint` while it shows. */
export function mountStatus(host: HTMLElement, hint: HTMLElement | null): StatusUi {
  const doc = host.ownerDocument;
  const label = (id: string): HTMLElement => {
    const el = doc.createElement('div');
    el.id = id;
    Object.assign(el.style, LABEL_STYLE, { bottom: `var(--status-bottom, ${INSET}px)`, fontSize: 'var(--status-font, 12px)', lineHeight: '1.25' });
    return el;
  };
  const counter = label(KILLS_ID);
  counter.style.left = `${INSET}px`;
  counter.textContent = killsText(0);
  const signal = label(AMMO_ID);
  Object.assign(signal.style, { right: `${INSET}px`, color: '#fff', border: '2px solid #fff', fontWeight: 'bold', textAlign: 'center', whiteSpace: 'var(--status-ws, pre)' });
  signal.setAttribute('aria-hidden', 'true');
  signal.hidden = true;
  const status = doc.createElement('div');
  status.id = AMMO_STATUS_ID;
  status.setAttribute('role', 'status');
  Object.assign(status.style, STATUS_STYLE);
  host.append(counter, signal, status);
  // A probe over the hint's box, one level below #stage: main.ts shows and hides the hint inside its ResizeObserver on
  // #stage, so an observation of the hint itself (as deep as #stage) would wait a frame, with the browser's "loop
  // completed with undelivered notifications" error; the probe's is delivered in the same loop.
  const probe = doc.createElement('div');
  probe.setAttribute('aria-hidden', 'true');
  Object.assign(probe.style, { position: 'absolute', inset: '0', visibility: 'hidden', pointerEvents: 'none' });
  const lift = hint === null ? null : new ResizeObserver(() => host.style.setProperty('--status-bottom', `${hint.getBoundingClientRect().height + INSET}px`));
  if (hint !== null) {
    hint.append(probe);
    lift?.observe(probe);
  }
  let kills = 0;
  let state = AMMO_OFF;
  let said = SAID_NONE;
  return {
    show(k, s) {
      if (k !== kills) {
        kills = k;
        counter.textContent = killsText(k);
      }
      if (s === state) return;
      state = s;
      const say = statusSays(said, s);
      said = statusSaid(said, s);
      if (ammoShown(s)) {
        signal.textContent = ammoText(s);
        if (signal.hidden) signal.hidden = false;
      } else if (!signal.hidden) signal.hidden = true;
      if (say !== '') status.textContent = say;
    },
    dispose() {
      lift?.disconnect();
      probe.remove();
      host.style.removeProperty('--status-bottom');
      counter.remove();
      signal.remove();
      status.remove();
    },
  };
}
