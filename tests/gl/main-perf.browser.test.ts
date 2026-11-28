// src/web/main.ts booted with ?perf=1, an R20 perf run's URL, in Chromium and
// WebKit, on index.html's own style and #shell (tests/gl/page.ts), at the CSS
// size of a portrait phone preset, with ?agent=1&lockstep=1 for the hook
// (window.__glyph; in lockstep a blur or a hidden page does not open the
// dialog, so the test runner's own focus changes cannot pause the run; the
// strip and the pause rule read neither param). main.ts boots when it is
// imported, once per test file (tests/gl/main.browser.test.ts boots it with
// ?record=1&bakeoff=1); the tests run in order, on the one boot.
//
// - The key legend is production's: the player's keys, never the dev group
//   the other dev and preview runs show (core/input/legend.ts
//   legendGroupsWith), Shift fast among them as one Shift key, and the start
//   dialog lists the same keys. So the grid
//   the run measures is production's: its first layout is the stage and the
//   grid that production's strip leaves of this view, measured before the
//   boot (negative control: the dev strip, measured the same way, leaves a
//   shorter stage; on this portrait phone one compact line, 11 CSS px, so its
//   grid may keep the same rows, never more).
// - Every pause from Start on voids the run: each pause reason newly set (the
//   copy fallback, a lost WebGL context, the dialog's Esc, a hidden page) logs
//   a `pause` event valued by its bit, and the page's verdict names it. Until
//   the first one the run has no voiding event (the control), and a reason
//   already set logs nothing more (a pagehide while hidden).
// - The recorder's bar, fixed at the top right from Start, never meets the
//   kill counter or the out-of-ammo signal stacked over it at the view's
//   bottom left.

import { beforeAll, describe, expect, it } from 'vitest';
import { userEvent } from 'vitest/browser';
import { PLAYER_LEGEND, playerLegend, shownKeys, type LegendEntry, type LegendKey } from '../../src/core/input/legend.ts';
import { AMMO_OUT, ammoText } from '../../src/core/input/status.ts';
import { LAYOUT_PRESETS } from '../../src/core/layout/presets.ts';
import { solveLayout } from '../../src/core/layout/solve.ts';
import { evaluateRun, voidsRun, type PerfEvent } from '../../src/core/perf/stats.ts';
import { Pause } from '../../src/core/sim/pause.ts';
import type { GlyphHook } from '../../src/web/agent-hook.ts';
import { COPY_FALLBACK_ID } from '../../src/web/ui/copy.ts';
import { DIALOG_ID } from '../../src/web/ui/dialog.ts';
import { legendGroups, mountLegend, type LegendGroup } from '../../src/web/ui/legend.ts';
import { AMMO_ID, KILLS_ID } from '../../src/web/ui/status.ts';
import { mountPage, type PageLayout } from './page.ts';

/** The run's params, as main.ts reads them (dev and preview builds; the browser tests are dev builds). */
const QUERY = 'perf=1&agent=1&lockstep=1';
/** The portrait phone preset whose CSS size the page takes. */
const PRESET = 'pixel4a-portrait';

/** Production's strip: the player's keys (production compiles the dev group out: tests/build/dist.test.ts). */
const PRODUCTION: readonly LegendGroup[] = [{ kind: 'player', entries: playerLegend({ gameKeys: true }) }];

/** The view a strip leaves, and the strip's height, in CSS px. */
interface View {
  readonly w: number;
  readonly h: number;
  readonly strip: number;
}

/** The first layout main.ts applied (dev builds write it to #stage's data-layout), with the page as it was then. */
interface FirstLayout extends View {
  readonly layout: string;
}

let page: PageLayout;
let first: FirstLayout | null = null;
/** Measured before the boot: the view production's strip leaves at this size, and the one a dev run's strip leaves. */
let production: View;
let dev: View;

const rect = (el: Element): DOMRect => el.getBoundingClientRect();
/** An entry as the strip prints it: its shown keys' labels (the two Shift keys as one) joined by '/', then its action. */
const line = (e: LegendEntry): string => `${shownKeys(e).map((k: LegendKey) => k.label).join('/')} ${e.action}`;
const viewNow = (): View => ({ w: rect(page.view).width, h: rect(page.view).height, strip: rect(page.legend).height });
/** The grid the solver gives a view of w x h CSS px at this dpr, as main.ts measures the stage (device px, rounded). */
const gridOf = (v: View): [number, number] => {
  const L = solveLayout({ devW: Math.round(v.w * devicePixelRatio), devH: Math.round(v.h * devicePixelRatio) });
  return [L.cols, L.rows];
};

/** Resolves when `cond` holds, polling each task; rejects after 5 s. */
async function until(cond: () => boolean, what: string): Promise<void> {
  const t0 = performance.now();
  while (!cond()) {
    if (performance.now() - t0 > 5000) throw new Error(`${what}: not within 5 s`);
    await new Promise((r) => setTimeout(r, 0));
  }
}

