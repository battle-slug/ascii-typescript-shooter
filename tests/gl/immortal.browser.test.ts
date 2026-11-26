// Immortal mode's indicator on the page (src/web/ui/immortal.ts; its text is
// src/core/input/immortal.ts, tested in Node), in Chromium and WebKit, on
// index.html's own style and #shell (tests/gl/page.ts).
//
// - The label: #glyph-immortal, IMMORTAL in a black box with a light border at
//   the top right of the 3D view (#view), hidden while the mode is off and with
//   the shell (the text screen). It paints over the stage (z-index 15) and under
//   the dialog (20), the bottom dev bars (25) and the copy fallback (30).
// - Its stats (requirement R22's immortal mode, at the user's request: "the
//   alternative stats should be shown with number of hits taken and health
//   going negative accordingly", "where the indicator of immortal mode is
//   shown, not shown in the normal mode"): #glyph-immortal-stats, a span after
//   IMMORTAL and a line feed, HITS n over HP n while the mode is on, empty while
//   it is off. From a viewport 300 CSS px tall the box is three lines; below
//   that (index.html's --status-ws) the line feeds collapse to spaces and it is
//   one line. The stats are the kill counter's size (index.html's
//   --status-font: 9 px under 360 CSS px wide, 10 px to 599, 12 px to 1599,
//   16 px from 1600) and stop at 16 px, where IMMORTAL goes on to 20 px from
//   2400, at a 1.25 line pitch. The text is left-aligned in a box anchored at
//   the right: as the numbers gain digits it widens to the left.
// - Read on demand: neither the box nor its stats is aria-hidden or a live
//   region (negative control: role=status on the stats is caught), so a screen
//   reader finds IMMORTAL HITS n HP n in browse mode and never hears it per
//   hit. The status line (#glyph-immortal-status, visually hidden, role=status)
//   says 'Immortal mode on' or 'Immortal mode off' after each change, as before.
// - show(on, hits, health) writes only on a change, counted apart (a
//   MutationObserver): the box and the status line once per toggle; the stats
//   once per change of the numbers while the mode is on, and once more,
//   cleared, at the switch-off; nothing while off, and nothing for a call that
//   changes nothing (negative controls: writing the same text again counts).
// - On a phone 320 to 414 CSS px wide the box with the widest stats never meets
//   the dev HUD, fixed at the top left with the longest readout it can show,
//   and stays more than 8 px clear (negative control: at the top centre it
//   would meet it).
// - Geometry, with the widest stats (the ledger's cap, LEDGER_MAX hits, and
//   the health 1 less it) and the kill counter and the out-of-ammo signal at
//   their longest, at every layout preset, the pins, the 9- and 10-row grids,
//   short and large views and a 39-column view: three lines from 300 px tall,
//   one below, its text in every state in that form, 4 px in from the view's
//   top right; the box stays inside the view and never meets those labels, the
//   weapon's widest footprint, the aim mark and cells or the view's centre, and
//   on every grid of 9 rows or more it clears the warning slots' edge marks;
//   every colour it draws is neutral (R, G and B within 8), so never red
//   (negative controls: the three lines forced on the 113x9 grid reach slot 0's
//   mark; #f00 is caught). The boxes and their clearances are written to
//   tests/.out/immortal-geometry.<browser>.json.
// - main.ts mounts it in #view at boot and shows the sim state on every
//   uploaded frame, never the keydown: with ?agent=1&lockstep=1 a toggle
//   through the agent's clock shows it with the hits and the would-be health on
//   that tick's frame; each later hit writes the stats once, on its own frame;
//   the next toggle hides it and clears them, the real health the switch-on's;
//   a held toggle, a Shift+I that the agent's intents never take (only
//   advance(n, 'keys') would), and a dead player's toggle show nothing.

import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { commands, server } from 'vitest/browser';
import { IMMORTAL_LABEL, immortalMessage, immortalStats } from '../../src/core/input/immortal.ts';
import { playerLegend } from '../../src/core/input/legend.ts';
import { AMMO_OUT } from '../../src/core/input/status.ts';
import { LAYOUT_PRESETS } from '../../src/core/layout/presets.ts';
import { solveLayout, type Layout } from '../../src/core/layout/solve.ts';
import { LEVEL_MAX_THINGS } from '../../src/core/level/format.ts';
import { Tag } from '../../src/core/render/contracts.ts';
import { LEDGER_MAX } from '../../src/core/render/hit-record.ts';
import type { Session } from '../../src/core/session.ts';
import { IDLE_INTENT, type TickIntent } from '../../src/core/sim/input.ts';
import { AMMO_MAX, ARMOR_MAX, GUNNER_DAMAGE, PLAYER_MAX_HEALTH, SPIT_DAMAGE, WARN_MAX } from '../../src/core/tuning.ts';
import { aimMarkCells } from '../../src/core/typeset/aim.ts';
import { edgeMarkRow } from '../../src/core/typeset/edge-mark.ts';
import { WEAPON_PIECES, weaponSize } from '../../src/core/typeset/weapon.ts';
import type { GlyphHook } from '../../src/web/agent-hook.ts';
import { DEBUG_HUD_ID, hudText, mountDebugHud } from '../../src/web/debug-hud.ts';
import { COPY_FALLBACK_ID, mountCopy } from '../../src/web/ui/copy.ts';
import { DIALOG_ID, mountDialog } from '../../src/web/ui/dialog.ts';
import { IMMORTAL_ID, IMMORTAL_STATS_ID, IMMORTAL_STATUS_ID, mountImmortal, type ImmortalUi } from '../../src/web/ui/immortal.ts';
import { mountLegend } from '../../src/web/ui/legend.ts';
import { AMMO_ID, KILLS_ID, mountStatus } from '../../src/web/ui/status.ts';
import { mountPage, restoreFrame, type PageLayout } from './page.ts';

