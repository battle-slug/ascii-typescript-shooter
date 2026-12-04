// The key legend strip in the browser (src/web/ui/legend.ts; its table is
// src/core/input/legend.ts, tested in Node), in Chromium and WebKit, on the
// page's own layout: index.html's style and #shell, wired as main.ts wires it.
//
// - The strip: the player entries in order, one list item each, its keys as
//   kbd elements and then its action (Shift fast's two Shift keys as one
//   Shift, after Left/Right turn); a list labelled Controls; nothing in it is
//   focusable; user-select: none; an item never splits across lines.
// - What production's strip costs the 3D view: on every layout preset, at its
//   CSS size, at most 3 rows of the measured grid, whatever the browser's
//   chrome leaves of the screen. Under 600 CSS px wide its text is 10 px in
//   compact lines (index.html: line-height 1.1, no row gap, 1 px vertical
//   padding, key boxes with side borders only), so on a portrait phone its
//   thirteen entries take three lines, 35 CSS px; on a 320 px phone, narrower
//   than the device matrix, 9 px in tight key boxes, three lines, 31.67 px
//   (negative controls: without the compaction they take 3 lines and more
//   than 3 rows on both; 12 px keys take more than 3 rows on a 360 px phone,
//   in 4 lines). No layout preset is 560 to 599 CSS px wide: the landscape
//   presets start at 667 px and the portrait presets end at 414 px.
// - Off the presets the bound is in CSS px: at most 36 on any view 320 CSS px
//   wide or more (two lines of 12 px, or three compact lines of 10 px), and
//   from 280 px (the folded Fold, the floor) to 319 px at most 4 lines and 48
//   px; the text is never under 9 px, the one bound below 280 px (there it
//   takes 4 lines down to about 225 px, 231 in WebKit, then 5, and in WebKit
//   6 under about 206 px). The pins: a 1.5-dpr phone at 320x569, 360x640 and
//   640x360, and a folded Fold (280x653: 4 lines, 41.56 px); and a sweep of
//   every view width from 200 to 1100 CSS px (negative control: with the
//   compaction under 480 px only, a 480 px view's strip takes three lines of
//   12 px, 53 px). The rows that costs follow from the row height: where a row
//   is under 12 CSS px it costs more rows than on a preset: 6 CSS px rows at
//   scale 1 on a 2x landscape phone under about 600 CSS px wide, where the
//   strip's two lines are compact, 24 CSS px, so 4 rows at 568x320 (the
//   controls: even at the 9 px floor its thirteen entries take two lines and
//   more than 3 rows there, and with the compaction under 560 px only, as it
//   was, three lines of 12 px, 9 rows); 8 CSS px rows at scale 1 on a 1.5-dpr
//   phone, so 4 or 5 rows, and on the folded Fold at dpr 3 (scale 2), whose
//   four lines take 5.
// - No key box's top or bottom edge crosses into the next line: in the compact
//   lines the key boxes have no top or bottom border, so where they meet the
//   next line's (by at most 1 px: 12 px boxes at an 11 px pitch, half a pixel
//   past each line) only their 1 px side borders run; on wider strips no two
//   key boxes on adjacent lines meet (negative control: full borders in the
//   compact lines meet the next line's by 3 px).
// - What a dev or preview build's strip costs: with the dev group it takes 3
//   to 5 lines on a portrait phone, so at most 5 rows on every preset, in
//   every run, whatever the chrome leaves; at each portrait phone preset's
//   size 3 to 5, 1 or 2 more than production's (with ?bakeoff=1, which leaves
//   out the game keys, the same as production's), and 5 on
//   iphonese2-landscape and the floor landscape presets. The device
//   procedures run those builds, so the grid they see is smaller than
//   production's; but a ?perf=1 run's strip is production's on every preset
//   (negative control: a plain run's takes more rows on every portrait phone),
//   so the R20 perf runs measure production's grid.
// - The dev group (dev and preview builds; the browser tests are dev builds):
//   F6 to F10 from OPTION_DEFS and Shift+L always, N with ?record=1, R and T
//   with ?bakeoff=1, where the game keys are left out; never with ?perf=1.
//   The keys are the handlers' own constants.
// - The page: the strip is #legend, below #view, and in sight for the whole
//   session: beside the start dialog, while playing and paused, with #hint up
//   and with the copy fallback open (both over the view only), with the
//   bottom dev bars mounted. It is static: no DOM change in it all along, and
//   the stage never moves.
// - Copy as text never includes it: Shift+C and the native copy event give the
//   frame's text, and a real double-click on it selects nothing, so Ctrl/Cmd+C
//   still copies the frame (negative control: the dialog's text is selected
//   by the same double-click, and the copy is left to the browser).

import { afterEach, describe, expect, it } from 'vitest';
import { page as browserPage, userEvent } from 'vitest/browser';
import { createControls, dropControls, releaseControls } from '../../src/core/input/controls.ts';
import { PLAYER_LEGEND, playerLegend, shownKeys, type LegendEntry, type LegendKey } from '../../src/core/input/legend.ts';
import { LAYOUT_PRESETS, type LayoutPreset } from '../../src/core/layout/presets.ts';
import { solveLayout } from '../../src/core/layout/solve.ts';
import { DEFAULT_RENDER_OPTIONS, OPTION_DEFS } from '../../src/core/options.ts';
import { createIntentRecorder, recordingHeader } from '../../src/core/replay/recorder.ts';
import { createPauseMask, kick, Pause, setPause, type FrameScheduler, type PauseBit, type PauseMask } from '../../src/core/sim/pause.ts';
import { createBakeoff } from '../../src/core/trial/bakeoff.ts';
import { DEFAULT_TRIAL_SEED } from '../../src/core/trial/trials.ts';
import { CONTEXT_LOSS_KEY, MARK_KEY, pressesKey } from '../../src/web/dev-keys.ts';
import { mountTrialUi, TRIAL_KEYS, TRIAL_UI_ID } from '../../src/web/font-trial.ts';
import { attachDevices } from '../../src/web/input/devices.ts';
import { mountReplayUi, REPLAY_UI_ID } from '../../src/web/replay-ui.ts';
import { COPY_FALLBACK_ID, mountCopy } from '../../src/web/ui/copy.ts';
import { DIALOG_ID, mountDialog, type DialogUi } from '../../src/web/ui/dialog.ts';
import { legendGroups, LEGEND_LABEL, mountLegend, playerEntries, type LegendGroup, type LegendRun } from '../../src/web/ui/legend.ts';
import { level } from '../determinism/shared.ts';
import { mountPage as mountPageLayout, restoreFrame, type PageLayout } from './page.ts';

