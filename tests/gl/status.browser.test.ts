// The kill counter and the out-of-ammo signal on the page (src/web/ui/status.ts;
// their text, state and rule are src/core/input/status.ts, tested in Node), in
// Chromium and WebKit, on index.html's own style and #shell (tests/gl/page.ts).
// Origin R24, at the user's request: "Add a counter of monsters killed", and
// "show a clear 'out of ammo' signal".
//
// - The counter: #glyph-kills, KILLS n, #ccc on black in a 1 px border at the
//   bottom left of the 3D view (#view), 4 px in. Mounted as KILLS 0, so it reads
//   that before any frame is uploaded (negative control: a counter mounted
//   without text is caught). A plain element, no role, no aria-live, not
//   aria-hidden: read on demand, never announced (negative control: role=status
//   is caught).
// - The signal: #glyph-ammo, bold white on black in a 2 px white border at the
//   bottom right, 4 px in, its lines centred; aria-hidden, hidden while off and
//   dead. Its status line, #glyph-ammo-status, a visually hidden role=status
//   line, writes what the rule says, by dry spell; the refill's out to low
//   never hides the box.
// - Both paint over the stage (z-index 15) and under the dialog (20), the
//   bottom dev bars (25) and the copy fallback (30); the text screen hides them
//   with the shell. Every colour they draw is neutral, R, G and B within 8 of
//   each other, so never red (negative control: #f00 is caught), and no
//   palette row reaches them (mono, the threat presets, the ?cvd= views).
// - show(kills, state) writes only on a change: one text write per change,
//   none per frame (a MutationObserver counts them; negative control: writing
//   the same text again counts).
// - Their font is index.html's --status-font: 9 px under 360 CSS px wide, 10 px
//   to 599, 12 px to 1599, 16 px to 2399 and 20 px from 2400; under 300 px tall
//   the signal is one line (--status-ws). IMMORTAL's font is theirs from 1600
//   px wide and 12 px below that.
// - Above #hint: a ResizeObserver on #hint sets --status-bottom to its height +
//   4 px, so both labels sit just above it while it shows, follow its text when
//   it re-wraps, and are 4 px in again when it hides.
// - Geometry, with the longest texts (OUT OF AMMO's three lines, or its one
//   line on a short view, and the most kills a level can hold, four digits)
//   and IMMORTAL with its widest stats (immortal mode's ledger at its cap,
//   render/hit-record.ts LEDGER_MAX) at every layout preset, the pins (320x569,
//   360x640 and 640x360 at dpr 1.5, the folded Fold 280x653 at dpr 3, 568x320
//   and 568x270 at dpr 2), the 9- and 10-row grids (113x9 and 113x10 at scale
//   2, 106x9 and 113x10 at scale 1) and a 39-column view: neither label meets
//   the weapon's widest footprint, the aim mark or the aim cells, the view's
//   centre, an edge-mark cell, #hint, the other label or IMMORTAL. Negative
//   controls: the folded Fold at 12 px meets the launcher, and the signal at
//   the top centre meets the centre on the 106x9 stage. The rects and the cells
//   they cover are written to tests/.out/status-geometry.<browser>.json.
// - Flash by area: the three labels' largest summed area inside any 341x256
//   CSS px window (WCAG's 10° field, as the flash checker reads it,
//   tuning.ts FLASH_WINDOW_CSS_W and _H) stays under 21,824 CSS px² (G176's
//   single-event area, FLASH_AREA_CSS_PX2) at every view above and on the
//   short and tall views at 16 and 20 px where IMMORTAL's box and the signal
//   come closest (1920x262 to 3840x262, 1600x300 to 2560x400). Computed
//   exactly: the area inside a window is bilinear between the windows whose
//   edges meet a label's edges, so the largest is at one of those. The
//   reasons and the controls: at desktop-2560 the labels' plain sum is over
//   21,824 though no window holds two of them; IMMORTAL's stats uncapped (20
//   px on IMMORTAL's own 1.5 pitch) put more than 21,824 in one window at
//   2560x300; and two labels a window apart are seen together, one pixel
//   further apart not.
// - main.ts mounts them in #view at boot, after IMMORTAL, and shows the
//   Session's kills and ammo state on every frame it uploads: with
//   ?agent=1&lockstep=1, a scripted kill shows on that tick's frame, LOW AMMO at
//   5 rounds and OUT OF AMMO at 0 on theirs, and the labels follow #hint when
//   its text re-wraps at a width that keeps the grid.

import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { commands, page as browserPage, server } from 'vitest/browser';
import { IMMORTAL_LABEL, immortalStats } from '../../src/core/input/immortal.ts';
import { playerLegend } from '../../src/core/input/legend.ts';
import {
  AMMO_DEAD,
  AMMO_LOW,
  AMMO_OFF,
  AMMO_OUT,
  AMMO_OUT_FIST,
  ammoShown,
  ammoText,
  killsText,
  SAID_NONE,
  statusSaid,
  statusSays,
} from '../../src/core/input/status.ts';
import { LAYOUT_PRESETS } from '../../src/core/layout/presets.ts';
import { solveLayout, type Layout } from '../../src/core/layout/solve.ts';
import { LEVEL_MAX_THINGS } from '../../src/core/level/format.ts';
import { LEDGER_MAX } from '../../src/core/render/hit-record.ts';
import { IDLE_INTENT, type TickIntent } from '../../src/core/sim/input.ts';
import { FLASH_AREA_CSS_PX2, FLASH_WINDOW_CSS_H, FLASH_WINDOW_CSS_W, KEY_TURN_BAM_PER_TICK, WARN_MAX } from '../../src/core/tuning.ts';
import { aimMarkCells } from '../../src/core/typeset/aim.ts';
import { edgeMarkRow } from '../../src/core/typeset/edge-mark.ts';
import { WEAPON_PIECES, weaponSize } from '../../src/core/typeset/weapon.ts';
import type { GlyphHook } from '../../src/web/agent-hook.ts';
import { COPY_FALLBACK_ID, mountCopy } from '../../src/web/ui/copy.ts';
import { DIALOG_ID, mountDialog } from '../../src/web/ui/dialog.ts';
import { IMMORTAL_ID, IMMORTAL_STATS_ID, mountImmortal, type ImmortalUi } from '../../src/web/ui/immortal.ts';
import { mountLegend } from '../../src/web/ui/legend.ts';
import { AMMO_ID, AMMO_STATUS_ID, KILLS_ID, mountStatus, type StatusUi } from '../../src/web/ui/status.ts';
import { mountPage, restoreFrame, type PageLayout } from './page.ts';

const rect = (el: Element): DOMRect => el.getBoundingClientRect();
const byId = (id: string): HTMLElement => {
  const el = document.getElementById(id);
  if (el === null) throw new Error(`no #${id}`);
  return el;
};
interface Box {
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
}
const meets = (a: Box, b: Box): boolean => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
const shown = (el: HTMLElement): boolean => el.getClientRects().length > 0;
const area = (b: Box): number => (b.right - b.left) * (b.bottom - b.top);
/**
 * The largest summed area of `boxes` inside any FLASH_WINDOW_CSS_W x FLASH_WINDOW_CSS_H CSS px window, exact. A window
 * at (x, y) holds of each box its overlap in x times its overlap in y, each piecewise linear in its coordinate with its
 * breaks where a window edge meets a box edge (x at a box's left or right, or that less the window's width; y the
 * same), so between those breaks the sum is bilinear and its largest value is at a pair of them.
 */