interface Box {
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
}
const rect = (el: Element): DOMRect => el.getBoundingClientRect();
const box = (r: DOMRect): Box => ({ left: r.left, top: r.top, right: r.right, bottom: r.bottom });
const byId = (id: string): HTMLElement => {
  const el = document.getElementById(id);
  if (el === null) throw new Error(`no #${id}`);
  return el;
};
const meets = (a: Box, b: Box): boolean => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
const shown = (el: HTMLElement): boolean => el.getClientRects().length > 0;
/** The gap between two boxes: the larger of the two axes' gaps (positive when they do not meet). */
const gap = (a: Box, b: Box): number => Math.max(b.left - a.right, a.left - b.right, b.top - a.bottom, a.top - b.bottom);
const round = (b: Box): number[] => [b.left, b.top, b.right - b.left, b.bottom - b.top].map((v) => Math.round(v * 10) / 10);
const tenth = (v: number): number => Math.round(v * 10) / 10;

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

/** The widest stats: the hits at the ledger's cap, and the health 1 (the least while alive) less the cap. */
const WIDEST = [LEDGER_MAX, 1 - LEDGER_MAX] as const;
/** The box's text while the mode is on: IMMORTAL, a line feed, the stats. */
const boxText = (hits: number, health: number): string => `${IMMORTAL_LABEL}\n${immortalStats(hits, health)}`;
/** The box's states (the hits and the would-be health): the switch-on at full health and at 70, a few hits, 0, below 0, an hour idle on the page, the cap from full health, the widest. */
const STATES: readonly (readonly [number, number])[] = [
  [0, PLAYER_MAX_HEALTH],
  [0, 70],
  [3, 80],
  [14, 0],
  [15, -4],
  [4364, -30012],
  [LEDGER_MAX, PLAYER_MAX_HEALTH - LEDGER_MAX],
  WIDEST,
];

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
/** Every colour an element draws: its text, its ground and its four borders. */
const coloursOf = (el: Element): string[] => {
  const cs = getComputedStyle(el);
  return [cs.color, cs.backgroundColor, cs.borderTopColor, cs.borderRightColor, cs.borderBottomColor, cs.borderLeftColor];
};

/** IMMORTAL's own text, the box's first node, as laid out. */
function headRect(label: HTMLElement): DOMRect {
  const head = label.firstChild;
  if (head === null || head.nodeType !== Node.TEXT_NODE) throw new Error('no IMMORTAL text first');
  const r = document.createRange();
  r.selectNodeContents(head);
  return r.getBoundingClientRect();
}
/** The lines the box shows: IMMORTAL's, and the stats' own lines, the first of them below IMMORTAL's or beside it (the one-line form). */
function linesOf(label: HTMLElement): number {
  const s = rect(byId(IMMORTAL_STATS_ID));
  const own = Math.round(s.height / parseFloat(getComputedStyle(byId(IMMORTAL_STATS_ID)).lineHeight));
  return (s.top >= headRect(label).bottom - 0.5 ? 1 : 0) + own;
}

/** Writes counted apart: the box's own (its attributes, its text outside the stats), the stats' (the span and its text), the status line's. */
interface Writes {
  readonly box: number;
  readonly stats: number;
  readonly status: number;
}
const NONE: Writes = { box: 0, stats: 0, status: 0 };
/** Counts the DOM writes to the box, its stats and the status line (read with take()). */
function writes(): { take(): Writes; stop(): void } {
  const label = byId(IMMORTAL_ID);
  const stats = byId(IMMORTAL_STATS_ID);
  const status = byId(IMMORTAL_STATUS_ID);
  const log: MutationRecord[] = [];
  const mo = new MutationObserver((rs) => log.push(...rs));
  const all = { attributes: true, childList: true, characterData: true, subtree: true };
  mo.observe(label, all);
  mo.observe(status, all);
  return {
    take() {
      log.push(...mo.takeRecords());
      const n = (f: (r: MutationRecord) => boolean): number => log.filter(f).length;
      const out = { box: n((r) => label.contains(r.target) && !stats.contains(r.target)), stats: n((r) => stats.contains(r.target)), status: n((r) => status.contains(r.target)) };
      log.length = 0;
      return out;
    },
    stop: () => mo.disconnect(),
  };
}

/**
 * The longest readout the dev HUD shows: a dead player (health no lower than 1 less the largest hit, a spit: a dead player
 * takes no more damage), full armor and ammo, the launcher and all three keys; immortal mode off, so its ledger reads 0
 * hits and the real health and armor.
 */
const LONGEST_HUD = hudText({ x: 0, y: 0, z: 0, yaw: 0, yawDeg: 0, health: 1 - SPIT_DAMAGE, armor: ARMOR_MAX, ammo: AMMO_MAX, weapon: 2, keys: Tag.key1 | Tag.key2 | Tag.key3, alive: false, immortal: false, fireCooldown: 0, refill: 0, shot: 0, struck: false, kills: 0, immortalHits: 0, wouldHealth: 1 - SPIT_DAMAGE, wouldArmor: ARMOR_MAX });

/** The measurements written to tests/.out/immortal-geometry.<browser>.json. */
const report: Record<string, unknown>[] = [];
afterAll(async () => {
  await commands.writeFile(`tests/.out/immortal-geometry.${server.browser}.json`, `${report.map((r) => JSON.stringify(r)).join('\n')}\n`);
});