const cleanups: (() => void)[] = [];
afterEach(async () => {
  for (const f of cleanups.splice(0).reverse()) f();
  document.getSelection()?.removeAllRanges();
  await restoreFrame();
});

const PLAIN: LegendRun = { record: false, bakeoff: false, perf: false };
const FRAME = { text: 'the tick-0 frame\n', cols: 16, rows: 1 };
/** An entry as the strip prints it: its shown keys' labels (the two Shift keys as one) joined by '/', then its action. */
const line = (e: LegendEntry): string => `${shownKeys(e).map((k: LegendKey) => k.label).join('/')} ${e.action}`;

type Page = Omit<PageLayout, 'dispose'>;

/** index.html's style and #shell in a w x h CSS px frame (tests/gl/page.ts), removed after the test. */
async function mountPage(w: number, h: number): Promise<Page> {
  const p = await mountPageLayout(w, h);
  cleanups.push(() => p.dispose());
  return p;
}

interface Rig extends Page {
  readonly dialog: DialogUi;
  readonly pm: PauseMask;
}

/** The strip, the keyboard, the copy UI (its fallback in #view) and the dialog (in #view), wired as in main.ts, then the first kick. */
function wire(p: Page, run: LegendRun = PLAIN): Rig {
  const controls = createControls();
  const pm = createPauseMask();
  const sched: FrameScheduler = { request: () => {}, cancel: () => {}, resume: () => dropControls(controls) };
  const pause = (bit: PauseBit, on: boolean): void => {
    if (on) releaseControls(controls);
    setPause(pm, sched, bit, on);
  };
  const groups = legendGroups(run);
  const strip = mountLegend(p.legend, groups);
  const devices = attachDevices(controls, () => pm.mask === 0);
  const copy = mountCopy(document, { frame: () => FRAME, modal: (open) => pause(Pause.modal, open), host: p.view });
  const dialog = mountDialog(p.view, {
    opened: () => pause(Pause.user, true),
    closed: () => pause(Pause.user, false),
    modalOpen: () => (pm.mask & Pause.modal) !== 0,
    keys: playerEntries(groups),
  });
  kick(pm, sched);
  cleanups.push(() => {
    dialog.dispose();
    copy.dispose();
    devices.dispose();
    strip.dispose();
  });
  return { ...p, dialog, pm };
}

/** A strip alone, in a host of `width` CSS px. */
function stripIn(width: number, groups: readonly LegendGroup[] = legendGroups(PLAIN)): HTMLElement {
  const host = document.createElement('div');
  Object.assign(host.style, { position: 'fixed', left: '0', top: '0', width: `${width}px` });
  document.body.append(host);
  const ui = mountLegend(host, groups);
  cleanups.push(() => {
    ui.dispose();
    host.remove();
  });
  return host;
}

const items = (host: HTMLElement): HTMLElement[] => [...host.querySelectorAll('li')];
const rect = (el: Element): DOMRect => el.getBoundingClientRect();

/** Replaces navigator.clipboard.writeText: 'resolve' records the text, 'reject' fails the write. */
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

const shiftC = (): KeyboardEvent => new KeyboardEvent('keydown', { code: 'KeyC', key: 'C', shiftKey: true, bubbles: true, cancelable: true });

/** A cancelable copy event with a clipboardData (defined by hand where the engine ignores the init), as tests/gl/copy.browser.test.ts makes it. */
function copyEvent(): { e: ClipboardEvent; data: Map<string, string> } {
  const data = new Map<string, string>();
  const e = new ClipboardEvent('copy', { bubbles: true, cancelable: true });
  Object.defineProperty(e, 'clipboardData', { configurable: true, value: { setData: (t: string, v: string) => data.set(t, v) } });
  return { e, data };
}

describe('the strip', () => {
  it('lists the player entries in order, one item each: its keys as kbd elements, Shift fast as one Shift key after the turn, then its action; a list labelled Controls', () => {
    const host = stripIn(1200, [{ kind: 'player', entries: PLAYER_LEGEND }]);
    const list = host.querySelector('ul');
    expect(list?.getAttribute('aria-label')).toBe(LEGEND_LABEL);
    expect(LEGEND_LABEL).toBe('Controls');
    expect(list?.getAttribute('role'), 'a list, even under list-style: none (Safari)').toBe('list');
    expect(items(host).map((li) => li.textContent)).toEqual(['W/Up forward', 'S/Down back', 'A/D strafe', 'Left/Right turn', 'Shift fast', 'Space fire', 'E use', '1/2 weapon', '3 fist', '4 bomb', 'Shift+I immortal', 'Shift+C copy', 'Esc pause']);
    expect(items(host).map((li) => [...li.querySelectorAll('kbd')].map((k) => k.textContent))).toEqual(PLAYER_LEGEND.map((e) => shownKeys(e).map((k: LegendKey) => k.label)));
    const fast = items(host).find((li) => li.textContent === 'Shift fast');
    expect(fast === undefined ? [] : [...fast.querySelectorAll('kbd')].map((k) => k.textContent), 'one key box for both Shift keys').toEqual(['Shift']);
    expect(items(host).map((li) => li.dataset['group'])).toEqual(PLAYER_LEGEND.map(() => 'player'));
  });

  it('cannot be selected and holds nothing focusable: Tab never lands in it', async () => {
    const host = stripIn(1200);
    const list = host.querySelector('ul');
    if (list === null) throw new Error('no list');
    expect(getComputedStyle(list).userSelect).toBe('none');
    for (const el of host.querySelectorAll('*')) {
      expect((el as HTMLElement).tabIndex, el.tagName).toBe(-1);
      expect(el.matches('a, button, input, select, textarea, [tabindex], [contenteditable]'), el.tagName).toBe(false);
    }
    for (let i = 0; i < 3; i++) {
      await userEvent.tab();
      expect(host.contains(document.activeElement), `tab ${i + 1}`).toBe(false);
    }
  });

  it("a key and its action never split across lines, even in a strip narrower than an item; on a 320 px phone the page's strip wraps between items and every item fits", async () => {
    /** Each item of `host` is on one line: one line tall, its keys side by side. */
    const oneLineEach = (host: HTMLElement, lh: number): void => {
      for (const li of items(host)) {
        expect(rect(li).height, li.textContent ?? '').toBeLessThan(1.5 * lh);
        const tops = [...li.querySelectorAll('kbd')].map((k) => Math.round(rect(k).top));
        expect(new Set(tops).size, li.textContent ?? '').toBe(1);
      }
    };
    const page = await mountPage(320, 568);
    const ui = mountLegend(page.legend, legendGroups(PLAIN));
    cleanups.push(() => ui.dispose());
    const phone = page.legend;
    const lh = parseFloat(getComputedStyle(items(phone)[0] ?? phone).lineHeight);
    expect(lh).toBeGreaterThan(0);
    expect(new Set(items(phone).map((li) => Math.round(rect(li).top))).size, 'the strip wraps at 320 px').toBeGreaterThan(1);
    oneLineEach(phone, lh);
    const edge = rect(phone);
    for (const li of items(phone)) expect(rect(li).left >= edge.left && rect(li).right <= edge.right, `${li.textContent} fits in 320 px`).toBe(true);
    // Narrower than an item, the strip still keeps each item whole (nowrap); without it, an item splits (the control).
    phone.style.width = '60px';
    oneLineEach(phone, lh);
    const loose = items(phone).find((li) => li.textContent === 'W/Up forward');
    if (loose === undefined) throw new Error('no forward item');
    expect(rect(loose).width, 'wider than the strip').toBeGreaterThan(60);
    loose.style.whiteSpace = 'normal';
    expect(rect(loose).height, 'the control splits').toBeGreaterThan(1.5 * lh);
  });
});

