// The start and pause dialog in the browser (src/web/ui/dialog.ts; its rules
// are src/core/input/dialog.ts), in Chromium and WebKit, wired as main.ts
// wires it: it owns Pause.user (opened sets it, closed clears it), the
// keyboard (input/devices.ts) takes keys only while the pause mask is 0, every
// pause releases the held keys and every resume drops all queued input.
//
// - At mount: open in 'start' with the button focused, and Pause.user set
//   before the first kick, so no frame is requested; role=dialog, aria-modal
//   and aria-labelledby its title. Its intro is one paragraph that says to
//   hold Shift (the key legend's FAST_HINT after its first sentence:
//   startIntro), while the box lists the game keys; with the ?bakeoff=1 keys,
//   which hold none, it is the intro without it.
// - Real keys and clicks (userEvent from vitest/browser: a synthetic
//   KeyboardEvent never activates a native button, nor the browser's own
//   Escape handling): Enter, Space and a click each start exactly once, with no
//   native click from a key, and the first tick after it is idle (no Fire);
//   Escape does nothing at the start, pauses while playing and resumes when
//   paused; a held key never toggles it; Tab keeps focus on the button.
// - Escape with Shift held (players hold Shift through play for the full turn
//   and strafe rates) pauses and resumes as plain Escape does, either Shift
//   key, its default prevented while playing as in the dialog, so the page
//   takes the key and a browser shortcut it does not reserve never runs from
//   the game; with Ctrl, Meta or Alt it stays the browser's, and a repeat
//   never pauses.
// - Other keys pass while it is open: Shift+C copies the frame behind it, and
//   a dev key reaches a later window listener.
// - A window blur, a hidden page or a pagehide while playing opens it in
//   'paused', and it stays up when the page is back; not with pauseOnLeave
//   false (lockstep). While the copy fallback is open (Pause.modal), the
//   dialog leaves every key to it: the fallback's Escape closes the fallback
//   only. A blur, a hide or a pagehide then still opens it, in 'paused' under
//   the fallback, which keeps the focus: so when the fallback closes (its
//   Escape, or a slow write's late success) the game stays paused (negative
//   control: with nobody leaving, the late success resumes it), and the
//   dialog's button takes the focus back through focus(), which main.ts calls
//   from the copy UI's modal hook (negative control: wired without it, the
//   focus is left on the body); focus() does nothing while the fallback is
//   open or the dialog closed.
// - The key list, in both states: exactly the strip's player entries, the
//   same text in the same order (one renderer), Shift fast after Left/Right
//   turn in one key box, never the dev entries the strip has in this dev
//   build (negative control: a list built from another table fails the same
//   check); between the intro and the prompt, named by aria-describedby after
//   the intro; not selectable while the text is; nothing focusable, so Tab
//   stays on the button.
// - It covers its host (the 3D view) and nothing else, never moves the stage,
//   and the box, button included, fits without scrolling in the view of every
//   layout preset, at its CSS size less the key legend strip (the page's own
//   layout, tests/gl/page.ts), in both states; and in a 568x270 view below
//   them, where its spacing is tighter (negative controls: the full spacing
//   scrolls there, and so, in WebKit, does the Shift sentence set as an intro
//   line of its own rather than in the first paragraph).
// - The dead state (R22, at the user's request: the player dies and the card
//   says so): die() (main.ts, on the frame of the death) opens it in 'dead'
//   only while playing, never over the start or pause dialog and never after
//   dispose(); Pause.user set, the button focused, the box in its order (You
//   died, the line, the keys, the prompt, Play again). Real keys: Space (the
//   fire key), pressed and released on the focused button, never clicks it and
//   never fires, and Escape and their repeats do nothing; Tab keeps the focus;
//   Enter, NumpadEnter or a click closes it once ('dead', main.ts's Play
//   again), the first tick after it idle. A blur or a hidden page leaves it up.
//   The box fits wherever the start's does (the layout cases, in all three
//   states).

import { afterEach, describe, expect, it } from 'vitest';
import { server, userEvent } from 'vitest/browser';
import { createControls, dropControls, releaseControls, type Controls } from '../../src/core/input/controls.ts';
import { COPY_GIVE_UP_MS } from '../../src/core/input/copy.ts';
import { DIALOG_TEXT, startIntro, type DialogState } from '../../src/core/input/dialog.ts';
import { FAST_HINT, PLAYER_LEGEND, playerLegend, shownKeys, type LegendEntry, type LegendKey } from '../../src/core/input/legend.ts';
import { LAYOUT_PRESETS } from '../../src/core/layout/presets.ts';
import { IDLE_INTENT, takeIntent } from '../../src/core/sim/input.ts';
import { createPauseMask, kick, Pause, setPause, type FrameScheduler, type PauseBit, type PauseMask } from '../../src/core/sim/pause.ts';
import { attachDevices } from '../../src/web/input/devices.ts';
import { COPY_FALLBACK_ID, mountCopy, type CopyTimers } from '../../src/web/ui/copy.ts';
import { DIALOG_ID, mountDialog, type DialogDeps, type DialogUi } from '../../src/web/ui/dialog.ts';
import { legendGroups, mountLegend, playerEntries, type LegendGroup, type LegendRun } from '../../src/web/ui/legend.ts';
import { mountPage, restoreFrame } from './page.ts';

interface Rig {
  readonly host: HTMLElement;
  readonly stage: HTMLElement;
  readonly ui: DialogUi;
  readonly controls: Controls;
  readonly pm: PauseMask;
  /** What happened, in order: opened:<state>, closed:<state>, and the scheduler's request, cancel and resume. */
  readonly log: string[];
  /** Native clicks the button received. */
  readonly clicks: { n: number };
  /** main.ts pause(): release on a pause, then the mask. */
  pause(bit: PauseBit, on: boolean): void;
}

const cleanups: (() => void)[] = [];
afterEach(async () => {
  for (const f of cleanups.splice(0).reverse()) f();
  await restoreFrame();
});

const PLAIN: LegendRun = { record: false, bakeoff: false, perf: false };