describe('the label, its stats and its announcement', () => {
  const cleanups: (() => void)[] = [];
  afterEach(async () => {
    for (const f of cleanups.splice(0).reverse()) f();
    await restoreFrame();
  });
  async function mount(w = 360, h = 640): Promise<{ page: PageLayout; ui: ImmortalUi }> {
    const page = await mountPage(w, h);
    const ui = mountImmortal(page.view);
    cleanups.push(() => {
      ui.dispose();
      page.dispose();
    });
    return { page, ui };
  }

  it('mounts in #view, hidden while off: IMMORTAL, a line feed and its stats, empty; neither the box nor the stats aria-hidden or a live region (the control: role=status on the stats is caught); the status line role=status, empty, visually hidden but not out of the accessibility tree', async () => {
    const { page } = await mount();
    const label = byId(IMMORTAL_ID);
    const stats = byId(IMMORTAL_STATS_ID);
    const status = byId(IMMORTAL_STATUS_ID);
    expect([label.parentElement, stats.parentElement, status.parentElement]).toEqual([page.view, label, page.view]);
    expect([...label.childNodes].map((n) => [n.nodeName, n.textContent])).toEqual([['#text', IMMORTAL_LABEL], ['#text', '\n'], ['SPAN', '']]);
    expect([label.hidden, shown(label), label.textContent]).toEqual([true, false, `${IMMORTAL_LABEL}\n`]);
    for (const el of [label, stats]) {
      expect([el.getAttribute('aria-hidden'), el.getAttribute('role'), el.getAttribute('aria-live'), liveRegion(el)], el.id).toEqual([null, null, null, false]);
    }
    expect(label.closest('[aria-hidden]'), 'no aria-hidden around it either').toBeNull();
    expect([status.getAttribute('role'), status.textContent, status.hidden, liveRegion(status)]).toEqual(['status', '', false, true]);
    const cs = getComputedStyle(status);
    expect([cs.position, cs.width, cs.height, cs.overflow, cs.whiteSpace, cs.display]).toEqual(['absolute', '1px', '1px', 'hidden', 'nowrap', 'block']);
    expect(cs.clipPath).toBe('inset(50%)');
    // The control.
    stats.setAttribute('role', 'status');
    expect(liveRegion(stats), 'role=status is a live region').toBe(true);
  });

  it('show(true, 0, 100): three lines in its box at the top right of the view, over the stage, IMMORTAL 12 px on an 18 px line and the stats 10 px at a 1.25 pitch at 360 px wide; show(false, …) hides it and clears the stats; the status line says each change', async () => {
    const { page, ui } = await mount();
    ui.show(true, 0, PLAYER_MAX_HEALTH);
    const label = byId(IMMORTAL_ID);
    const stats = byId(IMMORTAL_STATS_ID);
    expect([label.hidden, shown(label), byId(IMMORTAL_STATUS_ID).textContent, label.textContent]).toEqual([false, true, immortalMessage(true), boxText(0, PLAYER_MAX_HEALTH)]);
    expect([linesOf(label), label.innerText], 'three lines').toEqual([3, boxText(0, PLAYER_MAX_HEALTH)]);
    const v = rect(page.view);
    const l = rect(label);
    expect([Math.round(l.top - v.top), Math.round(v.right - l.right)], 'top right, 4 px in').toEqual([4, 4]);
    const cs = getComputedStyle(label);
    expect([cs.position, cs.zIndex, cs.fontSize, cs.lineHeight, cs.whiteSpace, cs.textAlign, cs.color, cs.backgroundColor, cs.borderTopWidth, cs.borderTopStyle, cs.borderTopColor, cs.pointerEvents, cs.userSelect])
      .toEqual(['absolute', '15', '12px', '18px', 'pre', 'start', 'rgb(204, 204, 204)', 'rgb(0, 0, 0)', '1px', 'solid', 'rgb(204, 204, 204)', 'none', 'none']);
    const ss = getComputedStyle(stats);
    expect([ss.display, ss.fontSize, ss.lineHeight, ss.verticalAlign, ss.whiteSpace, ss.color, ss.pointerEvents]).toEqual(['inline-block', '10px', '12.5px', 'baseline', 'pre', 'rgb(204, 204, 204)', 'none']);
    // Over the stage: with pointer events on for the probe, what its centre hits is the box or its stats.
    label.style.pointerEvents = 'auto';
    expect(label.contains(document.elementFromPoint(l.left + l.width / 2, l.top + l.height / 2))).toBe(true);
    ui.show(false, 0, PLAYER_MAX_HEALTH);
    expect([label.hidden, shown(label), byId(IMMORTAL_STATUS_ID).textContent, stats.textContent]).toEqual([true, false, immortalMessage(false), '']);
  });

  it('its text in every state, in both forms: three lines from a viewport 300 px tall, one line below it (the line feeds read as spaces); hidden and empty while off, and cleared at the switch-off', async () => {
    for (const [w, h, lines] of [
      [360, 640, 3],
      [568, 270, 1],
    ] as const) {
      const { ui } = await mount(w, h);
      const label = byId(IMMORTAL_ID);
      const stats = byId(IMMORTAL_STATS_ID);
      ui.show(false, 0, PLAYER_MAX_HEALTH);
      expect([label.hidden, stats.textContent], `${w}x${h}: off`).toEqual([true, '']);
      for (const [hits, health] of STATES) {
        ui.show(true, hits, health);
        const what = `${w}x${h}: ${hits} hits, health ${health}`;
        expect([label.hidden, label.textContent, stats.textContent], what).toEqual([false, boxText(hits, health), immortalStats(hits, health)]);
        expect([linesOf(label), label.innerText], what).toEqual([lines, lines === 3 ? boxText(hits, health) : boxText(hits, health).replaceAll('\n', ' ')]);
      }
      ui.show(false, ...WIDEST);
      expect([label.hidden, stats.textContent, label.textContent], `${w}x${h}: switched off`).toEqual([true, '', `${IMMORTAL_LABEL}\n`]);
      for (const f of cleanups.splice(0).reverse()) f();
    }
  });

  it('left-aligned in a box anchored at the right: as the numbers gain digits the box widens to the left, its text starting at its left edge (inside the 1 px border and 6 px padding), the stats under IMMORTAL starting with it, its right edge 4 px in; in one line the line is the box', async () => {
    for (const [w, h, lines] of [
      [360, 640, 3],
      [1366, 768, 3],
      [2560, 1440, 3],
      [568, 270, 1],
    ] as const) {
      const { page, ui } = await mount(w, h);
      const label = byId(IMMORTAL_ID);
      const stats = byId(IMMORTAL_STATS_ID);
      const v = rect(page.view);
      const widths: number[] = [];
      for (let p = 1; p <= LEDGER_MAX; p *= 10) {
        for (const hits of [p - 1, Math.min(LEDGER_MAX, 10 * p - 1)]) {
          ui.show(true, hits, 1 - hits);
          const l = rect(label);
          const what = `${w}x${h}: ${hits} hits, health ${1 - hits}`;
          expect(linesOf(label), what).toBe(lines);
          expect(tenth(v.right - l.right), `${what}: the right edge`).toBe(4);
          expect(tenth(headRect(label).left - l.left), `${what}: IMMORTAL at the box's left edge`).toBe(7);
          if (lines === 3) expect(tenth(rect(stats).left - l.left), `${what}: the stats under it, at the same edge`).toBe(7);
          else expect(rect(stats).left, `${what}: the stats after IMMORTAL, on its line`).toBeGreaterThan(headRect(label).right);
          widths.push(l.width);
        }
      }
      for (let i = 1; i < widths.length; i++) expect(widths[i], `${w}x${h}: never narrower as the digits grow`).toBeGreaterThanOrEqual((widths[i - 1] ?? 0) - 0.01);
      expect((widths.at(-1) ?? 0) - (widths[0] ?? 0), `${w}x${h}: wider at the cap`).toBeGreaterThan(0);
      for (const f of cleanups.splice(0).reverse()) f();
    }
  });

  it("the font's steps: IMMORTAL 12 px below 1600 CSS px wide, 16 px to 2399 and 20 px from 2400, on a 1.5 line; its stats 9 px under 360, 10 px to 599, 12 px to 1599 and 16 px from 1600, stopping there, at a 1.25 pitch; three lines from 300 px tall, one below", async () => {
    for (const [w, h, imm, st, lines] of [
      [320, 568, 12, 9, 3],
      [359, 640, 12, 9, 3],
      [360, 640, 12, 10, 3],
      [599, 900, 12, 10, 3],
      [600, 900, 12, 12, 3],
      [1366, 768, 12, 12, 3],
      [1599, 900, 12, 12, 3],
      [1600, 900, 16, 16, 3],
      [1920, 1080, 16, 16, 3],
      [2399, 1440, 16, 16, 3],
      [2400, 1440, 20, 16, 3],
      [2560, 1440, 20, 16, 3],
      [3840, 2160, 20, 16, 3],
      [568, 270, 12, 10, 1],
      [1366, 299, 12, 12, 1],
      [1366, 300, 12, 12, 3],
      [1920, 262, 16, 16, 1],
      [2560, 299, 20, 16, 1],
      [2560, 300, 20, 16, 3],
    ] as const) {
      const { ui } = await mount(w, h);
      ui.show(true, ...WIDEST);
      const label = byId(IMMORTAL_ID);
      const cs = getComputedStyle(label);
      const ss = getComputedStyle(byId(IMMORTAL_STATS_ID));
      const what = `${w}x${h}`;
      expect([cs.fontSize, cs.lineHeight, ss.fontSize, ss.lineHeight], what).toEqual([`${imm}px`, `${imm * 1.5}px`, `${st}px`, `${st * 1.25}px`]);
      expect([cs.whiteSpace, linesOf(label)], what).toEqual([lines === 3 ? 'pre' : 'normal', lines]);
      for (const f of cleanups.splice(0).reverse()) f();
    }
  });

  it('under the dialog, the bottom dev bars and the copy fallback, which cover it where they meet it', async () => {
    const { page, ui } = await mount(667, 375);
    ui.show(true, 3, 80);
    const label = byId(IMMORTAL_ID);
    label.style.pointerEvents = 'auto';
    const l = rect(label);
    const hit = (): Element | null => document.elementFromPoint(l.left + l.width / 2, l.top + l.height / 2);
    expect(label.contains(hit()), 'the box').toBe(true);
    // The dialog (z-index 20) covers the whole view.
    const dialog = mountDialog(page.view, { opened: () => {}, closed: () => {}, modalOpen: () => false, keys: [] });
    cleanups.push(() => dialog.dispose());
    expect(byId(DIALOG_ID).contains(hit()), 'the dialog covers it').toBe(true);
    dialog.resume();
    expect(label.contains(hit()), 'closed, the box again').toBe(true);
    // The copy fallback (30) covers the view too.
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
    expect(byId(COPY_FALLBACK_ID).contains(hit()), 'the fallback covers it').toBe(true);
    copy.closeFallback();
    // A bottom dev bar's z-index (25) is above it too: one moved over it covers it.
    const bar = document.createElement('div');
    Object.assign(bar.style, { position: 'absolute', right: '0', top: '0', width: '200px', height: '80px', zIndex: '25' });
    page.view.append(bar);
    expect(hit(), 'a z-index 25 bar covers it').toBe(bar);
    bar.remove();
    expect(label.contains(hit())).toBe(true);
  });

  it('hidden with the shell (the text screen hides the shell)', async () => {
    const { page, ui } = await mount();
    ui.show(true, 3, 80);
    expect(shown(byId(IMMORTAL_ID))).toBe(true);
    expect(page.shell.contains(byId(IMMORTAL_ID))).toBe(true);
    page.shell.setAttribute('hidden', '');
    expect([shown(byId(IMMORTAL_ID)), shown(byId(IMMORTAL_STATS_ID))]).toEqual([false, false]);
  });

  it('on a phone 320 to 414 CSS px wide the box with the widest stats never meets the dev HUD at the top left, more than 8 px clear, even with the longest readout; at the top centre it would (the negative control)', async () => {
    expect(LONGEST_HUD).toBe('DEAD -7 AR 100 AM 200 W2 K123');
    for (const w of [320, 360, 375, 390, 393, 412, 414]) {
      const { ui } = await mount(w, 640);
      mountDebugHud(document);
      cleanups.push(() => document.getElementById(DEBUG_HUD_ID)?.remove());
      const el = byId(DEBUG_HUD_ID);
      el.textContent = LONGEST_HUD;
      ui.show(true, ...WIDEST);
      const label = byId(IMMORTAL_ID);
      expect(label.textContent).toBe(boxText(...WIDEST));
      const what = `${w} px: the HUD ${JSON.stringify(rect(el))}, the box ${JSON.stringify(rect(label))}`;
      expect(meets(rect(el), rect(label)), what).toBe(false);
      const clear = rect(label).left - rect(el).right;
      expect(clear, what).toBeGreaterThan(8);
      report.push({ id: `the dev HUD at ${w}x640`, hud: round(rect(el)), box: round(rect(label)), clear: tenth(clear) });
      // The control: the same box centred at the top.
      Object.assign(label.style, { right: 'auto', left: '50%', transform: 'translateX(-50%)' });
      expect(meets(rect(el), rect(label)), `${what}, centred`).toBe(true);
      for (const f of cleanups.splice(0).reverse()) f();
    }
  });

  it('show() writes only on a change, counted apart: the box and the status line once a toggle; the stats once a change of the numbers while on and once, cleared, at the switch-off; nothing while off or for a call that changes nothing; writing the same text again would count (the controls)', async () => {
    const { ui } = await mount();
    const w = writes();
    cleanups.push(() => w.stop());
    const stats = byId(IMMORTAL_STATS_ID);
    for (let i = 0; i < 100; i++) ui.show(false, 0, PLAYER_MAX_HEALTH);
    expect(w.take(), 'off at mount: 100 calls, no write').toEqual(NONE);
    for (let i = 0; i < 100; i++) ui.show(true, 0, PLAYER_MAX_HEALTH);
    expect(w.take(), 'on: one write each').toEqual({ box: 1, stats: 1, status: 1 });
    expect(stats.textContent).toBe(immortalStats(0, PLAYER_MAX_HEALTH));
    for (const [hits, health] of [
      [1, 94],
      [2, 94],
      [2, 86],
    ] as const) {
      for (let i = 0; i < 100; i++) ui.show(true, hits, health);
      expect(w.take(), `${hits} hits, health ${health}: the stats once, nothing else`).toEqual({ ...NONE, stats: 1 });
      expect(stats.textContent).toBe(immortalStats(hits, health));
    }
    for (let i = 0; i < 100; i++) ui.show(false, 2, 86);
    expect(w.take(), 'off: hidden, its message and the stats cleared, once each').toEqual({ box: 1, stats: 1, status: 1 });
    expect([byId(IMMORTAL_ID).hidden, byId(IMMORTAL_STATUS_ID).textContent, stats.textContent]).toEqual([true, immortalMessage(false), '']);
    for (let i = 0; i < 100; i++) ui.show(false, 3 + i, 80 - i);
    expect(w.take(), 'off: whatever the numbers, no write').toEqual(NONE);
    ui.show(true, 2, 86);
    expect(w.take(), 'on again with the numbers of the last stint: its own write').toEqual({ box: 1, stats: 1, status: 1 });
    expect(stats.textContent).toBe(immortalStats(2, 86));
    for (let i = 0; i < 100; i++) ui.show(i % 2 === 1, 2, 86);
    expect(w.take(), '50 changes each way').toEqual({ box: 100, stats: 100, status: 100 });
    // The controls: the same text written again is counted, so a show() that rewrote it on every call would be caught.
    stats.textContent = immortalStats(2, 86);
    expect(w.take(), 'the same stats again is a write').toEqual({ ...NONE, stats: 1 });
    byId(IMMORTAL_STATUS_ID).textContent = immortalMessage(true);
    expect(w.take(), 'the same message again is a write').toEqual({ ...NONE, status: 1 });
  });

  it('dispose() removes the box, its stats and the status line', async () => {
    const { ui } = await mount();
    ui.dispose();
    expect([IMMORTAL_ID, IMMORTAL_STATS_ID, IMMORTAL_STATUS_ID].map((id) => document.getElementById(id))).toEqual([null, null, null]);
  });
});

