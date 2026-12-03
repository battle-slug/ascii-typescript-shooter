// The start and pause dialog's rules (src/core/input/dialog.ts; the DOM is
// src/web/ui/dialog.ts, tested in tests/gl/dialog.browser.test.ts): its text,
// string by string and printable ASCII, the start's intro with the key
// legend's sentence on Shift in its one paragraph (startIntro, FAST_HINT); the
// pause key, Escape, with Shift held or not (players hold Shift through play
// for the full turn and strafe rates), never a repeat or a Ctrl, Meta or Alt
// chord; and what the open dialog does with a key: Enter and Space close it
// (Start or Resume), Escape, Shift or not, closes it only when paused, Tab
// keeps focus on its button, repeats and chords of those four are swallowed,
// and every other key passes (Shift+C, the dev keys, the game keys).
// - The dead state (R22, at the user's request: the player dies and the card
//   says so): You died, why and what Play again does; Enter or NumpadEnter,
//   Shift or not, plays again, and Space (the fire key) and Escape, Shift or
//   not, do nothing there, nor do their repeats and chords (negative control:
//   Space still closes the start and pause dialogs).

import { describe, expect, it } from 'vitest';
import { DIALOG_TEXT, dialogKeyAction, isPauseKey, PAUSE_KEY_CODE, startIntro, type DialogKey, type DialogKeyAction, type DialogState } from '../../src/core/input/dialog.ts';
import { FAST_HINT } from '../../src/core/input/legend.ts';

const key = (code: string, over: Partial<DialogKey> = {}): DialogKey => ({ code, shiftKey: false, ctrlKey: false, metaKey: false, altKey: false, repeat: false, ...over });
const PRINTABLE = /^[\x20-\x7E]+$/;
const CHORDS: readonly Partial<DialogKey>[] = [{ ctrlKey: true }, { metaKey: true }, { altKey: true }];

describe('the dialog text (the key list goes between the intro and the prompt)', () => {
  it('start: the working name, keyboard only and where the keys stay, then (after the keys) how to start', () => {
    expect(DIALOG_TEXT.start).toEqual({
      title: 'glyph',
      intro: ['Keyboard only. These keys stay listed at the bottom of the screen.'],
      prompt: 'Press Enter or Space, or click Start.',
      button: 'Start',
    });
  });

  it("start, as the box shows it while it lists the game keys: the key legend's sentence on Shift after the first sentence, in the one paragraph (startIntro); with no sentence, the intro above", () => {
    expect(startIntro(FAST_HINT)).toEqual(['Keyboard only. Hold Shift to turn and strafe fast. These keys stay listed at the bottom of the screen.']);
    expect(FAST_HINT).toBe('Hold Shift to turn and strafe fast.');
    expect(startIntro('')).toEqual(DIALOG_TEXT.start.intro);
    expect(Object.isFrozen(startIntro(FAST_HINT))).toBe(true);
  });

  it('paused: no intro, then (after the keys) how to resume', () => {
    expect(DIALOG_TEXT.paused).toEqual({ title: 'Paused', intro: [], prompt: 'Press Esc, Enter or Space, or click Resume.', button: 'Resume' });
  });

  it('dead: You died, why and what Play again does, then (after the keys) Enter or a click', () => {
    expect(DIALOG_TEXT.dead).toEqual({
      title: 'You died',
      intro: ['Your health ran out. Play again starts the level over.'],
      prompt: 'Press Enter, or click Play again.',
      button: 'Play again',
    });
  });

  it('every string is printable ASCII (negative control: a dash or an ellipsis is not)', () => {
    for (const state of ['start', 'paused', 'dead'] as const) {
      const t = DIALOG_TEXT[state];
      for (const s of [t.title, ...t.intro, t.prompt, t.button]) expect(s, `${state}: ${s}`).toMatch(PRINTABLE);
    }
    for (const s of startIntro(FAST_HINT)) expect(s).toMatch(PRINTABLE);
    expect('glyph — press Start').not.toMatch(PRINTABLE);
    expect('Paused…').not.toMatch(PRINTABLE);
  });

  it('is frozen', () => {
    expect(Object.isFrozen(DIALOG_TEXT)).toBe(true);
    expect(Object.isFrozen(DIALOG_TEXT.start)).toBe(true);
    expect(Object.isFrozen(DIALOG_TEXT.start.intro)).toBe(true);
    expect(Object.isFrozen(DIALOG_TEXT.paused)).toBe(true);
    expect(Object.isFrozen(DIALOG_TEXT.paused.intro)).toBe(true);
    expect(Object.isFrozen(DIALOG_TEXT.dead)).toBe(true);
    expect(Object.isFrozen(DIALOG_TEXT.dead.intro)).toBe(true);
  });
});