/** A view-sized host with a stage (or the page's own #view), the keyboard and the dialog, wired as in main.ts, then main.ts's first kick. */
function mount(over: Partial<DialogDeps> = {}, size: { w: number; h: number } = { w: 640, h: 360 }, view?: { host: HTMLElement; stage: HTMLElement }): Rig {
  const host = view?.host ?? document.createElement('div');
  const stage = view?.stage ?? document.createElement('div');
  if (view === undefined) {
    Object.assign(host.style, { position: 'fixed', left: '0', top: '0', width: `${size.w}px`, height: `${size.h}px` });
    Object.assign(stage.style, { position: 'absolute', inset: '0', background: '#123' });
    host.append(stage);
    document.body.append(host);
  }
  const controls = createControls();
  const pm = createPauseMask();
  const log: string[] = [];
  const sched: FrameScheduler = {
    request: () => log.push('request'),
    cancel: () => log.push('cancel'),
    resume: () => {
      log.push('resume');
      dropControls(controls);
    },
  };
  const pause = (bit: PauseBit, on: boolean): void => {
    if (on) releaseControls(controls);
    setPause(pm, sched, bit, on);
  };
  const devices = attachDevices(controls, () => pm.mask === 0);
  const ui = mountDialog(host, {
    opened: (s) => {
      log.push(`opened:${s}`);
      pause(Pause.user, true);
    },
    closed: (s) => {
      log.push(`closed:${s}`);
      pause(Pause.user, false);
    },
    modalOpen: () => (pm.mask & Pause.modal) !== 0,
    keys: playerEntries(legendGroups(PLAIN)),
    ...over,
  });
  const clicks = { n: 0 };
  button().addEventListener('click', () => (clicks.n += 1));
  kick(pm, sched);
  cleanups.push(() => {
    ui.dispose();
    devices.dispose();
    if (view === undefined) host.remove();
  });
  return { host, stage, ui, controls, pm, log, clicks, pause };
}

const overlay = (): HTMLElement => {
  const el = document.getElementById(DIALOG_ID);
  if (el === null) throw new Error('no dialog');
  return el;
};
const button = (): HTMLButtonElement => {
  const b = overlay().querySelector('button');
  if (b === null) throw new Error('no button');
  return b;
};
const shown = (): boolean => getComputedStyle(overlay()).display !== 'none';
/** An entry as the strip prints it: its shown keys' labels (the two Shift keys as one) joined by '/', then its action. */
const line = (e: LegendEntry): string => `${shownKeys(e).map((k: LegendKey) => k.label).join('/')} ${e.action}`;
/** The elements aria-describedby names, in order: the intro, the key list, the prompt. */
const described = (): HTMLElement[] => (overlay().getAttribute('aria-describedby') ?? '').split(' ').map((id) => document.getElementById(id) ?? document.createElement('missing'));
/** The dialog's list items as the strip prints them. */
const listed = (): string[] => [...(described()[1]?.querySelectorAll('li') ?? [])].map((li) => li.textContent ?? '');
interface Shown {
  title: string;
  intro: string[];
  keys: string[];
  prompt: string;
  button: string;
}
/** What the dialog shows: its title (by aria-labelledby), its intro, key list and prompt (by aria-describedby, in that order) and its button. */
function text(): Shown {
  const title = document.getElementById(overlay().getAttribute('aria-labelledby') ?? '');
  const [intro, , prompt] = described();
  return { title: title?.textContent ?? '', intro: [...(intro?.children ?? [])].map((p) => p.textContent ?? ''), keys: listed(), prompt: prompt?.textContent ?? '', button: button().textContent ?? '' };
}
/** What the box shows in state `s` with the player's keys: the start's intro says to hold Shift (startIntro with FAST_HINT), as the box lists the game keys. */
const asText = (s: DialogState): Shown => ({ title: DIALOG_TEXT[s].title, intro: [...(s === 'start' ? startIntro(FAST_HINT) : DIALOG_TEXT[s].intro)], keys: PLAYER_LEGEND.map(line), prompt: DIALOG_TEXT[s].prompt, button: DIALOG_TEXT[s].button });
const firstTick = (r: Rig) => takeIntent(r.controls.pending, true);
const keydown = (code: string, over: KeyboardEventInit = {}): KeyboardEvent => new KeyboardEvent('keydown', { code, bubbles: true, cancelable: true, ...over });

/** Fakes the page's visibility: document.hidden, then visibilitychange (as tests/gl/harness.browser.test.ts does). */
function setHidden(hidden: boolean): void {
  Object.defineProperty(document, 'hidden', { configurable: true, get: () => hidden });
  document.dispatchEvent(new Event('visibilitychange'));
}
function showPage(): void {
  if (Object.getOwnPropertyDescriptor(document, 'hidden') === undefined) return;
  delete (document as { hidden?: boolean }).hidden;
  document.dispatchEvent(new Event('visibilitychange'));
}

/** Replaces navigator.clipboard.writeText for the test: 'resolve' records the text, 'reject' fails the write. */
function stubClipboard(mode: 'resolve' | 'reject'): string[] {
  const writes: string[] = [];
  const writeText = (t: string): Promise<void> => {
    writes.push(t);
    return mode === 'resolve' ? Promise.resolve() : Promise.reject(new DOMException('denied', 'NotAllowedError'));
  };
  const nav = navigator as { clipboard?: Clipboard };
  if (nav.clipboard === undefined) {
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
    cleanups.push(() => delete (navigator as { clipboard?: unknown }).clipboard);
  } else {
    const clip = nav.clipboard;
    Object.defineProperty(clip, 'writeText', { configurable: true, value: writeText });
    cleanups.push(() => delete (clip as { writeText?: unknown }).writeText);
  }
  return writes;
}

/** Resolves when `cond` holds, polling each task; rejects after 2 s. */
async function until(cond: () => boolean, what: string): Promise<void> {
  const t0 = performance.now();
  while (!cond()) {
    if (performance.now() - t0 > 2000) throw new Error(`${what}: not within 2 s`);
    await new Promise((r) => setTimeout(r, 0));
  }
}

const FRAME = { text: 'the tick-0 frame\n', cols: 16, rows: 1 };

describe('the start dialog at mount', () => {
  it('opens in start with its button focused and Pause.user set before the first kick: no frame is requested', () => {
    const r = mount();
    expect(r.log).toEqual(['opened:start']);
    expect(r.pm).toEqual({ mask: Pause.user, pending: false });
    expect(r.ui.state).toBe('start');
    expect(shown()).toBe(true);
    expect(document.activeElement).toBe(button());
    expect(text()).toEqual(asText('start'));
    expect(button().type).toBe('button');
  });

  it("its intro is one paragraph that says to hold Shift: the key legend's sentence after the first, as the box lists the game keys; with the ?bakeoff=1 keys (no game key) the intro without it; paused, no intro", () => {
    const r = mount();
    const paragraphs = (): Element[] => [...(described()[0]?.children ?? [])];
    expect(paragraphs().map((p) => p.tagName)).toEqual(['P']);
    expect(text().intro).toEqual(['Keyboard only. Hold Shift to turn and strafe fast. These keys stay listed at the bottom of the screen.']);
    expect(text().intro[0]).toContain(FAST_HINT);
    expect(text().intro).toEqual([...startIntro(FAST_HINT)]);
    r.ui.resume();
    r.ui.pause();
    expect(text().intro, 'paused: no intro').toEqual([]);
    r.ui.dispose();
    mount({ keys: playerLegend({ gameKeys: false }) });
    expect(text().intro, '?bakeoff=1: no game key, no Shift').toEqual([...DIALOG_TEXT.start.intro]);
    expect(text().intro[0]).not.toContain(FAST_HINT);
  });

  it('is a modal dialog labelled by its title, inside its host and outside the stage', () => {
    const r = mount();
    const el = overlay();
    expect(el.getAttribute('role')).toBe('dialog');
    expect(el.getAttribute('aria-modal')).toBe('true');
    expect(document.getElementById(el.getAttribute('aria-labelledby') ?? '')?.textContent).toBe('glyph');
    expect(el.parentElement).toBe(r.host);
    expect(r.stage.contains(el)).toBe(false);
    expect(el instanceof HTMLDialogElement).toBe(false);
  });
});