function windowArea(boxes: readonly Box[]): number {
  const W = FLASH_WINDOW_CSS_W;
  const H = FLASH_WINDOW_CSS_H;
  const xs = boxes.flatMap((b) => [b.left - W, b.left, b.right - W, b.right]);
  const ys = boxes.flatMap((b) => [b.top - H, b.top, b.bottom - H, b.bottom]);
  let most = 0;
  for (const x of xs) {
    for (const y of ys) {
      let a = 0;
      for (const b of boxes) a += Math.max(0, Math.min(b.right, x + W) - Math.max(b.left, x)) * Math.max(0, Math.min(b.bottom, y + H) - Math.max(b.top, y));
      if (a > most) most = a;
    }
  }
  return most;
}
const box = (r: DOMRect): Box => ({ left: r.left, top: r.top, right: r.right, bottom: r.bottom });
const round = (b: Box): number[] => [b.left, b.top, b.right - b.left, b.bottom - b.top].map((v) => Math.round(v * 10) / 10);

/** Resolves when `cond` holds, polling each task; rejects after 5 s. */
async function until(cond: () => boolean, what: string): Promise<void> {
  const t0 = performance.now();
  while (!cond()) {
    if (performance.now() - t0 > 5000) throw new Error(`${what}: not within 5 s`);
    await new Promise((r) => setTimeout(r, 0));
  }
}
/** Two animation frames: style, layout and the ResizeObservers they trigger have run. */
const frames = (): Promise<void> => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r())));

/** The longest out text: a gun in hand, every line. */
const LONGEST = AMMO_OUT + 5;
/** The most kills a level can hold: every thing but the player's start a creature. */
const MOST_KILLS = LEVEL_MAX_THINGS - 1;
/** WCAG G176's single-event area, in CSS px² (the flash solution doc): no 10° window holds that much of the labels. */
const G176_AREA = FLASH_AREA_CSS_PX2;
/** IMMORTAL's widest stats: immortal mode's hits at the ledger's cap, and the health 1 (the least while alive) less it. */
const WIDEST_STATS = [LEDGER_MAX, 1 - LEDGER_MAX] as const;
/** Every state the signal can be in. */
const STATES: readonly number[] = [AMMO_OFF, AMMO_LOW, AMMO_DEAD, ...[1, 2, 3, 4, 5].flatMap((s) => [AMMO_OUT + s, AMMO_OUT_FIST + s])];

/** An element announces its changes: a live region (role status, alert or log, or aria-live other than off). */
const liveRegion = (el: Element): boolean => ['status', 'alert', 'log'].includes(el.getAttribute('role') ?? '') || (el.getAttribute('aria-live') ?? 'off') !== 'off';
/** A computed colour's channels. */
function channels(css: string): number[] {
  const m = /^rgba?\(([^)]+)\)$/.exec(css);
  if (m === null) throw new Error(`not a colour: ${css}`);
  return (m[1] ?? '').split(/[\s,/]+/).filter((x) => x !== '').slice(0, 3).map(Number);
}
/** R, G and B within 8 of each other: a grey, never red under any palette or CVD simulation of the view (DOM colours reach neither). */
const neutral = (css: string): boolean => {
  const [r = 0, g = 0, b = 0] = channels(css);
  return Math.abs(r - g) <= 8 && Math.abs(r - b) <= 8;
};
/** Every colour a label draws: its text, its ground and its four borders. */
const coloursOf = (el: Element): string[] => {
  const cs = getComputedStyle(el);
  return [cs.color, cs.backgroundColor, cs.borderTopColor, cs.borderRightColor, cs.borderBottomColor, cs.borderLeftColor];
};

/** Counts the DOM writes to each element (read with take()): text writes (child list, character data) and attribute writes apart. */
function writes(ids: readonly string[]): { take(): Record<string, { text: number; attr: number }>; texts(id: string): string[]; stop(): void } {
  const els = ids.map(byId);
  const log: MutationRecord[] = [];
  const mo = new MutationObserver((rs) => log.push(...rs));
  for (const el of els) mo.observe(el, { attributes: true, childList: true, characterData: true, subtree: true });
  const sync = (): void => {
    log.push(...mo.takeRecords());
  };
  return {
    take() {
      sync();
      const out: Record<string, { text: number; attr: number }> = {};
      els.forEach((el, i) => {
        const mine = log.filter((r) => el.contains(r.target));
        out[ids[i] ?? ''] = { text: mine.filter((r) => r.type !== 'attributes').length, attr: mine.filter((r) => r.type === 'attributes').length };
      });
      log.length = 0;
      return out;
    },
    /** The texts written to `id` since the last take() or texts(), in order (each child-list write's new text); every record so far is then consumed. */
    texts(id: string) {
      sync();
      const el = byId(id);
      const out = log.filter((r) => r.type === 'childList' && el.contains(r.target)).map((r) => [...r.addedNodes].map((n) => n.textContent ?? '').join(''));
      log.length = 0;
      return out;
    },
    stop: () => mo.disconnect(),
  };
}

/** The status line's writes over `states` (from off), as the rule says them: on each change, statusSays, then statusSaid. */
function ruleSays(states: readonly number[]): string[] {
  const out: string[] = [];
  let prev = AMMO_OFF;
  let said = SAID_NONE;
  for (const s of states) {
    if (s === prev) continue;
    const t = statusSays(said, s);
    said = statusSaid(said, s);
    prev = s;
    if (t !== '') out.push(t);
  }
  return out;
}

const cleanups: (() => void)[] = [];
afterEach(async () => {
  for (const f of cleanups.splice(0).reverse()) f();
  await restoreFrame();
});

interface Mounted {
  readonly page: PageLayout;
  readonly ui: StatusUi;
  readonly immortal: ImmortalUi;
}
/** The page at w x h CSS px with production's strip, IMMORTAL and the status UI mounted in #view, as main.ts mounts them. */
async function mount(w = 360, h = 640): Promise<Mounted> {
  const page = await mountPage(w, h);
  const strip = mountLegend(page.legend, [{ kind: 'player', entries: playerLegend({ gameKeys: true }) }]);
  const immortal = mountImmortal(page.view);
  const ui = mountStatus(page.view, page.hint);
  cleanups.push(() => {
    ui.dispose();
    immortal.dispose();
    strip.dispose();
    page.dispose();
  });
  return { page, ui, immortal };
}

