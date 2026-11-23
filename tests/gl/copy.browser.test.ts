// Copy as text in the browser (task 1.10, plan "Copy as text (origin R18)"):
// src/web/ui/copy.ts over a lockstep harness, in Chromium and WebKit.
//
// - Success: Shift+C calls navigator.clipboard.writeText synchronously inside
//   the keydown dispatch with the last presented frame's text (the golden
//   frame text of that tick), never advances the game, and shows the success
//   message within COPY_FEEDBACK_DEADLINE_MS. A click handler may copy too.
// - e.repeat and modifier chords are ignored (negative control: the same key
//   without repeat copies).
// - A rejected write opens the readonly fallback textarea, filled through
//   .value and selected; it sets the modal pause, and the failure message
//   shows within the deadline. A write still pending at COPY_PENDING_MS shows
//   the pending message (so a message is up by the deadline) and opens
//   nothing: a late success never pauses. One still pending at
//   COPY_GIVE_UP_MS fails over. These run on a manual clock (CopyDeps.timers),
//   never on wall time.
// - The native copy event supplies the text only with a collapsed selection,
//   outside the fallback textarea and form fields; otherwise it is left alone.
// - The fallback opens in its host (main.ts: #view, so it covers the 3D view
//   and never the key legend below it), the body by default; the status line
//   stays on top, in the body.
//
// The clipboard is stubbed in both engines: a synthetic keydown carries no user
// activation, and neither engine lets a test read the clipboard back without a
// permission prompt. The stub records whether it was called inside the dispatch.

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { copyTextOfGolden } from '../../src/core/cells/text.ts';
import { COPY_FEEDBACK_DEADLINE_MS, COPY_GIVE_UP_MS, COPY_PENDING_MS, copyMessage } from '../../src/core/input/copy.ts';
import { createHarness, type Harness } from '../../src/web/harness.ts';
import { COPY_FALLBACK_ID, COPY_STATUS_ID, mountCopy, presentedFrame, type CopyTimers, type CopyUi } from '../../src/web/ui/copy.ts';
import { level } from '../determinism/shared.ts';

const LEVEL = level('typesetter-test');

interface ClipStub {
  readonly calls: { readonly text: string; readonly inDispatch: boolean }[];
  /** Settles the latest pending write (pending mode only). */
  settle(ok: boolean): void;
}

let harness: Harness | null = null;
let ui: CopyUi | null = null;
let restoreClipboard: (() => void) | null = null;
let dispatching = false;
const modal: boolean[] = [];

/** Replaces navigator.clipboard.writeText: 'resolve', 'reject' or 'pending' (settled by hand). */
function stubClipboard(mode: 'resolve' | 'reject' | 'pending'): ClipStub {
  const calls: { text: string; inDispatch: boolean }[] = [];
  let pending: { resolve: () => void; reject: (e: unknown) => void } | null = null;
  const writeText = (text: string): Promise<void> => {
    calls.push({ text, inDispatch: dispatching });
    if (mode === 'resolve') return Promise.resolve();
    if (mode === 'reject') return Promise.reject(new DOMException('denied', 'NotAllowedError'));
    return new Promise((resolve, reject) => (pending = { resolve, reject }));
  };
  const nav = navigator as { clipboard?: Clipboard };
  if (nav.clipboard === undefined) {
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
    restoreClipboard = () => delete (navigator as { clipboard?: unknown }).clipboard;
  } else {
    const clip = nav.clipboard;
    Object.defineProperty(clip, 'writeText', { configurable: true, value: writeText });
    restoreClipboard = () => delete (clip as { writeText?: unknown }).writeText;
  }
  return {
    calls,
    settle(ok) {
      if (ok) pending?.resolve();
      else pending?.reject(new DOMException('denied', 'NotAllowedError'));
      pending = null;
    },
  };
}

/** Dispatches synchronously, flagging the stub's calls made inside it. */
function dispatch(target: EventTarget, e: Event): boolean {
  dispatching = true;
  try {
    return target.dispatchEvent(e);
  } finally {
    dispatching = false;
  }
}

const shiftC = (over: KeyboardEventInit = {}): KeyboardEvent =>
  new KeyboardEvent('keydown', { code: 'KeyC', key: 'C', shiftKey: true, bubbles: true, cancelable: true, ...over });