interface Case {
  readonly id: string;
  readonly w: number;
  readonly h: number;
  readonly dpr: number;
  /** The grid the case must be (cols x rows), where it is named. */
  readonly grid?: string;
}

/**
 * The views: every layout preset at its CSS size, the pins, the 1280x720 e2e page, the 9- and 10-row grids at scale 1
 * and 2 (with production's strip: 113x9 at 680x150 and at 1366x235), short views at 16 and 20 px down to 3 rows, 4K at
 * dpr 1 and 2, and a 39-column view.
 */
const CASES: readonly Case[] = [
  ...Object.entries(LAYOUT_PRESETS).map(([id, p]): Case => ({ id, w: Math.floor(p.devW / p.dpr), h: Math.floor(p.devH / p.dpr), dpr: p.dpr })),
  { id: '320x569 at dpr 1.5', w: 320, h: 569, dpr: 1.5 },
  { id: '360x640 at dpr 1.5', w: 360, h: 640, dpr: 1.5 },
  { id: '640x360 at dpr 1.5', w: 640, h: 360, dpr: 1.5 },
  { id: 'the folded Fold, 280x653 at dpr 3', w: 280, h: 653, dpr: 3 },
  { id: '568x320 at dpr 2', w: 568, h: 320, dpr: 2 },
  { id: '568x270 at dpr 2', w: 568, h: 270, dpr: 2 },
  { id: '568x262 at dpr 2', w: 568, h: 262, dpr: 2 },
  { id: 'the e2e page, 1280x720', w: 1280, h: 720, dpr: 1 },
  { id: '680x150, 113x9 at scale 1', w: 680, h: 150, dpr: 1, grid: '113x9' },
  { id: '640x150, 106x9 at scale 1', w: 640, h: 150, dpr: 1, grid: '106x9' },
  { id: '680x160, 113x10 at scale 1', w: 680, h: 160, dpr: 1, grid: '113x10' },
  { id: '680x170', w: 680, h: 170, dpr: 1 },
  { id: '640x170', w: 640, h: 170, dpr: 1 },
  { id: '1366x216', w: 1366, h: 216, dpr: 1 },
  { id: '1366x235, 113x9 at scale 2', w: 1366, h: 235, dpr: 1, grid: '113x9' },
  { id: '1366x262', w: 1366, h: 262, dpr: 1 },
  { id: '1280x262', w: 1280, h: 262, dpr: 1 },
  { id: '1366x276', w: 1366, h: 276, dpr: 1 },
  { id: '1366x290', w: 1366, h: 290, dpr: 1 },
  { id: '1366x300', w: 1366, h: 300, dpr: 1 },
  { id: '1600x300', w: 1600, h: 300, dpr: 1 },
  { id: '1920x262', w: 1920, h: 262, dpr: 1 },
  { id: '2400x300', w: 2400, h: 300, dpr: 1 },
  { id: '2560x262', w: 2560, h: 262, dpr: 1 },
  { id: '2560x300', w: 2560, h: 300, dpr: 1 },
  { id: '2560x330', w: 2560, h: 330, dpr: 1 },
  { id: '2560x400', w: 2560, h: 400, dpr: 1 },
  { id: '3840x262', w: 3840, h: 262, dpr: 1 },
  { id: '4K at dpr 1, 3840x2160', w: 3840, h: 2160, dpr: 1 },
  { id: '4K at dpr 2, 1920x1080', w: 1920, h: 1080, dpr: 2 },
  { id: 'a 39-column view, 234x500', w: 234, h: 500, dpr: 1 },
];