describe('the counter, the signal and the status line', () => {
  it('their ids: glyph-kills, glyph-ammo and glyph-ammo-status', () => {
    expect([KILLS_ID, AMMO_ID, AMMO_STATUS_ID]).toEqual(['glyph-kills', 'glyph-ammo', 'glyph-ammo-status']);
  });

  it('mount in #view: the counter reads KILLS 0 before any show(), a plain element; the signal aria-hidden and hidden; the status line role=status, empty, visually hidden; a counter mounted without text, or as a live region, is caught (the controls)', async () => {
    const { page } = await mount();
    const kills = byId(KILLS_ID);
    const ammo = byId(AMMO_ID);
    const status = byId(AMMO_STATUS_ID);
    expect([kills.parentElement, ammo.parentElement, status.parentElement]).toEqual([page.view, page.view, page.view]);
    const readsZero = (el: HTMLElement): boolean => el.textContent === killsText(0) && shown(el);
    expect(readsZero(kills), 'KILLS 0 before any upload').toBe(true);
    expect([kills.getAttribute('role'), kills.getAttribute('aria-live'), kills.getAttribute('aria-hidden'), liveRegion(kills)]).toEqual([null, null, null, false]);
    expect([ammo.getAttribute('aria-hidden'), ammo.hidden, shown(ammo)]).toEqual(['true', true, false]);
    expect([status.getAttribute('role'), status.textContent, status.hidden, liveRegion(status)]).toEqual(['status', '', false, true]);
    const cs = getComputedStyle(status);
    expect([cs.position, cs.width, cs.height, cs.overflow, cs.whiteSpace, cs.clipPath]).toEqual(['absolute', '1px', '1px', 'hidden', 'nowrap', 'inset(50%)']);
    // The controls.
    kills.textContent = '';
    expect(readsZero(kills), 'a counter without text').toBe(false);
    kills.setAttribute('role', 'status');
    expect(liveRegion(kills), 'role=status is a live region').toBe(true);
  });

  it('the counter at the bottom left and the signal at the bottom right of the view, 4 px in, over the stage; their boxes and fonts', async () => {
    const { page, ui } = await mount();
    ui.show(12, AMMO_OUT + 4);
    const v = rect(page.view);
    const k = rect(byId(KILLS_ID));
    const a = rect(byId(AMMO_ID));
    expect([k.left - v.left, v.bottom - k.bottom].map(Math.round), 'the counter: bottom left, 4 px in').toEqual([4, 4]);
    expect([v.right - a.right, v.bottom - a.bottom].map(Math.round), 'the signal: bottom right, 4 px in').toEqual([4, 4]);
    const kc = getComputedStyle(byId(KILLS_ID));
    expect([kc.position, kc.zIndex, kc.fontSize, kc.lineHeight, kc.color, kc.backgroundColor, kc.borderTopWidth, kc.borderTopStyle, kc.borderTopColor, kc.paddingLeft, kc.paddingRight, kc.pointerEvents, kc.userSelect])
      .toEqual(['absolute', '15', '10px', '12.5px', 'rgb(204, 204, 204)', 'rgb(0, 0, 0)', '1px', 'solid', 'rgb(204, 204, 204)', '6px', '6px', 'none', 'none']);
    const ac = getComputedStyle(byId(AMMO_ID));
    expect([ac.position, ac.zIndex, ac.fontSize, ac.lineHeight, ac.fontWeight, ac.textAlign, ac.whiteSpace, ac.color, ac.backgroundColor, ac.borderTopWidth, ac.borderTopStyle, ac.borderTopColor, ac.pointerEvents, ac.userSelect])
      .toEqual(['absolute', '15', '10px', '12.5px', '700', 'center', 'pre', 'rgb(255, 255, 255)', 'rgb(0, 0, 0)', '2px', 'solid', 'rgb(255, 255, 255)', 'none', 'none']);
    expect(Math.round(a.height), 'three lines of 12.5 px in a 2 px border').toBe(Math.round(3 * 12.5 + 4));
    // Over the stage: with pointer events on for the probe, each label is what its centre hits.
    for (const el of [byId(KILLS_ID), byId(AMMO_ID)]) {
      el.style.pointerEvents = 'auto';
      const r = rect(el);
      expect(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2), el.id).toBe(el);
    }
  });

  it("show(kills, state): the counter reads KILLS n; the signal shows each state's lines and hides off and dead", async () => {
    const { ui } = await mount();
    for (const [n, s] of STATES.map((s, i): [number, number] => [i * 7, s])) {
      ui.show(n, s);
      const ammo = byId(AMMO_ID);
      expect(byId(KILLS_ID).textContent).toBe(killsText(n));
      expect([ammo.hidden, shown(ammo)], `state ${s}`).toEqual([!ammoShown(s), ammoShown(s)]);
      if (ammoShown(s)) expect(ammo.textContent, `state ${s}`).toBe(ammoText(s));
    }
  });

  it('writes only on a change: one text write to the counter a kill and to the signal a change of state, none however often it is called with the same; writing the same text again counts (the control)', async () => {
    const { ui } = await mount();
    const w = writes([KILLS_ID, AMMO_ID, AMMO_STATUS_ID]);
    cleanups.push(() => w.stop());
    const none = { [KILLS_ID]: { text: 0, attr: 0 }, [AMMO_ID]: { text: 0, attr: 0 }, [AMMO_STATUS_ID]: { text: 0, attr: 0 } };
    for (let i = 0; i < 100; i++) ui.show(0, AMMO_OFF);
    expect(w.take(), 'at mount: 100 calls, no write').toEqual(none);
    ui.show(1, AMMO_OFF);
    for (let i = 0; i < 100; i++) ui.show(1, AMMO_OFF);
    expect(w.take(), 'a kill').toEqual({ ...none, [KILLS_ID]: { text: 1, attr: 0 } });
    ui.show(1, AMMO_LOW);
    for (let i = 0; i < 100; i++) ui.show(1, AMMO_LOW);
    expect(w.take(), 'low: its text, shown, and the low message').toEqual({ ...none, [AMMO_ID]: { text: 1, attr: 1 }, [AMMO_STATUS_ID]: { text: 1, attr: 0 } });
    ui.show(1, AMMO_OUT + 5);
    expect(w.take(), 'out: its text and the out message').toEqual({ ...none, [AMMO_ID]: { text: 1, attr: 0 }, [AMMO_STATUS_ID]: { text: 1, attr: 0 } });
    for (const s of [4, 3, 2, 1]) {
      for (let i = 0; i < 60; i++) ui.show(1, AMMO_OUT + s);
      expect(w.take(), `the countdown at ${s} s: one text write, no message`).toEqual({ ...none, [AMMO_ID]: { text: 1, attr: 0 } });
    }
    byId(KILLS_ID).textContent = killsText(1);
    expect(w.take()[KILLS_ID], 'the control: the same text again is a write').toEqual({ text: 1, attr: 0 });
  });

  it("the status line writes what the rule says: a held-fire drain and three refill cycles say low and out once each, a swap at 0 and a death nothing, and off after an out Ammo back.", async () => {
    const { ui } = await mount();
    const w = writes([AMMO_STATUS_ID]);
    cleanups.push(() => w.stop());
    const out = (s: number): number => AMMO_OUT + s;
    const cycle = [AMMO_LOW, out(5), out(4), out(3), out(2), out(1)];
    const swaps = Array.from({ length: 40 }, (_, k) => (k % 2 === 0 ? AMMO_OUT_FIST + 1 : out(1)));
    const states = [AMMO_OFF, ...cycle, ...cycle, ...cycle, AMMO_LOW, out(5), ...swaps, AMMO_DEAD, AMMO_LOW, out(5), AMMO_OFF];
    for (const s of states) for (let i = 0; i < 3; i++) ui.show(0, s);
    const said = w.texts(AMMO_STATUS_ID);
    expect(said).toEqual(ruleSays(states));
    expect(said).toHaveLength(5);
  });

  it('the refill turns OUT OF AMMO into LOW AMMO in place: the box is never hidden on the refill tick', async () => {
    const { ui } = await mount();
    ui.show(0, AMMO_LOW);
    ui.show(0, AMMO_OUT + 1);
    const ammo = byId(AMMO_ID);
    const mo = new MutationObserver(() => {});
    mo.observe(ammo, { attributes: true, attributeFilter: ['hidden'] });
    ui.show(0, AMMO_LOW);
    expect([mo.takeRecords().length, ammo.hidden, shown(ammo), ammo.textContent]).toEqual([0, false, true, ammoText(AMMO_LOW)]);
    mo.disconnect();
  });

  it('under the dialog, a bottom dev bar and the copy fallback, which cover them where they meet; hidden with the shell (the text screen)', async () => {
    const { page, ui } = await mount(667, 375);
    ui.show(3, AMMO_OUT + 3);
    const labels = [byId(KILLS_ID), byId(AMMO_ID)];
    for (const el of labels) el.style.pointerEvents = 'auto';
    const hit = (el: HTMLElement): Element | null => {
      const r = rect(el);
      return document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    };
    for (const el of labels) expect(hit(el), el.id).toBe(el);
    const dialog = mountDialog(page.view, { opened: () => {}, closed: () => {}, modalOpen: () => false, keys: [] });
    cleanups.push(() => dialog.dispose());
    for (const el of labels) expect(byId(DIALOG_ID).contains(hit(el)), `${el.id}: the dialog covers it`).toBe(true);
    dialog.resume();
    for (const el of labels) expect(hit(el), `${el.id}: closed, the label again`).toBe(el);
    const clip = navigator.clipboard as Clipboard | undefined;
    const reject = (): Promise<void> => Promise.reject(new DOMException('denied', 'NotAllowedError'));
    if (clip === undefined) Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: reject } });
    else Object.defineProperty(clip, 'writeText', { configurable: true, value: reject });
    cleanups.push(() => {
      if (clip === undefined) delete (navigator as { clipboard?: unknown }).clipboard;
      else delete (clip as { writeText?: unknown }).writeText;
    });
    const copy = mountCopy(document, { frame: () => ({ text: 'x\n', cols: 1, rows: 1 }), modal: () => {}, host: page.view });
    cleanups.push(() => copy.dispose());
    await copy.copy();
    await until(() => document.getElementById(COPY_FALLBACK_ID) !== null, 'the fallback');
    for (const el of labels) expect(byId(COPY_FALLBACK_ID).contains(hit(el)), `${el.id}: the fallback covers it`).toBe(true);
    copy.closeFallback();
    // A bottom dev bar's z-index (25), as the ?record=1 and ?bakeoff=1 bars sit (right 4 px and left 4 px, bottom 4 px).
    for (const el of labels) {
      const bar = document.createElement('div');
      const r = rect(el);
      Object.assign(bar.style, { position: 'absolute', left: `${r.left - rect(page.view).left}px`, bottom: '0', width: `${r.width}px`, height: '60px', zIndex: '25' });
      page.view.append(bar);
      expect(hit(el), `${el.id}: a z-index 25 bar covers it`).toBe(bar);
      bar.remove();
    }
    for (const el of labels) expect(shown(el)).toBe(true);
    page.shell.setAttribute('hidden', '');
    for (const el of labels) expect(shown(el), `${el.id}: hidden with the shell`).toBe(false);
  });

  it("every colour they draw is neutral (R, G and B within 8), IMMORTAL's and its stats' too, so never red; a label styled #f00 is caught (the control)", async () => {
    const { ui, immortal } = await mount();
    ui.show(5, AMMO_OUT + 2);
    immortal.show(true, ...WIDEST_STATS);
    for (const id of [KILLS_ID, AMMO_ID, IMMORTAL_ID, IMMORTAL_STATS_ID]) for (const c of coloursOf(byId(id))) expect(neutral(c), `${id}: ${c}`).toBe(true);
    byId(AMMO_ID).style.color = '#f00';
    expect(coloursOf(byId(AMMO_ID)).every(neutral), 'the control').toBe(false);
  });

  it('above #hint: --status-bottom is its height + 4 px while it shows, both labels just above it, following its text when it re-wraps in a narrower view, and 4 px again once it hides', async () => {
    const { page, ui } = await mount(236, 420);
    ui.show(MOST_KILLS, LONGEST);
    const v = rect(page.view);
    const above = (): void => {
      const h = rect(page.hint);
      for (const id of [KILLS_ID, AMMO_ID]) expect(rect(byId(id)).bottom, `${id} over #hint`).toBeCloseTo(h.top - 4, 1);
    };
    await frames();
    expect(page.view.style.getPropertyValue('--status-bottom') || '4px', 'hidden: 4 px in').toBe('4px');
    expect(rect(byId(KILLS_ID)).bottom).toBeCloseTo(v.bottom - 4, 1);
    page.hint.hidden = false;
    await until(() => page.view.style.getPropertyValue('--status-bottom') === `${rect(page.hint).height + 4}px`, 'the hint measured');
    above();
    // Narrower views (the shell's right inset, the viewport kept): the hint's text re-wraps, and the labels follow it.
    const heights = new Set<number>();
    for (const right of [0, 30, 60, 90, 120]) {
      page.shell.style.right = `${right}px`;
      await until(() => page.view.style.getPropertyValue('--status-bottom') === `${rect(page.hint).height + 4}px`, `${right} px narrower`);
      above();
      heights.add(rect(page.hint).height);
    }
    expect(heights.size, `the hint re-wrapped: ${[...heights].join(', ')} px`).toBeGreaterThan(1);
    page.hint.hidden = true;
    await until(() => page.view.style.getPropertyValue('--status-bottom') === '4px', 'the hint hidden');
    expect(rect(byId(KILLS_ID)).bottom).toBeCloseTo(rect(page.view).bottom - 4, 1);
  });

  it("the font's steps: 9 px under 360 CSS px wide, 10 px to 599, 12 px to 1599, 16 px to 2399, 20 px from 2400; IMMORTAL's font is the labels' from 1600 px wide and 12 px below that", async () => {
    for (const [w, h, labels, imm] of [
      [320, 568, '9px', '12px'],
      [359, 640, '9px', '12px'],
      [360, 640, '10px', '12px'],
      [599, 900, '10px', '12px'],
      [600, 900, '12px', '12px'],
      [1366, 768, '12px', '12px'],
      [1599, 900, '12px', '12px'],
      [1600, 900, '16px', '16px'],
      [1920, 1080, '16px', '16px'],
      [2399, 1440, '16px', '16px'],
      [2400, 1440, '20px', '20px'],
      [2560, 1440, '20px', '20px'],
    ] as const) {
      const { ui, immortal } = await mount(w, h);
      ui.show(1, AMMO_LOW);
      immortal.show(true, ...WIDEST_STATS);
      const fonts = [KILLS_ID, AMMO_ID, IMMORTAL_ID].map((id) => getComputedStyle(byId(id)).fontSize);
      expect(fonts, `${w} px wide`).toEqual([labels, labels, imm]);
      if (w < 1600) expect(getComputedStyle(byId(IMMORTAL_ID)).lineHeight, `${w} px wide: IMMORTAL's 18 px line`).toBe('18px');
      for (const f of cleanups.splice(0).reverse()) f();
    }
  });

  it('dispose() removes all three, and --status-bottom from the view', async () => {
    const { page, ui } = await mount(236, 420);
    page.hint.hidden = false;
    await until(() => page.view.style.getPropertyValue('--status-bottom') !== '', 'the hint measured');
    ui.dispose();
    expect([KILLS_ID, AMMO_ID, AMMO_STATUS_ID].map((id) => document.getElementById(id))).toEqual([null, null, null]);
    expect(page.view.style.getPropertyValue('--status-bottom')).toBe('');
  });
});