describe('real keys and clicks', () => {
  it('Enter on the focused button starts exactly once, with no native click; the button is blurred; the first tick is idle', async () => {
    const r = mount();
    await userEvent.keyboard('{Enter}');
    expect(r.log).toEqual(['opened:start', 'closed:start', 'resume', 'request']);
    expect(r.clicks.n).toBe(0);
    expect(r.ui.state).toBeNull();
    expect(shown()).toBe(false);
    expect(document.activeElement).not.toBe(button());
    expect(firstTick(r)).toEqual(IDLE_INTENT);
  });

  it('Space starts exactly once and never fires: the first tick is idle; the next Space fires (the control)', async () => {
    const r = mount();
    await userEvent.keyboard('[Space]');
    expect(r.log).toEqual(['opened:start', 'closed:start', 'resume', 'request']);
    expect(r.clicks.n).toBe(0);
    expect(r.controls.keys).toEqual([]);
    expect(firstTick(r)).toEqual(IDLE_INTENT);
    await userEvent.keyboard('[Space]');
    expect(firstTick(r)).toEqual({ ...IDLE_INTENT, fire: 1 });
  });

  it('Space with the focus on the page, not the button, still starts once and never fires: the dialog keeps it from the keyboard', async () => {
    const r = mount();
    button().blur();
    expect(document.activeElement).toBe(document.body);
    await userEvent.keyboard('[Space]');
    expect(r.log).toEqual(['opened:start', 'closed:start', 'resume', 'request']);
    expect(firstTick(r)).toEqual(IDLE_INTENT);
    r.ui.pause();
    button().blur();
    await userEvent.keyboard('[Space]');
    expect(r.ui.state).toBeNull();
    expect(firstTick(r)).toEqual(IDLE_INTENT);
  });

  it('a click on the button starts, and another resumes, once each', async () => {
    const r = mount();
    await userEvent.click(button());
    expect(r.log).toEqual(['opened:start', 'closed:start', 'resume', 'request']);
    expect(r.clicks.n).toBe(1);
    r.ui.pause();
    expect(text()).toEqual(asText('paused'));
    await userEvent.click(button());
    expect(r.ui.state).toBeNull();
    expect(r.log.filter((x) => x.startsWith('closed'))).toEqual(['closed:start', 'closed:paused']);
    expect(firstTick(r)).toEqual(IDLE_INTENT);
  });

  it('Escape does nothing at the start, pauses while playing and resumes when paused', async () => {
    const r = mount();
    await userEvent.keyboard('{Escape}');
    expect(r.ui.state).toBe('start');
    expect(r.log).toEqual(['opened:start']);
    await userEvent.keyboard('{Enter}');
    await userEvent.keyboard('{Escape}');
    expect(r.ui.state).toBe('paused');
    expect(r.pm.mask).toBe(Pause.user);
    expect(shown()).toBe(true);
    expect(text()).toEqual(asText('paused'));
    expect(document.activeElement).toBe(button());
    await userEvent.keyboard('{Escape}');
    expect(r.ui.state).toBeNull();
    expect(r.log).toEqual(['opened:start', 'closed:start', 'resume', 'request', 'opened:paused', 'cancel', 'closed:paused', 'resume', 'request']);
    expect(r.clicks.n).toBe(0);
    expect(firstTick(r)).toEqual(IDLE_INTENT);
  });

  it('Enter and Space resume when paused; a key held into the pause is released, and still held at the resume it does not count', async () => {
    const r = mount();
    r.ui.resume();
    await userEvent.keyboard('{w>}');
    expect(r.controls.pending.held).not.toBe(0);
    await userEvent.keyboard('{Escape}');
    expect(r.controls.keys).toEqual([]);
    await userEvent.keyboard('{Enter}');
    expect(r.ui.state).toBeNull();
    expect(firstTick(r), 'W is still down, but the game no longer holds it').toEqual(IDLE_INTENT);
    await userEvent.keyboard('{/w}');
    r.ui.pause();
    await userEvent.keyboard('[Space]');
    expect(r.ui.state).toBeNull();
    expect(firstTick(r)).toEqual(IDLE_INTENT);
    expect(r.clicks.n).toBe(0);
  });

  it('a held key never toggles it: Escape held pauses once, Space held at the pause does not resume', async () => {
    const r = mount();
    r.ui.resume();
    await userEvent.keyboard('{Escape>3/}');
    expect(r.ui.state).toBe('paused');
    expect(r.log.filter((x) => x.startsWith('opened:paused'))).toHaveLength(1);
    await userEvent.keyboard('[Space>3]');
    expect(r.ui.state, 'the first Space resumes; its repeats are the game keyboard\'s, which ignores them').toBeNull();
    await userEvent.keyboard('[/Space]');
    expect(firstTick(r), 'the repeats never brought Fire back').toEqual(IDLE_INTENT);
  });

  it('Tab and Shift+Tab keep focus on the button, from anywhere, and never reach the page; closed, Tab is left alone', async () => {
    mount();
    const other = document.createElement('button');
    other.textContent = 'other';
    document.body.append(other);
    cleanups.push(() => other.remove());
    const tabs: boolean[] = [];
    const later = (e: KeyboardEvent): void => {
      if (e.code === 'Tab') tabs.push(e.defaultPrevented);
    };
    window.addEventListener('keydown', later);
    cleanups.push(() => window.removeEventListener('keydown', later));
    await userEvent.tab();
    expect(document.activeElement).toBe(button());
    await userEvent.tab({ shift: true });
    expect(document.activeElement).toBe(button());
    other.focus();
    await userEvent.tab();
    expect(document.activeElement).toBe(button());
    expect(tabs).toEqual([]);
    await userEvent.keyboard('{Enter}');
    await userEvent.tab();
    expect(tabs).toEqual([false]);
  });
});

