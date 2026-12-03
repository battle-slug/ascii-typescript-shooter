// The start and pause dialog: the page opens on it, so the game never starts
// before the player is ready, and Esc, a blur or a hidden page brings it back.
// When the player dies it opens as the card that says so (R22, at the user's
// request), and its button plays again.
// Thin DOM glue: its text and key rules are core/input/dialog.ts. Built with
// createElement and textContent and styled through the CSSOM, as the CSP
// requires (no style attributes, no HTML strings).
//
// - It owns Pause.user (main.ts): deps.opened sets it, deps.closed clears it.
//   No tick runs while it is up, and the frame behind it (tick 0 before Start,
//   the frame of the death in 'dead') stays on screen; Start is a resume like
//   any other.
// - An overlay in its host (main.ts: #view, over the 3D view only, never the
//   key legend; under the copy fallback and its status line), translucent, with
//   a centred box. Not a native <dialog>: Chromium's close watcher lets Esc, or
//   Android back, dismiss a modal <dialog> before any user activation, even
//   with `cancel` prevented. role=dialog, aria-modal, aria-labelledby its title.
// - Keys, in a window keydown listener in the capture phase, so it runs before
//   every other listener: while it is open, Enter and Space close it, Escape
//   closes it when paused, and Tab keeps focus on its button; it consumes those
//   four (preventDefault and stopImmediatePropagation), so the keyboard's
//   listener never latches them and the key that starts the game never reaches
//   the sim; in 'dead' only Enter closes it, and Space (the fire key) and
//   Escape do nothing (core/input/dialog.ts). Other keys pass. While playing,
//   the pause key opens it in 'paused', consumed the same way, with Shift held
//   or not (core/input/dialog.ts isPauseKey): Ctrl, Meta and Alt chords and
//   repeats pass, their defaults left to the browser.
//   While the copy fallback is open (deps.modalOpen) it leaves every key to the
//   fallback: the fallback's Escape closes the fallback only.
// - die() (main.ts, on the frame of the death) opens it in 'dead', only while
//   playing: never over the start or pause dialog, and never after dispose().
//   pause() and die() share show(): a blur or a hide leaves the dead card up.
// - A window blur, or the page being hidden (visibilitychange, pagehide), while
//   playing opens it in 'paused' too; it stays up when the page is back. Not
//   with deps.pauseOnLeave false (lockstep, where the agent owns the clock).
//   With the copy fallback open it opens all the same, under the fallback,
//   which keeps the focus and its keys: so the game stays paused when the
//   fallback closes, by its Escape or its button, or by itself when a slow
//   clipboard write succeeds late, with nobody there.
// - The button takes clicks and taps. Opening focuses it (not under the copy
//   fallback); closing blurs it, so the keys go back to the page. pause() and
//   resume() are idempotent. When the copy fallback closes while it is open
//   (its Escape or button, or a slow write's late success), focus() gives the
//   button the focus back, which the fallback kept (main.ts calls it from the
//   copy UI's modal hook), so the focus and a screen reader are back on the
//   dialog rather than on the page's body.
// - The box lists the player's keys in every state, between the intro and the
//   prompt: title, intro (start and dead), keys, prompt, button. deps.keys is
//   the key legend strip's player entries (main.ts), rendered by the strip's
//   own function (ui/legend.ts renderLegend), so the two never disagree; never
//   the dev keys. Built once at mount: kbd keys, user-select: none (the text
//   lines stay selectable), nothing focusable, so Tab stays on the button.
//   aria-describedby names the intro, the list, then the prompt.
// - The start's intro says to hold Shift for the full turn and strafe rates
//   (core/input/legend.ts FAST_HINT, in the intro's one paragraph:
//   core/input/dialog.ts startIntro) while deps.keys lists a game key; under
//   ?bakeoff=1, whose list has none, it is the intro without it.
// - dispose() removes it and its listeners without resuming (main.ts: the
//   text screen).