/** One measured page: its grid, and each label's box and the grid cells it covers. */
interface Measured {
  readonly id: string;
  readonly css: readonly [number, number];
  readonly dpr: number;
  readonly grid: string;
  readonly font: string;
  readonly hint: boolean;
  readonly weapon: string;
  /** [left, top, width, height] in CSS px, the view's top left at 0, 0. */
  readonly kills: readonly number[];
  readonly ammo: readonly number[];
  readonly immortal: readonly number[];
  /** Columns c0..c1 and rows r0..r1 of the grid each label covers (part of a cell counts). */
  readonly killsCells: readonly number[];
  readonly ammoCells: readonly number[];
  /** The CSS px between each label and the weapon's widest footprint (the larger of the two axes' gaps). */
  readonly weaponGap: readonly number[];
  /** The three labels' summed area, CSS px². */
  readonly area: number;
  /** The most of it inside one 341x256 CSS px window, CSS px². */
  readonly window: number;
}

const report: Measured[] = [];

interface Case {
  readonly id: string;
  readonly w: number;
  readonly h: number;
  readonly dpr: number;
  /** The grid the case must be (cols x rows), for the named short and narrow views. */
  readonly grid?: string;
}

/** The layout presets at their CSS size, the pins, the 9- and 10-row grids and a 39-column view. */
const CASES: readonly Case[] = [
  ...Object.entries(LAYOUT_PRESETS).map(([id, p]): Case => ({ id, w: Math.floor(p.devW / p.dpr), h: Math.floor(p.devH / p.dpr), dpr: p.dpr })),
  { id: '320x569 at dpr 1.5', w: 320, h: 569, dpr: 1.5 },
  { id: '360x640 at dpr 1.5', w: 360, h: 640, dpr: 1.5 },
  { id: '640x360 at dpr 1.5', w: 640, h: 360, dpr: 1.5 },
  { id: 'the folded Fold, 280x653 at dpr 3', w: 280, h: 653, dpr: 3 },
  { id: '568x320 at dpr 2', w: 568, h: 320, dpr: 2 },
  { id: '568x270 at dpr 2', w: 568, h: 270, dpr: 2 },
  { id: '1366x235, 113x9 at scale 2', w: 1366, h: 235, dpr: 1, grid: '113x9' },
  { id: '1366x259, 113x10 at scale 2', w: 1366, h: 259, dpr: 1, grid: '113x10' },
  { id: '640x150, 106x9 at scale 1', w: 640, h: 150, dpr: 1, grid: '106x9' },
  { id: '680x160, 113x10 at scale 1', w: 680, h: 160, dpr: 1, grid: '113x10' },
  { id: 'a 39-column view, 236x420', w: 236, h: 420, dpr: 1, grid: '39x31' },
];