/** A manual clock for CopyDeps.timers: callbacks run only from advance(), in due order. */
interface ManualClock extends CopyTimers {
  advance(ms: number): void;
  readonly live: number;
}
function manualClock(): ManualClock {
  let now = 0;
  let next = 1;
  const due = new Map<number, { at: number; fn: () => void }>();
  return {
    set(fn, ms) {
      const id = next++;
      due.set(id, { at: now + ms, fn });
      return id;
    },
    clear(id) {
      due.delete(id);
    },
    advance(ms) {
      const end = now + ms;
      for (;;) {
        let id = 0;
        let at = Infinity;
        for (const [k, t] of due) if (t.at <= end && t.at < at) [id, at] = [k, t.at];
        if (id === 0) break;
        const t = due.get(id)!;
        due.delete(id);
        now = t.at;
        t.fn();
      }
      now = end;
    },
    get live() {
      return due.size;
    },
  };
}

function start(timers?: CopyTimers, host?: HTMLElement): { h: Harness; ui: CopyUi } {
  const r = createHarness(document.createElement('canvas'), { level: LEVEL, seed: 42, layout: 'pixel4a-portrait' });
  if (!r.ok) throw new Error(r.reason);
  harness = r.harness;
  const h = r.harness;
  ui = mountCopy(document, { frame: () => presentedFrame(h.session), modal: (open) => modal.push(open), ...(timers === undefined ? {} : { timers }), ...(host === undefined ? {} : { host }) });
  return { h, ui };
}

/** Lets the write's promise handlers run (microtasks and a task or two; no clock time passes on a manual clock). */
async function settleHandlers(): Promise<void> {
  for (let i = 0; i < 3; i++) await new Promise((r) => setTimeout(r, 0));
}

/** Resolves when `cond` holds, polling each task; rejects after `ms`. Returns the time it took. */
async function within(ms: number, cond: () => boolean, what: string): Promise<number> {
  const t0 = performance.now();
  for (;;) {
    if (cond()) return performance.now() - t0;
    if (performance.now() - t0 > ms) throw new Error(`${what}: not within ${ms} ms`);
    await new Promise((r) => setTimeout(r, 0));
  }
}

const status = (): HTMLElement | null => document.getElementById(COPY_STATUS_ID);
const shown = (msg: string) => (): boolean => {
  const s = status();
  return s !== null && !s.hidden && s.textContent === msg && s.getClientRects().length > 0;
};
const fallback = (): HTMLTextAreaElement | null => document.querySelector(`#${COPY_FALLBACK_ID} textarea`);

beforeEach(() => {
  modal.length = 0;
});
afterEach(() => {
  ui?.dispose();
  ui = null;
  harness?.dispose();
  harness = null;
  restoreClipboard?.();
  restoreClipboard = null;
  document.getSelection()?.removeAllRanges();
});

describe('copy as text: Shift+C', () => {
  it('writes the presented frame synchronously in the keydown, never advancing the game, and says so within 200 ms', async () => {
    const clip = stubClipboard('resolve');
    const { h } = start();
    h.stepTicks(30, { move: 1, strafe: 0, turnBam: 0, fire: 0, use: 0, weapon: 0 });
    const before = { tick: h.session.tick, sim: h.session.simHash(), planes: h.session.planeHashes() };
    const t0 = performance.now();
    dispatch(window, shiftC());
    expect(clip.calls).toHaveLength(1);
    expect(clip.calls[0]?.inDispatch, 'writeText ran inside the keydown dispatch').toBe(true);
    const text = clip.calls[0]?.text ?? '';
    expect(text).toBe(h.session.frame('text'));
    expect(text).toBe(copyTextOfGolden(h.session.frame('golden')));
    expect(text).toMatch(/^[\x20-\x7E\n]*$/);
    expect({ tick: h.session.tick, sim: h.session.simHash(), planes: h.session.planeHashes() }).toEqual(before);
    const { meta } = h.session.frame('cells');
    await within(COPY_FEEDBACK_DEADLINE_MS, shown(copyMessage('copied', meta.cols, meta.viewRows)), 'the success message');
    expect(performance.now() - t0).toBeLessThan(COPY_FEEDBACK_DEADLINE_MS);
    expect(fallback()).toBeNull();
    expect(modal).toEqual([]);
  });

  it('ignores key repeat and modifier chords; the plain Shift+C copies (negative control)', () => {
    const clip = stubClipboard('resolve');
    start();
    dispatch(window, shiftC({ repeat: true }));
    dispatch(window, shiftC({ ctrlKey: true }));
    dispatch(window, shiftC({ metaKey: true }));
    dispatch(window, shiftC({ altKey: true }));
    dispatch(window, shiftC({ shiftKey: false, key: 'c' }));
    expect(clip.calls).toHaveLength(0);
    dispatch(window, shiftC());
    expect(clip.calls).toHaveLength(1);
  });

  it('ignores Shift+C typed into a form field', () => {
    const clip = stubClipboard('resolve');
    start();
    const input = document.createElement('input');
    document.body.append(input);
    try {
      dispatch(input, shiftC());
      expect(clip.calls).toHaveLength(0);
    } finally {
      input.remove();
    }
  });

  it('copies from a click handler too, synchronously', () => {
    const clip = stubClipboard('resolve');
    const { ui } = start();
    const b = document.createElement('button');
    b.addEventListener('click', () => void ui.copy());
    document.body.append(b);
    try {
      dispatch(b, new MouseEvent('click', { bubbles: true }));
      expect(clip.calls.map((c) => c.inDispatch)).toEqual([true]);
    } finally {
      b.remove();
    }
  });
});