describe('Escape with Shift held: players hold Shift through play, for the full turn and strafe rates', () => {
  it("a synthetic Shift+Escape keydown while playing has its default prevented and pauses, as plain Escape's does; in the paused dialog it resumes, prevented too; with Ctrl, Meta or Alt, or as a repeat, it does neither, its default left to the browser", () => {
    const r = mount();
    r.ui.resume();
    for (const shiftKey of [false, true]) {
      const down = keydown('Escape', { key: 'Escape', shiftKey });
      document.body.dispatchEvent(down);
      expect([r.ui.state, down.defaultPrevented], `shiftKey ${shiftKey}, playing: paused, the default prevented`).toEqual(['paused', true]);
      const again = keydown('Escape', { key: 'Escape', shiftKey });
      document.body.dispatchEvent(again);
      expect([r.ui.state, again.defaultPrevented], `shiftKey ${shiftKey}, paused: resumed, the default prevented`).toEqual([null, true]);
    }
    for (const over of [{ ctrlKey: true }, { metaKey: true }, { altKey: true }, { repeat: true }] as const) {
      const e = keydown('Escape', { key: 'Escape', shiftKey: true, ...over });
      document.body.dispatchEvent(e);
      expect([r.ui.state, e.defaultPrevented], `Shift+Escape ${JSON.stringify(over)}, playing`).toEqual([null, false]);
    }
    expect(r.log.filter((x) => x.startsWith('opened:paused'))).toHaveLength(2);
    expect(firstTick(r)).toEqual(IDLE_INTENT);
  });

  it('real keys: Escape pressed with Shift held pauses, and again resumes, its default prevented each time; the first tick after the resume is idle', async () => {
    // Registered before the dialog's own capture listener, so it sees each Escape keydown first; defaultPrevented is read after.
    const seen: KeyboardEvent[] = [];
    const record = (e: KeyboardEvent): void => {
      if (e.code === 'Escape') seen.push(e);
    };
    window.addEventListener('keydown', record, { capture: true });
    cleanups.push(() => window.removeEventListener('keydown', record, { capture: true }));
    const r = mount();
    await userEvent.keyboard('{Enter}');
    expect(r.ui.state).toBeNull();
    await userEvent.keyboard('{Shift>}{Escape}');
    expect(r.ui.state, 'Shift held: Escape pauses').toBe('paused');
    await userEvent.keyboard('{Escape}{/Shift}');
    expect(r.ui.state, 'Shift still held: Escape resumes').toBeNull();
    await userEvent.keyboard('{Shift>}{Escape}{/Shift}');
    expect(r.ui.state, 'again').toBe('paused');
    await userEvent.keyboard('{Shift>}{Escape}{/Shift}');
    expect(r.ui.state).toBeNull();
    expect(seen.map((e) => [e.shiftKey, e.defaultPrevented])).toEqual([[true, true], [true, true], [true, true], [true, true]]);
    expect(firstTick(r), 'the resume dropped Shift and every key').toEqual(IDLE_INTENT);
  });
});

describe('other keys pass while it is open', () => {
  it('Shift+C copies the frame behind it, a dev key and the game keys reach a later listener with their default, and nothing latches', () => {
    const r = mount();
    const writes = stubClipboard('resolve');
    const copy = mountCopy(document, { frame: () => FRAME, modal: (open) => r.pause(Pause.modal, open) });
    cleanups.push(() => copy.dispose());
    const seen: string[] = [];
    const later = (e: KeyboardEvent): void => {
      seen.push(`${e.code}${e.defaultPrevented ? ' prevented' : ''}`);
    };
    window.addEventListener('keydown', later);
    cleanups.push(() => window.removeEventListener('keydown', later));
    for (const code of ['F6', 'F10', 'KeyL', 'KeyN', 'KeyW', 'ArrowLeft', 'Digit2']) button().dispatchEvent(keydown(code));
    button().dispatchEvent(keydown('KeyC', { key: 'C', shiftKey: true }));
    expect(writes).toEqual([FRAME.text]);
    expect(seen).toEqual(['F6', 'F10', 'KeyL', 'KeyN', 'KeyW', 'ArrowLeft', 'Digit2', 'KeyC prevented']);
    // The dialog's own keys never get there: Escape and Tab here; Enter closes it.
    for (const code of ['Escape', 'Tab', 'Enter']) {
      const e = keydown(code);
      button().dispatchEvent(e);
      expect(e.defaultPrevented, code).toBe(true);
    }
    expect(seen).toHaveLength(8);
    expect(r.ui.state).toBeNull();
    expect(firstTick(r)).toEqual(IDLE_INTENT);
  });
});

describe('Shift+I (immortal mode) counts only while playing', () => {
  it('behind the start dialog, the pause dialog and the copy fallback, from the page or a control, it latches nothing and keeps its default; playing, it latches (the control)', async () => {
    const r = mount();
    stubClipboard('reject');
    const copy = mountCopy(document, { frame: () => FRAME, modal: (open) => r.pause(Pause.modal, open) });
    cleanups.push(() => copy.dispose());
    /** Shift+I at `target`; whether its default was prevented. */
    const shiftI = (target: EventTarget): boolean => {
      const e = keydown('KeyI', { key: 'I', shiftKey: true });
      target.dispatchEvent(e);
      return e.defaultPrevented;
    };
    const none = (when: string, targets: EventTarget[]): void => {
      for (const t of targets) expect(shiftI(t), `${when}: ${t instanceof Element ? t.tagName : 'window'}`).toBe(false);
      expect(r.controls.pending.immortal, when).toBe(0);
    };
    none('the start dialog', [document.body, button(), window]);
    await userEvent.keyboard('{Enter}');
    expect(r.ui.state).toBeNull();
    // The control: playing, it latches the toggle and prevents its default.
    expect(shiftI(document.body)).toBe(true);
    expect(firstTick(r).toggleImmortal).toBe(1);
    await userEvent.keyboard('{Escape}');
    expect(r.ui.state).toBe('paused');
    none('the pause dialog', [document.body, button(), window]);
    await userEvent.keyboard('{Enter}');
    expect(r.pm.mask).toBe(0);
    await copy.copy();
    await until(() => document.getElementById(COPY_FALLBACK_ID) !== null, 'the fallback opens');
    expect(r.pm.mask).toBe(Pause.modal);
    none('the copy fallback', [document.body, document.querySelector(`#${COPY_FALLBACK_ID} textarea`) ?? window]);
    copy.closeFallback();
    expect(r.pm.mask).toBe(0);
    expect(shiftI(document.body), 'playing again').toBe(true);
  });
});

