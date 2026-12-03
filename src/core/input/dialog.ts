// The start and pause dialog's rules: its text, the pause key, and what the
// open dialog does with a key. Pure: src/web/ui/dialog.ts builds the DOM and
// does what these rules say.
//
// - The page opens on the dialog in 'start', and nothing ticks until Start.
//   While playing, the pause key (Escape with no Ctrl, Meta or Alt, not a
//   repeat; Shift may be held, as players hold it for the full turn and strafe
//   rates) reopens it in 'paused'; so do a window blur and a hidden page.
// - When the player dies it opens in 'dead' (R22, at the user's request: the
//   player dies and the card says so; main.ts), whose button, Play again,
//   starts the level over. Space, the fire key, does not close it there: a
//   player firing as they die would skip the card unread.
// - While it is open, Enter and Space close it (Start or Resume; Enter alone
//   in 'dead'), Escape closes it only when paused, and Tab keeps focus on its
//   button. The dialog consumes all four, repeats and Ctrl, Meta or Alt chords
//   included, so none reaches the keyboard's listener, and a key held into the
//   pause never resumes it. Every other key passes: Shift+C still copies the
//   frame behind it, and the dev keys still work.
// - The text is printable ASCII. The title is the working name; the public
//   name is undecided. In every state the box lists the player's keys (the
//   key legend's player entries, input/legend.ts) between the intro and the
//   prompt: title, intro (start and dead), the keys, prompt, button.
// - The start's intro is one paragraph (startIntro). While the box lists the
//   game keys, src/web/ui/dialog.ts gives it the key legend's sentence on
//   Shift (input/legend.ts FAST_HINT; R22's keyboard stand-ins, at the user's
//   request) after its first sentence, so the sentence costs the box no line
//   on a landscape phone; DIALOG_TEXT.start's intro is the one without it.

/** The pause key's physical key (KeyboardEvent.code); the legend lists it. */
export const PAUSE_KEY_CODE = 'Escape';

export type DialogState = 'start' | 'paused' | 'dead';

export interface DialogText {
  readonly title: string;
  /** The lines above the key list. */
  readonly intro: readonly string[];
  /** The line below the key list: how to close the dialog. */
  readonly prompt: string;
  readonly button: string;
}

/**
 * The start's intro, one paragraph: `hint` (the key legend's sentence on Shift, input/legend.ts FAST_HINT, or '' for none)
 * after its first sentence, so the sentence costs the box no line on a landscape phone.
 */
export function startIntro(hint: string): readonly string[] {
  return Object.freeze([`Keyboard only.${hint === '' ? '' : ` ${hint}`} These keys stay listed at the bottom of the screen.`]);
}

export const DIALOG_TEXT: { readonly [K in DialogState]: DialogText } = Object.freeze({
  start: Object.freeze({
    title: 'glyph',
    intro: startIntro(''),
    prompt: 'Press Enter or Space, or click Start.',
    button: 'Start',
  }),
  paused: Object.freeze({
    title: 'Paused',
    intro: Object.freeze([]),
    prompt: 'Press Esc, Enter or Space, or click Resume.',
    button: 'Resume',
  }),
  dead: Object.freeze({
    title: 'You died',
    intro: Object.freeze(['Your health ran out. Play again starts the level over.']),
    prompt: 'Press Enter, or click Play again.',
    button: 'Play again',
  }),
});

/** The KeyboardEvent fields the rules see. Shift held changes none of them: Shift+Esc pauses, Shift+Enter starts. */
export interface DialogKey {
  readonly code: string;
  readonly shiftKey: boolean;
  readonly ctrlKey: boolean;
  readonly metaKey: boolean;
  readonly altKey: boolean;
  readonly repeat: boolean;
}

const chord = (k: DialogKey): boolean => k.ctrlKey || k.metaKey || k.altKey;

/**
 * The pause key: Escape with no Ctrl, Meta or Alt, and not a repeat. Shift may be held: players hold it through play for the
 * full turn and strafe rates (R22's keyboard stand-ins), so Esc pauses and resumes with it.
 */
export function isPauseKey(k: DialogKey): boolean {
  return k.code === PAUSE_KEY_CODE && !chord(k) && !k.repeat;
}

/**
 * What the open dialog does with a keydown: close it (Start, Resume or Play
 * again), keep focus on its button, swallow the key, or let it pass to the
 * other listeners.
 */
export type DialogKeyAction = 'close' | 'focus' | 'swallow' | 'pass';

export function dialogKeyAction(k: DialogKey, state: DialogState): DialogKeyAction {
  if (k.code === 'Tab') return 'focus';
  if (k.code === PAUSE_KEY_CODE) return state === 'paused' && isPauseKey(k) ? 'close' : 'swallow';
  if (k.code !== 'Enter' && k.code !== 'NumpadEnter' && k.code !== 'Space') return 'pass';
  // Space fires: in 'dead' it is swallowed, so a player firing as they die reads the card.
  return k.repeat || chord(k) || (state === 'dead' && k.code === 'Space') ? 'swallow' : 'close';
}