/**
 * The views where IMMORTAL's box and the out-of-ammo signal come closest at 16 and 20 px: under 300 px tall, both one
 * line in the same window; from 300 px, both three lines in a view about a window tall. Grids of 3 to 11 rows, below
 * the labels' own geometry checks, which hold from 9 rows: here only the flash bound is checked.
 */
const FLASH_VIEWS: readonly Case[] = [
  { id: '1920x262', w: 1920, h: 262, dpr: 1 },
  { id: '2560x262', w: 2560, h: 262, dpr: 1 },
  { id: '3840x262', w: 3840, h: 262, dpr: 1 },
  { id: '1600x300', w: 1600, h: 300, dpr: 1 },
  { id: '2400x300', w: 2400, h: 300, dpr: 1 },
  { id: '2560x300', w: 2560, h: 300, dpr: 1 },
  { id: '2560x330', w: 2560, h: 330, dpr: 1 },
  { id: '2560x400', w: 2560, h: 400, dpr: 1 },
];

/** The grid's cell boxes in CSS px (the stage at `st`, device px over dpr), and what each label must stay clear of. */
interface Scene {
  readonly L: Layout;
  readonly st: DOMRect;
  readonly cell: (c0: number, r0: number, c1?: number, r1?: number) => Box;
  /** Each weapon's box at its size (none under #hint or where no size fits). */
  readonly weapons: readonly { readonly weapon: number; readonly box: Box }[];
  /** The aim mark's two cells and the aim cells between them. */
  readonly aim: readonly Box[];
  readonly edges: readonly Box[];
  readonly centre: { readonly x: number; readonly y: number };
}

function sceneOf(page: PageLayout, dpr: number): Scene {
  const st = rect(page.stage);
  const L = solveLayout({ devW: Math.round(st.width * dpr), devH: Math.round(st.height * dpr) });
  const cell = (c0: number, r0: number, c1 = c0, r1 = r0): Box => ({
    left: st.left + (L.marginX + c0 * L.cellW) / dpr,
    top: st.top + (L.marginY + r0 * L.cellH) / dpr,
    right: st.left + (L.marginX + (c1 + 1) * L.cellW) / dpr,
    bottom: st.top + (L.marginY + (r1 + 1) * L.cellH) / dpr,
  });
  const size = weaponSize(L.cols, L.rows);
  const weapons = [1, 2, 3].flatMap((weapon) => {
    const p = WEAPON_PIECES[weapon]?.[size];
    if (p === undefined) return [];
    const c0 = (L.cols - p.w) >> 1;
    return [{ weapon, box: cell(c0, L.rows - p.h, c0 + p.w - 1, L.rows - 1) }];
  });
  const aim = [...aimMarkCells(L.cols, L.rows).map(([c, r]) => cell(c, r)), cell((L.cols - 1) >> 1, (L.rows - 1) >> 1, L.cols >> 1, L.rows >> 1)];
  const edges = Array.from({ length: WARN_MAX }, (_, slot) => edgeMarkRow(L.rows, slot)).flatMap((r) => [cell(0, r), cell(L.cols - 1, r)]);
  return { L, st, cell, weapons, aim, edges, centre: { x: st.left + st.width / 2, y: st.top + st.height / 2 } };
}

/** What `b` meets of the scene, IMMORTAL, #hint and the `other` label: each by name. */
function clashes(sc: Scene, b: Box, other: Box, imm: Box, hint: Box | null): string[] {
  const out: string[] = [];
  for (const w of sc.weapons) if (meets(b, w.box)) out.push(`weapon ${w.weapon} ${JSON.stringify(round(w.box))}`);
  for (const a of sc.aim) if (meets(b, a)) out.push(`aim ${JSON.stringify(round(a))}`);
  for (const e of sc.edges) if (meets(b, e)) out.push(`edge mark ${JSON.stringify(round(e))}`);
  if (sc.centre.x > b.left && sc.centre.x < b.right && sc.centre.y > b.top && sc.centre.y < b.bottom) out.push('the centre');
  if (meets(b, other)) out.push('the other label');
  if (meets(b, imm)) out.push('IMMORTAL');
  if (hint !== null && meets(b, hint)) out.push('#hint');
  return out;
}