describe('a blur or a hidden page pauses', () => {
  afterEach(showPage);

  it('a window blur, a hidden page or a pagehide while playing opens it in paused, and it stays up when the page is back', () => {
    const r = mount();
    r.ui.resume();
    window.dispatchEvent(new Event('blur'));
    expect(r.ui.state).toBe('paused');
    expect(document.activeElement).toBe(button());
    r.ui.resume();
    setHidden(true);
    expect(r.ui.state).toBe('paused');
    showPage();
    expect(r.ui.state).toBe('paused');
    expect(r.pm.mask).toBe(Pause.user);
    r.ui.resume();
    window.dispatchEvent(new Event('pagehide'));
    expect(r.ui.state).toBe('paused');
    r.ui.resume();
    // Focus moving inside the page is not a window blur.
    const other = document.createElement('button');
    document.body.append(other);
    cleanups.push(() => other.remove());
    other.focus();
    other.blur();
    expect(r.ui.state).toBeNull();
    expect(r.log.filter((x) => x === 'opened:paused')).toHaveLength(3);
  });

  it('not with pauseOnLeave false (lockstep: the agent owns the clock); Escape still pauses', () => {
    const r = mount({ pauseOnLeave: false });
    r.ui.resume();
    window.dispatchEvent(new Event('blur'));
    setHidden(true);
    showPage();
    window.dispatchEvent(new Event('pagehide'));
    expect(r.ui.state).toBeNull();
    window.dispatchEvent(keydown('Escape', { key: 'Escape' }));
    expect(r.ui.state).toBe('paused');
  });
});

describe('the copy fallback keeps its keys', () => {
  it("the fallback's own Escape closes the fallback only, playing or paused; Esc and Enter never reach the dialog while it is open", async () => {
    const r = mount();
    r.ui.resume();
    stubClipboard('reject');
    const copy = mountCopy(document, { frame: () => FRAME, modal: (open) => r.pause(Pause.modal, open) });
    cleanups.push(() => copy.dispose());
    const fallback = (): HTMLElement | null => document.getElementById(COPY_FALLBACK_ID);
    // Playing: the copy fails over to the fallback, which pauses the game (Pause.modal) and takes focus.
    await copy.copy();
    await until(() => fallback() !== null, 'the fallback opens');
    expect(r.pm.mask).toBe(Pause.modal);
    await userEvent.keyboard('{Escape}');
    expect(fallback()).toBeNull();
    expect(r.ui.state, 'the Escape closed the fallback only').toBeNull();
    expect(r.pm.mask).toBe(0);
    // Paused: the fallback over the dialog keeps Enter and Escape.
    r.ui.pause();
    await copy.copy();
    await until(() => fallback() !== null, 'the fallback opens again');
    await userEvent.keyboard('{Enter}');
    expect(r.ui.state).toBe('paused');
    await userEvent.keyboard('{Escape}');
    expect(fallback()).toBeNull();
    expect(r.ui.state).toBe('paused');
    expect(r.pm.mask).toBe(Pause.user);
    await userEvent.keyboard('{Enter}');
    expect(r.ui.state).toBeNull();
    expect(r.pm.mask).toBe(0);
  });
});

describe('a blur or a hidden page while the copy fallback is open still pauses', () => {
  afterEach(showPage);

  /** A manual clock for CopyDeps.timers: a callback runs only from advance(), once its time has come. */
  function manualClock(): CopyTimers & { advance(ms: number): void } {
    let now = 0;
    let next = 1;
    const due = new Map<number, { at: number; fn: () => void }>();
    return {
      set(fn, ms) {
        const id = next++;
        due.set(id, { at: now + ms, fn });
        return id;
      },
      clear: (id) => void due.delete(id),
      advance(ms) {
        now += ms;
        for (const [id, t] of [...due].sort((a, b) => a[1].at - b[1].at)) {
          if (t.at > now || !due.delete(id)) continue;
          t.fn();
        }
      },
    };
  }

  /** Lets a settled write's handlers run (microtasks and a task or two; no time passes on the manual clock). */
  const settleHandlers = async (): Promise<void> => {
    for (let i = 0; i < 3; i++) await new Promise((r) => setTimeout(r, 0));
  };
  const fallbackArea = (): HTMLTextAreaElement | null => document.querySelector(`#${COPY_FALLBACK_ID} textarea`);

  /**
   * Playing, then a copy whose write is still pending at COPY_GIVE_UP_MS: the fallback opens over the view, with the focus
   * (Pause.modal). Returns the write's settle: a success then closes the fallback by itself, as a slow clipboard can. The
   * copy UI is wired as main.ts wires it: its modal hook sets or clears Pause.modal, and on a close calls the dialog's
   * focus() (`refocus` false: without it, the negative control).
   */
  function playingWithFallback(r: Rig, refocus = true): (ok: boolean) => void {
    let pending: { resolve: () => void; reject: (e: unknown) => void } | null = null;
    const writeText = (): Promise<void> => new Promise((resolve, reject) => (pending = { resolve, reject }));
    const nav = navigator as { clipboard?: Clipboard };
    if (nav.clipboard === undefined) {
      Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
      cleanups.push(() => delete (navigator as { clipboard?: unknown }).clipboard);
    } else {
      const clip = nav.clipboard;
      Object.defineProperty(clip, 'writeText', { configurable: true, value: writeText });
      cleanups.push(() => delete (clip as { writeText?: unknown }).writeText);
    }
    const clock = manualClock();
    const modal = (open: boolean): void => {
      r.pause(Pause.modal, open);
      if (!open && refocus) r.ui.focus();
    };
    const copy = mountCopy(document, { frame: () => FRAME, modal, host: r.host, timers: clock });
    cleanups.push(() => copy.dispose());
    r.ui.resume();
    void copy.copy();
    clock.advance(COPY_GIVE_UP_MS);
    expect(fallbackArea(), 'the fallback opened').not.toBeNull();
    expect(document.activeElement, 'with the focus').toBe(fallbackArea());
    expect(r.pm.mask).toBe(Pause.modal);
    return (ok) => (ok ? pending?.resolve() : pending?.reject(new DOMException('denied', 'NotAllowedError')));
  }

  const LEAVES: readonly (readonly [string, () => void])[] = [
    ['a window blur', () => window.dispatchEvent(new Event('blur'))],
    ['a hidden page', () => setHidden(true)],
    ['a pagehide', () => window.dispatchEvent(new Event('pagehide'))],
  ];
  for (const [name, leave] of LEAVES) {
    it(`${name} opens the dialog in paused under the fallback, which keeps the focus; when a slow write's late success closes the fallback, the game stays paused`, async () => {
      const r = mount();
      const settle = playingWithFallback(r);
      const area = fallbackArea();
      leave();
      expect(r.ui.state).toBe('paused');
      expect(r.pm.mask).toBe(Pause.modal | Pause.user);
      expect(document.activeElement, 'the fallback keeps the focus').toBe(area);
      settle(true);
      await settleHandlers();
      expect(fallbackArea(), 'the late success closed the fallback').toBeNull();
      expect(r.ui.state).toBe('paused');
      expect(shown()).toBe(true);
      expect(r.pm.mask, 'still paused, with nobody back').toBe(Pause.user);
      expect(r.log.filter((x) => x === 'resume'), 'only the Start resumed').toHaveLength(1);
      expect(document.activeElement, "the dialog's button takes the focus back").toBe(button());
    });
  }

  it("the fallback keeps its keys under that dialog: its Escape closes the fallback only, the dialog stays, and Enter then resumes", async () => {
    const r = mount();
    playingWithFallback(r);
    window.dispatchEvent(new Event('blur'));
    await userEvent.keyboard('{Enter}');
    expect(fallbackArea(), 'Enter went to the fallback').not.toBeNull();
    await userEvent.keyboard('{Escape}');
    expect(fallbackArea()).toBeNull();
    expect(r.ui.state).toBe('paused');
    expect(r.pm.mask).toBe(Pause.user);
    expect(document.activeElement, "after the fallback's Escape, the dialog's button has the focus").toBe(button());
    await userEvent.keyboard('{Enter}');
    expect(r.ui.state).toBeNull();
    expect(r.pm.mask).toBe(0);
  });

  it("focus() leaves the focus alone while the fallback is open (it keeps it) and while the dialog is closed", () => {
    const r = mount();
    playingWithFallback(r);
    const area = fallbackArea();
    r.ui.focus();
    expect(document.activeElement, 'closed: nothing').toBe(area);
    window.dispatchEvent(new Event('blur'));
    expect(r.ui.state).toBe('paused');
    r.ui.focus();
    expect(document.activeElement, 'under the fallback: the fallback keeps it').toBe(area);
  });

  it("negative control: with the copy UI wired without the dialog's focus(), the late success leaves the focus on the body", async () => {
    const r = mount();
    const settle = playingWithFallback(r, false);
    window.dispatchEvent(new Event('blur'));
    settle(true);
    await settleHandlers();
    expect(fallbackArea()).toBeNull();
    expect(r.ui.state).toBe('paused');
    expect(document.activeElement).toBe(document.body);
  });

  it('negative control: with nobody leaving, the late success closes the fallback and the game resumes', async () => {
    const r = mount();
    const settle = playingWithFallback(r);
    settle(true);
    await settleHandlers();
    expect(fallbackArea()).toBeNull();
    expect(r.ui.state).toBeNull();
    expect(r.pm.mask).toBe(0);
  });
});

