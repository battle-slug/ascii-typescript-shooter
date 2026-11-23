// Copy as text (plan: "Copy as text (origin R18)", task 1.10): the copy
// shortcut, the native copy event, the fallback textarea and the feedback
// message. Thin DOM glue: the rules are core/input/copy.ts, the text is
// core/cells/text.ts toClipboardText (through Session.frame('text')).
//
// - The text is the last presented frame: main.ts presents every buffer it
//   uploads in the same task, so the Session's current buffer is the one on
//   screen, with the cols, rows and col0 it was drawn with. Reading it never
//   re-renders and never advances state.
// - Shift+C (not a repeat, no Ctrl/Meta/Alt, not in a form field) copies.
//   copy() builds the string first, then calls navigator.clipboard.writeText
//   synchronously, with no await before it, so a keydown, click or pointerup
//   handler keeps its user activation (pointerdown grants none on touch).
// - The native copy event (Ctrl/Cmd+C) supplies the same text only when the
//   selection is collapsed and the target is neither the fallback textarea nor
//   a form field; otherwise it returns without preventDefault.
// - A rejected write, a missing Clipboard API, or a write still pending at
//   COPY_GIVE_UP_MS opens the fallback: a readonly textarea over the stage,
//   filled through .value and selected, for the user to copy by hand. Opening
//   it sets PAUSE_MODAL (deps.modal); Escape or the close button closes it
//   and clears PAUSE_MODAL. A late success closes it. It covers its host
//   (deps.host; main.ts: #view, the 3D view, so the key legend below stays
//   in sight), the body by default.
// - The success or failure message (a role=status line) is up within
//   COPY_FEEDBACK_DEADLINE_MS and stays COPY_MESSAGE_MS. A write still pending
//   at COPY_PENDING_MS shows the pending message instead, and opens nothing:
//   a write that then succeeds never paused the game.
// - dispose() clears every timer, and an in-flight copy's handlers do nothing
//   after it.

import { COPY_GIVE_UP_MS, COPY_MESSAGE_MS, COPY_PENDING_MS, copyMessage, isCopyShortcut, nativeCopyActs, type CopyOutcome, type CopyTarget } from '../../core/input/copy.ts';
import type { Session } from '../../core/session.ts';

export const COPY_STATUS_ID = 'glyph-copy-status';
export const COPY_FALLBACK_ID = 'glyph-copy-fallback';

/** A presented frame's copy text and its view-band size. */
export interface CopyFrame {
  readonly text: string;
  readonly cols: number;
  readonly rows: number;
}

/** The Session's current (last presented) frame as copy text. */
export function presentedFrame(s: Session): CopyFrame {
  const { meta } = s.frame('cells');
  return { text: s.frame('text'), cols: meta.cols, rows: meta.viewRows };
}

export interface CopyDeps {
  /** The last presented frame, or null before the first one. */
  readonly frame: () => CopyFrame | null;
  /** The fallback opened (true) or closed (false): set or clear PAUSE_MODAL. */
  readonly modal: (open: boolean) => void;
  /** Where the fallback opens, covering it: a positioned element (main.ts: #view) or the body (the default). */
  readonly host?: HTMLElement;
  /** The timers the copy UI schedules on (default: the window's); tests pass a manual clock. */
  readonly timers?: CopyTimers;
}

/** setTimeout and clearTimeout, injectable. */
export interface CopyTimers {
  set(fn: () => void, ms: number): number;
  clear(id: number): void;
}

export interface CopyUi {
  /** Copies the presented frame; writeText is called before this returns. */
  copy(): Promise<CopyOutcome>;
  closeFallback(): void;
  dispose(): void;
}