/** The grid columns and rows `b` covers, part of a cell counting: c0, c1, r0, r1 (clamped to the grid). */
function cellsUnder(sc: Scene, dpr: number, b: Box): number[] {
  const x0 = sc.st.left + sc.L.marginX / dpr;
  const y0 = sc.st.top + sc.L.marginY / dpr;
  const cw = sc.L.cellW / dpr;
  const ch = sc.L.cellH / dpr;
  const clamp = (v: number, n: number): number => Math.max(0, Math.min(n - 1, v));
  return [
    clamp(Math.floor((b.left - x0) / cw), sc.L.cols),
    clamp(Math.ceil((b.right - x0) / cw) - 1, sc.L.cols),
    clamp(Math.floor((b.top - y0) / ch), sc.L.rows),
    clamp(Math.ceil((b.bottom - y0) / ch) - 1, sc.L.rows),
  ];
}

/** The gap between two boxes: the larger of the two axes' gaps (positive when they do not meet). */
const gap = (a: Box, b: Box): number => Math.max(b.left - a.right, a.left - b.right, b.top - a.bottom, a.top - b.bottom);

/** The page at `c`'s size with the longest texts, IMMORTAL shown with its widest stats, #hint as main.ts would set it; its scene and the labels' boxes. */
async function measure(c: Case, style: Readonly<Record<string, string>> = {}): Promise<{ sc: Scene; kills: Box; ammo: Box; imm: Box; hint: Box | null; page: PageLayout }> {
  const { page, ui, immortal } = await mount(c.w, c.h);
  for (const [k, v] of Object.entries(style)) page.view.style.setProperty(k, v);
  ui.show(MOST_KILLS, LONGEST);
  immortal.show(true, ...WIDEST_STATS);
  const sc = sceneOf(page, c.dpr);
  if (sc.L.hint) {
    page.hint.hidden = false;
    await until(() => page.view.style.getPropertyValue('--status-bottom') === `${rect(page.hint).height + 4}px`, `${c.id}: the hint measured`);
  } else await frames();
  return { sc, kills: box(rect(byId(KILLS_ID))), ammo: box(rect(byId(AMMO_ID))), imm: box(rect(byId(IMMORTAL_ID))), hint: sc.L.hint ? box(rect(page.hint)) : null, page };
}