import { isGameKey } from '../../core/input/controls.ts';
import { DIALOG_TEXT, dialogKeyAction, isPauseKey, startIntro, type DialogState } from '../../core/input/dialog.ts';
import { FAST_HINT, type LegendEntry } from '../../core/input/legend.ts';
import { renderLegend } from './legend.ts';

/** The overlay's element id (production UI: never on tools/dist-check.ts's FORBIDDEN list). */
export const DIALOG_ID = 'glyph-dialog';
const TITLE_ID = 'glyph-dialog-title';
const TEXT_ID = 'glyph-dialog-text';
const KEYS_ID = 'glyph-dialog-keys';
const PROMPT_ID = 'glyph-dialog-prompt';
/** Over the stage and the hint; under the bottom dev bars (25, so they stay usable), the copy fallback (30) and its status line (40). */
const DIALOG_Z = '20';

export interface DialogDeps {
  /** It opened: 'start' at mount, 'paused' after a pause, 'dead' at a death. Set Pause.user. */
  readonly opened: (state: DialogState) => void;
  /** It closed: 'start' is the Start (the run begins), 'paused' a Resume, 'dead' Play again (a new game). Clear Pause.user. */
  readonly closed: (state: DialogState) => void;
  /** The copy fallback is open (Pause.modal): it keeps every key and the focus; a blur or a hide still opens the dialog, under it. */
  readonly modalOpen: () => boolean;
  /** A blur or a hidden page pauses (default true; main.ts passes false in lockstep). */
  readonly pauseOnLeave?: boolean;
  /** The keys the box lists: the key legend strip's player entries (ui/legend.ts playerEntries), never the dev keys. */
  readonly keys: readonly LegendEntry[];
}

export interface DialogUi {
  /** 'start', 'paused' or 'dead' while it is open; null while playing. */
  readonly state: DialogState | null;
  /** The pause (Esc, a blur, a hidden page): opens it in 'paused', only while playing. With the copy fallback open (a blur or a hide), under the fallback. */
  pause(): void;
  /** The player died (main.ts): opens it in 'dead', only while playing; its button is Play again. */
  die(): void;
  /** The button: Start, Resume or Play again. Closes it; nothing while it is closed. */
  resume(): void;
  /** While it is open and the copy fallback is not, focuses its button (main.ts: when the fallback closes over it); otherwise nothing. */
  focus(): void;
  dispose(): void;
}

