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
//   bottom left, stacked over the counter: left-aligned with it (4 px in) and
//   4 px above its top, so the map in the view's lower-right corner
//   (render/map-plate.ts, at the user's request, before Stage 2) has that
//   corner to itself. Its lines centred; aria-hidden, hidden while off and
//   dead. Its status line, #glyph-ammo-status, a visually hidden role=status
//   line, writes what the rule says, by dry spell; the refill's out to low
//   never hides the box. Placed once, at mount, through the CSSOM: no style
//   attribute is ever set (the built page's CSP), and no frame writes either
//   label's style.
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
//   4 px, so the counter sits just above it while it shows and the signal just
//   above the counter, the two rising together; they follow its text when it
//   re-wraps, and are 4 px in again when it hides.
// - Geometry, with the longest texts (OUT OF AMMO's three lines, or its one
//   line on a short view, and the most kills a level can hold, four digits)
//   and IMMORTAL with its widest stats (immortal mode's ledger at its cap,
//   render/hit-record.ts LEDGER_MAX) at every layout preset, the pins (320x569,
//   360x640 and 640x360 at dpr 1.5, the folded Fold 280x653 at dpr 3, 568x320
//   and 568x270 at dpr 2), the 9- and 10-row grids (113x9 and 113x10 at scale
//   2, 106x9 and 113x10 at scale 1), the 5-row 2560x262 view and a 39-column
//   view: neither label meets the map's square (render/map-plate.ts mapRect,
//   placed as the Session places it), the weapon's widest footprint, the aim
//   mark or the aim cells, the view's centre, an edge-mark cell on a grid of 9
//   rows or more (the envelope IMMORTAL's box keeps too), #hint, the other label
//   or IMMORTAL; the signal, in every state it shows, sits above the counter,
//   at least 2 px from it and left-aligned with it; under 300 px tall each is
//   one line, and from there the signal shows its three. One measured
//   exception, on every 9-row grid at scale 1 (stages 108 to 119 px tall):
//   the two labels take 44 px from the view's bottom at 12 px (40 with no gap
//   between them) and the rows under the edge marks' rows hold 39 to 50, so
//   the signal's top reaches into slot 2's mark cell in column 0, and only
//   there: at most 8 px with 12 px text, on a stage 108 px tall (640x144), 5 px
//   at 640x150, and at most 3 px with 10 px text (pinned at ten widths from 360
//   to 1199 px wide, every height). Out of scope there: views narrower than the
//   device matrix (under 360 px), grids under 9 rows, and the 9-row grids under
//   452 px wide, where the one-line signal meets the weapons' footprints (as
//   it did at the bottom right below 438 px, before the map). Negative
//   controls: the signal put back at the bottom right (right 4 px, its bottom
//   the counter's) meets the map's square on the 393x851 phone; the folded Fold
//   at 12 px meets the launcher; the signal at the top centre meets the centre
//   on the 106x9 stage. The ?record=1 bar (dev and preview builds, bottom
//   right) meets neither label. The rects, the cells they cover and each font
//   step's worst window are written to tests/.out/status-geometry.<browser>.json.
// - Flash by area: the three labels' largest summed area inside any 341x256
//   CSS px window (WCAG's 10° field, as the flash checker reads it,
//   tuning.ts FLASH_WINDOW_CSS_W and _H) stays under 21,824 CSS px² (G176's
//   single-event area, FLASH_AREA_CSS_PX2) at every view above and on the
//   short and tall views at 16 and 20 px (1920x262 to 3840x262, 1600x300 to
//   2560x400), where IMMORTAL's box at the top right and the signal at the
//   bottom left never share a window. Computed exactly: the area inside a
//   window is bilinear between the windows whose edges meet a label's edges,
//   so the largest is at one of those. The reasons and the controls: at
//   desktop-2560 the labels' plain sum is over 21,824 though no window holds
//   all three; IMMORTAL's stats uncapped (20 px on IMMORTAL's own 1.5 pitch)
//   beside the signal put back at the bottom right, the pair the stats' cap
//   was made for, put more than 21,824 in one window at 2560x300; and two
//   labels a window apart are seen together, one pixel further apart not.
// - The top line (R22's stand-in for #4's HUD, at the user's request: the
//   player dies and the card says so; one full line in every build, at the
//   user's request of 2026-12-03, in place of the HP counter and the dev-only
//   debug line): #glyph-health, HP h AR a AM m Wn K123, styled as the kill
//   counter, its font the labels' up to 16 px (9, 10, 12 and 16 px, and 16
//   from 2400 px wide, where the others' is 20), at the view's top left, 4 px
//   in and 4 px down in every build. A plain element, never announced
//   (negative control: role=status is caught); neutral colours (negative
//   control: #f00 is caught), through every palette row too; showLine() writes
//   only on a change of any of its five numbers. With its widest text (HP 100
//   AR 100 AM 200 W4 K123), on every view above, it is one line and meets no
//   map, weapon, aim mark, centre, edge mark, #hint or other label, nor
//   IMMORTAL at its widest, with one measured exception the user accepted on
//   2026-12-04: under NARROW_LINE_W CSS px wide (narrower than every phone in
//   the device matrix; the 39-column view, 236x420, where #hint asks to rotate
//   or enlarge), while immortal mode is on, it may reach into IMMORTAL's box,
//   at most LINE_REACH px at their widest texts (16.98 px in WebKit, 10.66 in
//   Chromium; 17 and 10.6 on the design page, from boxes rounded to a tenth),
//   and at the start text it does not meet it (1.56 px apart in WebKit).
//   Narrower than 236 px, where #hint still asks to rotate or enlarge, the
//   line stays and the box moves left with the view's right edge, so the reach
//   grows by 1 px for each CSS px narrower (about 23 px in WebKit and 16.7 in
//   Chromium at 230x420, 6 px more than at 236x420, which the test pins), and
//   from 234 px wide in WebKit (about 228 in Chromium) even the start text
//   meets the box. From NARROW_LINE_W px wide it keeps clear by as much as
//   measured: the folded Fold 27 px or more, phones from 320 to 414 px 67 px
//   or more (tests/gl/immortal.browser.test.ts). The flash bound counts it
//   with the three.
// - main.ts mounts them in #view at boot, after IMMORTAL, and shows the
//   Session's kills and ammo state on every frame it uploads: with
//   ?agent=1&lockstep=1, a scripted kill shows on that tick's frame, LOW AMMO at
//   5 rounds and OUT OF AMMO at 0 on theirs, no frame writes either label's
//   style, the labels follow #hint when its text re-wraps at a width that keeps
//   the grid, and through resizes that change the grid's rows the signal never
//   meets the square of the map the Session draws (Session.map).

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
  lineText,
  SAID_NONE,
  statusSaid,
  statusSays,
} from '../../src/core/input/status.ts';
import { LAYOUT_PRESETS } from '../../src/core/layout/presets.ts';
import { solveLayout, type Layout } from '../../src/core/layout/solve.ts';
import { LEVEL_MAX_THINGS } from '../../src/core/level/format.ts';
import { KEY_MASK } from '../../src/core/render/contracts.ts';
import { LEDGER_MAX } from '../../src/core/render/hit-record.ts';
import { createMapRect, mapRect } from '../../src/core/render/map-plate.ts';
import { createIntentRecorder } from '../../src/core/replay/recorder.ts';
import { IDLE_INTENT, type TickIntent } from '../../src/core/sim/input.ts';
import { AMMO_MAX, ARMOR_MAX, FLASH_AREA_CSS_PX2, FLASH_WINDOW_CSS_H, FLASH_WINDOW_CSS_W, KEY_TURN_BAM_PER_TICK, PLAYER_MAX_HEALTH, PLAYER_START_AMMO, WARN_MAX } from '../../src/core/tuning.ts';
import { aimMarkCells } from '../../src/core/typeset/aim.ts';
import { edgeMarkRow } from '../../src/core/typeset/edge-mark.ts';
import { WEAPON_PIECES, WEAPON_SIZES, weaponSize } from '../../src/core/typeset/weapon.ts';
import type { GlyphHook } from '../../src/web/agent-hook.ts';
import { mountReplayUi, REPLAY_UI_ID } from '../../src/web/replay-ui.ts';
import { COPY_FALLBACK_ID, mountCopy } from '../../src/web/ui/copy.ts';
import { DIALOG_ID, mountDialog } from '../../src/web/ui/dialog.ts';
import { IMMORTAL_ID, IMMORTAL_STATS_ID, mountImmortal, type ImmortalUi } from '../../src/web/ui/immortal.ts';
import { mountLegend } from '../../src/web/ui/legend.ts';
import { AMMO_ID, AMMO_STATUS_ID, HEALTH_ID, KILLS_ID, mountStatus, type StatusUi } from '../../src/web/ui/status.ts';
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
/** The top line's widest numbers: full health, armor and ammo, the bomb (one digit, as every weapon) and all three keys. */
const WIDEST_LINE = [PLAYER_MAX_HEALTH, ARMOR_MAX, AMMO_MAX, 4, KEY_MASK] as const;
/** The top line at the start: full health, no armor, the starting rounds, the rifle, no key. */
const START_LINE = [PLAYER_MAX_HEALTH, 0, PLAYER_START_AMMO, 1, 0] as const;
/**
 * The measured exception the user accepted on 2026-12-04: under this many CSS px wide (narrower than every phone in the
 * device matrix), and only while immortal mode is on, the widest top line may reach into IMMORTAL's widest box.
 */