beforeAll(async () => {
  const p = LAYOUT_PRESETS[PRESET];
  if (p === undefined) throw new Error(`no ${PRESET}`);
  page = await mountPage(Math.floor(p.devW / p.dpr), Math.floor(p.devH / p.dpr));
  // Before the boot, each strip in #legend in turn, then removed: what it leaves of the view.
  const measure = (groups: readonly LegendGroup[]): View => {
    const ui = mountLegend(page.legend, groups);
    const v = viewNow();
    ui.dispose();
    return v;
  };
  production = measure(PRODUCTION);
  dev = measure(legendGroups({ record: false, bakeoff: false, perf: false }));
  const seen = new MutationObserver((records) => {
    if (first !== null) return;
    // The first data-layout: the old value of the second change if two came in one task.
    const layout = records[1]?.oldValue ?? page.stage.dataset['layout'];
    if (layout === undefined) return;
    first = { layout, ...viewNow() };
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

describe('main.ts with ?perf=1, on a portrait phone', () => {
  it("the key legend is production's, the player's keys with no dev group, Shift fast after the turn, and the start dialog lists the same", () => {
    const strip = [...page.legend.querySelectorAll('li')].map((li) => [li.dataset['group'], li.textContent]);
    expect(strip).toEqual(PLAYER_LEGEND.map((e) => ['player', line(e)]));
    const listed = [...(document.getElementById(DIALOG_ID)?.querySelectorAll('[role="list"] li') ?? [])].map((li) => li.textContent);
    expect(listed).toEqual(PLAYER_LEGEND.map(line));
    for (const items of [strip.map(([, t]) => t), listed]) expect(items.slice(items.indexOf('Left/Right turn'), items.indexOf('Left/Right turn') + 2)).toEqual(['Left/Right turn', 'Shift fast']);
  });

  it("its first layout is the stage and grid production's strip leaves of this view; the dev strip leaves a shorter stage (the control)", () => {
    if (first === null) throw new Error('no layout');
    const at = first;
    const what = `the first layout ${at.layout}; production's strip ${production.strip} CSS px, the dev strip ${dev.strip}`;
    expect(at.strip, what).toBe(production.strip);
    expect(at.h, what).toBe(production.h);
    const m = /^dev=(\d+)x(\d+) .*\bgrid=(\d+)x(\d+) /.exec(at.layout);
    expect(m, what).not.toBeNull();
    const devH = Number(m?.[2]);
    expect(Math.abs(devH - production.h * devicePixelRatio), `${what}: the stage is production's view`).toBeLessThanOrEqual(1);
    expect([Number(m?.[3]), Number(m?.[4])], what).toEqual(gridOf(production));
    // The control: the dev strip is taller and leaves a stage that much shorter. In the compact lines of a portrait phone it
    // is one line (11 CSS px) taller, under one of this frame's rows, so its grid may keep the same rows; it never has more.
    expect(dev.strip, what).toBeGreaterThan(production.strip);
    expect(Math.abs(devH - dev.h * devicePixelRatio), `${what}: not the dev strip's view`).toBeGreaterThan(1);
    expect(gridOf(dev)[1], what).toBeLessThanOrEqual(gridOf(production)[1]);
  });
});

describe('main.ts with ?perf=1: every pause from Start on voids the run', () => {
  const hook = (): GlyphHook => {
    const g = window.__glyph;
    if (g === undefined) throw new Error('no window.__glyph');
    return g;
  };
  /** The run's events that void it (stats.ts voidsRun), as [kind, value]. */
  const voiding = (): [PerfEvent['kind'], number][] => (hook().perf()?.events ?? []).filter((e) => voidsRun(e.kind)).map((e) => [e.kind, e.value]);
  /** The page's own verdict reasons for the run so far. */
  const reasons = (): readonly string[] => {
    const run = hook().perf();
    if (run === null) throw new Error('no perf run');
    return evaluateRun(run, 'mid').reasons;
  };
  const pauseReasons = (): string[] => reasons().filter((r) => r.startsWith('a pause mid-run'));
  /** Resolves in the task after `type` fires on `target` (a restore must wait for the loss event's dispatch to end). */
  const after = (target: EventTarget, type: string): Promise<void> => new Promise((resolve) => target.addEventListener(type, () => setTimeout(resolve, 0), { once: true }));

  it('from Start the recorder runs, with no voiding event (the control)', async () => {
    await until(() => hook().session !== null, 'the Session');
    expect(hook().perf(), 'no recorder before Start').toBeNull();
    hook().start();
    expect(document.getElementById(DIALOG_ID)?.style.display, 'started').toBe('none');
    expect(hook().clock.paused).toBe(false);
    expect(voiding()).toEqual([]);
    expect(pauseReasons()).toEqual([]);
  });

  it('the recorder bar, fixed at the top right, never meets the kill counter or the ammo signal at the bottom (the signal with its longest text)', () => {
    // The bar (perf/recorder.ts mountRecorderUi): fixed on the body, its buttons the export's.
    const bar = [...document.body.children].find((el): el is HTMLElement => el instanceof HTMLDivElement && el !== page.shell && [...el.querySelectorAll('button')].some((b) => b.textContent === 'copy perf'));
    if (bar === undefined) throw new Error('no recorder bar');
    const ammo = document.getElementById(AMMO_ID);
    const kills = document.getElementById(KILLS_ID);
    if (ammo === null || kills === null) throw new Error('no labels');
    const meets = (a: DOMRect, b: DOMRect): boolean => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
    // The signal as it shows out of ammo with a gun in hand (it is hidden at the run's 50 rounds), then put back.
    const was = { hidden: ammo.hidden, text: ammo.textContent };
    ammo.hidden = false;
    ammo.textContent = ammoText(AMMO_OUT + 5);
    try {
      const b = rect(bar);
      expect(b.top, 'at the top').toBeLessThan(rect(page.view).top + 40);
      for (const el of [kills, ammo]) expect(meets(b, rect(el)), `${el.id} ${JSON.stringify(rect(el))}, the bar ${JSON.stringify(b)}`).toBe(false);
    } finally {
      ammo.hidden = was.hidden;
      ammo.textContent = was.text;
    }
  });

  it('the copy fallback opening mid-run (Pause.modal) logs a pause, and the verdict names it', async () => {
    const clip = navigator.clipboard as Clipboard | undefined;
    const reject = (): Promise<void> => Promise.reject(new DOMException('denied', 'NotAllowedError'));
    if (clip === undefined) Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: reject } });
    else Object.defineProperty(clip, 'writeText', { configurable: true, value: reject });
    try {
      await expect(hook().copy()).rejects.toThrow('copy failed');
      expect(document.getElementById(COPY_FALLBACK_ID), 'the fallback is open').not.toBeNull();
      expect(hook().clock.paused).toBe(true);
      expect(voiding()).toEqual([['pause', Pause.modal]]);
      const t = hook().perf()?.events.find((e) => e.kind === 'pause')?.t ?? NaN;
      // The verdict gives the time to the microsecond (stats.ts round3).
      expect(pauseReasons()).toEqual([`a pause mid-run at ${Math.round(t * 1000) / 1000} ms`]);
    } finally {
      if (clip === undefined) delete (navigator as { clipboard?: unknown }).clipboard;
      else delete (clip as { writeText?: unknown }).writeText;
      document.querySelector<HTMLButtonElement>(`#${COPY_FALLBACK_ID} button`)?.click();
    }
    expect(document.getElementById(COPY_FALLBACK_ID)).toBeNull();
    expect(hook().clock.paused, 'the fallback closed: playing again').toBe(false);
  });

  it('a lost WebGL context mid-run (Pause.ctxLost) logs a pause', async () => {
    const canvas = page.stage.querySelector('canvas');
    if (canvas === null) throw new Error('no canvas');
    const lost = after(canvas, 'webglcontextlost');
    hook().loseContext();
    await lost;
    expect(hook().clock.paused).toBe(true);
    expect(voiding()).toEqual([['pause', Pause.modal], ['pause', Pause.ctxLost]]);
    const restored = after(canvas, 'webglcontextrestored');
    hook().restoreContext();
    await restored;
    await until(() => !hook().clock.paused, 'the restore resumes');
    expect(voiding(), 'the restore logs nothing').toHaveLength(2);
  });

  it("the dialog's Esc (Pause.user) and a hidden page (Pause.hidden) log one each; a pagehide while hidden logs nothing more", async () => {
    await userEvent.keyboard('{Escape}');
    expect(document.getElementById(DIALOG_ID)?.style.display, 'paused').toBe('flex');
    expect(voiding().slice(2)).toEqual([['pause', Pause.user]]);
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => true });
    try {
      document.dispatchEvent(new Event('visibilitychange'));
      expect(voiding().slice(3)).toEqual([['pause', Pause.hidden], ['visibility', 0]]);
      window.dispatchEvent(new Event('pagehide'));
      expect(voiding(), 'Pause.hidden was set already').toHaveLength(5);
    } finally {
      delete (document as { hidden?: boolean }).hidden;
      document.dispatchEvent(new Event('visibilitychange'));
    }
    expect(voiding().slice(5)).toEqual([['visibility', 1]]);
    // Still paused (the dialog is up), so no rAF loop runs on after the file.
    expect(hook().clock.paused).toBe(true);
  });
});