describe('copy as text: the fallback', () => {
  it('a rejected write opens the readonly textarea, filled and selected, and pauses (modal)', async () => {
    stubClipboard('reject');
    const { h, ui } = start();
    const t0 = performance.now();
    dispatch(window, shiftC());
    const { meta } = h.session.frame('cells');
    await within(COPY_FEEDBACK_DEADLINE_MS, shown(copyMessage('failed', meta.cols, meta.viewRows)), 'the failure message');
    expect(performance.now() - t0).toBeLessThan(COPY_FEEDBACK_DEADLINE_MS);
    const ta = fallback();
    expect(ta).not.toBeNull();
    if (ta === null) return;
    expect(ta.readOnly).toBe(true);
    expect(ta.value).toBe(h.session.frame('text'));
    expect(ta.textContent, 'filled through .value, never markup').toBe('');
    expect(document.activeElement).toBe(ta);
    expect([ta.selectionStart, ta.selectionEnd]).toEqual([0, ta.value.length]);
    expect(modal).toEqual([true]);
    // Escape closes it and lifts the modal pause.
    dispatch(ta, new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', bubbles: true, cancelable: true }));
    expect(fallback()).toBeNull();
    expect(modal).toEqual([true, false]);
    // A second failure opens it again; the close button closes it.
    dispatch(window, shiftC());
    await within(COPY_FEEDBACK_DEADLINE_MS, () => fallback() !== null, 'the fallback');
    document.querySelector<HTMLButtonElement>(`#${COPY_FALLBACK_ID} button`)?.click();
    expect(fallback()).toBeNull();
    expect(modal).toEqual([true, false, true, false]);
    ui.closeFallback(); // idempotent
    expect(modal).toEqual([true, false, true, false]);
  });

  it('a write still pending at COPY_PENDING_MS shows the pending message by the deadline; a late success never pauses', async () => {
    const clock = manualClock();
    const clip = stubClipboard('pending');
    const { h } = start(clock);
    dispatch(window, shiftC());
    const { meta } = h.session.frame('cells');
    clock.advance(COPY_PENDING_MS - 1);
    expect(shown(copyMessage('pending', meta.cols, meta.viewRows))()).toBe(false);
    clock.advance(1);
    expect(COPY_PENDING_MS).toBeLessThan(COPY_FEEDBACK_DEADLINE_MS);
    expect(shown(copyMessage('pending', meta.cols, meta.viewRows))(), 'the pending message').toBe(true);
    expect(fallback()).toBeNull();
    clip.settle(true);
    await settleHandlers();
    expect(shown(copyMessage('copied', meta.cols, meta.viewRows))(), 'the late success message').toBe(true);
    expect(fallback()).toBeNull();
    expect(modal).toEqual([]);
    // The give-up timer was cleared with the success.
    clock.advance(COPY_GIVE_UP_MS);
    expect(fallback()).toBeNull();
    expect(modal).toEqual([]);
  });

  it('a write still pending at COPY_GIVE_UP_MS fails over; a later success closes the fallback', async () => {
    const clock = manualClock();
    const clip = stubClipboard('pending');
    const { h } = start(clock);
    dispatch(window, shiftC());
    const { meta } = h.session.frame('cells');
    clock.advance(COPY_GIVE_UP_MS - 1);
    expect(fallback()).toBeNull();
    clock.advance(1);
    expect(shown(copyMessage('failed', meta.cols, meta.viewRows))(), 'the failure message').toBe(true);
    expect(fallback()).not.toBeNull();
    expect(modal).toEqual([true]);
    clip.settle(true);
    await settleHandlers();
    expect(shown(copyMessage('copied', meta.cols, meta.viewRows))(), 'the late success message').toBe(true);
    expect(fallback()).toBeNull();
    expect(modal).toEqual([true, false]);
  });

  it('a pending rejection opens the fallback when it rejects, not before', async () => {
    const clock = manualClock();
    const clip = stubClipboard('pending');
    const { h } = start(clock);
    dispatch(window, shiftC());
    const { meta } = h.session.frame('cells');
    clock.advance(COPY_PENDING_MS);
    expect(fallback()).toBeNull();
    clip.settle(false);
    await settleHandlers();
    expect(shown(copyMessage('failed', meta.cols, meta.viewRows))()).toBe(true);
    expect(fallback()).not.toBeNull();
    expect(modal).toEqual([true]);
  });

  it('opens in its host, covering it and nothing else (main.ts: #view, never the key legend below it); the status line stays on top, in the body', async () => {
    stubClipboard('reject');
    const page = document.createElement('div');
    Object.assign(page.style, { position: 'fixed', left: '10px', top: '20px', width: '300px', height: '240px', display: 'flex', flexDirection: 'column' });
    const view = document.createElement('div');
    Object.assign(view.style, { position: 'relative', flex: '1', minHeight: '0' });
    const below = document.createElement('div');
    Object.assign(below.style, { flex: 'none', height: '40px' });
    page.append(view, below);
    document.body.append(page);
    try {
      start(undefined, view);
      dispatch(window, shiftC());
      await within(COPY_FEEDBACK_DEADLINE_MS, () => fallback() !== null, 'the fallback');
      const box = document.getElementById(COPY_FALLBACK_ID);
      expect(box?.parentElement).toBe(view);
      expect(box?.getBoundingClientRect().toJSON()).toEqual(view.getBoundingClientRect().toJSON());
      const b = below.getBoundingClientRect();
      expect(document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2), 'the strip below the host is not covered').toBe(below);
      expect(status()?.parentElement).toBe(document.body);
    } finally {
      page.remove();
    }
  });

  it('opens in the body by default, over the whole page', async () => {
    stubClipboard('reject');
    start();
    dispatch(window, shiftC());
    await within(COPY_FEEDBACK_DEADLINE_MS, () => fallback() !== null, 'the fallback');
    const box = document.getElementById(COPY_FALLBACK_ID);
    expect(box?.parentElement).toBe(document.body);
    expect(box?.getBoundingClientRect().toJSON()).toEqual(new DOMRect(0, 0, document.documentElement.clientWidth, document.documentElement.clientHeight).toJSON());
  });

  it('dispose cancels an in-flight copy: no timer fires, nothing opens, no handler runs', async () => {
    const clock = manualClock();
    const clip = stubClipboard('pending');
    const { ui } = start(clock);
    dispatch(window, shiftC());
    ui.dispose();
    expect(clock.live, 'every timer cleared').toBe(0);
    clock.advance(COPY_GIVE_UP_MS);
    clip.settle(false);
    await settleHandlers();
    expect(document.getElementById(COPY_FALLBACK_ID)).toBeNull();
    expect(status()).toBeNull();
    expect(modal).toEqual([]);
  });
});