describe("what it costs the 3D view: production's strip at most 3 rows of the measured grid on every layout preset, whatever the browser's chrome leaves; off the presets at most 36 CSS px from 320 px wide, from 280 px 4 lines and 48 px; a dev or preview build's at most 5 rows", () => {
  /** Production's strip: the player's keys (production compiles the dev group out: tests/build/dist.test.ts). */
  const PRODUCTION: readonly LegendGroup[] = [{ kind: 'player', entries: playerLegend({ gameKeys: true }) }];
  /** The bound on every layout preset: production's strip costs at most 3 rows of the measured grid. */
  const MAX_ROWS = 3;
  /** The bound off the presets, in CSS px, on any view 320 CSS px wide or more: two lines of 12 px, or three compact lines of 10 px. */
  const MAX_PX = 36;
  /** From the floor, NARROWER_FROM (the folded Fold), to 319 CSS px: at most 4 lines and 48 CSS px. */
  const NARROWER_MAX = { lines: 4, px: 48 } as const;
  /** The narrower bound's floor, in CSS px: below it only the text floor, MIN_FONT_PX, holds. */
  const NARROWER_FROM = 280;
  /** The strip's text is never smaller than this. */
  const MIN_FONT_PX = 9;
  /** Below this width the strip's lines are compact (index.html): 10 px or 9 px text, line-height 1.1, no row gap, side-only key boxes. */
  const COMPACT_BELOW = 600;
  /** The compaction undone, on #legend (an inline style beats the media rule): line-height 1.25, a 2 px row gap, 2 px padding, full key boxes. */
  const UNCOMPACT: Readonly<Record<string, string>> = { 'line-height': '1.25', '--legend-gap': '2px 1ch', '--legend-pad': '2px 4px', '--legend-key-border': '1px' };

  interface Strip {
    /** Its height in CSS px. */
    readonly px: number;
    readonly lines: number;
    /** Its text's computed size in CSS px. */
    readonly fontPx: number;
  }

  /** The lines a strip's items take. */
  const linesOf = (host: HTMLElement): number => new Set(items(host).map((li) => Math.round(rect(li).top))).size;

  /**
   * The page's strip at `p`'s CSS size (device px / dpr, rounded down: never wider than the device), with `style` set on #legend
   * first: its height in CSS px, its lines and its text size. The page is removed once measured, so a test can measure several.
   */
  async function stripAt(p: LayoutPreset, groups: readonly LegendGroup[] = PRODUCTION, style: Readonly<Record<string, string>> = {}): Promise<Strip> {
    const page = await mountPageLayout(Math.floor(p.devW / p.dpr), Math.floor(p.devH / p.dpr));
    try {
      for (const [k, v] of Object.entries(style)) page.legend.style.setProperty(k, v);
      mountLegend(page.legend, groups);
      const px = rect(page.legend).height;
      expect(rect(page.view).height + px, "the view loses the strip's height").toBeCloseTo(rect(page.shell).height, 3);
      return { px, lines: linesOf(page.legend), fontPx: parseFloat(getComputedStyle(page.legend).fontSize) };
    } finally {
      page.dispose(); // the shell, with the strip in it
    }
  }

  /**
   * The rows a strip `px` CSS px tall takes from `p`'s measured grid: at the preset's own size, and at most whatever the
   * browser's chrome leaves of the screen (the stage is whole device px, so its device height over a row, rounded up).
   * Only rows: s, cols and the orientation stay.
   */
  function rowsTaken(p: LayoutPreset, px: number): { at: number; most: number; same: boolean } {
    const full = solveLayout(p);
    const dev = Math.round(px * p.dpr);
    const less = solveLayout({ devW: p.devW, devH: p.devH - dev });
    return { at: full.rows - less.rows, most: Math.ceil(dev / full.cellH), same: less.s === full.s && less.cols === full.cols && less.portrait === full.portrait };
  }

  /** The strip of `groups` (production's by default) at `p`'s CSS size takes at most `max` rows of its grid, at its own size and whatever the chrome leaves; its lines. */
  async function expectRows(p: LayoutPreset, max: number, groups: readonly LegendGroup[] = PRODUCTION, run = 'production'): Promise<number> {
    const { px, lines } = await stripAt(p, groups);
    const r = rowsTaken(p, px);
    const what = `${run}: ${lines} lines, ${px} CSS px: ${r.at} rows at the size, at most ${r.most}`;
    expect(r.same, what).toBe(true);
    expect(r.at, what).toBeLessThanOrEqual(r.most);
    expect(r.most, what).toBeLessThanOrEqual(max);
    return lines;
  }

  const cssSize = (p: LayoutPreset): string => `${Math.floor(p.devW / p.dpr)}x${Math.floor(p.devH / p.dpr)} CSS px, dpr ${p.dpr}`;

  for (const [id, p] of Object.entries(LAYOUT_PRESETS)) {
    it(`${id} (${cssSize(p)}): the production strip takes at most ${MAX_ROWS} rows`, async () => {
      await expectRows(p, MAX_ROWS);
    });
  }

  /**
   * Phones narrower than the device matrix, whose narrowest is 360 CSS px: 320 px wide, the iPhone SE of 2016 and an iPhone 12
   * to 14 in Display Zoom, at dpr 2 and 3. Under 360 px the strip's text is 9 px in tight key boxes (index.html), so its thirteen
   * entries take three compact lines, 31.67 CSS px, and at most 3 rows (negative control below: without the compaction, more).
   */
  const NARROWER: readonly LayoutPreset[] = [
    { devW: 640, devH: 1136, dpr: 2, label: 'iPhone SE (2016), portrait' },
    { devW: 960, devH: 2079, dpr: 3, label: 'an iPhone 12 to 14 in Display Zoom, portrait' },
  ];
  for (const p of NARROWER) {
    it(`${p.label} (${cssSize(p)}): narrower than the device matrix, the production strip takes three compact lines and at most ${MAX_ROWS} rows`, async () => {
      expect(await expectRows(p, MAX_ROWS)).toBe(3);
    });
  }

  /** The narrowest phones of the matrix: 360 CSS px wide (motog7play-portrait, a10-portrait). */
  const NARROW = LAYOUT_PRESETS['motog7play-portrait'];
  const P320 = NARROWER[0];

  it('negative control: without the compaction (line-height 1.25, a 2 px row gap, 2 px padding, full key boxes) the thirteen entries take 3 lines and more than 3 rows: 45.5 CSS px on a 360 px phone, 41.75 on a 320 px phone', async () => {
    if (NARROW === undefined || P320 === undefined) throw new Error('no 360 or 320 px phone');
    const at360 = await stripAt(NARROW, PRODUCTION, UNCOMPACT);
    const at320 = await stripAt(P320, PRODUCTION, UNCOMPACT);
    expect([at360.lines, at320.lines]).toEqual([3, 3]);
    expect(at360.px).toBeCloseTo(45.5, 1);
    expect(at320.px).toBeCloseTo(41.75, 1);
    expect(rowsTaken(NARROW, at360.px).most).toBeGreaterThan(MAX_ROWS);
    expect(rowsTaken(P320, at320.px).most).toBeGreaterThan(MAX_ROWS);
  });

  it('negative control: on a 360 px phone, 12 px keys take more than 3 rows: the thirteen entries in 4 lines, 54.75 CSS px, in both engines', async () => {
    if (NARROW === undefined) throw new Error('no motog7play-portrait');
    const { px, lines } = await stripAt(NARROW, PRODUCTION, { 'font-size': '12px' });
    expect([lines, px]).toEqual([4, expect.closeTo(54.75, 1)]);
    expect(rowsTaken(NARROW, px).most).toBeGreaterThan(MAX_ROWS);
  });

  /** A strip's key boxes by line, top line first. */
  function keyLines(host: HTMLElement): DOMRect[][] {
    const byTop = new Map<number, DOMRect[]>();
    for (const li of items(host)) {
      const top = Math.round(rect(li).top);
      byTop.set(top, [...(byTop.get(top) ?? []), ...[...li.querySelectorAll('kbd')].map(rect)]);
    }
    return [...byTop.entries()].sort((a, b) => a[0] - b[0]).map(([, boxes]) => boxes);
  }
  /** How far boxes a and b overlap: [across, down], each 0 when they do not. */
  const overlap = (a: DOMRect, b: DOMRect): [number, number] => [Math.max(0, Math.min(a.right, b.right) - Math.max(a.left, b.left)), Math.max(0, Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top))];
  /** The pairs of key boxes on adjacent lines that overlap, and the most any pair overlaps down. */
  function adjacentOverlaps(host: HTMLElement): { pairs: number; down: number } {
    const lines = keyLines(host);
    let pairs = 0;
    let down = 0;
    for (let i = 1; i < lines.length; i++) {
      for (const a of lines[i - 1] ?? []) {
        for (const b of lines[i] ?? []) {
          const [x, y] = overlap(a, b);
          if (x > 0 && y > 0) {
            pairs++;
            down = Math.max(down, y);
          }
        }
      }
    }
    return { pairs, down };
  }

  it(`no key box's top or bottom edge crosses into the next line: under ${COMPACT_BELOW} CSS px every key box has side borders only and the list 1 px 4 px of padding, and boxes on adjacent lines meet by at most 1 px; wider, full boxes, 2 px 4 px, and no two boxes on adjacent lines meet; at every layout preset and both 320 px phones`, async () => {
    for (const [id, p] of [...Object.entries(LAYOUT_PRESETS), ...NARROWER.map((q): [string, LayoutPreset] => [q.label, q])]) {
      const w = Math.floor(p.devW / p.dpr);
      const page = await mountPageLayout(w, Math.floor(p.devH / p.dpr));
      try {
        mountLegend(page.legend, PRODUCTION);
        const compact = w < COMPACT_BELOW;
        const list = page.legend.querySelector('ul');
        if (list === null) throw new Error('no list');
        const l = getComputedStyle(list);
        expect([l.paddingTop, l.paddingRight, l.paddingBottom, l.paddingLeft], id).toEqual(compact ? ['1px', '4px', '1px', '4px'] : ['2px', '4px', '2px', '4px']);
        for (const k of page.legend.querySelectorAll('kbd')) {
          const cs = getComputedStyle(k);
          const what = `${id}: ${k.textContent}`;
          expect([cs.borderTopWidth, cs.borderBottomWidth], what).toEqual(compact ? ['0px', '0px'] : ['1px', '1px']);
          expect([cs.borderLeftWidth, cs.borderRightWidth, cs.borderLeftStyle, cs.borderLeftColor], what).toEqual(['1px', '1px', 'solid', 'rgb(119, 119, 119)']);
        }
        const o = adjacentOverlaps(page.legend);
        if (compact) expect(o.down, `${id}: ${JSON.stringify(o)}`).toBeLessThanOrEqual(1);
        else expect(o.pairs, `${id}: ${JSON.stringify(o)}`).toBe(0);
      } finally {
        page.dispose();
      }
    }
  });

  it("negative control: full key boxes in the compact lines of a 360 px phone meet the next line's, by more than 1 px", async () => {
    if (NARROW === undefined) throw new Error('no motog7play-portrait');
    const page = await mountPageLayout(Math.floor(NARROW.devW / NARROW.dpr), Math.floor(NARROW.devH / NARROW.dpr));
    try {
      page.legend.style.setProperty('--legend-key-border', '1px');
      mountLegend(page.legend, PRODUCTION);
      expect(linesOf(page.legend)).toBe(3);
      const o = adjacentOverlaps(page.legend);
      expect(o.pairs).toBeGreaterThan(0);
      expect(o.down).toBeGreaterThan(1);
    } finally {
      page.dispose();
    }
  });

  /**
   * Off the presets the bound is in CSS px: production's strip is at most 36 CSS px tall on any view 320 CSS px wide or more,
   * at most 4 lines and 48 px from 280 px (the folded Fold) to 319 px, and its text never smaller than 9 px, the one bound below
   * 280 px. The pins are views whose grid rows are 8 CSS px
   * (12 device px), so the strip costs more rows than on a preset (`rows`, at the view's size): phones at dpr 1.5, whose grid
   * solves at scale 1 (portrait 320x569 and 360x640, landscape 640x360), and a folded Galaxy Fold, 280x653 at dpr 3 (scale 2).
   */
  const OFF_PRESETS: readonly (LayoutPreset & { readonly lines: number; readonly px: number; readonly rows: number })[] = [
    { devW: 480, devH: 854, dpr: 1.5, label: 'a 1.5-dpr phone, portrait, 320 CSS px wide', lines: 3, px: 31.67, rows: 4 },
    { devW: 540, devH: 960, dpr: 1.5, label: 'a 1.5-dpr phone, portrait, 360 CSS px wide', lines: 3, px: 35, rows: 5 },
    { devW: 960, devH: 540, dpr: 1.5, label: 'a 1.5-dpr phone, landscape, 640 CSS px wide', lines: 2, px: 36, rows: 5 },
    { devW: 840, devH: 1959, dpr: 3, label: 'a folded Galaxy Fold, 280 CSS px wide', lines: 4, px: 41.56, rows: 5 },
  ];
  for (const p of OFF_PRESETS) {
    const w = Math.floor(p.devW / p.dpr);
    const bound = w >= 320 ? `at most ${MAX_PX} CSS px` : `at most ${NARROWER_MAX.lines} lines and ${NARROWER_MAX.px} CSS px`;
    it(`${p.label} (${cssSize(p)}): off the presets, the production strip takes ${p.lines} lines, ${p.px} CSS px, ${bound}, in text of at least ${MIN_FONT_PX} px; ${p.rows} rows of 8 CSS px`, async () => {
      const s = await stripAt(p);
      const L = solveLayout(p);
      const r = rowsTaken(p, s.px);
      const what = `${s.lines} lines, ${s.px} CSS px, ${s.fontPx} px text; the grid ${L.cols}x${L.rows} at scale ${L.s}, rows of ${L.cellH / p.dpr} CSS px: ${r.at} rows at the size, at most ${r.most}`;
      expect(s.lines, what).toBe(p.lines);
      expect(s.px, what).toBeCloseTo(p.px, 1);
      expect(s.fontPx, what).toBeGreaterThanOrEqual(MIN_FONT_PX);
      if (w >= 320) expect(s.px, what).toBeLessThanOrEqual(MAX_PX);
      else {
        expect(s.lines, what).toBeLessThanOrEqual(NARROWER_MAX.lines);
        expect(s.px, what).toBeLessThanOrEqual(NARROWER_MAX.px);
      }
      expect(r.same, what).toBe(true);
      expect([L.cellH / p.dpr, r.at], what).toEqual([8, p.rows]);
    });
  }

  it(`every view width from 200 to 1100 CSS px: from 320 px wide production's strip is at most ${MAX_PX} CSS px tall, from ${NARROWER_FROM} px at most ${NARROWER_MAX.lines} lines and ${NARROWER_MAX.px} px, its text never under ${MIN_FONT_PX} px`, async () => {
    const page = await mountPageLayout(200, 700);
    try {
      mountLegend(page.legend, PRODUCTION);
      const over: string[] = [];
      for (let w = 200; w <= 1100; w++) {
        await browserPage.viewport(w, 700);
        const px = rect(page.legend).height;
        const lines = linesOf(page.legend);
        const font = parseFloat(getComputedStyle(page.legend).fontSize);
        const fits = w >= 320 ? px <= MAX_PX : w >= NARROWER_FROM ? lines <= NARROWER_MAX.lines && px <= NARROWER_MAX.px : true;
        if (!(font >= MIN_FONT_PX && fits)) over.push(`${w} px: ${lines} lines, ${px} CSS px, ${font} px text`);
      }
      expect(over).toEqual([]);
    } finally {
      page.dispose();
    }
  });

  it(`negative control: with the compaction under 480 CSS px only, as it was first designed, a 480 px view's strip takes three lines of 12 px, more than ${MAX_PX} CSS px`, async () => {
    const s = await stripAt({ devW: 480, devH: 700, dpr: 1, label: '480 px' }, PRODUCTION, { 'font-size': '12px', ...UNCOMPACT });
    expect(s.lines).toBe(3);
    expect(s.px).toBeGreaterThan(MAX_PX);
  });

  /**
   * The scale-1 class, where no legible strip of the thirteen entries fits 3 rows: a 2x landscape phone under about 600 CSS px wide
   * (the iPhone SE of 2016 at 568x320), whose grid is at scale 1, so its rows are 6 CSS px; three of them are 18 px. Under 600
   * CSS px the strip's lines are compact (index.html), so there it takes two lines of 10 px, 24 CSS px, and costs 4 rows (the
   * controls below: even at the 9 px floor the thirteen entries take two lines there, more than 3 rows; with the compaction under 560
   * px only, as it was, three lines of 12 px, 53 CSS px, 9 rows): reported to the user (docs/agents.md).
   */
  const SCALE_1: LayoutPreset = { devW: 1136, devH: 640, dpr: 2, label: 'iPhone SE (2016), landscape' };
  /** Two compact lines of 10 px text, at most 24 CSS px: what the strip costs a grid at scale 1 on a 2x phone, in its 6 CSS px rows. */
  const SCALE_1_LINES = 2;
  const SCALE_1_PX = 24;
  const SCALE_1_ROWS = 4;

  it(`${SCALE_1.label} (${cssSize(SCALE_1)}): scale 1, rows of 6 CSS px; production's strip takes ${SCALE_1_LINES} compact lines of 10 px, at most ${SCALE_1_PX} CSS px, so ${SCALE_1_ROWS} rows`, async () => {
    const L = solveLayout(SCALE_1);
    expect([L.s, L.cellH / SCALE_1.dpr], 'scale 1, rows of 6 CSS px').toEqual([1, 6]);
    const s = await stripAt(SCALE_1);
    const r = rowsTaken(SCALE_1, s.px);
    const what = `${s.lines} lines, ${s.px} CSS px, ${s.fontPx} px text: ${r.at} rows at the size, at most ${r.most}`;
    expect([s.lines, s.fontPx], what).toEqual([SCALE_1_LINES, 10]);
    expect(s.px, what).toBeLessThanOrEqual(SCALE_1_PX);
    expect(r.same, what).toBe(true);
    expect([r.at, r.most], what).toEqual([SCALE_1_ROWS, SCALE_1_ROWS]);
    expect(await expectRows(SCALE_1, SCALE_1_ROWS)).toBe(SCALE_1_LINES);
  });

  it(`control: at ${cssSize(SCALE_1)}, even text at the ${MIN_FONT_PX} px floor takes ${SCALE_1_LINES} lines of the thirteen entries, more than ${MAX_ROWS} rows`, async () => {
    const { px, lines } = await stripAt(SCALE_1, PRODUCTION, { 'font-size': `${MIN_FONT_PX}px` });
    expect(lines).toBe(SCALE_1_LINES);
    expect(rowsTaken(SCALE_1, px).most).toBeGreaterThan(MAX_ROWS);
  });

  it(`negative control: with the compaction under 560 CSS px only, as it was, at ${cssSize(SCALE_1)} the strip takes three lines of 12 px, 53 CSS px, 9 rows`, async () => {
    const s = await stripAt(SCALE_1, PRODUCTION, { 'font-size': '12px', ...UNCOMPACT });
    expect([s.lines, s.px, rowsTaken(SCALE_1, s.px).most]).toEqual([3, 53, 9]);
  });

  /**
   * The dev and preview strip: the player's keys, then the dev group (F6 to F10 and Shift+L always, N with ?record=1, R and T
   * with ?bakeoff=1, which leaves out the game keys). The device procedures run those builds: the playtests (?record=1), the
   * font trials (?bakeoff=1) and the week-one log (the dev-only data-layout). On a portrait phone the strip takes 3 to 5
   * lines, so the grid those procedures see is smaller than production's (docs/testing/device-matrix.md; the plan's Phase 1
   * status, "Changes requested before Stage 2"). The R20 perf runs are the exception: a ?perf=1 run's strip leaves the dev
   * group out (core/input/legend.ts legendGroupsWith), so it is production's, and so is the grid it measures.
   */
  describe("the dev and preview strip, which the other device procedures see: at most 5 rows on every layout preset; 1 or 2 more than production's on a portrait phone (the same with ?bakeoff=1); a ?perf=1 run's is production's", () => {
    /** The bound for dev and preview builds: production's 3, plus what the dev group's lines cost. */
    const DEV_MAX_ROWS = 5;
    const RECORD: LegendRun = { record: true, bakeoff: false, perf: false };
    /** A ?perf=1 run (the R20 perf runs): production's strip. */
    const PERF: LegendRun = { record: false, bakeoff: false, perf: true };
    /** The runs a device procedure uses with the dev group: a plain one, the playtests' (?record=1), the font trials'. */
    const DEV_RUNS: readonly (readonly [string, LegendRun])[] = [
      ['a plain run', PLAIN],
      ['?record=1', RECORD],
      ['?bakeoff=1', { record: false, bakeoff: true, perf: false }],
      ['?record=1&bakeoff=1', { record: true, bakeoff: true, perf: false }],
    ];

    for (const [id, p] of Object.entries(LAYOUT_PRESETS)) {
      it(`${id} (${cssSize(p)}): in every run, the dev and preview strip takes at most ${DEV_MAX_ROWS} rows, in at most ${DEV_MAX_ROWS} lines`, async () => {
        for (const [run, r] of DEV_RUNS) expect(await expectRows(p, DEV_MAX_ROWS, legendGroups(r), run), run).toBeLessThanOrEqual(DEV_MAX_ROWS);
      });
    }

    /** The rows a strip takes from `p`'s grid at the preset's own size. */
    const rowsAt = async (p: LayoutPreset, groups: readonly LegendGroup[]): Promise<number> => rowsTaken(p, (await stripAt(p, groups)).px).at;
    const preset = (id: string): LayoutPreset => {
      const p = LAYOUT_PRESETS[id];
      if (p === undefined) throw new Error(`no ${id}`);
      return p;
    };

    it(`at least production's ${MAX_ROWS}: on every portrait phone preset 3 to 5 rows at its size, 1 or 2 more than production's, in a plain run and with ?record=1 (the playtests'), and the same as production's with ?bakeoff=1 (the font trials'); 0 to 2 more on a landscape phone; 5 on iphonese2-landscape and the floor landscape presets`, async () => {
      const phones = Object.entries(LAYOUT_PRESETS).filter(([id]) => !id.startsWith('desktop-'));
      const portrait = phones.filter(([, p]) => p.devW < p.devH);
      expect(portrait.map(([id]) => id)).toEqual(['iphone11-portrait', 'iphonese2-portrait', 'pixel4a-portrait', 'a51-portrait', 'motog7play-portrait', 'a10-portrait']);
      for (const [id, p] of portrait) {
        const production = await rowsAt(p, PRODUCTION);
        for (const [run, r] of DEV_RUNS.slice(0, 2)) {
          const dev = await rowsAt(p, legendGroups(r));
          const what = `${id}, ${run}: ${dev} rows, production's ${production}`;
          expect(dev, what).toBeGreaterThanOrEqual(MAX_ROWS);
          expect(dev, what).toBeLessThanOrEqual(DEV_MAX_ROWS);
          expect([1, 2], what).toContain(dev - production);
        }
        const trials = await rowsAt(p, legendGroups({ record: false, bakeoff: true, perf: false }));
        expect([0], `${id}, ?bakeoff=1: ${trials} rows, production's ${production}`).toContain(trials - production);
      }
      for (const [id, p] of phones.filter(([, q]) => q.devW >= q.devH)) {
        const production = await rowsAt(p, PRODUCTION);
        for (const [run, r] of DEV_RUNS) {
          const more = (await rowsAt(p, legendGroups(r))) - production;
          expect([0, 1, 2], `${id}, ${run}: the strip takes ${more} more rows than production's`).toContain(more);
        }
      }
      for (const id of ['iphonese2-landscape', 'motog7play-landscape', 'a10-landscape']) {
        const p = preset(id);
        expect([await rowsAt(p, PRODUCTION), await rowsAt(p, legendGroups(PLAIN)), await rowsAt(p, legendGroups(RECORD))], `${id}: production, plain, ?record=1`).toEqual([3, 5, 5]);
      }
    });

    it("a ?perf=1 run's strip is production's: on every layout preset the same lines and CSS px, so the R20 perf runs measure production's grid; the control: on every portrait phone preset a plain run's leaves fewer rows", async () => {
      for (const [id, p] of Object.entries(LAYOUT_PRESETS)) {
        const production = await stripAt(p, PRODUCTION);
        expect(await stripAt(p, legendGroups(PERF)), `${id}: ?perf=1 against production`).toEqual(production);
        if (p.devW < p.devH) {
          const plain = rowsTaken(p, (await stripAt(p, legendGroups(PLAIN))).px).at;
          expect(plain, `${id}: a plain run's rows against ?perf=1's`).toBeGreaterThan(rowsTaken(p, production.px).at);
        }
      }
    });
  });
});