describe('resume, pause and dispose', () => {
  it('resume() and pause() are idempotent; dispose() removes it and its listeners', () => {
    const r = mount();
    r.ui.resume();
    r.ui.resume();
    r.ui.pause();
    r.ui.pause();
    expect(r.log.filter((x) => x.startsWith('opened') || x.startsWith('closed'))).toEqual(['opened:start', 'closed:start', 'opened:paused']);
    r.ui.dispose();
    expect(document.getElementById(DIALOG_ID)).toBeNull();
    const esc = keydown('Escape', { key: 'Escape' });
    window.dispatchEvent(esc);
    window.dispatchEvent(new Event('blur'));
    r.ui.resume();
    expect(esc.defaultPrevented).toBe(false);
    expect(r.log.filter((x) => x.startsWith('opened') || x.startsWith('closed'))).toHaveLength(3);
  });
});

describe('the dead state (main.ts calls die() on the frame of the death)', () => {
  it("die() opens it in dead only while playing: never over the start or pause dialog, never after dispose(); Pause.user set, the button focused, the box in its order", () => {
    const r = mount();
    r.ui.die();
    expect(r.ui.state, 'over the start dialog: nothing').toBe('start');
    r.ui.resume();
    r.ui.pause();
    r.ui.die();
    expect(r.ui.state, 'over the pause dialog: nothing').toBe('paused');
    r.ui.resume();
    r.ui.die();
    r.ui.die();
    expect(r.ui.state).toBe('dead');
    expect(r.log.filter((x) => x.startsWith('opened') || x.startsWith('closed'))).toEqual(['opened:start', 'closed:start', 'opened:paused', 'closed:paused', 'opened:dead']);
    expect(r.pm.mask).toBe(Pause.user);
    expect(shown()).toBe(true);
    expect(document.activeElement).toBe(button());
    expect(text()).toEqual(asText('dead'));
    expect(text()).toMatchObject({ title: 'You died', intro: ['Your health ran out. Play again starts the level over.'], prompt: 'Press Enter, or click Play again.', button: 'Play again' });
    const box = overlay().firstElementChild;
    expect([...(box?.children ?? [])].map((el) => el.id || el.tagName), 'title, line, keys, prompt, button').toEqual(['glyph-dialog-title', 'glyph-dialog-text', 'glyph-dialog-keys', 'glyph-dialog-prompt', 'BUTTON']);
    r.ui.pause();
    expect(r.ui.state, 'a pause over it: nothing').toBe('dead');
    r.ui.resume();
    expect(r.log.filter((x) => x.startsWith('closed')).at(-1)).toBe('closed:dead');
    r.ui.dispose();
    r.ui.die();
    expect(r.log.filter((x) => x.startsWith('opened')), 'after dispose(): nothing').toHaveLength(3);
  });

  it('real keys: Space pressed and released on the focused button never clicks Play again and never fires, Escape and the repeats do nothing, Tab keeps the focus; Enter plays again once, the first tick idle', async () => {
    const r = mount();
    r.ui.resume();
    r.ui.die();
    await userEvent.keyboard('[Space]');
    await userEvent.keyboard('{Escape}');
    await userEvent.keyboard('{Shift>}[Space]{Escape}{/Shift}');
    await userEvent.keyboard('[Space>3/]');
    await userEvent.keyboard('{Escape>3/}');
    await userEvent.keyboard('{Tab}');
    expect(r.ui.state).toBe('dead');
    expect(r.clicks.n, 'no click from Space').toBe(0);
    expect(document.activeElement).toBe(button());
    expect(r.controls.keys).toEqual([]);
    await userEvent.keyboard('{Enter}');
    expect(r.ui.state).toBeNull();
    expect(r.clicks.n).toBe(0);
    expect(r.log.filter((x) => x.startsWith('closed'))).toEqual(['closed:start', 'closed:dead']);
    expect(firstTick(r)).toEqual(IDLE_INTENT);
  });

  it('NumpadEnter or a click plays again; a blur or a hidden page leaves it up', async () => {
    const r = mount();
    r.ui.resume();
    r.ui.die();
    window.dispatchEvent(new FocusEvent('blur'));
    setHidden(true);
    showPage();
    expect(r.ui.state).toBe('dead');
    await userEvent.keyboard('{NumpadEnter}');
    expect(r.ui.state).toBeNull();
    r.ui.die();
    await userEvent.click(button());
    expect(r.ui.state).toBeNull();
    expect(r.clicks.n).toBe(1);
    expect(r.log.filter((x) => x.startsWith('closed'))).toEqual(['closed:start', 'closed:dead', 'closed:dead']);
  });
});