describe('copy as text: the native copy event', () => {
  /** A cancelable copy event with a clipboardData (defined by hand where the engine ignores the init). */
  function copyEvent(): { e: ClipboardEvent; data: Map<string, string> } {
    const data = new Map<string, string>();
    const e = new ClipboardEvent('copy', { bubbles: true, cancelable: true });
    Object.defineProperty(e, 'clipboardData', { configurable: true, value: { setData: (t: string, v: string) => data.set(t, v) } });
    return { e, data };
  }

  it('supplies the frame text when nothing is selected', () => {
    stubClipboard('resolve');
    const { h } = start();
    document.getSelection()?.removeAllRanges();
    const { e, data } = copyEvent();
    expect(dispatch(document.body, e)).toBe(false);
    expect(e.defaultPrevented).toBe(true);
    expect(data.get('text/plain')).toBe(h.session.frame('text'));
  });

  it('leaves a selection alone: no preventDefault, no data (negative control: the collapsed case above)', () => {
    stubClipboard('resolve');
    start();
    const p = document.createElement('p');
    p.textContent = 'the user selected this';
    document.body.append(p);
    try {
      document.getSelection()?.selectAllChildren(p);
      expect(document.getSelection()?.isCollapsed).toBe(false);
      const { e, data } = copyEvent();
      expect(dispatch(p, e)).toBe(true);
      expect(e.defaultPrevented).toBe(false);
      expect(data.size).toBe(0);
    } finally {
      p.remove();
    }
  });

  it('leaves the fallback textarea and form fields alone', async () => {
    stubClipboard('reject');
    start();
    dispatch(window, shiftC());
    await within(COPY_FEEDBACK_DEADLINE_MS, () => fallback() !== null, 'the fallback');
    const ta = fallback();
    if (ta === null) throw new Error('no fallback');
    document.getSelection()?.removeAllRanges();
    const inFallback = copyEvent();
    expect(dispatch(ta, inFallback.e)).toBe(true);
    expect(inFallback.data.size).toBe(0);
    const input = document.createElement('input');
    document.body.append(input);
    try {
      const inField = copyEvent();
      expect(dispatch(input, inField.e)).toBe(true);
      expect(inField.data.size).toBe(0);
    } finally {
      input.remove();
    }
  });
});