/** The grid's cell boxes in CSS px (the stage at `st`, device px over dpr), and what the box must stay clear of. */
interface Scene {
  readonly L: Layout;
  /** Each weapon's box at its size (none where no size fits). */
  readonly weapons: readonly { readonly weapon: number; readonly box: Box }[];
  /** The aim mark's two cells and the aim cells between them. */
  readonly aim: readonly Box[];
  /** The warning slots' edge-mark cells, slot by slot, in the last column (the box's side) and the first. */
  readonly marks: readonly { readonly slot: number; readonly box: Box }[];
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
  const marks = Array.from({ length: WARN_MAX }, (_, slot) => [
    { slot, box: cell(L.cols - 1, edgeMarkRow(L.rows, slot)) },
    { slot, box: cell(0, edgeMarkRow(L.rows, slot)) },
  ]).flat();
  return { L, weapons, aim, marks, centre: { x: st.left + st.width / 2, y: st.top + st.height / 2 } };
}

/** The most kills a level can hold (every thing but the player's start a creature), and the longest out text (a gun in hand). */
const MOST_KILLS = LEVEL_MAX_THINGS - 1;
const LONGEST_AMMO = AMMO_OUT + 5;

describe("geometry: with the widest stats, three lines from 300 px tall and one below, its text in every state in that form; the box never meets the kill counter, the out-of-ammo signal, the weapon, the aim mark or the centre, and clears the edge marks on every grid of 9 rows or more; its colours neutral", () => {
  const cleanups: (() => void)[] = [];
  afterEach(async () => {
    for (const f of cleanups.splice(0).reverse()) f();
    await restoreFrame();
  });

  /** The page at `c`'s size with production's strip, IMMORTAL with the widest stats, the kill counter and the out-of-ammo signal at their longest, #hint as main.ts would set it. */
  async function measure(c: Case): Promise<{ page: PageLayout; immortal: ImmortalUi; sc: Scene; imm: Box; kills: Box; ammo: Box }> {
    const page = await mountPage(c.w, c.h);
    const strip = mountLegend(page.legend, [{ kind: 'player', entries: playerLegend({ gameKeys: true }) }]);
    const immortal = mountImmortal(page.view);
    const status = mountStatus(page.view, page.hint);
    cleanups.push(() => {
      status.dispose();
      immortal.dispose();
      strip.dispose();
      page.dispose();
    });
    status.show(MOST_KILLS, LONGEST_AMMO);
    immortal.show(true, ...WIDEST);
    const sc = sceneOf(page, c.dpr);
    if (sc.L.hint) {
      page.hint.hidden = false;
      await until(() => page.view.style.getPropertyValue('--status-bottom') === `${rect(page.hint).height + 4}px`, `${c.id}: the hint measured`);
    } else await frames();
    return { page, immortal, sc, imm: box(rect(byId(IMMORTAL_ID))), kills: box(rect(byId(KILLS_ID))), ammo: box(rect(byId(AMMO_ID))) };
  }

  for (const c of CASES) {
    it(`${c.id}: ${c.w}x${c.h} CSS px, dpr ${c.dpr}`, async () => {
      const { page, immortal, sc, imm, kills, ammo } = await measure(c);
      const label = byId(IMMORTAL_ID);
      const grid = `${sc.L.cols}x${sc.L.rows}`;
      if (c.grid !== undefined) expect(grid, 'the grid').toBe(c.grid);
      const what = `${c.id} (${grid}, scale ${sc.L.s}): the box ${JSON.stringify(round(imm))}`;
      const lines = c.h >= 300 ? 3 : 1;
      expect([label.textContent, linesOf(label)], what).toEqual([boxText(...WIDEST), lines]);
      const v = box(rect(page.view));
      expect(imm.left >= v.left && imm.right <= v.right && imm.top >= v.top && imm.bottom <= v.bottom, `${what}: inside the view`).toBe(true);
      const clashes: string[] = [];
      if (meets(imm, kills)) clashes.push('the kill counter');
      if (meets(imm, ammo)) clashes.push('the out-of-ammo signal');
      for (const w of sc.weapons) if (meets(imm, w.box)) clashes.push(`weapon ${w.weapon} ${JSON.stringify(round(w.box))}`);
      for (const a of sc.aim) if (meets(imm, a)) clashes.push(`aim ${JSON.stringify(round(a))}`);
      if (sc.centre.x > imm.left && sc.centre.x < imm.right && sc.centre.y > imm.top && sc.centre.y < imm.bottom) clashes.push('the centre');
      if (sc.L.rows >= 9) for (const m of sc.marks) if (meets(imm, m.box)) clashes.push(`slot ${m.slot}'s edge mark ${JSON.stringify(round(m.box))}`);
      expect(clashes, what).toEqual([]);
      for (const el of [label, byId(IMMORTAL_STATS_ID)]) for (const col of coloursOf(el)) expect(neutral(col), `${what}: ${el.id} ${col}`).toBe(true);
      // Its text in every state, in this view's form, the box 4 px in from the view's top right whatever its width.
      for (const [hits, health] of STATES) {
        immortal.show(true, hits, health);
        const l = rect(label);
        const state = `${what}: ${hits} hits, health ${health}`;
        expect([label.textContent, linesOf(label), label.innerText], state).toEqual([boxText(hits, health), lines, lines === 3 ? boxText(hits, health) : boxText(hits, health).replaceAll('\n', ' ')]);
        expect([tenth(l.top - v.top), tenth(v.right - l.right)], `${state}: 4 px in`).toEqual([4, 4]);
      }
      const rel = (b: Box): number[] => round({ left: b.left - v.left, top: b.top - v.top, right: b.right - v.left, bottom: b.bottom - v.top });
      const markGap = Math.min(...sc.marks.filter((m) => m.slot === 0).map((m) => gap(imm, m.box)));
      report.push({
        id: c.id,
        css: [c.w, c.h],
        dpr: c.dpr,
        grid: `${grid} s${sc.L.s}`,
        fonts: [getComputedStyle(label).fontSize, getComputedStyle(byId(IMMORTAL_STATS_ID)).fontSize],
        lines: linesOf(label),
        box: rel(imm),
        colShare: tenth((100 * (imm.right - imm.left)) / ((sc.L.cols * sc.L.cellW) / c.dpr)),
        slot0MarkGap: tenth(markGap),
        labelsGap: [tenth(gap(imm, kills)), tenth(gap(imm, ammo))],
        weaponGap: sc.weapons.length === 0 ? null : tenth(Math.min(...sc.weapons.map((w) => gap(imm, w.box)))),
      });
    });
  }

  it("the negative control: the three lines forced on the 113x9 grid at scale 1 (680x150) reach slot 0's edge mark", async () => {
    const c = CASES.find((k) => k.id.startsWith('680x150'));
    if (c === undefined) throw new Error('no 680x150 view');
    const { sc, imm } = await measure(c);
    const mark = sc.marks.find((m) => m.slot === 0)?.box;
    if (mark === undefined) throw new Error("no slot 0's mark");
    expect(meets(imm, mark), 'one line: clear').toBe(false);
    byId(IMMORTAL_ID).style.whiteSpace = 'pre';
    const forced = box(rect(byId(IMMORTAL_ID)));
    expect(linesOf(byId(IMMORTAL_ID))).toBe(3);
    expect(meets(forced, mark), `three lines ${JSON.stringify(round(forced))}, the mark ${JSON.stringify(round(mark))}`).toBe(true);
    report.push({ id: 'the three lines forced at 680x150', box: round(forced), height: tenth(forced.bottom - forced.top), slot0MarkTop: tenth(mark.top - rect(byId('view')).top) });
  });

  it('the negative control: the box styled #f00 is caught by the neutral check', async () => {
    const c = CASES.find((k) => k.id === 'desktop-1366');
    if (c === undefined) throw new Error('no desktop-1366');
    await measure(c);
    const label = byId(IMMORTAL_ID);
    expect([label, byId(IMMORTAL_STATS_ID)].flatMap(coloursOf).every(neutral)).toBe(true);
    label.style.color = '#f00';
    expect(coloursOf(label).every(neutral)).toBe(false);
    expect(coloursOf(byId(IMMORTAL_STATS_ID)).every(neutral), 'the stats take the colour').toBe(false);
  });
});