describe('the key list', () => {
  /** The strip and the dialog as main.ts mounts them: one set of groups; the strip takes them all, the dialog its player entries (or `keys`). */
  function withStrip(run: LegendRun, keys?: readonly LegendEntry[]): { rig: Rig; strip: HTMLElement } {
    const groups = legendGroups(run);
    const strip = document.createElement('div');
    document.body.append(strip);
    const ui = mountLegend(strip, groups);
    cleanups.push(() => {
      ui.dispose();
      strip.remove();
    });
    return { rig: mount({ keys: keys ?? playerEntries(groups) }), strip };
  }
  const stripItems = (strip: HTMLElement, group: LegendGroup['kind']): string[] => [...strip.querySelectorAll(`li[data-group="${group}"]`)].map((li) => li.textContent ?? '');

  const RUNS: readonly LegendRun[] = [PLAIN, { record: true, bakeoff: false, perf: false }, { record: false, bakeoff: true, perf: false }];
  for (const run of RUNS) {
    it(`${JSON.stringify(run)}: exactly the strip's player entries, the same text in the same order, in both states; never its dev entries`, () => {
      const { rig, strip } = withStrip(run);
      const dev = stripItems(strip, 'dev');
      expect(dev.length, 'the strip has dev entries in this dev build').toBeGreaterThan(0);
      for (const state of ['start', 'paused'] as const) {
        if (state === 'paused') {
          rig.ui.resume();
          rig.ui.pause();
        }
        expect(rig.ui.state).toBe(state);
        expect(listed(), state).toEqual(stripItems(strip, 'player'));
        for (const t of dev) expect(listed(), `${state}: ${t}`).not.toContain(t);
        expect(described()[1]?.querySelectorAll('li:not([data-group="player"])').length, state).toBe(0);
      }
    });
  }

  it('names the fist and the bomb in both states: 3 fist right after 1/2 weapon, then 4 bomb, as the strip does (the user asked for a melee attack and a bomb; the dialog is where a player learns the keys)', () => {
    const { rig, strip } = withStrip(PLAIN);
    for (const state of ['start', 'paused'] as const) {
      if (state === 'paused') {
        rig.ui.resume();
        rig.ui.pause();
      }
      const keys = listed();
      expect(keys.slice(keys.indexOf('1/2 weapon'), keys.indexOf('1/2 weapon') + 3), state).toEqual(['1/2 weapon', '3 fist', '4 bomb']);
      expect(keys.filter((t) => t.endsWith(' fist')), state).toEqual(['3 fist']);
      expect(keys.filter((t) => t.endsWith(' bomb')), state).toEqual(['4 bomb']);
    }
    const stripped = stripItems(strip, 'player');
    expect(stripped.slice(stripped.indexOf('1/2 weapon'), stripped.indexOf('1/2 weapon') + 3)).toEqual(['1/2 weapon', '3 fist', '4 bomb']);
  });

  it('names Shift fast in both states: right after Left/Right turn, one Shift key box, as the strip does (the dialog is where a player learns the keys)', () => {
    const { rig, strip } = withStrip(PLAIN);
    for (const state of ['start', 'paused'] as const) {
      if (state === 'paused') {
        rig.ui.resume();
        rig.ui.pause();
      }
      const keys = listed();
      const at = keys.indexOf('Left/Right turn');
      expect(keys.slice(at, at + 2), state).toEqual(['Left/Right turn', 'Shift fast']);
      const item = [...(described()[1]?.querySelectorAll('li') ?? [])].find((li) => li.textContent === 'Shift fast');
      expect(item === undefined ? [] : [...item.querySelectorAll('kbd')].map((k) => k.textContent), state).toEqual(['Shift']);
    }
    const stripped = stripItems(strip, 'player');
    expect(stripped.slice(stripped.indexOf('Left/Right turn'), stripped.indexOf('Left/Right turn') + 2)).toEqual(['Left/Right turn', 'Shift fast']);
  });

  it('negative control: a list built from another table fails the same check (a stale action, or the ?bakeoff=1 table)', () => {
    const stale = PLAYER_LEGEND.map((e) => (e.action === 'use' ? { ...e, action: 'open' } : e));
    const { strip } = withStrip(PLAIN, stale);
    expect(listed()).not.toEqual(stripItems(strip, 'player'));
    expect(listed().filter((t, i) => t !== stripItems(strip, 'player')[i])).toEqual(['E open']);
    expect(playerLegend({ gameKeys: false }).map(line)).not.toEqual(stripItems(strip, 'player'));
  });

  it('sits between the intro and the prompt: title, intro (start only), keys, prompt, button; aria-describedby names the intro, the list, then the prompt', () => {
    const r = mount();
    const box = overlay().firstElementChild;
    const order = (): string[] => [...(box?.children ?? [])].filter((c) => getComputedStyle(c).display !== 'none').map((c) => c.id || c.tagName.toLowerCase());
    expect(order()).toEqual(['glyph-dialog-title', 'glyph-dialog-text', 'glyph-dialog-keys', 'glyph-dialog-prompt', 'button']);
    expect(overlay().getAttribute('aria-describedby')).toBe('glyph-dialog-text glyph-dialog-keys glyph-dialog-prompt');
    expect(described().map((el) => el.id)).toEqual(['glyph-dialog-text', 'glyph-dialog-keys', 'glyph-dialog-prompt']);
    r.ui.resume();
    r.ui.pause();
    expect(order(), 'paused: no intro').toEqual(['glyph-dialog-title', 'glyph-dialog-keys', 'glyph-dialog-prompt', 'button']);
    expect(text()).toEqual(asText('paused'));
  });

  it('cannot be selected while the text can; nothing in it is focusable, so Tab never leaves the button', async () => {
    mount();
    const [intro, list, prompt] = described();
    if (list === undefined || intro === undefined || prompt === undefined) throw new Error('no list');
    expect(getComputedStyle(list).userSelect).toBe('none');
    for (const el of [document.getElementById('glyph-dialog-title'), ...intro.children, prompt]) expect(el === null ? 'missing' : getComputedStyle(el).userSelect, el?.textContent ?? '').not.toBe('none');
    expect(list.querySelectorAll('kbd').length, 'one box a shown key: both Shift keys in one').toBe(PLAYER_LEGEND.flatMap((e) => shownKeys(e)).length);
    for (const el of list.querySelectorAll('*')) expect((el as HTMLElement).tabIndex, el.tagName).toBe(-1);
    for (let i = 0; i < 3; i++) {
      await userEvent.tab();
      expect(document.activeElement, `tab ${i + 1}`).toBe(button());
    }
    await userEvent.tab({ shift: true });
    expect(document.activeElement).toBe(button());
  });

  it("a key and its action never split across lines, in a narrow phone's box", () => {
    mount({}, { w: 320, h: 640 });
    const items = [...(described()[1]?.querySelectorAll('li') ?? [])];
    expect(items.length).toBe(PLAYER_LEGEND.length);
    const lh = parseFloat(getComputedStyle(items[0] ?? overlay()).lineHeight);
    expect(new Set(items.map((li) => Math.round(li.getBoundingClientRect().top))).size, 'the list wraps').toBeGreaterThan(1);
    for (const li of items) expect(li.getBoundingClientRect().height, li.textContent ?? '').toBeLessThan(1.5 * lh);
  });
});

