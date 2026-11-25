// The real page in the browser, in Chromium and WebKit: src/web/main.ts booted
// on index.html's own style and #shell (tests/gl/page.ts). The other browser
// tests wire the modules themselves, as main.ts does; this file checks that
// main.ts does. main.ts boots when it is imported, once per test file (each
// file has its own frame), here with ?record=1&bakeoff=1, so both bottom dev
// bars mount. The tests run in order, on the one boot.
//
// - The key legend is in the first layout: its items are in #legend when
//   main.ts first lays out the stage, and that layout's height is the view's,
//   the shell less the strip.
// - The strip lists this run's groups (?bakeoff=1: copy and pause, then the
//   dev keys with N, R and T), and the start dialog lists its player entries,
//   the same text in the same order, never its dev entries.
// - The copy fallback opens in #view, covering it, and its Escape closes it
//   only; the ?record=1 bar mounts in #view at the first layout and the
//   ?bakeoff=1 bar at Start, both above the strip.
// - ?bakeoff=1 has no creatures and the player keeps its 50 rounds: once the
//   run has started, the kill counter reads KILLS 0 and the out-of-ammo
//   signal is hidden, its status line silent.
// - The fallback keeps the focus while it is open, and when it closes over
//   the start or pause dialog (its Escape, or a slow write's late success)
//   the dialog's button takes the focus back (ui/dialog.ts focus, called
//   from main.ts's copy modal hook), so a screen reader is back on the
//   dialog, not on the page's body.

import { beforeAll, describe, expect, it } from 'vitest';
import { userEvent } from 'vitest/browser';
import { COPY_GIVE_UP_MS } from '../../src/core/input/copy.ts';
import type { LegendEntry } from '../../src/core/input/legend.ts';
import { killsText } from '../../src/core/input/status.ts';
import { TRIAL_UI_ID } from '../../src/web/font-trial.ts';
import { REPLAY_UI_ID } from '../../src/web/replay-ui.ts';
import { COPY_FALLBACK_ID } from '../../src/web/ui/copy.ts';
import { DIALOG_ID } from '../../src/web/ui/dialog.ts';
import { legendGroups, type LegendGroup } from '../../src/web/ui/legend.ts';
import { AMMO_ID, AMMO_STATUS_ID, KILLS_ID } from '../../src/web/ui/status.ts';
import { mountPage, type PageLayout } from './page.ts';

/** The run's params, as main.ts reads them (dev and preview builds; the browser tests are dev builds). */
const QUERY = 'record=1&bakeoff=1';
/** The groups main.ts must show for that run. */
const GROUPS = legendGroups({ record: true, bakeoff: true, perf: false });

/** The first layout main.ts applied (dev builds write it to #stage's data-layout), with the page as it was then. */
interface FirstLayout {
  readonly layout: string;
  readonly items: number;
  readonly view: number;
  readonly shell: number;
}

let page: PageLayout;
let first: FirstLayout | null = null;

const rect = (el: Element): DOMRect => el.getBoundingClientRect();
/** An entry as the strip prints it: its key labels joined by '/', then its action. */
const line = (e: LegendEntry): string => `${e.keys.map((k) => k.label).join('/')} ${e.action}`;
const entries = (kind: LegendGroup['kind']): string[] => GROUPS.find((g) => g.kind === kind)?.entries.map(line) ?? [];
const stripItems = (kind: LegendGroup['kind']): string[] => [...page.legend.querySelectorAll(`li[data-group="${kind}"]`)].map((li) => li.textContent ?? '');
const byId = (id: string): HTMLElement | null => document.getElementById(id);

/** Resolves when `cond` holds, polling each task; rejects after `ms` (5 s). */
async function until(cond: () => boolean, what: string, ms = 5000): Promise<void> {
  const t0 = performance.now();
  while (!cond()) {
    if (performance.now() - t0 > ms) throw new Error(`${what}: not within ${ms} ms`);
    await new Promise((r) => setTimeout(r, 0));
  }
}
/** The start and pause dialog's button. */
const dialogButton = (): HTMLButtonElement | null => byId(DIALOG_ID)?.querySelector('button') ?? null;

