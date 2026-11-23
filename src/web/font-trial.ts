// The font-trial harness's page side (task 0.3; docs/testing/device-protocol.md
// section 2), dev and preview builds only: main.ts mounts it behind
// __DEV_TOOLS__ with `?bakeoff=1`, so production compiles it out
// (tools/dist-check.ts forbids its element id and the log format).
//
// A bar over the stage shows the trial number (never the glyph: the tester
// must not see it) and offers the trial log (core/trial/bakeoff.ts, JSON) by
// copy or download. Keys: R reveals the view for BAKEOFF_REVEAL_TICKS ticks,
// then it blanks; T selects the next trial (and blanks the view). The bar sits
// at the bottom left of its host (main.ts: #view, the 3D view), so it never
// covers the key legend below the view, and over the start and pause dialog.

import { BAKEOFF_REVEAL_TICKS, type Bakeoff } from '../core/trial/bakeoff.ts';
import { TRIAL_COUNT } from '../core/trial/trials.ts';

/** The bar's element id (tools/dist-check.ts forbids it in production). */
export const TRIAL_UI_ID = 'glyph-trial-ui';
/** The debug keys, as KeyboardEvent.code. */
export const TRIAL_KEYS = Object.freeze({ reveal: 'KeyR', next: 'KeyT' } as const);

/**
 * Mounts the bar for `b` in `host` (a positioned element, main.ts: #view, or
 * the body); `tick()` is the current frame's tick. Returns the key handler:
 * true when it took the key.
 */
export function mountTrialUi(b: Bakeoff, tick: () => number, host: HTMLElement = document.body): (code: string) => boolean {
  const bar = document.createElement('div');
  bar.id = TRIAL_UI_ID;
  // Over the dialog (20), under the copy fallback (30).
  Object.assign(bar.style, { position: 'absolute', left: '4px', bottom: '4px', zIndex: '25', display: 'flex', gap: '4px', alignItems: 'center', font: '12px ui-monospace, monospace', color: '#ccc' });
  const label = document.createElement('span');
  const button = (text: string, onClick: () => void): HTMLButtonElement => {
    const el = document.createElement('button');
    el.type = 'button';
    el.textContent = text;
    el.addEventListener('click', () => {
      onClick();
      el.blur(); // keep R and T going to the page
    });
    bar.append(el);
    return el;
  };
  const update = (): void => {
    label.textContent = b.index < 0 ? 'no trial' : `trial ${b.index + 1}/${TRIAL_COUNT}`;
  };
  const reveal = (): void => b.reveal(tick());
  const next = (): void => {
    b.next();
    update();
  };
  bar.append(label);
  button(`reveal ${BAKEOFF_REVEAL_TICKS}t (R)`, reveal);
  button('next trial (T)', next);
  const copy = button('copy log', () => {
    void navigator.clipboard.writeText(b.logText()).then(
      () => (copy.textContent = 'log copied'),
      () => (copy.textContent = 'copy failed'),
    );
  });
  button('save log', () => {
    const url = URL.createObjectURL(new Blob([b.logText()], { type: 'application/json' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = `glyph-font-trial-${new Date().toISOString().replace(/[:.]/g, '-')}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  });
  update();
  host.append(bar);
  return (code) => {
    if (code === TRIAL_KEYS.reveal) reveal();
    else if (code === TRIAL_KEYS.next) next();
    else return false;
    return true;
  };
}