describe('the dev group (dev and preview builds; the browser tests are dev builds)', () => {
  const dev = (run: LegendRun): string[] => legendGroups(run).find((g) => g.kind === 'dev')?.entries.map(line) ?? [];
  const player = (run: LegendRun): string[] => legendGroups(run).find((g) => g.kind === 'player')?.entries.map(line) ?? [];
  const options = OPTION_DEFS.map((d) => `${d.debugKey} ${d.name}`);

  it('F6 to F10 from OPTION_DEFS and Shift+L always; N with ?record=1; R and T with ?bakeoff=1, after the player keys', () => {
    expect(options).toEqual(['F6 mono', 'F7 reducedFlash', 'F8 reducedMotion', 'F9 threatPreset', 'F10 cvd']);
    expect(dev(PLAIN)).toEqual([...options, 'Shift+L context loss']);
    expect(dev({ record: true, bakeoff: false, perf: false })).toEqual([...options, 'Shift+L context loss', 'N mark']);
    expect(dev({ record: false, bakeoff: true, perf: false })).toEqual([...options, 'Shift+L context loss', 'R reveal', 'T next trial']);
    expect(dev({ record: true, bakeoff: true, perf: false })).toEqual([...options, 'Shift+L context loss', 'N mark', 'R reveal', 'T next trial']);
    expect(legendGroups(PLAIN).map((g) => g.kind)).toEqual(['player', 'dev']);
  });

  it('the keys are the handlers\' own data: OPTION_DEFS debugKey, the Shift+L and N constants main.ts reads, and TRIAL_KEYS', () => {
    const keys = legendGroups({ record: true, bakeoff: true, perf: false }).find((g) => g.kind === 'dev')?.entries.flatMap((e) => e.keys) ?? [];
    expect(keys.map((k) => [k.code, k.shift])).toEqual([
      ...OPTION_DEFS.map((d) => [d.debugKey, false]),
      [CONTEXT_LOSS_KEY.code, true],
      [MARK_KEY.code, false],
      [TRIAL_KEYS.reveal, false],
      [TRIAL_KEYS.next, false],
    ]);
    expect([CONTEXT_LOSS_KEY.label, MARK_KEY.label]).toEqual(['Shift+L', 'N']);
    // main.ts matches them with pressesKey: Shift+L needs its Shift; N marks with or without one, as before.
    const press = (code: string, shiftKey: boolean) => ({ code, shiftKey });
    expect([pressesKey(press('KeyL', true), CONTEXT_LOSS_KEY), pressesKey(press('KeyL', false), CONTEXT_LOSS_KEY), pressesKey(press('KeyK', true), CONTEXT_LOSS_KEY)]).toEqual([true, false, false]);
    expect([pressesKey(press('KeyN', false), MARK_KEY), pressesKey(press('KeyN', true), MARK_KEY), pressesKey(press('KeyM', false), MARK_KEY)]).toEqual([true, true, false]);
  });

  it('?bakeoff=1 leaves the game keys out: the harness turns the view and they drive nothing; copy and pause stay', () => {
    expect(player(PLAIN)).toEqual(PLAYER_LEGEND.map(line));
    expect(player({ record: false, bakeoff: true, perf: false })).toEqual(['Shift+C copy', 'Esc pause']);
  });

  it("none of it with ?perf=1, whatever else the run has: its strip is production's, the player's keys (the control: the same run without ?perf=1 has it)", () => {
    for (const record of [false, true]) expect(legendGroups({ record, bakeoff: false, perf: true }), `?record=${Number(record)}`).toEqual([{ kind: 'player', entries: PLAYER_LEGEND }]);
    expect(dev({ record: true, bakeoff: true, perf: true })).toEqual([]);
    expect(dev({ record: true, bakeoff: true, perf: false })).not.toEqual([]);
  });

  it('the strip prints the dev items after the player items, marked as dev', () => {
    const host = stripIn(1200, legendGroups({ record: true, bakeoff: false, perf: false }));
    expect(items(host).map((li) => [li.dataset['group'], li.textContent])).toEqual([
      ...PLAYER_LEGEND.map((e) => ['player', line(e)]),
      ...dev({ record: true, bakeoff: false, perf: false }).map((t) => ['dev', t]),
    ]);
  });
});

