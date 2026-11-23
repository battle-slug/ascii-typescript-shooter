// Copy-as-text input rules (plan: "Copy as text (origin R18)", task 1.10).
//
// Pure: src/web/ui/copy.ts classifies the DOM event target and the selection,
// and does what these rules say.
//
// - Shift+C, by physical key (KeyboardEvent.code), copies; key repeat is
//   ignored, and so are Ctrl, Meta and Alt chords (Ctrl/Cmd+C is the native
//   copy event) and typing in a form field.
// - The native copy event (Ctrl/Cmd+C) supplies the same text only when the
//   selection is collapsed and the target is neither the fallback textarea nor a
//   form field; otherwise the browser copies the user's selection untouched.
// - The feedback message appears within COPY_FEEDBACK_DEADLINE_MS of the copy
//   and stays COPY_MESSAGE_MS. These are UI timings, not sim tuning: they are
//   kept out of tuning.ts, whose hash is in every golden header.

/** The copy shortcut's physical key, with Shift. */
export const COPY_KEY_CODE = 'KeyC';
/** A success or failure message is visible within this long of the copy. */
export const COPY_FEEDBACK_DEADLINE_MS = 200;
/**
 * A write still pending this long shows the pending message, so a message is
 * always up by the deadline. Nothing opens: the fallback (which pauses the
 * game) opens only when the write rejects or is given up on (COPY_GIVE_UP_MS).
 */
export const COPY_PENDING_MS = 150;
/**
 * A write still pending this long is given up on: the fallback opens, so a
 * write that never settles still leaves the text to copy by hand. A later
 * success closes it again.
 */
export const COPY_GIVE_UP_MS = 3000;
/** How long the message stays. */
export const COPY_MESSAGE_MS = 2500;

/** Where a key or copy event is aimed: the fallback textarea, another form field, or anything else. */
export type CopyTarget = 'other' | 'field' | 'fallback';

/** The KeyboardEvent fields the shortcut reads. */
export interface CopyKey {
  readonly code: string;
  readonly shiftKey: boolean;
  readonly ctrlKey: boolean;
  readonly metaKey: boolean;
  readonly altKey: boolean;
  readonly repeat: boolean;
}

/** True when this keydown is the copy shortcut: Shift+C, not a repeat, outside form fields. */
export function isCopyShortcut(k: CopyKey, target: CopyTarget): boolean {
  return k.code === COPY_KEY_CODE && k.shiftKey && !k.ctrlKey && !k.metaKey && !k.altKey && !k.repeat && target !== 'field';
}

/** True when the native copy event should supply the frame text (and preventDefault). */
export function nativeCopyActs(selectionCollapsed: boolean, target: CopyTarget): boolean {
  return selectionCollapsed && target === 'other';
}

export type CopyOutcome = 'copied' | 'failed';

/** The feedback message for an outcome, or for a write still pending at COPY_PENDING_MS; printable ASCII. */
export function copyMessage(outcome: CopyOutcome | 'pending', cols: number, rows: number): string {
  if (outcome === 'pending') return 'copying the view as text...';
  return outcome === 'copied' ? `copied the view as text (${cols}x${rows})` : 'copy failed: the text is selected below, copy it with Ctrl+C or Cmd+C';
}
