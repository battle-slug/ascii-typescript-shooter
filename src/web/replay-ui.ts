// The ?record=1 export (dev and preview only; compiled out of production): the
// recorded TickIntent stream (core/replay/recorder.ts) as .replay.txt text, by
// copy or download. Key N (main.ts) marks the current tick. tools/play.ts
// --replay and the replay tests take the file as it is.
//
// The bar sits at the bottom right of its host (main.ts: #view, the 3D view),
// so it never covers the key legend below the view, and over the start and
// pause dialog, so it stays usable while the game is paused.

import type { ReplayHeader } from '../core/replay/format.ts';
import type { IntentRecorder } from '../core/replay/recorder.ts';

/** The export bar's element id (tools/dist-check.ts forbids it in production). */
export const REPLAY_UI_ID = 'glyph-replay-ui';

/** Mounts the bar in `host`: a positioned element (main.ts: #view) or the body. Returns its removal. */
export function mountReplayUi(rec: IntentRecorder, header: () => ReplayHeader, host: HTMLElement = document.body): () => void {
  const bar = document.createElement('div');
  bar.id = REPLAY_UI_ID;
  // Over the dialog (20), under the copy fallback (30).
  Object.assign(bar.style, { position: 'absolute', right: '4px', bottom: '4px', zIndex: '25', display: 'flex', gap: '4px', font: '12px ui-monospace, monospace' });
  const button = (label: string, onClick: () => void): HTMLButtonElement => {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = label;
    b.addEventListener('click', () => {
      onClick();
      b.blur(); // the keyboard ignores keys aimed at a button: give them back to the game
    });
    bar.append(b);
    return b;
  };
  const copy = button('copy replay', () => {
    void navigator.clipboard.writeText(rec.text(header())).then(
      () => (copy.textContent = `copied ${rec.ticks} ticks`),
      () => (copy.textContent = 'copy failed'),
    );
  });
  button('save replay', () => {
    const url = URL.createObjectURL(new Blob([rec.text(header())], { type: 'text/plain' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = `glyph-${new Date().toISOString().replace(/[:.]/g, '-')}.replay.txt`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  });
  host.append(bar);
  return () => bar.remove();
}