/** Mounts the dialog into `host` and opens it in 'start'. */
export function mountDialog(host: HTMLElement, deps: DialogDeps): DialogUi {
  const doc = host.ownerDocument;
  const win = doc.defaultView ?? window;
  const ac = new AbortController();
  const opts = { signal: ac.signal };
  let state: DialogState | null = null;
  let disposed = false;

  const overlay = doc.createElement('div');
  overlay.id = DIALOG_ID;
  overlay.setAttribute('role', 'dialog');
  overlay.setAttribute('aria-modal', 'true');
  overlay.setAttribute('aria-labelledby', TITLE_ID);
  overlay.setAttribute('aria-describedby', `${TEXT_ID} ${KEYS_ID} ${PROMPT_ID}`);
  // The spacing reads --dialog-inset, --dialog-pad and --dialog-gap, which index.html tightens in a view under 300 CSS px tall
  // (a landscape phone under its browser's bars, below the layout presets), so the box still fits there without scrolling.
  Object.assign(overlay.style, {
    position: 'absolute', inset: '0', zIndex: DIALOG_Z, display: 'none', overflow: 'auto', padding: 'var(--dialog-inset, 8px)', boxSizing: 'border-box',
    background: 'rgba(0, 0, 0, 0.5)',
  });
  // margin: auto centres the box in the flex overlay, and keeps its top in view if it ever overflows.
  const box = doc.createElement('div');
  Object.assign(box.style, {
    margin: 'auto', maxWidth: '36em', padding: 'var(--dialog-pad, 12px 16px)', boxSizing: 'border-box', display: 'flex', flexDirection: 'column', alignItems: 'center',
    gap: 'var(--dialog-gap, 8px)', textAlign: 'center', background: '#000', color: '#ccc', border: '1px solid #ccc', font: '16px/1.25 ui-monospace, monospace',
  });
  const title = doc.createElement('h2');
  title.id = TITLE_ID;
  Object.assign(title.style, { margin: '0', font: 'inherit', fontWeight: 'bold' });
  const text = doc.createElement('div');
  text.id = TEXT_ID;
  Object.assign(text.style, { display: 'flex', flexDirection: 'column', gap: '4px' });
  // The player's keys: the strip's renderer, once; it never changes with the state.
  const keys = renderLegend(doc, [{ kind: 'player', entries: deps.keys }]);
  keys.id = KEYS_ID;
  const prompt = doc.createElement('p');
  prompt.id = PROMPT_ID;
  prompt.style.margin = '0';
  const button = doc.createElement('button');
  button.type = 'button';
  Object.assign(button.style, { font: 'inherit', color: '#000', background: '#ccc', border: '1px solid #ccc', padding: '4px 16px', minWidth: '8em' });
  box.append(title, text, keys, prompt, button);
  overlay.append(box);
  host.append(overlay);

  // The start's intro says to hold Shift while the box lists the game keys; not under ?bakeoff=1, whose list has none.
  const hint = deps.keys.some((e) => e.keys.some((k) => isGameKey(k.code))) ? FAST_HINT : '';
  function render(s: DialogState): void {
    const t = DIALOG_TEXT[s];
    title.textContent = t.title;
    const intro = s === 'start' ? startIntro(hint) : t.intro;
    text.replaceChildren(
      ...intro.map((line) => {
        const p = doc.createElement('p');
        p.style.margin = '0';
        p.textContent = line;
        return p;
      }),
    );
    // No intro (paused): no empty row in the box.
    text.style.display = intro.length === 0 ? 'none' : 'flex';
    prompt.textContent = t.prompt;
    button.textContent = t.button;
  }

  function open(next: DialogState): void {
    state = next;
    render(next);
    overlay.style.display = 'flex';
    deps.opened(next);
    // Under the copy fallback (a blur or a hide while it is open), the fallback keeps the focus, and with it its keys.
    if (!deps.modalOpen()) button.focus();
  }

  /** Opens it in `s` while playing: 'paused' (Esc never gets here while the copy fallback is open; a blur or a hide does), or 'dead'. */
  function show(s: DialogState): void {
    if (disposed || state !== null) return;
    open(s);
  }
  const pause = (): void => show('paused');

  function resume(): void {
    if (disposed || state === null) return;
    const was = state;
    state = null;
    button.blur();
    overlay.style.display = 'none';
    deps.closed(was);
  }

  const consume = (e: Event): void => {
    e.preventDefault();
    e.stopImmediatePropagation();
  };
  win.addEventListener(
    'keydown',
    (e) => {
      if (deps.modalOpen()) return;
      if (state === null) {
        if (!isPauseKey(e)) return;
        consume(e);
        pause();
        return;
      }
      const action = dialogKeyAction(e, state);
      if (action === 'pass') return;
      consume(e);
      if (action === 'close') resume();
      else if (action === 'focus') button.focus();
    },
    { capture: true, signal: ac.signal },
  );
  button.addEventListener('click', resume, opts);
  const leave = (): void => {
    if (deps.pauseOnLeave !== false) pause();
  };
  // Only the window's own blur (focus leaving the page), not an element's blur seen on its way down.
  win.addEventListener('blur', (e) => {
    if (e.target === win) leave();
  }, opts);
  win.addEventListener('pagehide', leave, opts);
  doc.addEventListener(
    'visibilitychange',
    () => {
      if (doc.hidden) leave();
    },
    opts,
  );

  open('start');
  return {
    get state() {
      return state;
    },
    pause,
    die: () => show('dead'),
    resume,
    focus() {
      if (disposed || state === null || deps.modalOpen()) return;
      button.focus();
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      ac.abort();
      overlay.remove();
    },
  };
}