describe("geometry: with the longest texts and IMMORTAL's widest stats, neither label meets the weapon, the aim mark, the centre, an edge mark, #hint, the other label or IMMORTAL, and no 341x256 CSS px window holds 21,824 CSS px² of the three", () => {
  afterAll(async () => {
    await commands.writeFile(`tests/.out/status-geometry.${server.browser}.json`, `${report.map((r) => JSON.stringify(r)).join('\n')}\n`);
  });

  for (const c of CASES) {
    it(`${c.id}: ${c.w}x${c.h} CSS px, dpr ${c.dpr}`, async () => {
      const { sc, kills, ammo, imm, hint, page } = await measure(c);
      const grid = `${sc.L.cols}x${sc.L.rows}`;
      if (c.grid !== undefined) expect(grid, 'the grid').toBe(c.grid);
      const what = `${c.id} (${grid}, scale ${sc.L.s}): kills ${JSON.stringify(round(kills))}, ammo ${JSON.stringify(round(ammo))}`;
      expect(clashes(sc, kills, ammo, imm, hint), `${what}: the counter`).toEqual([]);
      expect(clashes(sc, ammo, kills, imm, hint), `${what}: the signal`).toEqual([]);
      for (const b of [kills, ammo]) expect(meets(b, box(rect(page.view))) && b.left >= rect(page.view).left && b.right <= rect(page.view).right, `${what}: inside the view`).toBe(true);
      expect(byId(IMMORTAL_ID).textContent, `${what}: IMMORTAL with its widest stats`).toBe(`${IMMORTAL_LABEL}\n${immortalStats(...WIDEST_STATS)}`);
      const total = area(kills) + area(ammo) + area(imm);
      const most = windowArea([kills, ammo, imm]);
      expect(most, `${what}: the three labels' largest area in a 10° window`).toBeLessThan(G176_AREA);
      const v = rect(page.view);
      const rel = (b: Box): number[] => round({ left: b.left - v.left, top: b.top - v.top, right: b.right - v.left, bottom: b.bottom - v.top });
      report.push({
        id: c.id,
        css: [c.w, c.h],
        dpr: c.dpr,
        grid: `${grid} s${sc.L.s}`,
        font: getComputedStyle(byId(AMMO_ID)).fontSize,
        hint: sc.L.hint,
        weapon: sc.weapons.length === 0 ? 'none' : `${sc.weapons.map((w) => `${w.weapon}:${round(w.box).join(',')}`).join(' ')}`,
        kills: rel(kills),
        ammo: rel(ammo),
        immortal: rel(imm),
        killsCells: cellsUnder(sc, c.dpr, kills),
        ammoCells: cellsUnder(sc, c.dpr, ammo),
        weaponGap: sc.weapons.length === 0 ? [] : [kills, ammo].map((b) => Math.round(Math.min(...sc.weapons.map((w) => gap(b, w.box))) * 10) / 10),
        area: Math.round(total),
        window: Math.round(most),
      });
    });
  }

  for (const c of FLASH_VIEWS) {
    it(`the flash bound at ${c.id}: no 341x256 CSS px window holds 21,824 CSS px² of the three labels`, async () => {
      const { sc, kills, ammo, imm, page } = await measure(c);
      const grid = `${sc.L.cols}x${sc.L.rows}`;
      const what = `${c.id} (${grid}, scale ${sc.L.s}): kills ${JSON.stringify(round(kills))}, ammo ${JSON.stringify(round(ammo))}, IMMORTAL ${JSON.stringify(round(imm))}`;
      expect(byId(IMMORTAL_ID).textContent, `${what}: IMMORTAL with its widest stats`).toBe(`${IMMORTAL_LABEL}\n${immortalStats(...WIDEST_STATS)}`);
      const most = windowArea([kills, ammo, imm]);
      expect(most, `${what}: the three labels' largest area in a 10° window`).toBeLessThan(G176_AREA);
      const v = rect(page.view);
      const rel = (b: Box): number[] => round({ left: b.left - v.left, top: b.top - v.top, right: b.right - v.left, bottom: b.bottom - v.top });
      report.push({ id: c.id, css: [c.w, c.h], dpr: c.dpr, grid: `${grid} s${sc.L.s}`, font: getComputedStyle(byId(AMMO_ID)).fontSize, hint: sc.L.hint, weapon: '', kills: rel(kills), ammo: rel(ammo), immortal: rel(imm), killsCells: [], ammoCells: [], weaponGap: [], area: Math.round(area(kills) + area(ammo) + area(imm)), window: Math.round(most) });
    });
  }

  it("the window's arithmetic: one box is its own area; two boxes a window apart are seen together, one pixel further apart only in part", () => {
    const at = (left: number, top: number, w = 100, h = 100): Box => ({ left, top, right: left + w, bottom: top + h });
    expect(windowArea([at(0, 0)])).toBe(10_000);
    expect(windowArea([at(0, 0), at(FLASH_WINDOW_CSS_W - 100, FLASH_WINDOW_CSS_H - 100)]), 'together in one window').toBe(20_000);
    expect(windowArea([at(0, 0), at(FLASH_WINDOW_CSS_W - 99, FLASH_WINDOW_CSS_H - 99)]), 'one pixel further apart each way').toBe(10_000 + 99 * 99);
    expect(windowArea([at(0, 0), at(5000, 5000, 300, 200)]), 'far apart: the larger alone').toBe(60_000);
    expect(windowArea([at(0, 0, 1000, 1000)]), 'larger than a window: the window').toBe(FLASH_WINDOW_CSS_W * FLASH_WINDOW_CSS_H);
  });

  it("the reason for the window: at desktop-2560 with IMMORTAL's widest stats the three labels' plain sum is over 21,824 CSS px², but no 10° window holds two of them", async () => {
    const c = CASES.find((k) => k.id === 'desktop-2560');
    if (c === undefined) throw new Error('no desktop-2560');
    const { kills, ammo, imm } = await measure(c);
    const total = area(kills) + area(ammo) + area(imm);
    expect(total, 'the plain sum').toBeGreaterThan(G176_AREA);
    expect(windowArea([kills, ammo, imm]), 'the most in one window: the largest label alone').toBe(Math.max(area(kills), area(ammo), area(imm)));
    report.push({ id: 'the plain sum at desktop-2560', css: [c.w, c.h], dpr: c.dpr, grid: '', font: '', hint: false, weapon: '', kills: round(kills), ammo: round(ammo), immortal: round(imm), killsCells: [], ammoCells: [], weaponGap: [], area: Math.round(total), window: Math.round(windowArea([kills, ammo, imm])) });
  });

  it("the control: IMMORTAL's stats uncapped, 20 px on its 1.5 pitch, put more than 21,824 CSS px² in one window at 2560x300, beside the signal", async () => {
    const c = FLASH_VIEWS.find((k) => k.id === '2560x300');
    if (c === undefined) throw new Error('no 2560x300');
    const capped = await measure(c);
    expect(windowArea([capped.kills, capped.ammo, capped.imm]), 'as built').toBeLessThan(G176_AREA);
    Object.assign(byId(IMMORTAL_STATS_ID).style, { fontSize: 'var(--status-font, 12px)', lineHeight: '1.5' });
    expect(getComputedStyle(byId(IMMORTAL_STATS_ID)).fontSize).toBe('20px');
    const imm = box(rect(byId(IMMORTAL_ID)));
    const most = windowArea([capped.kills, capped.ammo, imm]);
    expect(most, `uncapped: IMMORTAL ${JSON.stringify(round(imm))}`).toBeGreaterThan(G176_AREA);
    report.push({ id: 'the stats uncapped at 2560x300', css: [c.w, c.h], dpr: c.dpr, grid: '', font: '', hint: false, weapon: '', kills: round(capped.kills), ammo: round(capped.ammo), immortal: round(imm), killsCells: [], ammoCells: [], weaponGap: [], area: Math.round(area(capped.kills) + area(capped.ammo) + area(imm)), window: Math.round(most) });
  });

  it('the negative control: the folded Fold at 12 px puts the signal over the launcher', async () => {
    const fold = CASES.find((c) => c.id.startsWith('the folded Fold'));
    if (fold === undefined) throw new Error('no Fold');
    const { sc, kills, ammo, imm, hint } = await measure(fold, { '--status-font': '12px' });
    expect(getComputedStyle(byId(AMMO_ID)).fontSize).toBe('12px');
    expect(clashes(sc, ammo, kills, imm, hint).some((x) => x.startsWith('weapon 2')), `the signal ${JSON.stringify(round(ammo))}`).toBe(true);
  });

  it('the negative control: the signal at the top centre, in its three lines, meets the centre on the 106x9 stage', async () => {
    const short = CASES.find((c) => c.grid === '106x9');
    if (short === undefined) throw new Error('no 106x9 stage');
    const { page, ui } = await mount(short.w, short.h);
    ui.show(MOST_KILLS, LONGEST);
    const sc = sceneOf(page, short.dpr);
    expect(`${sc.L.cols}x${sc.L.rows}`).toBe('106x9');
    const ammo = byId(AMMO_ID);
    const where = { kills: box(rect(byId(KILLS_ID))), imm: box(rect(byId(IMMORTAL_ID))) };
    expect(clashes(sc, box(rect(ammo)), where.kills, where.imm, null), 'at the bottom right: clear').toEqual([]);
    Object.assign(ammo.style, { top: '4px', bottom: 'auto', left: '50%', right: 'auto', transform: 'translateX(-50%)', whiteSpace: 'pre' });
    const b = box(rect(ammo));
    const c = clashes(sc, b, where.kills, where.imm, null);
    expect(c.some((x) => x.startsWith('aim') || x === 'the centre'), `the signal ${JSON.stringify(round(b))}: ${c.join('; ')}`).toBe(true);
  });
});