export function mountCopy(doc: Document, deps: CopyDeps): CopyUi {
  const win = doc.defaultView ?? window;
  const ac = new AbortController();
  const opts = { signal: ac.signal };
  const clock: CopyTimers = deps.timers ?? { set: (fn, ms) => win.setTimeout(fn, ms), clear: (id) => win.clearTimeout(id) };
  /** Live timer ids, cleared by dispose(); after it nothing schedules or opens. */
  const live = new Set<number>();
  let disposed = false;
  function later(fn: () => void, ms: number): number {
    const id = clock.set(() => {
      live.delete(id);
      if (!disposed) fn();
    }, ms);
    live.add(id);
    return id;
  }
  function cancel(id: number): void {
    if (!live.delete(id)) return;
    clock.clear(id);
  }

  const status = doc.createElement('div');
  status.id = COPY_STATUS_ID;
  status.setAttribute('role', 'status');
  status.hidden = true;
  Object.assign(status.style, {
    position: 'fixed', top: '8px', left: '50%', transform: 'translateX(-50%)', zIndex: '40', padding: '4px 8px',
    background: '#000', color: '#ccc', border: '1px solid #ccc', font: '14px ui-monospace, monospace', pointerEvents: 'none',
  });
  doc.body.append(status);
  let statusTimer = 0;
  function say(outcome: CopyOutcome | 'pending', f: CopyFrame): void {
    status.textContent = copyMessage(outcome, f.cols, f.rows);
    status.hidden = false;
    if (statusTimer !== 0) cancel(statusTimer);
    statusTimer = later(() => {
      status.hidden = true;
      statusTimer = 0;
    }, COPY_MESSAGE_MS);
  }

  // ---------------------------------------------------------------------------
  // The fallback textarea

  let box: HTMLElement | null = null;
  let area: HTMLTextAreaElement | null = null;
  function openFallback(text: string): void {
    if (box === null) {
      box = doc.createElement('div');
      box.id = COPY_FALLBACK_ID;
      // Over its host: in #view, above the start and pause dialog (20) and the bottom dev bars (25); the status line (40) stays above it.
      Object.assign(box.style, {
        position: 'absolute', inset: '0', zIndex: '30', display: 'flex', flexDirection: 'column', gap: '4px', padding: '32px 8px 8px',
        background: 'rgba(0, 0, 0, 0.9)', boxSizing: 'border-box',
      });
      area = doc.createElement('textarea');
      area.readOnly = true;
      area.wrap = 'off';
      area.spellcheck = false;
      area.setAttribute('aria-label', 'the view as text');
      Object.assign(area.style, { flex: '1', font: '12px/1.2 ui-monospace, monospace', whiteSpace: 'pre', overflow: 'auto', background: '#000', color: '#ccc' });
      const close = doc.createElement('button');
      close.type = 'button';
      close.textContent = 'close';
      close.addEventListener('click', closeFallback);
      box.addEventListener('keydown', (e) => {
        if (e.key === 'Escape') {
          e.preventDefault();
          closeFallback();
        }
      });
      box.append(area, close);
      (deps.host ?? doc.body).append(box);
      deps.modal(true);
    }
    if (area !== null) {
      area.value = text;
      area.focus();
      area.select();
    }
  }
  function closeFallback(): void {
    if (box === null) return;
    box.remove();
    box = null;
    area = null;
    deps.modal(false);
  }

  // ---------------------------------------------------------------------------
  // Copy

  function copy(): Promise<CopyOutcome> {
    const f = deps.frame();
    if (f === null) return Promise.resolve('failed');
    const text = f.text;
    const clip = (win.navigator as { clipboard?: Clipboard }).clipboard;
    let write: Promise<void>;
    try {
      // Synchronous, from the string built above: no await before it.
      write = clip === undefined ? Promise.reject(new Error('no Clipboard API')) : clip.writeText(text);
    } catch (err) {
      write = Promise.reject(err);
    }
    let failedOver = false;
    const fail = (): void => {
      if (failedOver || disposed) return;
      failedOver = true;
      openFallback(text);
      say('failed', f);
    };
    // Pending at COPY_PENDING_MS: a message by the deadline, nothing opened. Pending at COPY_GIVE_UP_MS: the fallback.
    const pending = later(() => say('pending', f), COPY_PENDING_MS);
    const giveUp = later(fail, COPY_GIVE_UP_MS);
    return write.then(
      () => {
        cancel(pending);
        cancel(giveUp);
        if (disposed) return 'copied';
        if (failedOver) closeFallback();
        say('copied', f);
        return 'copied';
      },
      () => {
        cancel(pending);
        cancel(giveUp);
        fail();
        return 'failed';
      },
    );
  }

  const isFallback = (t: EventTarget | null): boolean => box !== null && t instanceof Node && box.contains(t);
  function targetKind(t: EventTarget | null): CopyTarget {
    if (isFallback(t)) return 'fallback';
    if (t instanceof HTMLInputElement || t instanceof HTMLTextAreaElement || t instanceof HTMLSelectElement) return 'field';
    if (t instanceof HTMLElement && t.isContentEditable) return 'field';
    return 'other';
  }

  win.addEventListener(
    'keydown',
    (e) => {
      if (!isCopyShortcut(e, targetKind(e.target))) return;
      e.preventDefault();
      void copy();
    },
    opts,
  );
  doc.addEventListener(
    'copy',
    (e) => {
      const sel = doc.getSelection();
      if (!nativeCopyActs(sel === null || sel.isCollapsed, targetKind(e.target))) return;
      const f = deps.frame();
      if (f === null || e.clipboardData === null) return;
      e.preventDefault();
      e.clipboardData.setData('text/plain', f.text);
      say('copied', f);
    },
    opts,
  );

  return {
    copy,
    closeFallback,
    dispose() {
      ac.abort();
      for (const id of live) clock.clear(id);
      live.clear();
      statusTimer = 0;
      closeFallback();
      disposed = true;
      status.remove();
    },
  };
}