describe('layout', () => {
  it('it covers its host and nothing else and never moves the stage, in all three states', () => {
    const r = mount();
    const before = r.stage.getBoundingClientRect().toJSON();
    const hostRect = r.host.getBoundingClientRect().toJSON();
    for (const state of ['start', 'paused', 'dead'] as const) {
      if (state !== 'start') {
        r.ui.resume();
        if (state === 'paused') r.ui.pause();
        else r.ui.die();
      }
      expect(overlay().getBoundingClientRect().toJSON(), state).toEqual(hostRect);
      expect(r.stage.getBoundingClientRect().toJSON(), state).toEqual(before);
    }
    r.ui.resume();
    expect(r.stage.getBoundingClientRect().toJSON()).toEqual(before);
  });

  const inside = (r: DOMRect, v: DOMRect): boolean => r.top >= v.top && r.bottom <= v.bottom && r.left >= v.left && r.right <= v.right;

  /**
   * The page's own layout at w x h CSS px, a strip of `groups` below the view and the dialog in the view, wired as in main.ts;
   * `tweak` runs on the overlay first. In each state the overlay covers the view and the stage never moves; does the box, button
   * included, lie in the view without the overlay scrolling?
   */
  async function fitIn(w: number, h: number, groups: readonly LegendGroup[], tweak?: (el: HTMLElement) => void): Promise<{ state: DialogState; fits: boolean; what: string }[]> {
    const page = await mountPage(w, h);
    const strip = mountLegend(page.legend, groups);
    cleanups.push(() => {
      strip.dispose();
      page.dispose();
    });
    const r = mount({}, undefined, { host: page.view, stage: page.stage });
    tweak?.(overlay());
    const v = page.view.getBoundingClientRect();
    expect(page.legend.getBoundingClientRect().top, 'the strip is below the view').toBe(v.bottom);
    const before = page.stage.getBoundingClientRect().toJSON();
    const out: { state: DialogState; fits: boolean; what: string }[] = [];
    for (const state of ['start', 'paused', 'dead'] as const) {
      if (state !== 'start') {
        r.ui.resume();
        if (state === 'paused') r.ui.pause();
        else r.ui.die();
      }
      const el = overlay();
      expect(el.getBoundingClientRect().toJSON(), state).toEqual(v.toJSON());
      expect(page.stage.getBoundingClientRect().toJSON(), state).toEqual(before);
      const box = el.firstElementChild?.getBoundingClientRect();
      const b = button().getBoundingClientRect();
      const scrolls = el.scrollHeight > el.clientHeight || el.scrollWidth > el.clientWidth;
      out.push({
        state,
        fits: box !== undefined && inside(box, v) && inside(b, v) && !scrolls,
        what: `${state}: the box ${JSON.stringify(box)} and the button ${JSON.stringify(b)} in the view ${JSON.stringify(v)}; scroll ${el.scrollWidth}/${el.clientWidth} x ${el.scrollHeight}/${el.clientHeight}`,
      });
    }
    return out;
  }

  /** Production's strip: the player's keys. */
  const PRODUCTION_STRIP: readonly LegendGroup[] = [{ kind: 'player', entries: PLAYER_LEGEND }];
  /**
   * Every layout preset at its CSS size (device px / dpr, rounded down), on the page's own layout: the view is that size less the
   * key legend strip below it. The smallest landscape views are among them: iphonese2-landscape (667x375) and motog7play- and
   * a10-landscape (756x360 and 760x360). The strip: production's (the player's keys) and this dev build's (the dev group too, taller).
   */
  const STRIPS: readonly [string, readonly LegendGroup[]][] = [
    ['the production strip', PRODUCTION_STRIP],
    ['the dev strip', legendGroups(PLAIN)],
  ];
  for (const [id, p] of Object.entries(LAYOUT_PRESETS)) {
    const w = Math.floor(p.devW / p.dpr);
    const h = Math.floor(p.devH / p.dpr);
    for (const [name, groups] of STRIPS) {
      it(`${id}, ${w}x${h} CSS px less ${name}: the box, button included, fits in the view without scrolling, in all three states`, async () => {
        for (const f of await fitIn(w, h, groups)) expect(f.fits, f.what).toBe(true);
      });
    }
  }

  /**
   * Below the presets: 568x270 CSS px, the iPhone SE of 2016 in landscape under Safari's bars, a view of 246 CSS px over the
   * production strip (two compact lines, 24 CSS px, under 600 px wide). Under 300 CSS px of height the box is spaced tighter
   * (index.html sets --dialog-inset, --dialog-pad and --dialog-gap, which ui/dialog.ts reads), so the start box, 204 px, still
   * fits (negative control: with the full spacing it is 232 px, and with its 8 px insets it scrolls by 2 px).
   */
  const SHORT = { w: 568, h: 270 };
  it(`${SHORT.w}x${SHORT.h} CSS px less the production strip, below the presets: the box, button included, still fits without scrolling, in all three states`, async () => {
    for (const f of await fitIn(SHORT.w, SHORT.h, PRODUCTION_STRIP)) expect(f.fits, f.what).toBe(true);
  });

  it(`negative control: at ${SHORT.w}x${SHORT.h} CSS px, with the full spacing of a taller view, the start box scrolls`, async () => {
    const full = (el: HTMLElement): void => {
      for (const [k, v] of [['--dialog-inset', '8px'], ['--dialog-pad', '12px 16px'], ['--dialog-gap', '8px']] as const) el.style.setProperty(k, v);
    };
    const [start] = await fitIn(SHORT.w, SHORT.h, PRODUCTION_STRIP, full);
    expect(start?.state).toBe('start');
    expect(start?.fits, start?.what).toBe(false);
  });

  it(`negative control: at ${SHORT.w}x${SHORT.h} CSS px, the Shift sentence as an intro line of its own, not in the first paragraph, scrolls the start box in WebKit (Chromium's narrower text still fits it): so the intro keeps it in one paragraph`, async () => {
    /** The start's intro as two lines: the intro without the sentence, then the sentence alone. */
    const ownLine = (el: HTMLElement): void => {
      const intro = el.querySelector('#glyph-dialog-text');
      if (intro === null) throw new Error('no intro');
      intro.replaceChildren(
        ...[...DIALOG_TEXT.start.intro, FAST_HINT].map((t) => {
          const p = document.createElement('p');
          p.style.margin = '0';
          p.textContent = t;
          return p;
        }),
      );
    };
    const [start] = await fitIn(SHORT.w, SHORT.h, PRODUCTION_STRIP, ownLine);
    expect(start?.state).toBe('start');
    expect(start?.fits, start?.what).toBe(server.browser !== 'webkit');
  });
});