/** The strip is in sight: below the view, inside the shell, and nothing covers any of its items. */
function expectInSight(r: Page, when: string): void {
  const l = rect(r.legend);
  const v = rect(r.view);
  const s = rect(r.shell);
  expect(l.height, when).toBeGreaterThan(0);
  expect(l.top, `${when}: below the view`).toBeGreaterThanOrEqual(v.bottom);
  expect(l.bottom, `${when}: inside the shell`).toBeLessThanOrEqual(s.bottom);
  expect(items(r.legend).length, when).toBeGreaterThan(0);
  for (const li of items(r.legend)) {
    const b = rect(li);
    const hit = document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2);
    expect(li.contains(hit), `${when}: ${li.textContent} is covered by ${hit?.id || hit?.tagName}`).toBe(true);
  }
}

const covers = (el: Element | null, r: Page): void => {
  expect(el).not.toBeNull();
  if (el !== null) expect(rect(el).toJSON()).toEqual(rect(r.view).toJSON());
};

describe('on the page: #legend below #view, in sight for the whole session', () => {
  // A small landscape phone (the iPhone SE preset in CSS px), a portrait phone, a desktop.
  const SIZES = [
    { w: 667, h: 375 },
    { w: 375, h: 667 },
    { w: 1366, h: 768 },
  ];
  for (const { w, h } of SIZES) {
    it(`${w}x${h}: beside the dialog, playing, paused, with #hint and the copy fallback over the view; static, and the stage never moves`, async () => {
      const r = wire(await mountPage(w, h));
      const stage0 = rect(r.stage).toJSON();
      expect(stage0.height).toBeGreaterThan(0);
      expect(rect(r.view).bottom, 'the view ends where the strip starts').toBe(rect(r.legend).top);
      const changes = new MutationObserver(() => {});
      changes.observe(r.legend, { subtree: true, childList: true, attributes: true, characterData: true });
      expectInSight(r, 'the start dialog');
      covers(document.getElementById(DIALOG_ID), r);
      await userEvent.keyboard('{Enter}');
      expect(r.dialog.state).toBeNull();
      expectInSight(r, 'playing');
      await userEvent.keyboard('{Escape}');
      expect(r.dialog.state).toBe('paused');
      expectInSight(r, 'paused');
      r.hint.hidden = false;
      expect(rect(r.hint).bottom, '#hint sits in the view').toBeLessThanOrEqual(rect(r.view).bottom);
      expectInSight(r, '#hint up');
      stubClipboard('reject');
      window.dispatchEvent(shiftC());
      await until(() => document.getElementById(COPY_FALLBACK_ID) !== null, 'the copy fallback');
      covers(document.getElementById(COPY_FALLBACK_ID), r);
      expectInSight(r, 'the copy fallback open');
      await userEvent.keyboard('{Escape}');
      expect(document.getElementById(COPY_FALLBACK_ID)).toBeNull();
      expect(r.dialog.state, "the fallback's Escape closed the fallback only").toBe('paused');
      await userEvent.keyboard('{Enter}');
      expect(r.dialog.state).toBeNull();
      expectInSight(r, 'resumed');
      expect(rect(r.stage).toJSON(), 'the stage never moved').toEqual(stage0);
      expect(changes.takeRecords(), 'no DOM change in the strip').toEqual([]);
      changes.disconnect();
    });
  }

  it('the bottom dev bars sit in the view, clear of the strip', async () => {
    const r = wire(await mountPage(667, 375), { record: true, bakeoff: true, perf: false });
    cleanups.push(mountReplayUi(createIntentRecorder(), () => recordingHeader({ level: 'typesetter-test', seed: 0, layout: 'pixel4a-portrait', options: DEFAULT_RENDER_OPTIONS, degradeStep: 0, build: 'dev' }), r.view));
    const b = createBakeoff(level('bakeoff'), { seed: DEFAULT_TRIAL_SEED, font: 'spleen-6x12', layout: 'measured' });
    b.select(0);
    mountTrialUi(b, () => 0, r.view);
    cleanups.push(() => document.getElementById(TRIAL_UI_ID)?.remove());
    for (const id of [REPLAY_UI_ID, TRIAL_UI_ID]) {
      const bar = document.getElementById(id);
      expect(bar?.parentElement, id).toBe(r.view);
      if (bar !== null) expect(rect(bar).bottom, id).toBeLessThanOrEqual(rect(r.legend).top);
    }
    expectInSight(r, 'with the bottom dev bars');
  });
});