describe("main.ts shows the Session's kills and ammo state (?agent=1&lockstep=1)", () => {
  let page: PageLayout;
  const hook = (): GlyphHook => {
    const g = window.__glyph;
    if (g === undefined) throw new Error('no window.__glyph');
    return g;
  };
  const LEFT: TickIntent = { ...IDLE_INTENT, turnBam: -KEY_TURN_BAM_PER_TICK };
  const FIRE: TickIntent = { ...IDLE_INTENT, fire: 1 };

  beforeAll(async () => {
    page = await mountPage(360, 640);
    // main.ts reads the query once, at boot, from its first 256 characters: the run's params go first, and the frame's URL comes back after.
    const url = location.href;
    history.replaceState(history.state, '', `?agent=1&lockstep=1&${location.search.slice(1)}`);
    try {
      await import('../../src/web/main.ts');
    } finally {
      history.replaceState(history.state, '', url);
    }
    await until(() => window.__glyph?.session != null, 'the Session');
  });
  afterAll(async () => {
    await browserPage.viewport(360, 640);
  });

  it('mounted in #view at boot, after IMMORTAL: KILLS 0 behind the start dialog, the signal hidden, its status line empty', () => {
    const kids = [...page.view.children];
    expect(kids.indexOf(byId(KILLS_ID)), 'after IMMORTAL').toBeGreaterThan(kids.indexOf(byId(IMMORTAL_ID)));
    expect([byId(KILLS_ID).parentElement, byId(AMMO_ID).parentElement, byId(AMMO_STATUS_ID).parentElement]).toEqual([page.view, page.view, page.view]);
    expect([byId(KILLS_ID).textContent, byId(AMMO_ID).hidden, byId(AMMO_STATUS_ID).textContent]).toEqual([killsText(0), true, '']);
    expect(hook().read().dialog, 'behind the start dialog').toBe('start');
  });

  it("a scripted kill (7 ticks of Left, then fire held): the counter shows the Session's count on that tick's frame, one write; no other tick writes it", () => {
    const g = hook();
    g.start();
    const w = writes([KILLS_ID]);
    try {
      expect(g.clock.advance(7, LEFT)).toBe(7);
      expect(w.take()[KILLS_ID], 'turning: no write').toEqual({ text: 0, attr: 0 });
      const kills: number[] = [];
      let before = g.session?.kills ?? -1;
      expect(before).toBe(0);
      for (let t = 8; t <= 40; t++) {
        expect(g.clock.advance(1, FIRE)).toBe(1);
        const s = g.session;
        if (s === null) throw new Error('no Session');
        expect(byId(KILLS_ID).textContent, `tick ${s.tick}`).toBe(killsText(s.kills));
        if (s.kills !== before) kills.push(s.tick);
        expect(w.take()[KILLS_ID], `tick ${s.tick}: a text write only when the count changes`).toEqual({ text: s.kills !== before ? 1 : 0, attr: 0 });
        before = s.kills;
      }
      expect(kills, 'gunner 1 dies on tick 26').toEqual([26]);
      expect(g.session?.kills).toBe(1);
    } finally {
      w.stop();
    }
  });

  it('LOW AMMO at 5 rounds and OUT OF AMMO at 0, each on its own frame, with the status line saying each once; with fire held through the refill the box never hides and nothing more is said; the counter unchanged', () => {
    const g = hook();
    const w = writes([AMMO_ID, AMMO_STATUS_ID]);
    try {
      const seen: [number, number][] = [];
      let prev = byId(AMMO_ID).hidden ? AMMO_OFF : -1;
      for (let k = 0; k < 400; k++) {
        expect(g.clock.advance(1, FIRE)).toBe(1);
        const s = g.session;
        if (s === null) throw new Error('no Session');
        const st = s.ammoState;
        const ammo = byId(AMMO_ID);
        expect([ammo.hidden, ammo.hidden ? '' : ammo.textContent], `tick ${s.tick}, state ${st}`).toEqual([!ammoShown(st), ammoShown(st) ? ammoText(st) : '']);
        if (st !== prev) seen.push([s.tick, st]);
        prev = st;
        if (st === AMMO_OUT + 5) break;
      }
      const ticks = seen.map(([t, st]) => `${t}:${st}`);
      expect(seen.map(([, st]) => st), ticks.join(' ')).toEqual([AMMO_LOW, AMMO_OUT + 5]);
      expect(w.texts(AMMO_STATUS_ID)).toEqual(ruleSays([AMMO_LOW, AMMO_OUT + 5]));
      expect(byId(KILLS_ID).textContent).toBe(killsText(g.session?.kills ?? -1));
      // Fire held on through the countdown, the refill (REFILL_AMMO rounds: low again) and their shots to 0: the box never
      // hides, its text follows every state on its frame, and the status line says nothing more.
      const hides = new MutationObserver(() => {});
      hides.observe(byId(AMMO_ID), { attributes: true, attributeFilter: ['hidden'] });
      const states: number[] = [];
      for (let k = 0; k < 340; k++) {
        expect(g.clock.advance(1, FIRE)).toBe(1);
        const st = g.session?.ammoState ?? -1;
        expect([shown(byId(AMMO_ID)), byId(AMMO_ID).textContent], `tick ${g.session?.tick}, state ${st}`).toEqual([true, ammoText(st)]);
        if (st !== states.at(-1)) states.push(st);
      }
      expect(states, 'the countdown, the refill to low, out again').toEqual([AMMO_OUT + 5, AMMO_OUT + 4, AMMO_OUT + 3, AMMO_OUT + 2, AMMO_OUT + 1, AMMO_LOW, AMMO_OUT + 5]);
      expect(hides.takeRecords(), 'never hidden').toEqual([]);
      hides.disconnect();
      expect(w.texts(AMMO_STATUS_ID), 'no further message').toEqual([]);
    } finally {
      w.stop();
    }
  });

  it("no palette row reaches them: through mono, every threat preset and every ?cvd= simulation (F6, F9, F10: main.ts's option path) the labels keep the same neutral colours", () => {
    const key = (code: string): boolean => window.dispatchEvent(new KeyboardEvent('keydown', { code, key: code, bubbles: true, cancelable: true }));
    const colours = (): string[][] => [KILLS_ID, AMMO_ID, IMMORTAL_ID, IMMORTAL_STATS_ID].map((id) => coloursOf(byId(id)));
    expect(shown(byId(AMMO_ID)), 'the signal shows').toBe(true);
    const before = colours();
    for (const c of before.flat()) expect(neutral(c), c).toBe(true);
    const seen = new Set<string>();
    for (const [code, steps] of [['F6', 2], ['F9', 4], ['F10', 4]] as const) {
      for (let i = 0; i < steps; i++) {
        key(code);
        const o = hook().session?.options;
        seen.add(JSON.stringify([o?.mono, o?.threatPreset, o?.cvd]));
        expect(colours(), `${code}, step ${i + 1}: ${JSON.stringify(o)}`).toEqual(before);
      }
    }
    expect(seen.size, 'every row stepped through').toBe(2 + 4 + 4 - 2);
    expect(hook().session?.options).toMatchObject({ mono: false, threatPreset: 'default', cvd: null });
  });

  it('the labels sit above #hint while it shows (fewer than 40 columns), follow its text when it re-wraps at a width that keeps the grid, and are 4 px in again once it hides', async () => {
    const grid = (): string => /grid=(\d+x\d+)/.exec(page.stage.dataset['layout'] ?? '')?.[1] ?? '';
    /** The counter, and the signal when it shows, just above #hint. */
    const sitsAbove = (): boolean => {
      const h = rect(page.hint);
      return shown(byId(KILLS_ID)) && [KILLS_ID, AMMO_ID].every((id) => !shown(byId(id)) || Math.abs(rect(byId(id)).bottom - (h.top - 4)) < 0.5);
    };
    let prev: { grid: string; hint: number } | null = null;
    let rewraps = 0;
    for (let w = 150; w <= 200; w++) {
      await browserPage.viewport(w, 640);
      // main.ts has laid the stage out at this width (dev builds write the layout to #stage's data-layout), and the hint is measured.
      await until(
        () => (page.stage.dataset['layout'] ?? '').startsWith(`dev=${Math.round(w * devicePixelRatio)}x`) && !page.hint.hidden && page.view.style.getPropertyValue('--status-bottom') === `${rect(page.hint).height + 4}px`,
        `${w} px: laid out, the hint shown and measured`,
      );
      expect(sitsAbove(), `${w} px: both labels just above #hint`).toBe(true);
      const now = { grid: grid(), hint: rect(page.hint).height };
      if (prev !== null && prev.grid === now.grid && prev.hint !== now.hint) rewraps++;
      prev = now;
    }
    expect(rewraps, 'a re-wrap at a width that keeps the grid').toBeGreaterThan(0);
    await browserPage.viewport(360, 640);
    await until(() => page.hint.hidden && page.view.style.getPropertyValue('--status-bottom') === '4px', 'the hint hidden');
    expect(rect(byId(KILLS_ID)).bottom).toBeCloseTo(rect(page.view).bottom - 4, 1);
  });
});