describe('main.ts shows the sim state, never the keydown (?agent=1&lockstep=1)', () => {
  let page: PageLayout;
  const hook = (): GlyphHook => {
    const g = window.__glyph;
    if (g === undefined) throw new Error('no window.__glyph');
    return g;
  };
  const sessionOf = (g: GlyphHook): Session => {
    const s = g.session;
    if (s === null) throw new Error('no Session');
    return s;
  };
  const TOGGLE: TickIntent = { ...IDLE_INTENT, toggleImmortal: 1 };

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

  it('it is mounted in #view at boot, hidden, its stats and its status line empty; the dev HUD is clear of it', () => {
    const label = byId(IMMORTAL_ID);
    expect([label.parentElement, byId(IMMORTAL_STATS_ID).parentElement, byId(IMMORTAL_STATUS_ID).parentElement]).toEqual([page.view, label, page.view]);
    expect([label.hidden, byId(IMMORTAL_STATS_ID).textContent, byId(IMMORTAL_STATUS_ID).textContent]).toEqual([true, '', '']);
    label.hidden = false;
    expect(meets(rect(byId(DEBUG_HUD_ID)), rect(label))).toBe(false);
    label.hidden = true;
  });

  it("a toggle through the agent's clock shows it on that tick's frame with 0 hits and the health at the switch-on (94, after tick 16's mortal hit); each later hit writes the stats once, on its own frame (ticks 74 and 106); a held toggle and idle frames write nothing; the next toggle hides it and clears the stats, the real health the switch-on's; on again, 0 hits and the real health", () => {
    const g = hook();
    g.start();
    expect(g.clock.paused).toBe(false);
    const w = writes();
    const label = byId(IMMORTAL_ID);
    const switchOn = PLAYER_MAX_HEALTH - GUNNER_DAMAGE;
    try {
      expect(g.clock.advance(30)).toBe(30);
      expect(w.take(), 'idle frames').toEqual(NONE);
      expect(sessionOf(g).state().player.health, "tick 16's mortal hit").toBe(switchOn);
      expect(g.clock.advance(1, TOGGLE)).toBe(1);
      expect([sessionOf(g).tick, sessionOf(g).immortal, label.hidden, byId(IMMORTAL_STATUS_ID).textContent, label.textContent]).toEqual([31, true, false, immortalMessage(true), boxText(0, switchOn)]);
      expect(w.take(), 'the toggle').toEqual({ box: 1, stats: 1, status: 1 });
      // 60 ticks of the toggle held, then 30 idle: the stats follow the Session on every frame, written only when they change.
      const changes: (readonly [number, string])[] = [];
      let last = immortalStats(0, switchOn);
      for (let k = 0; k < 90; k++) {
        expect(g.clock.advance(1, k < 60 ? TOGGLE : IDLE_INTENT)).toBe(1);
        const s = sessionOf(g);
        const now = immortalStats(s.immortalHits, s.wouldHealth);
        expect([s.immortal, label.hidden, label.textContent], `tick ${s.tick}`).toEqual([true, false, `${IMMORTAL_LABEL}\n${now}`]);
        expect(w.take(), `tick ${s.tick}: the stats written only when a number changes`).toEqual({ ...NONE, stats: now === last ? 0 : 1 });
        expect(s.state().player.health, `tick ${s.tick}: the real health stays the switch-on's`).toBe(switchOn);
        if (now !== last) changes.push([s.tick, now]);
        last = now;
      }
      expect(changes, 'a spit on tick 74, gunner 1 on tick 106').toEqual([
        [74, immortalStats(1, switchOn - SPIT_DAMAGE)],
        [106, immortalStats(2, switchOn - SPIT_DAMAGE - GUNNER_DAMAGE)],
      ]);
      expect(g.clock.advance(1, TOGGLE)).toBe(1);
      const off = sessionOf(g);
      expect([off.tick, off.immortal, label.hidden, byId(IMMORTAL_STATUS_ID).textContent, byId(IMMORTAL_STATS_ID).textContent, label.textContent]).toEqual([122, false, true, immortalMessage(false), '', `${IMMORTAL_LABEL}\n`]);
      expect([off.state().player.health, off.immortalHits, off.wouldHealth], "off: the switch-on's real health; the ledger 0").toEqual([switchOn, 0, switchOn]);
      expect(w.take(), 'toggled off: hidden, the message, the stats cleared').toEqual({ box: 1, stats: 1, status: 1 });
      // On again a tick later: 0 hits and the real health.
      expect(g.clock.advance(1)).toBe(1);
      expect(w.take(), 'off, idle').toEqual(NONE);
      expect(g.clock.advance(1, TOGGLE)).toBe(1);
      const again = sessionOf(g);
      expect([again.tick, again.immortal, label.hidden, label.textContent]).toEqual([124, true, false, boxText(0, again.state().player.health)]);
      expect(again.state().player.health).toBe(switchOn);
      expect(w.take(), 'on again').toEqual({ box: 1, stats: 1, status: 1 });
      // And off, so the cases below find the mode off (a dead player's toggle needs a mortal player).
      expect(g.clock.advance(1)).toBe(1);
      expect(g.clock.advance(1, TOGGLE)).toBe(1);
      expect([sessionOf(g).immortal, label.hidden, byId(IMMORTAL_STATS_ID).textContent]).toEqual([false, true, '']);
      expect(w.take(), 'off again').toEqual({ box: 1, stats: 1, status: 1 });
    } finally {
      w.stop();
    }
  });

  it("a Shift+I keydown shows nothing by itself: the agent's intents (advance(n), advance(n, intent)) never take the keyboard's latch", () => {
    const g = hook();
    window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyI', key: 'I', shiftKey: true, bubbles: true, cancelable: true }));
    expect(g.clock.advance(5)).toBe(5);
    expect([g.session?.immortal, byId(IMMORTAL_ID).hidden, byId(IMMORTAL_STATS_ID).textContent]).toEqual([false, true, '']);
  });

  it("a dead player's toggle shows nothing", () => {
    const g = hook();
    for (let i = 0; i < 100 && g.session?.state().player.alive === true; i++) g.clock.advance(60);
    expect(g.session?.state().player.alive, 'the player died').toBe(false);
    const w = writes();
    try {
      expect(g.clock.advance(1, TOGGLE)).toBe(1);
      expect([g.session?.immortal, byId(IMMORTAL_ID).hidden, byId(IMMORTAL_STATS_ID).textContent]).toEqual([false, true, '']);
      expect(w.take()).toEqual(NONE);
    } finally {
      w.stop();
    }
  });
});