describe('copy as text never includes it', () => {
  it('Shift+C and Ctrl/Cmd+C give the frame; a real double-click on the strip selects nothing (negative control: the dialog text is selected, the copy left alone)', async () => {
    const r = wire(await mountPage(667, 375));
    const writes = stubClipboard('resolve');
    window.dispatchEvent(shiftC());
    expect(writes).toEqual([FRAME.text]);
    const key = r.legend.querySelector('kbd');
    if (key === null) throw new Error('no key');
    await userEvent.dblClick(key);
    expect(document.getSelection()?.isCollapsed, 'nothing selected in the strip').toBe(true);
    const plain = copyEvent();
    key.dispatchEvent(plain.e);
    expect(plain.e.defaultPrevented).toBe(true);
    expect(plain.data.get('text/plain')).toBe(FRAME.text);
    // The control: the dialog's text is selectable, and the same double-click selects a word, which the copy then leaves to the browser.
    const text = document.querySelector(`#${DIALOG_ID} p`);
    if (text === null) throw new Error('no dialog text');
    await userEvent.dblClick(text);
    expect(document.getSelection()?.isCollapsed, 'a word of the dialog text is selected').toBe(false);
    const selected = copyEvent();
    text.dispatchEvent(selected.e);
    expect(selected.e.defaultPrevented).toBe(false);
    expect(selected.data.size).toBe(0);
  });
});
