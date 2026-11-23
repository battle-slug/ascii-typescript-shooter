// The start and pause dialog in the browser (src/web/ui/dialog.ts; its rules
// are src/core/input/dialog.ts), in Chromium and WebKit, wired as main.ts
// wires it: it owns Pause.user (opened sets it, closed clears it), the
// keyboard (input/devices.ts) takes keys only while the pause mask is 0, every
// pause releases the held keys and every resume drops all queued input.
//
// - At mount: open in 'start' with the button focused, and Pause.user set
//   before the first kick, so no frame is requested; role=dialog, aria-modal
//   and aria-labelledby its title.
// - Real keys and clicks (userEvent from vitest/browser: a synthetic
//   KeyboardEvent never activates a native button, nor the browser's own
//   Escape handling): Enter, Space and a click each start exactly once, with no
//   native click from a key, and the first tick after it is idle (no Fire);
//   Escape does nothing at the start, pauses while playing and resumes when
//   paused; a held key never toggles it; Tab keeps focus on the button.
// - Other keys pass while it is open: Shift+C copies the frame behind it, and
//   a dev key reaches a later window listener.
// - A window blur, a hidden page or a pagehide while playing opens it in
//   'paused', and it stays up when the page is back; not with pauseOnLeave
//   false (lockstep). While the copy fallback is open (Pause.modal), the
//   dialog leaves every key to it: the fallback's Escape closes the fallback only.
// - It covers its host (the 3D view) and nothing else, never moves the stage,
//   and fits a small landscape phone's view without scrolling.

import { afterEach, describe, expect, it } from 'vitest';
import { userEvent } from 'vitest/browser';
import { createControls, dropControls, releaseControls, type Controls } from '../../src/core/input/controls.ts';
import { DIALOG_TEXT, type DialogState } from '../../src/core/input/dialog.ts';
import { IDLE_INTENT, takeIntent } from '../../src/core/sim/input.ts';
import { createPauseMask, kick, Pause, setPause, type FrameScheduler, type PauseBit, type PauseMask } from '../../src/core/sim/pause.ts';
import { attachDevices } from '../../src/web/input/devices.ts';
import { COPY_FALLBACK_ID, mountCopy } from '../../src/web/ui/copy.ts';
import { DIALOG_ID, mountDialog, type DialogDeps, type DialogUi } from '../../src/web/ui/dialog.ts';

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
afterEach(() => {
  for (const f of cleanups.splice(0).reverse()) f();
});

/** A view-sized host with a stage, the keyboard and the dialog, wired as in main.ts, then main.ts's first kick. */
function mount(over: Partial<DialogDeps> = {}, size: { w: number; h: number } = { w: 640, h: 360 }): Rig {
  const host = document.createElement('div');
  Object.assign(host.style, { position: 'fixed', left: '0', top: '0', width: `${size.w}px`, height: `${size.h}px` });
  const stage = document.createElement('div');
  Object.assign(stage.style, { position: 'absolute', inset: '0', background: '#123' });
  host.append(stage);
  document.body.append(host);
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
    ...over,
  });
  const clicks = { n: 0 };
  button().addEventListener('click', () => (clicks.n += 1));
  kick(pm, sched);
  cleanups.push(() => {
    ui.dispose();
    devices.dispose();
    host.remove();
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
/** The dialog's text: its title (by aria-labelledby), its lines (by aria-describedby) and its button. */
function text(): { title: string; lines: string[]; button: string } {
  const title = document.getElementById(overlay().getAttribute('aria-labelledby') ?? '');
  const desc = document.getElementById(overlay().getAttribute('aria-describedby') ?? '');
  return { title: title?.textContent ?? '', lines: [...(desc?.children ?? [])].map((p) => p.textContent ?? ''), button: button().textContent ?? '' };
}
const asText = (s: DialogState): { title: string; lines: string[]; button: string } => ({ ...DIALOG_TEXT[s], lines: [...DIALOG_TEXT[s].lines] });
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
  it("the fallback's own Escape closes the fallback only, playing or paused; Esc, Enter and a blur never reach the dialog while it is open", async () => {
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
    window.dispatchEvent(new Event('blur'));
    expect(r.ui.state, 'a blur behind the fallback').toBeNull();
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

describe('layout', () => {
  /** A small landscape phone's view (an iPhone SE's 568 x 320, less the browser bar and the key legend), a portrait phone's, and a desktop's. */
  const SIZES = [
    { w: 568, h: 200 },
    { w: 320, h: 480 },
    { w: 1280, h: 720 },
  ];
  for (const size of SIZES) {
    it(`${size.w}x${size.h}: it covers its host and nothing else, never moves the stage, and fits without scrolling in both states`, () => {
      const r = mount({}, size);
      const before = r.stage.getBoundingClientRect().toJSON();
      const hostRect = r.host.getBoundingClientRect().toJSON();
      for (const state of ['start', 'paused'] as const) {
        if (state === 'paused') {
          r.ui.resume();
          r.ui.pause();
        }
        const el = overlay();
        expect(el.getBoundingClientRect().toJSON(), state).toEqual(hostRect);
        const box = el.firstElementChild?.getBoundingClientRect();
        const b = button().getBoundingClientRect();
        for (const rect of [box, b]) {
          expect(rect, state).toBeDefined();
          if (rect === undefined) continue;
          expect(rect.top >= hostRect.top && rect.bottom <= hostRect.bottom && rect.left >= hostRect.left && rect.right <= hostRect.right, `${state}: ${JSON.stringify(rect)}`).toBe(true);
        }
        expect(el.scrollHeight, state).toBeLessThanOrEqual(el.clientHeight);
        expect(el.scrollWidth, state).toBeLessThanOrEqual(el.clientWidth);
        expect(r.stage.getBoundingClientRect().toJSON(), state).toEqual(before);
      }
      r.ui.resume();
      expect(r.stage.getBoundingClientRect().toJSON()).toEqual(before);
    });
  }
});