describe('the pause key', () => {
  it('is Escape by physical key, with Shift held or not (players hold Shift through play), never a repeat or a Ctrl, Meta or Alt chord, Shift or not', () => {
    expect(PAUSE_KEY_CODE).toBe('Escape');
    expect(isPauseKey(key('Escape'))).toBe(true);
    expect(isPauseKey(key('Escape', { shiftKey: true })), 'Shift+Escape').toBe(true);
    for (const shiftKey of [false, true]) {
      expect(isPauseKey(key('Escape', { repeat: true, shiftKey })), `a repeat, shiftKey ${shiftKey}`).toBe(false);
      for (const chord of CHORDS) expect(isPauseKey(key('Escape', { ...chord, shiftKey })), JSON.stringify({ ...chord, shiftKey })).toBe(false);
      for (const code of ['KeyP', 'Space', 'Enter', 'Backquote', 'F1']) expect(isPauseKey(key(code, { shiftKey })), `${code}, shiftKey ${shiftKey}`).toBe(false);
    }
  });
});

describe('keys while the dialog is open', () => {
  const STATES: readonly DialogState[] = ['start', 'paused'];
  const action = (k: DialogKey, state: DialogState): DialogKeyAction => dialogKeyAction(k, state);

  it('Enter (either one) and Space close it, Start or Resume, Shift or not', () => {
    for (const state of STATES) {
      for (const code of ['Enter', 'NumpadEnter', 'Space']) {
        expect(action(key(code), state), `${state} ${code}`).toBe('close');
        expect(action(key(code, { shiftKey: true }), state), `${state} Shift+${code}`).toBe('close');
      }
    }
  });

  it('Escape, with Shift held or not, resumes when paused and does nothing at the start (both swallowed)', () => {
    for (const shiftKey of [false, true]) {
      expect(action(key('Escape', { shiftKey }), 'paused'), `shiftKey ${shiftKey}`).toBe('close');
      expect(action(key('Escape', { shiftKey }), 'start'), `shiftKey ${shiftKey}`).toBe('swallow');
    }
  });

  it('a repeat or a Ctrl, Meta or Alt chord of Enter, Space or Escape is swallowed, never a close (a key held into the pause never resumes it)', () => {
    for (const state of STATES) {
      for (const code of ['Enter', 'NumpadEnter', 'Space', 'Escape']) {
        expect(action(key(code, { repeat: true }), state), `${state} ${code} repeat`).toBe('swallow');
        for (const chord of CHORDS) expect(action(key(code, chord), state), `${state} ${code} ${JSON.stringify(chord)}`).toBe('swallow');
      }
    }
    // With Shift held too: a repeat or a chord of Shift+Escape is swallowed, never a close.
    for (const state of STATES) {
      expect(action(key('Escape', { shiftKey: true, repeat: true }), state), `${state} Shift+Escape repeat`).toBe('swallow');
      for (const chord of CHORDS) expect(action(key('Escape', { shiftKey: true, ...chord }), state), `${state} Shift+Escape ${JSON.stringify(chord)}`).toBe('swallow');
    }
  });

  it('Tab and Shift+Tab keep focus on the button', () => {
    for (const state of STATES) {
      expect(action(key('Tab'), state)).toBe('focus');
      expect(action(key('Tab', { shiftKey: true }), state)).toBe('focus');
    }
  });

  it('dead: Enter or NumpadEnter, Shift or not, plays again; Space (the fire key) and Escape, Shift or not, do nothing, nor do their repeats and chords; Tab keeps focus; W, E and 1 pass', () => {
    for (const shiftKey of [false, true]) {
      for (const code of ['Enter', 'NumpadEnter']) expect(action(key(code, { shiftKey }), 'dead'), `${code}, shiftKey ${shiftKey}`).toBe('close');
      for (const code of ['Space', 'Escape']) expect(action(key(code, { shiftKey }), 'dead'), `${code}, shiftKey ${shiftKey}`).toBe('swallow');
      for (const code of ['Enter', 'NumpadEnter', 'Space', 'Escape']) {
        expect(action(key(code, { repeat: true, shiftKey }), 'dead'), `${code} repeat, shiftKey ${shiftKey}`).toBe('swallow');
        for (const chord of CHORDS) expect(action(key(code, { ...chord, shiftKey }), 'dead'), `${code} ${JSON.stringify({ ...chord, shiftKey })}`).toBe('swallow');
      }
      expect(action(key('Tab', { shiftKey }), 'dead')).toBe('focus');
      for (const code of ['KeyW', 'KeyE', 'Digit1', 'KeyC', 'KeyI', 'F6']) expect(action(key(code, { shiftKey }), 'dead'), `${code}, shiftKey ${shiftKey}`).toBe('pass');
    }
    // Negative control: Space still closes the start and pause dialogs.
    for (const state of STATES) expect(action(key('Space'), state), state).toBe('close');
  });

  it('every other key passes: Shift+C copies, the dev keys work, game keys reach the keyboard (which ignores them while paused)', () => {
    const others = ['KeyC', 'KeyW', 'KeyA', 'KeyS', 'KeyD', 'ArrowUp', 'ArrowLeft', 'KeyE', 'Digit1', 'Digit2', 'F6', 'F10', 'KeyL', 'KeyN', 'KeyR', 'KeyT', 'KeyP'];
    for (const state of STATES) {
      for (const code of others) {
        expect(action(key(code), state), `${state} ${code}`).toBe('pass');
        expect(action(key(code, { shiftKey: true }), state), `${state} Shift+${code}`).toBe('pass');
      }
    }
  });
});