beforeAll(async () => {
  page = await mountPage(667, 375);
  // The first data-layout: the old value of the second change if two came in one task.
  const seen = new MutationObserver((records) => {
    if (first !== null) return;
    const layout = records[1]?.oldValue ?? page.stage.dataset['layout'];
    if (layout === undefined) return;
    first = { layout, items: page.legend.querySelectorAll('li').length, view: rect(page.view).height, shell: rect(page.shell).height };
    seen.disconnect();
  });
  seen.observe(page.stage, { attributes: true, attributeFilter: ['data-layout'], attributeOldValue: true });
  // main.ts reads the query once, at boot, from its first 256 characters: the run's params go first, and the frame's URL comes back after.
  const url = location.href;
  history.replaceState(history.state, '', `?${QUERY}&${location.search.slice(1)}`);
  try {
    await import('../../src/web/main.ts');
  } finally {
    history.replaceState(history.state, '', url);
  }
  await until(() => first !== null, 'the first layout');
});

describe('main.ts on the page', () => {
  it('the key legend is in the first layout: its items are in #legend when the stage is first laid out, and the layout is the view, the shell less the strip', () => {
    if (first === null) throw new Error('no layout');
    expect(first.items, 'the strip had its items').toBe(GROUPS.flatMap((g) => g.entries).length);
    const m = /^dev=(\d+)x(\d+) /.exec(first.layout);
    expect(m, first.layout).not.toBeNull();
    const devH = Number(m?.[2]);
    const dpr = devicePixelRatio;
    expect(first.shell - first.view, 'the strip takes its height from the view').toBeGreaterThan(0);
    expect(Math.abs(devH - first.view * dpr), `the first layout ${first.layout}, the view ${first.view} CSS px`).toBeLessThanOrEqual(1);
    expect(devH, 'not the whole shell').toBeLessThan(Math.round(first.shell * dpr) - 1);
  });

  it("the strip lists this run's groups, and the start dialog its player entries, the same text in the same order, never its dev entries", () => {
    expect(stripItems('player'), '?bakeoff=1: copy and pause').toEqual(['Shift+C copy', 'Esc pause']);
    expect(stripItems('player')).toEqual(entries('player'));
    expect(stripItems('dev'), 'the dev keys, with N, R and T').toEqual(entries('dev'));
    expect(stripItems('dev')).toEqual(expect.arrayContaining(['N mark', 'R reveal', 'T next trial']));
    const overlay = byId(DIALOG_ID);
    expect(overlay?.parentElement, 'the dialog is in #view').toBe(page.view);
    expect(overlay?.style.display, 'the start dialog is up').toBe('flex');
    const listed = [...(overlay?.querySelectorAll('[role="list"] li') ?? [])].map((li) => li.textContent ?? '');
    expect(listed).toEqual(stripItems('player'));
    for (const t of stripItems('dev')) expect(listed, t).not.toContain(t);
  });

  it('the copy fallback opens in #view, covering it, and its Escape closes it only', async () => {
    const clip = navigator.clipboard as Clipboard | undefined;
    const reject = (): Promise<void> => Promise.reject(new DOMException('denied', 'NotAllowedError'));
    if (clip === undefined) Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: reject } });
    else Object.defineProperty(clip, 'writeText', { configurable: true, value: reject });
    try {
      window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyC', key: 'C', shiftKey: true, bubbles: true, cancelable: true }));
      await until(() => byId(COPY_FALLBACK_ID) !== null, 'the copy fallback');
      const fallback = byId(COPY_FALLBACK_ID);
      expect(fallback?.parentElement).toBe(page.view);
      expect(fallback === null ? null : rect(fallback).toJSON()).toEqual(rect(page.view).toJSON());
      expect(document.activeElement, 'the fallback has the focus').toBe(fallback?.querySelector('textarea'));
      await userEvent.keyboard('{Escape}');
      expect(byId(COPY_FALLBACK_ID)).toBeNull();
      expect(byId(DIALOG_ID)?.style.display, 'the start dialog is still up').toBe('flex');
      expect(document.activeElement, "the dialog's button takes the focus back").toBe(dialogButton());
    } finally {
      if (clip === undefined) delete (navigator as { clipboard?: unknown }).clipboard;
      else delete (clip as { writeText?: unknown }).writeText;
      // Closed whatever failed, so the next test starts with the dialog alone.
      byId(COPY_FALLBACK_ID)?.querySelector('button')?.click();
    }
  });

  it('the ?record=1 bar is in #view from the first layout, the ?bakeoff=1 bar from Start, both above the strip', async () => {
    expect(byId(REPLAY_UI_ID)?.parentElement, 'the replay bar').toBe(page.view);
    expect(byId(TRIAL_UI_ID), 'no trial bar before Start').toBeNull();
    await userEvent.keyboard('{Enter}');
    expect(byId(DIALOG_ID)?.style.display, 'started').toBe('none');
    expect(byId(TRIAL_UI_ID)?.parentElement, 'the trial bar').toBe(page.view);
    for (const id of [REPLAY_UI_ID, TRIAL_UI_ID]) {
      const bar = byId(id);
      expect(bar === null ? null : rect(bar).bottom, id).toBeLessThanOrEqual(rect(page.legend).top);
    }
    // Paused again, so no rAF loop runs on after the file.
    await userEvent.keyboard('{Escape}');
    expect(byId(DIALOG_ID)?.style.display, 'paused').toBe('flex');
  });

  it('?bakeoff=1 has no creatures and the player its 50 rounds: after the run started, the kill counter reads KILLS 0, the ammo signal is hidden and its status line has said nothing', () => {
    expect([byId(KILLS_ID)?.parentElement, byId(AMMO_ID)?.parentElement]).toEqual([page.view, page.view]);
    expect([byId(KILLS_ID)?.textContent, byId(AMMO_ID)?.hidden, byId(AMMO_STATUS_ID)?.textContent]).toEqual([killsText(0), true, '']);
  });

  it("the copy fallback closing over the pause dialog gives its button the focus back: after a slow write's late success, and after the fallback's Escape", async () => {
    expect(byId(DIALOG_ID)?.style.display, 'paused').toBe('flex');
    const clip = navigator.clipboard as Clipboard | undefined;
    // Each write waits for the test to settle it.
    const write: { settle: (ok: boolean) => void } = { settle: () => {} };
    const writeText = (): Promise<void> => new Promise((resolve, reject) => (write.settle = (ok) => (ok ? resolve() : reject(new DOMException('denied', 'NotAllowedError')))));
    if (clip === undefined) Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
    else Object.defineProperty(clip, 'writeText', { configurable: true, value: writeText });
    const shiftC = (): boolean => window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyC', key: 'C', shiftKey: true, bubbles: true, cancelable: true }));
    try {
      // A write still pending at COPY_GIVE_UP_MS opens the fallback, which takes the focus; its late success closes it.
      shiftC();
      await until(() => byId(COPY_FALLBACK_ID) !== null, 'the copy fallback', COPY_GIVE_UP_MS + 2000);
      expect(document.activeElement, 'the fallback has the focus').toBe(byId(COPY_FALLBACK_ID)?.querySelector('textarea'));
      write.settle(true);
      await until(() => byId(COPY_FALLBACK_ID) === null, 'the late success closes the fallback');
      expect(byId(DIALOG_ID)?.style.display, 'still paused').toBe('flex');
      expect(document.activeElement, "after the late success, the dialog's button has the focus").toBe(dialogButton());
      // A rejected write opens it at once; its Escape closes it only.
      shiftC();
      write.settle(false);
      await until(() => byId(COPY_FALLBACK_ID) !== null, 'the copy fallback');
      expect(document.activeElement, 'the fallback has the focus').toBe(byId(COPY_FALLBACK_ID)?.querySelector('textarea'));
      await userEvent.keyboard('{Escape}');
      expect(byId(COPY_FALLBACK_ID)).toBeNull();
      expect(byId(DIALOG_ID)?.style.display, 'still paused').toBe('flex');
      expect(document.activeElement, "after the fallback's Escape, the dialog's button has the focus").toBe(dialogButton());
    } finally {
      if (clip === undefined) delete (navigator as { clipboard?: unknown }).clipboard;
      else delete (clip as { writeText?: unknown }).writeText;
      byId(COPY_FALLBACK_ID)?.querySelector('button')?.click();
    }
  });
});