const NARROW_LINE_W = 254;
/**
 * How far, in CSS px, at most, on the views the cases hold (236 px wide and up): the reach the user accepted, the most
 * measured, at 236x420 (16.98 px in WebKit and 10.66 in Chromium, to the layout's 1/64 px; 17 and 10.6 on the design
 * page, from boxes rounded to a tenth). Narrower than 236 px, where #hint still asks to rotate or enlarge, the reach
 * grows by 1 px for each CSS px narrower (about 23 px in WebKit and 16.7 in Chromium at 230x420), and from 234 px wide
 * in WebKit (about 228 in Chromium) even the start text meets the box.
 */
const LINE_REACH = 17;
/** The least room the widest top line keeps from IMMORTAL's widest box on the folded Fold (280 px wide; Chromium 33.3), as measured and accepted. */
const FOLD_CLEAR = 27;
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

  it('the counter at the bottom left of the view, 4 px in, and the signal stacked over it, left-aligned with it and 4 px above it, over the stage; their boxes and fonts', async () => {
    const { page, ui } = await mount();
    ui.show(12, AMMO_OUT + 4);
    const v = rect(page.view);
    const k = rect(byId(KILLS_ID));
    const a = rect(byId(AMMO_ID));
    expect([k.left - v.left, v.bottom - k.bottom].map(Math.round), 'the counter: bottom left, 4 px in').toEqual([4, 4]);
    expect([a.left - v.left, k.top - a.bottom].map(Math.round), 'the signal: 4 px in from the left, as the counter, and 4 px over its top').toEqual([4, 4]);
    expect(a.left, 'left-aligned with the counter').toBeCloseTo(k.left, 1);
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

  it("placed once, at mount, through the CSSOM: no style attribute is set (the built page's CSP refuses one) while they mount, show every state, follow #hint and go, and across 60 frames of show() with the signal up nothing writes either label or the view's style; a style attribute set is caught (the control)", async () => {
    const setAttribute = Element.prototype.setAttribute;
    const named: string[] = [];
    Element.prototype.setAttribute = function (this: Element, name: string, value: string): void {
      named.push(name.toLowerCase());
      setAttribute.call(this, name, value);
    };
    try {
      const { page, ui } = await mount(236, 420);
      for (const s of STATES) ui.show(3, s);
      ui.show(3, LONGEST);
      page.hint.hidden = false;
      await until(() => page.view.style.getPropertyValue('--status-bottom') === `${rect(page.hint).height + 4}px`, 'the hint measured');
      const w = writes([KILLS_ID, AMMO_ID, AMMO_STATUS_ID]);
      const view = new MutationObserver(() => {});
      view.observe(page.view, { attributes: true, attributeFilter: ['style'] });
      for (let f = 0; f < 60; f++) {
        ui.show(3, LONGEST);
        await new Promise((r) => requestAnimationFrame(r));
      }
      const none = { [KILLS_ID]: { text: 0, attr: 0 }, [AMMO_ID]: { text: 0, attr: 0 }, [AMMO_STATUS_ID]: { text: 0, attr: 0 } };
      expect(w.take(), '60 frames, the same state: no write to either label or the status line').toEqual(none);
      expect(view.takeRecords(), "60 frames: no write to the view's style (--status-bottom)").toEqual([]);
      w.stop();
      view.disconnect();
      ui.dispose();
      expect(named.filter((n) => n === 'style'), `no style attribute among those set: ${named.join(', ')}`).toEqual([]);
      expect(named, 'the attributes they set').toEqual(expect.arrayContaining(['aria-hidden', 'role']));
      // The control: a style attribute set through setAttribute is seen.
      document.createElement('div').setAttribute('style', 'left: 4px');
      expect(named.filter((n) => n === 'style')).toEqual(['style']);
    } finally {
      Element.prototype.setAttribute = setAttribute;
    }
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

  it('above #hint: --status-bottom is its height + 4 px while it shows, the counter just above it and the signal just above the counter, the two rising together and following its text when it re-wraps in a narrower view, and 4 px again once it hides', async () => {
    const { page, ui } = await mount(236, 420);
    ui.show(MOST_KILLS, LONGEST);
    const v = rect(page.view);
    /** The signal over the counter: its bottom 4 px over the counter's top, its left the counter's. */
    const stacked = (what: string): void => {
      const k = rect(byId(KILLS_ID));
      const a = rect(byId(AMMO_ID));
      expect([a.bottom, a.left], `${what}: the signal over the counter`).toEqual([expect.closeTo(k.top - 4, 1), expect.closeTo(k.left, 1)]);
    };
    const above = (): void => {
      const h = rect(page.hint);
      expect(rect(byId(KILLS_ID)).bottom, 'the counter over #hint').toBeCloseTo(h.top - 4, 1);
      stacked('over #hint');
    };
    await frames();
    expect(page.view.style.getPropertyValue('--status-bottom') || '4px', 'hidden: 4 px in').toBe('4px');
    expect(rect(byId(KILLS_ID)).bottom).toBeCloseTo(v.bottom - 4, 1);
    stacked('the hint hidden');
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

  it("the font's steps: 9 px under 360 CSS px wide, 10 px to 599, 12 px to 1599, 16 px to 2399, 20 px from 2400; IMMORTAL's font is the labels' from 1600 px wide and 12 px below that; the top line's the labels' up to 16 px, where it stops", async () => {
    for (const [w, h, labels, imm, line] of [
      [320, 568, '9px', '12px', '9px'],
      [359, 640, '9px', '12px', '9px'],
      [360, 640, '10px', '12px', '10px'],
      [599, 900, '10px', '12px', '10px'],
      [600, 900, '12px', '12px', '12px'],
      [1366, 768, '12px', '12px', '12px'],
      [1599, 900, '12px', '12px', '12px'],
      [1600, 900, '16px', '16px', '16px'],
      [1920, 1080, '16px', '16px', '16px'],
      [2399, 1440, '16px', '16px', '16px'],
      [2400, 1440, '20px', '20px', '16px'],
      [2560, 1440, '20px', '20px', '16px'],
    ] as const) {
      const { ui, immortal } = await mount(w, h);
      ui.show(1, AMMO_LOW);
      ui.showLine(...WIDEST_LINE);
      immortal.show(true, ...WIDEST_STATS);
      const fonts = [KILLS_ID, AMMO_ID, IMMORTAL_ID, HEALTH_ID].map((id) => getComputedStyle(byId(id)).fontSize);
      expect(fonts, `${w} px wide`).toEqual([labels, labels, imm, line]);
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

describe('the top line (#glyph-health)', () => {
  it('its id; mounted in #view, before the kill counter, a plain element: no role, no aria-live, not aria-hidden; role=status is caught (the control)', async () => {
    const { page, ui } = await mount();
    const hp = byId(HEALTH_ID);
    expect(HEALTH_ID).toBe('glyph-health');
    expect(hp.parentElement).toBe(page.view);
    const kids = [...page.view.children];
    expect(kids.indexOf(hp)).toBeLessThan(kids.indexOf(byId(KILLS_ID)));
    ui.showLine(...START_LINE);
    expect([hp.textContent, shown(hp)]).toEqual(['HP 100 AR 0 AM 50 W1 K---', true]);
    expect([hp.getAttribute('role'), hp.getAttribute('aria-live'), hp.getAttribute('aria-hidden'), liveRegion(hp)]).toEqual([null, null, null, false]);
    hp.setAttribute('role', 'status');
    expect(liveRegion(hp), 'the control').toBe(true);
  });

  it("at the view's top left, 4 px in and 4 px down in this dev build as in production (prod.e2e), over the stage; the kill counter's box and font", async () => {
    const { page, ui } = await mount();
    ui.showLine(...WIDEST_LINE);
    const v = rect(page.view);
    const h = rect(byId(HEALTH_ID));
    expect([h.left - v.left, h.top - v.top].map(Math.round)).toEqual([4, 4]);
    const hc = getComputedStyle(byId(HEALTH_ID));
    const kc = getComputedStyle(byId(KILLS_ID));
    const look = (c: CSSStyleDeclaration): string[] => [c.position, c.zIndex, c.fontSize, c.lineHeight, c.fontFamily, c.color, c.backgroundColor, c.borderTopWidth, c.borderTopStyle, c.borderTopColor, c.paddingLeft, c.paddingRight, c.pointerEvents, c.userSelect, c.whiteSpace];
    expect(look(hc)).toEqual(look(kc));
    expect(Math.round(h.height), "one line, the counter's height").toBe(Math.round(rect(byId(KILLS_ID)).height));
    byId(HEALTH_ID).style.pointerEvents = 'auto';
    expect(document.elementFromPoint(h.left + h.width / 2, h.top + h.height / 2)).toBe(byId(HEALTH_ID));
  });

  it('showLine(h, a, m, w, k) reads HP h AR a AM m Wn K123 and writes only on a change: one text write a change of any of the five, none however often it is called with the same; writing the same text again counts (the control)', async () => {
    const { ui } = await mount();
    const w = writes([HEALTH_ID]);
    cleanups.push(() => w.stop());
    ui.showLine(...START_LINE);
    for (let i = 0; i < 100; i++) ui.showLine(...START_LINE);
    expect(w.take()[HEALTH_ID], 'the first: one write').toEqual({ text: 1, attr: 0 });
    for (const [h, a, m, wp, k] of [[92, 0, 50, 1, 0], [92, 50, 50, 1, 0], [92, 50, 49, 1, 0], [92, 50, 49, 4, 0], [92, 50, 49, 4, KEY_MASK], [4, 50, 29, 4, KEY_MASK], [0, 0, 29, 4, 0]] as const) {
      for (let i = 0; i < 60; i++) ui.showLine(h, a, m, wp, k);
      expect([w.take()[HEALTH_ID], byId(HEALTH_ID).textContent], `${h}, ${a}, ${m}, ${wp}, ${k}`).toEqual([{ text: 1, attr: 0 }, lineText(h, a, m, wp, k)]);
    }
    byId(HEALTH_ID).textContent = lineText(0, 0, 29, 4, 0);
    expect(w.take()[HEALTH_ID], 'the control: the same text again is a write').toEqual({ text: 1, attr: 0 });
  });

  it('every colour it draws is neutral; a counter styled #f00 is caught (the control); dispose() removes it', async () => {
    const { ui } = await mount();
    ui.showLine(4, 50, 22, 2, KEY_MASK);
    for (const c of coloursOf(byId(HEALTH_ID))) expect(neutral(c), c).toBe(true);
    byId(HEALTH_ID).style.color = '#f00';
    expect(coloursOf(byId(HEALTH_ID)).every(neutral), 'the control').toBe(false);
    ui.dispose();
    expect(document.getElementById(HEALTH_ID)).toBeNull();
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
  /** The top line at its widest, 4 px down in every build. */
  readonly health?: readonly number[];
  /** The CSS px from the top line's right to IMMORTAL's left, both at their widest (negative: how far the line reaches into the box). */
  readonly lineClear?: number;
  /** Columns c0..c1 and rows r0..r1 of the grid each label covers (part of a cell counts). */
  readonly killsCells: readonly number[];
  readonly ammoCells: readonly number[];
  /** The CSS px between each label and the weapon's widest footprint (the larger of the two axes' gaps). */
  readonly weaponGap: readonly number[];
  /** The map's square as the labels' boxes ([] with no map), and the CSS px from the signal to it (null with no map). */
  readonly map?: readonly number[];
  readonly mapGap?: number | null;
  /** The CSS px from the signal's bottom to the counter's top. */
  readonly stackGap?: number;
  /** How far the signal reaches into an edge-mark cell, CSS px (0: none; reported on every grid, checked from MARK_ROWS rows). */
  readonly markReach?: number;
  /** The ?record=1 bar's box as the labels' (dev and preview builds). */
  readonly recordBar?: readonly number[];
  /** The labels' summed area, CSS px² (the top line's included). */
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
  /**
   * The one measured exception: the signal reaches at most `px` CSS px into slot `slot`'s edge-mark cell in column 0,
   * and meets nothing else (with its longest text it does reach it, so the pin goes once it is no longer needed).
   */
  readonly reach?: { readonly slot: number; readonly px: number };
}

/** The layout presets at their CSS size, the pins, the 9- and 10-row grids, the 5-row 2560x262 view and a 39-column view. */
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
  // The counter (17 px at 12 px, 4 px in) and the one-line signal (19 px, 4 px over it) take 44 px from the view's
  // bottom, 40 with no gap between them; the 9-row grid's 12-px rows under the edge marks' rows (3-5) hold 39 with its
  // margin.
  { id: '640x150, 106x9 at scale 1', w: 640, h: 150, dpr: 1, grid: '106x9', reach: { slot: 2, px: 5 } },
  { id: '680x160, 113x10 at scale 1', w: 680, h: 160, dpr: 1, grid: '113x10' },
  { id: '2560x262, 106x5 at scale 4', w: 2560, h: 262, dpr: 1, grid: '106x5' },
  { id: 'a 39-column view, 236x420', w: 236, h: 420, dpr: 1, grid: '39x31' },
];

/**
 * The short and tall views at 16 and 20 px where IMMORTAL's box and the out-of-ammo signal were closest while the
 * signal sat at the bottom right: under 300 px tall, both one line; from 300 px, both three lines in a view about a
 * window tall. Grids of 3 to 11 rows: here the flash bound is checked, and that the box and the signal share no window.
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

/** The edge marks are kept clear on grids of this many rows or more: the envelope IMMORTAL's box keeps (immortal.browser). */
const MARK_ROWS = 9;

/** Where the signal sat before the map took the view's lower-right corner, for the controls: the bottom right, its bottom the counter's. */
const BOTTOM_RIGHT = Object.freeze({ left: 'auto', right: '4px', bottom: 'var(--status-bottom, 4px)' });

/** The grid's cell boxes in CSS px (the stage at `st`, device px over dpr), and what each label must stay clear of. */
interface Scene {
  readonly L: Layout;
  readonly st: DOMRect;
  readonly cell: (c0: number, r0: number, c1?: number, r1?: number) => Box;
  /** Each weapon's box at its size (none under #hint or where no size fits). */
  readonly weapons: readonly { readonly weapon: number; readonly box: Box }[];
  /** The map's square (render/map-plate.ts mapRect, right of the widest weapon at its size, as the Session places it); null with no map. */
  readonly map: Box | null;
  /** The aim mark's two cells and the aim cells between them. */
  readonly aim: readonly Box[];
  /** Each warn slot's edge-mark cells, in column 0 and column cols − 1. */
  readonly edges: readonly { readonly slot: number; readonly col: number; readonly box: Box }[];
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
  const m = mapRect(L.cols, L.rows, size < 0 ? 0 : (WEAPON_SIZES[size]?.w ?? 0), createMapRect());
  const aim = [...aimMarkCells(L.cols, L.rows).map(([c, r]) => cell(c, r)), cell((L.cols - 1) >> 1, (L.rows - 1) >> 1, L.cols >> 1, L.rows >> 1)];
  const edges = Array.from({ length: WARN_MAX }, (_, slot) => [0, L.cols - 1].map((col) => ({ slot, col, box: cell(col, edgeMarkRow(L.rows, slot)) }))).flat();
  return { L, st, cell, weapons, map: m.h === 0 ? null : cell(m.c0, m.r0, L.cols - 1, L.rows - 1), aim, edges, centre: { x: st.left + st.width / 2, y: st.top + st.height / 2 } };
}

/** The name clashes() gives slot `slot`'s edge-mark cell in column `col`. */
const markName = (sc: Scene, slot: number, col: number): string => {
  const e = sc.edges.find((m) => m.slot === slot && m.col === col);
  if (e === undefined) throw new Error(`no slot ${slot} in column ${col}`);
  return `slot ${slot}'s edge mark in column ${col} ${JSON.stringify(round(e.box))}`;
};

/** What `b` meets of the scene (the map, the weapon, the aim, the centre, the edge marks from MARK_ROWS rows), IMMORTAL, #hint and the `other` label: each by name. */
function clashes(sc: Scene, b: Box, other: Box, imm: Box, hint: Box | null): string[] {
  const out: string[] = [];
  if (sc.map !== null && meets(b, sc.map)) out.push(`the map ${JSON.stringify(round(sc.map))}`);
  for (const w of sc.weapons) if (meets(b, w.box)) out.push(`weapon ${w.weapon} ${JSON.stringify(round(w.box))}`);
  for (const a of sc.aim) if (meets(b, a)) out.push(`aim ${JSON.stringify(round(a))}`);
  if (sc.L.rows >= MARK_ROWS) for (const e of sc.edges) if (meets(b, e.box)) out.push(markName(sc, e.slot, e.col));
  if (sc.centre.x > b.left && sc.centre.x < b.right && sc.centre.y > b.top && sc.centre.y < b.bottom) out.push('the centre');
  if (meets(b, other)) out.push('the other label');
  if (meets(b, imm)) out.push('IMMORTAL');
  if (hint !== null && meets(b, hint)) out.push('#hint');
  return out;
}

/** How far `b` reaches into the edge-mark cells it meets, in CSS px of the cell's height (0: it meets none). */
function markReach(sc: Scene, b: Box): number {
  let most = 0;
  for (const e of sc.edges) if (meets(b, e.box)) most = Math.max(most, Math.min(b.bottom, e.box.bottom) - Math.max(b.top, e.box.top));
  return most;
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

/** The signal `a` over the counter `k`: above it, at least 2 px from it, its left the counter's. */
function expectStacked(a: Box, k: Box, what: string): void {
  expect(a.bottom <= k.top, `${what}: the signal ${JSON.stringify(round(a))} above the counter ${JSON.stringify(round(k))}`).toBe(true);
  expect(gap(a, k), `${what}: at least 2 px from the counter`).toBeGreaterThanOrEqual(2);
  expect(a.left, `${what}: left-aligned with the counter`).toBeCloseTo(k.left, 1);
}

/** The lines a label's text takes: its box inside the border (no vertical padding) over its line height. */
const linesIn = (id: string): number => {
  const el = byId(id);
  return Math.round(el.clientHeight / parseFloat(getComputedStyle(el).lineHeight));
};

/** The counter one line, and the signal's longest text one line under 300 CSS px tall (index.html's --status-ws) and three from there. */
function expectLines(c: Case, what: string): void {
  expect([linesIn(KILLS_ID), linesIn(AMMO_ID)], `${what}: the counter's lines and the signal's`).toEqual([1, c.h < 300 ? 1 : 3]);
}

/** The page at `c`'s size with the longest texts, IMMORTAL shown with its widest stats, #hint as main.ts would set it; its scene and the labels' boxes. */
async function measure(c: Case, style: Readonly<Record<string, string>> = {}): Promise<{ sc: Scene; kills: Box; ammo: Box; imm: Box; hp: Box; hint: Box | null; page: PageLayout; ui: StatusUi; immortal: ImmortalUi }> {
  const { page, ui, immortal } = await mount(c.w, c.h);
  for (const [k, v] of Object.entries(style)) page.view.style.setProperty(k, v);
  ui.show(MOST_KILLS, LONGEST);
  ui.showLine(...WIDEST_LINE);
  immortal.show(true, ...WIDEST_STATS);
  const sc = sceneOf(page, c.dpr);
  if (sc.L.hint) {
    page.hint.hidden = false;
    await until(() => page.view.style.getPropertyValue('--status-bottom') === `${rect(page.hint).height + 4}px`, `${c.id}: the hint measured`);
  } else await frames();
  return { sc, kills: box(rect(byId(KILLS_ID))), ammo: box(rect(byId(AMMO_ID))), imm: box(rect(byId(IMMORTAL_ID))), hp: box(rect(byId(HEALTH_ID))), hint: sc.L.hint ? box(rect(page.hint)) : null, page, ui, immortal };
}

describe("geometry: with the longest texts and IMMORTAL's widest stats, neither label meets the map, the weapon, the aim mark, the centre, an edge mark, #hint, the other label or IMMORTAL, the signal sits over the counter, and no 341x256 CSS px window holds 21,824 CSS px² of the three", () => {
  afterAll(async () => {
    // Each font step's worst window, over every view measured at it.
    const worst = new Map<string, Measured>();
    for (const r of report) if (r.font !== '' && r.window > (worst.get(r.font)?.window ?? -1)) worst.set(r.font, r);
    const steps = [...worst].sort(([a], [b]) => parseFloat(a) - parseFloat(b)).map(([font, r]) => ({ worstWindowAt: font, view: r.id, window: r.window, area: r.area }));
    await commands.writeFile(`tests/.out/status-geometry.${server.browser}.json`, `${[...report, ...steps].map((r) => JSON.stringify(r)).join('\n')}\n`);
  });

  for (const c of CASES) {
    it(`${c.id}: ${c.w}x${c.h} CSS px, dpr ${c.dpr}`, async () => {
      const { sc, kills, ammo, imm, hp, hint, page, ui } = await measure(c);
      const grid = `${sc.L.cols}x${sc.L.rows}`;
      if (c.grid !== undefined) expect(grid, 'the grid').toBe(c.grid);
      // The top line at its widest, 4 px down in every build: one line, clear of all of it, IMMORTAL's widest box by as
      // much as measured; under NARROW_LINE_W CSS px wide, the measured exception, into that box by LINE_REACH px at most.
      const hpEl = byId(HEALTH_ID);
      expect(hpEl.textContent).toBe(lineText(...WIDEST_LINE));
      const where = `${c.id} (${grid}, scale ${sc.L.s}): the top line ${JSON.stringify(round(hp))}, IMMORTAL ${JSON.stringify(round(imm))}`;
      const met = [...clashes(sc, hp, kills, imm, hint), ...(meets(hp, ammo) ? ['the signal'] : [])];
      const narrow = c.w < NARROW_LINE_W;
      expect(met.filter((x) => !(narrow && x === 'IMMORTAL')), where).toEqual([]);
      const lineClear = imm.left - hp.right;
      expect(lineClear, `${where}: from IMMORTAL`).toBeGreaterThanOrEqual(narrow ? -LINE_REACH : c.w < 320 ? FOLD_CLEAR : 0);
      expect(hp.left >= rect(page.view).left && hp.right <= rect(page.view).right && hp.top >= rect(page.view).top, `${where}: inside the view`).toBe(true);
      expect(linesIn(HEALTH_ID), `${where}: one line`).toBe(1);
      const what = `${c.id} (${grid}, scale ${sc.L.s}): kills ${JSON.stringify(round(kills))}, ammo ${JSON.stringify(round(ammo))}`;
      expect(clashes(sc, kills, ammo, imm, hint), `${what}: the counter`).toEqual([]);
      // The signal in every state it shows (the longest last, as measured): clear of all of it, or on the one measured
      // view only its pinned reach into one edge-mark cell; over the counter, left-aligned with it.
      const pinned = c.reach === undefined ? null : markName(sc, c.reach.slot, 0);
      for (const s of [...STATES.filter(ammoShown), LONGEST]) {
        ui.show(MOST_KILLS, s);
        const b = box(rect(byId(AMMO_ID)));
        const state = `${what}: the signal in state ${s} ${JSON.stringify(round(b))}`;
        const met = clashes(sc, b, kills, imm, hint);
        if (pinned === null) expect(met, state).toEqual([]);
        else {
          expect(met.filter((x) => x !== pinned), state).toEqual([]);
          expect(markReach(sc, b), `${state}: into ${pinned}`).toBeLessThanOrEqual(c.reach?.px ?? 0);
        }
        expectStacked(b, kills, state);
      }
      expect(box(rect(byId(AMMO_ID))), `${what}: the longest text again`).toEqual(ammo);
      expectLines(c, what);
      if (pinned !== null) expect(clashes(sc, ammo, kills, imm, hint), `${what}: the pinned reach, still there`).toEqual([pinned]);
      for (const b of [kills, ammo]) expect(meets(b, box(rect(page.view))) && b.left >= rect(page.view).left && b.right <= rect(page.view).right, `${what}: inside the view`).toBe(true);
      if (hint !== null) {
        expect(kills.bottom, `${what}: the counter just above #hint`).toBeCloseTo(hint.top - 4, 1);
        expect(ammo.bottom, `${what}: the signal just above the counter`).toBeCloseTo(kills.top - 4, 1);
      }
      expect(byId(IMMORTAL_ID).textContent, `${what}: IMMORTAL with its widest stats`).toBe(`${IMMORTAL_LABEL}\n${immortalStats(...WIDEST_STATS)}`);
      const total = area(kills) + area(ammo) + area(imm) + area(hp);
      const most = windowArea([kills, ammo, imm, hp]);
      expect(most, `${what}: the labels' largest area in a 10° window, the top line's included`).toBeLessThan(G176_AREA);
      // The ?record=1 bar (dev and preview builds), mounted in #view as main.ts mounts it: at the bottom right, over the
      // map's corner while a recording runs, and over neither label.
      const unmount = mountReplayUi(createIntentRecorder(0), () => {
        throw new Error('no export here');
      }, page.view);
      const bar = box(rect(byId(REPLAY_UI_ID)));
      unmount();
      for (const [name, b] of [['the counter', kills], ['the signal', ammo]] as const) expect(meets(bar, b), `${what}: the ?record=1 bar ${JSON.stringify(round(bar))} over ${name}`).toBe(false);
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
        health: rel(hp),
        lineClear: Math.round(lineClear * 10) / 10,
        killsCells: cellsUnder(sc, c.dpr, kills),
        ammoCells: cellsUnder(sc, c.dpr, ammo),
        weaponGap: sc.weapons.length === 0 ? [] : [kills, ammo].map((b) => Math.round(Math.min(...sc.weapons.map((w) => gap(b, w.box))) * 10) / 10),
        map: sc.map === null ? [] : rel(sc.map),
        mapGap: sc.map === null ? null : Math.round(gap(ammo, sc.map) * 10) / 10,
        stackGap: Math.round((kills.top - ammo.bottom) * 10) / 10,
        markReach: Math.round(markReach(sc, ammo) * 10) / 10,
        recordBar: rel(bar),
        area: Math.round(total),
        window: Math.round(most),
      });
    });
  }

  // The top line's measured exception (the user's answer of 2026-12-04): at the 39-column view, narrower than every phone
  // in the device matrix, the widest line reaches into IMMORTAL's widest box, by no more than LINE_REACH px in either
  // engine (the cases above hold every view to it); the start's line and the switch-on's box (HITS 0 over HP 100,
  // IMMORTAL's own width) do not meet there, and from NARROW_LINE_W px wide the widest pair neither. Narrower than 236 px
  // the line stays where it is and the box keeps to the view's right edge, so the reach grows by 1 px for each CSS px
  // narrower: 6 px more at 230x420 than at 236x420.
  it(`the top line's measured exception: at 236x420 the widest line reaches at most ${LINE_REACH} px into IMMORTAL's widest box, the start's line and the switch-on's box do not meet; at ${NARROW_LINE_W} px wide the widest pair does not meet; at 230x420 the widest line reaches 6 px further than at 236x420`, async () => {
    const view = CASES.find((k) => k.grid === '39x31');
    if (view === undefined) throw new Error('no 39-column view');
    const { hp, imm, ui, immortal } = await measure(view);
    const reach = hp.right - imm.left;
    const widest = `the widest line ${JSON.stringify(round(hp))}, IMMORTAL's widest box ${JSON.stringify(round(imm))}`;
    expect(reach, `${widest}: into the box by at most ${LINE_REACH} px`).toBeLessThanOrEqual(LINE_REACH);
    ui.showLine(...START_LINE);
    immortal.show(true, 0, PLAYER_MAX_HEALTH);
    expect([byId(HEALTH_ID).textContent, byId(IMMORTAL_ID).textContent]).toEqual(['HP 100 AR 0 AM 50 W1 K---', `${IMMORTAL_LABEL}\n${immortalStats(0, PLAYER_MAX_HEALTH)}`]);
    const line = box(rect(byId(HEALTH_ID)));
    const on = box(rect(byId(IMMORTAL_ID)));
    const apart = on.left - line.right;
    const start = `the start's line ${JSON.stringify(round(line))}, the switch-on's box ${JSON.stringify(round(on))}`;
    expect([meets(line, on), apart > 0], `${start}: apart`).toEqual([false, true]);
    for (const f of cleanups.splice(0).reverse()) f();
    const at = await measure({ id: `${NARROW_LINE_W}x420`, w: NARROW_LINE_W, h: 420, dpr: 1 });
    expect([meets(at.hp, at.imm), at.imm.left - at.hp.right > 0], `${NARROW_LINE_W} px wide: the widest line ${JSON.stringify(round(at.hp))}, IMMORTAL's widest box ${JSON.stringify(round(at.imm))}`).toEqual([false, true]);
    for (const f of cleanups.splice(0).reverse()) f();
    const tiny = await measure({ id: '230x420', w: 230, h: 420, dpr: 1 });
    const further = tiny.hp.right - tiny.imm.left - reach;
    expect(further, `230 px wide: the widest line ${JSON.stringify(round(tiny.hp))}, IMMORTAL's widest box ${JSON.stringify(round(tiny.imm))}, against ${reach} px into it at 236 px`).toBeCloseTo(236 - 230, 1);
  });

  // The signal's measured exception, on every 9-row grid at scale 1: at ten widths across both font steps, from the device
  // matrix's narrowest (360 px) to the widest at scale 1 (1199 px; from 1200 the grid takes scale 2), and at every
  // height that gives the 9-row grid there (stages 108 to 119 px tall, whatever the strip takes), the signal meets no
  // edge-mark cell but slot 2's in column 0, and reaches into it at most 8 px with 12 px text (on a stage 108 px tall,
  // its margin 0, as at 640x144) and 3 px with 10 px. From 452 px wide it meets nothing else either; under 452 px, on
  // these grids, it meets the weapons' footprints, which is out of scope here.
  it('every 9-row grid at scale 1 from 360 to 1199 px wide, at every height: the signal meets only slot 2’s edge-mark cell in column 0, reaching at most 8 px into it with 12 px text (640x144, the worst) and 3 px with 10 px; from 452 px wide nothing else', async () => {
    const most = new Map<string, number>();
    const seen: string[] = [];
    for (const w of [360, 400, 452, 520, 599, 600, 640, 800, 1000, 1199]) {
      const { page } = await mount(w, 150);
      await frames();
      const strip = rect(page.legend).height;
      for (const f of cleanups.splice(0).reverse()) f();
      for (let h = 100; h <= 200; h++) {
        const L = solveLayout({ devW: w, devH: Math.round(h - strip) });
        if (L.rows !== 9 || L.s !== 1) continue;
        const c: Case = { id: `${w}x${h}`, w, h, dpr: 1 };
        const { sc, kills, ammo, imm, hint } = await measure(c);
        const what = `${c.id} (${sc.L.cols}x${sc.L.rows}, scale ${sc.L.s}): the signal ${JSON.stringify(round(ammo))}`;
        expect([sc.L.rows, sc.L.s], `${what}: the grid`).toEqual([9, 1]);
        const font = getComputedStyle(byId(AMMO_ID)).fontSize;
        const pinned = markName(sc, 2, 0);
        const met = clashes(sc, ammo, kills, imm, hint);
        expect(met.filter((x) => x.includes('edge mark') && x !== pinned), `${what}: another edge mark`).toEqual([]);
        if (w >= 452) expect(met.filter((x) => x !== pinned), `${what}: anything but slot 2's mark`).toEqual([]);
        const reach = markReach(sc, ammo);
        expect(reach, `${what}: into ${pinned}`).toBeLessThanOrEqual(font === '12px' ? 8.05 : 3.05);
        if (c.id === '640x144') expect(reach, '640x144: the worst').toBeCloseTo(8, 1);
        most.set(font, Math.max(most.get(font) ?? 0, reach));
        expectStacked(ammo, kills, what);
        seen.push(`${sc.L.cols}x${sc.L.rows} on ${Math.round(sc.st.height)}`);
        for (const f of cleanups.splice(0).reverse()) f();
      }
    }
    expect([most.get('10px'), most.get('12px')], 'the most, with 10 px text and 12 px').toEqual([expect.closeTo(3, 1), expect.closeTo(8, 1)]);
    expect(seen.length, `every height at each width: ${seen.join(', ')}`).toBe(10 * 12);
  }, 120_000);

  for (const c of FLASH_VIEWS) {
    it(`the flash bound at ${c.id}: no 341x256 CSS px window holds 21,824 CSS px² of the three labels, and none holds IMMORTAL's box and the signal together`, async () => {
      const { sc, kills, ammo, imm, hp, page } = await measure(c);
      const grid = `${sc.L.cols}x${sc.L.rows}`;
      const what = `${c.id} (${grid}, scale ${sc.L.s}): kills ${JSON.stringify(round(kills))}, ammo ${JSON.stringify(round(ammo))}, IMMORTAL ${JSON.stringify(round(imm))}`;
      expect(byId(IMMORTAL_ID).textContent, `${what}: IMMORTAL with its widest stats`).toBe(`${IMMORTAL_LABEL}\n${immortalStats(...WIDEST_STATS)}`);
      const most = windowArea([kills, ammo, imm, hp]);
      expect(most, `${what}: the labels' largest area in a 10° window, the top line's included`).toBeLessThan(G176_AREA);
      expect(windowArea([ammo, imm]), `${what}: IMMORTAL's box and the signal never in one window`).toBe(Math.max(windowArea([ammo]), windowArea([imm])));
      expectStacked(ammo, kills, what);
      expectLines(c, what);
      const v = rect(page.view);
      const rel = (b: Box): number[] => round({ left: b.left - v.left, top: b.top - v.top, right: b.right - v.left, bottom: b.bottom - v.top });
      report.push({ id: c.id, css: [c.w, c.h], dpr: c.dpr, grid: `${grid} s${sc.L.s}`, font: getComputedStyle(byId(AMMO_ID)).fontSize, hint: sc.L.hint, weapon: '', kills: rel(kills), ammo: rel(ammo), immortal: rel(imm), killsCells: [], ammoCells: [], weaponGap: [], stackGap: Math.round((kills.top - ammo.bottom) * 10) / 10, markReach: Math.round(markReach(sc, ammo) * 10) / 10, area: Math.round(area(kills) + area(ammo) + area(imm) + area(hp)), window: Math.round(most) });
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

  it("the reason for the window: at desktop-2560 with IMMORTAL's widest stats the three labels' plain sum is over 21,824 CSS px², but no 10° window holds more than the stacked pair at the bottom left", async () => {
    const c = CASES.find((k) => k.id === 'desktop-2560');
    if (c === undefined) throw new Error('no desktop-2560');
    const { kills, ammo, imm } = await measure(c);
    const total = area(kills) + area(ammo) + area(imm);
    expect(total, 'the plain sum').toBeGreaterThan(G176_AREA);
    expect(windowArea([kills, ammo, imm]), 'the most in one window: the counter and the signal together, IMMORTAL apart').toBe(area(kills) + area(ammo));
    report.push({ id: 'the plain sum at desktop-2560', css: [c.w, c.h], dpr: c.dpr, grid: '', font: '', hint: false, weapon: '', kills: round(kills), ammo: round(ammo), immortal: round(imm), killsCells: [], ammoCells: [], weaponGap: [], area: Math.round(total), window: Math.round(windowArea([kills, ammo, imm])) });
  });

  it("the control: IMMORTAL's stats uncapped, 20 px on its 1.5 pitch, beside the signal put back at the bottom right, put more than 21,824 CSS px² in one window at 2560x300; at the bottom left, as built, the signal is in no window of the box's", async () => {
    const c = FLASH_VIEWS.find((k) => k.id === '2560x300');
    if (c === undefined) throw new Error('no 2560x300');
    const capped = await measure(c);
    expect(windowArea([capped.kills, capped.ammo, capped.imm]), 'as built').toBeLessThan(G176_AREA);
    Object.assign(byId(IMMORTAL_STATS_ID).style, { fontSize: 'var(--status-font, 12px)', lineHeight: '1.5' });
    expect(getComputedStyle(byId(IMMORTAL_STATS_ID)).fontSize).toBe('20px');
    const imm = box(rect(byId(IMMORTAL_ID)));
    expect(windowArea([capped.ammo, imm]), `uncapped, the signal at the bottom left: IMMORTAL ${JSON.stringify(round(imm))} alone`).toBe(Math.max(windowArea([capped.ammo]), windowArea([imm])));
    Object.assign(byId(AMMO_ID).style, BOTTOM_RIGHT);
    const right = box(rect(byId(AMMO_ID)));
    const most = windowArea([capped.kills, right, imm]);
    expect(most, `uncapped beside the signal at the bottom right ${JSON.stringify(round(right))}: IMMORTAL ${JSON.stringify(round(imm))}`).toBeGreaterThan(G176_AREA);
    report.push({ id: 'the stats uncapped at 2560x300, the signal at the bottom right', css: [c.w, c.h], dpr: c.dpr, grid: '', font: '', hint: false, weapon: '', kills: round(capped.kills), ammo: round(right), immortal: round(imm), killsCells: [], ammoCells: [], weaponGap: [], area: Math.round(area(capped.kills) + area(right) + area(imm)), window: Math.round(most) });
  });

  it("the negative control: the signal put back at the bottom right, its bottom the counter's, meets the map's square on the 393x851 phone", async () => {
    const phone: Case = { id: 'the 393x851 phone at dpr 2.75', w: 393, h: 851, dpr: 2.75 };
    const { sc, kills, ammo, imm, hint } = await measure(phone);
    if (sc.map === null) throw new Error('no map on the phone');
    expect(clashes(sc, ammo, kills, imm, hint), `as built: the signal ${JSON.stringify(round(ammo))} clear`).toEqual([]);
    Object.assign(byId(AMMO_ID).style, BOTTOM_RIGHT);
    const right = box(rect(byId(AMMO_ID)));
    expect([right.bottom, getComputedStyle(byId(AMMO_ID)).right], 'at the bottom right, 4 px in').toEqual([expect.closeTo(kills.bottom, 1), '4px']);
    const met = clashes(sc, right, kills, imm, hint);
    expect(met.some((x) => x.startsWith('the map')), `the signal at the bottom right ${JSON.stringify(round(right))}: ${met.join('; ')}`).toBe(true);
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
    const central = (x: string): boolean => x.startsWith('aim') || x === 'the centre';
    expect(clashes(sc, box(rect(ammo)), where.kills, where.imm, null).filter(central), 'as placed: clear of the aim mark and the centre').toEqual([]);
    Object.assign(ammo.style, { top: '4px', bottom: 'auto', left: '50%', right: 'auto', transform: 'translateX(-50%)', whiteSpace: 'pre' });
    const b = box(rect(ammo));
    const c = clashes(sc, b, where.kills, where.imm, null);
    expect(c.some(central), `the signal ${JSON.stringify(round(b))}: ${c.join('; ')}`).toBe(true);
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

  it("the top line, mounted in #view at boot after IMMORTAL, reads the Session's health, armor, ammo, weapon and keys behind the start dialog: HP 100 AR 0 AM 50 W1 K---, from the first layout's upload; no debug line", () => {
    const kids = [...page.view.children];
    expect(kids.indexOf(byId(HEALTH_ID)), 'after IMMORTAL').toBeGreaterThan(kids.indexOf(byId(IMMORTAL_ID)));
    const s = hook().session;
    expect([s?.health, s?.armor, s?.ammo, s?.weapon, s?.keys]).toEqual([...START_LINE]);
    expect(byId(HEALTH_ID).textContent).toBe(lineText(...START_LINE));
    expect(document.getElementById('glyph-debug-hud'), 'no debug line').toBeNull();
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

  it("LOW AMMO at 5 rounds and OUT OF AMMO at 0, each on its own frame, with the status line saying each once; with fire held through the refill the box never hides and nothing more is said; the counter unchanged; no frame writes either label's style", () => {
    const g = hook();
    const w = writes([AMMO_ID, AMMO_STATUS_ID]);
    // Their places are the CSSOM's from mount on: no upload writes either label's style.
    const styled = new MutationObserver(() => {});
    for (const id of [KILLS_ID, AMMO_ID]) styled.observe(byId(id), { attributes: true, attributeFilter: ['style'] });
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
      expect(styled.takeRecords(), "every frame of the drain and the refill: no write to either label's style").toEqual([]);
    } finally {
      w.stop();
      styled.disconnect();
    }
  });

  it("no palette row reaches them: through mono, every threat preset and every ?cvd= simulation (F6, F9, F10: main.ts's option path) the labels keep the same neutral colours", () => {
    const key = (code: string): boolean => window.dispatchEvent(new KeyboardEvent('keydown', { code, key: code, bubbles: true, cancelable: true }));
    const colours = (): string[][] => [KILLS_ID, AMMO_ID, IMMORTAL_ID, IMMORTAL_STATS_ID, HEALTH_ID].map((id) => coloursOf(byId(id)));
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

  it('the labels sit above #hint while it shows (fewer than 40 columns), the signal over the counter, follow its text when it re-wraps at a width that keeps the grid, and are 4 px in again once it hides', async () => {
    const grid = (): string => /grid=(\d+x\d+)/.exec(page.stage.dataset['layout'] ?? '')?.[1] ?? '';
    /** The counter just above #hint, and the signal (it shows here) just above the counter, left-aligned with it. */
    const sitsAbove = (): boolean => {
      const h = rect(page.hint);
      const k = rect(byId(KILLS_ID));
      const a = rect(byId(AMMO_ID));
      return shown(byId(KILLS_ID)) && shown(byId(AMMO_ID)) && Math.abs(k.bottom - (h.top - 4)) < 0.5 && Math.abs(a.bottom - (k.top - 4)) < 0.5 && Math.abs(a.left - k.left) < 0.5;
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
      expect(sitsAbove(), `${w} px: the counter just above #hint, the signal just above the counter`).toBe(true);
      const now = { grid: grid(), hint: rect(page.hint).height };
      if (prev !== null && prev.grid === now.grid && prev.hint !== now.hint) rewraps++;
      prev = now;
    }
    expect(rewraps, 'a re-wrap at a width that keeps the grid').toBeGreaterThan(0);
    await browserPage.viewport(360, 640);
    await until(() => page.hint.hidden && page.view.style.getPropertyValue('--status-bottom') === '4px', 'the hint hidden');
    expect(rect(byId(KILLS_ID)).bottom).toBeCloseTo(rect(page.view).bottom - 4, 1);
  });

  it("through resizes that change the grid's rows (a shrink at once, a grow held, then applied) and its columns, the signal at its longest never meets the square of the map the Session draws (Session.map) and stays over the counter, left-aligned with it; no resize or upload writes either label's style", async () => {
    const g = hook();
    const ammo = byId(AMMO_ID);
    expect([g.session?.ammoState, shown(ammo), ammo.textContent], 'out of ammo with a gun in hand, the countdown at its start: the longest text').toEqual([AMMO_OUT + 5, true, ammoText(AMMO_OUT + 5)]);
    const styled = new MutationObserver(() => {});
    for (const id of [KILLS_ID, AMMO_ID]) styled.observe(byId(id), { attributes: true, attributeFilter: ['style'] });
    /** The layout main.ts solves for its measured stage once no row grow is held (solve.ts settleLayout). */
    const settled = (L: Layout): Layout => solveLayout({ devW: L.devW, devH: L.devH });
    /** The signal against the map the Session drew at the applied layout: never in its square, over the counter. */
    const check = (what: string): { rows: number; font: string } => {
      const L = g.layout();
      const s = g.session;
      if (L === null || s === null) throw new Error(`${what}: no layout`);
      const m = s.map.rect;
      expect(m.h, `${what}: a map`).toBeGreaterThan(0);
      const st = rect(page.stage);
      const d = devicePixelRatio;
      const sq: Box = { left: st.left + (L.marginX + m.c0 * L.cellW) / d, top: st.top + (L.marginY + m.r0 * L.cellH) / d, right: st.left + (L.marginX + L.cols * L.cellW) / d, bottom: st.top + (L.marginY + L.rows * L.cellH) / d };
      const a = box(rect(ammo));
      expect(meets(a, sq), `${what} (${L.cols}x${L.rows}): the signal ${JSON.stringify(round(a))}, the map ${JSON.stringify(round(sq))}`).toBe(false);
      expectStacked(a, box(rect(byId(KILLS_ID))), what);
      return { rows: L.rows, font: getComputedStyle(ammo).fontSize };
    };
    const seen: { size: string; held: boolean; rows: number; font: string }[] = [];
    try {
      for (const [w, h] of [[393, 851], [393, 700], [393, 800], [393, 640], [851, 393], [640, 360], [1366, 290], [393, 851]] as const) {
        await browserPage.viewport(w, h);
        // Laid out at this size: a shrink or a change of columns applies at once; a grow of the rows is held for
        // LAYOUT_GROW_HOLD_MS, the device size taken and the rows kept, then applies.
        await until(() => {
          const L = g.layout();
          const st = rect(page.stage);
          return L !== null && L.devW === Math.round(st.width * devicePixelRatio) && Math.abs(L.devH - st.height * devicePixelRatio) <= 1;
        }, `${w}x${h}: laid out`);
        const L = g.layout();
        if (L === null) throw new Error('no layout');
        const held = L.rows !== settled(L).rows;
        seen.push({ size: `${w}x${h}`, held, ...check(`${w}x${h}${held ? ', a row grow held' : ''}`) });
        if (held) {
          await until(() => {
            const now = g.layout();
            return now !== null && now.rows === settled(now).rows;
          }, `${w}x${h}: the grow applied`);
          seen.push({ size: `${w}x${h}`, held: false, ...check(`${w}x${h}, the grow applied`) });
        }
      }
      const narrow = seen.filter((e) => e.size.startsWith('393x'));
      expect(new Set(narrow.map((e) => e.font)).size, `one font step at 393 px wide: ${JSON.stringify(narrow)}`).toBe(1);
      expect(new Set(narrow.map((e) => e.rows)).size, `the rows change at 393 px wide: ${JSON.stringify(narrow)}`).toBeGreaterThan(2);
      expect(seen.some((e) => e.held), `a row grow held: ${JSON.stringify(seen)}`).toBe(true);
      expect(styled.takeRecords(), "no resize or upload wrote either label's style").toEqual([]);
    } finally {
      styled.disconnect();
      await browserPage.viewport(360, 640);
    }
  });
});
