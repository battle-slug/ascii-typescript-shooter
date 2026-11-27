// The page's labels over the 3D view as the e2e tests read them on the built
// page: the kill counter (#glyph-kills, bottom left), the out-of-ammo signal
// (#glyph-ammo, stacked over the counter) and its status line
// (#glyph-ammo-status), from src/web/ui/status.ts, beside IMMORTAL's
// (ui/immortal.ts).
//
// - labels(): their text (page.ts Labels; every Look carries it too): the
//   counter's, the signal's while it shows (null while hidden), the status
//   line's.
// - watchWrites() starts a MutationObserver over the counter, the signal, its
//   status line and every live region in the page (role status, alert or log,
//   or aria-live other than off: IMMORTAL's status line and the copy UI's
//   among them); writes() then gives every record since, counted by element:
//   text writes (child list, character data), the signal's hidden attribute,
//   and the texts each live region was given, in order.
// - boxOf(): an element's box in CSS px, which at dpr 1 are the canvas's device
//   px (tests/e2e/page.ts rgbAt); weaponBox() the weapon's rectangle on the
//   grid in the same px.
// - The colours: coloursOf() reads a label's computed text, ground and border
//   colours; expectNeutralOnScreen() holds every pixel of its box on screen
//   (page.ts rgbAt) to R, G and B within 8 of each other, as every colour it
//   draws is: a grey, never red (the frame border's red cue is the canvas's).
// - IMMORTAL's stats drawn (ui/immortal.ts, #glyph-immortal-stats):
//   expectStatsLaidOut() holds the stats to a box of their own inside the
//   IMMORTAL label's, below IMMORTAL's line, from the page's layout alone (the
//   production page's tests have no screenshot helper); expectStatsDrawn()
//   adds their ink on screen, light pixels in their box. Their text alone can
//   be in the page and never drawn.

import type { Page } from 'playwright';
import { expect } from 'vitest';
import { IMMORTAL_ID, IMMORTAL_STATS_ID } from '../../src/web/ui/immortal.ts';
import { AMMO_ID, AMMO_STATUS_ID, KILLS_ID } from '../../src/web/ui/status.ts';
import type { Game, Labels } from './page.ts';
import { pieceOn, type Weapon } from './weapon-art.ts';

/** The labels' text now, without a Look. */
export function labels(g: Game): Promise<Labels> {
  return g.page.evaluate(
    ({ kills, ammo, status }) => {
      const el = (id: string): HTMLElement => {
        const e = document.getElementById(id);
        if (e === null) throw new Error(`no #${id}`);
        return e;
      };
      const signal = el(ammo);
      return { kills: el(kills).textContent ?? '', ammo: signal.hidden ? null : (signal.textContent ?? ''), status: el(status).textContent ?? '' };
    },
    { kills: KILLS_ID, ammo: AMMO_ID, status: AMMO_STATUS_ID },
  );
}

/** Text writes (child list and character data records) and attribute writes to one element and its subtree. */
export interface ElementWrites {
  readonly text: number;
  readonly attr: number;
}

/** Every DOM write since watchWrites(). */
export interface Writes {
  readonly kills: ElementWrites;
  readonly ammo: ElementWrites & { readonly hidden: number };
  /** The texts written to the signal's status line, in order. */
  readonly said: readonly string[];
  /** The text writes to every live region in the page, the signal's status line among them, and their texts, by id, in order. */
  readonly live: number;
  readonly liveSaid: readonly string[];
}

interface WriteLog {
  take(): Writes;
}

declare global {
  interface Window {
    __e2eWrites?: WriteLog;
  }
}

/** Starts counting the writes (one MutationObserver, its records kept in the page); the live regions are those in the page now. */
export async function watchWrites(g: Game): Promise<void> {
  await g.page.evaluate(
    ({ kills, ammo, status }) => {
      const records: MutationRecord[] = [];
      const mo = new MutationObserver((rs) => records.push(...rs));
      const opts = { attributes: true, childList: true, characterData: true, subtree: true };
      const el = (id: string): HTMLElement => {
        const e = document.getElementById(id);
        if (e === null) throw new Error(`no #${id}`);
        return e;
      };
      const k = el(kills);
      const a = el(ammo);
      const s = el(status);
      const live = [...document.querySelectorAll('*')].filter((e) => ['status', 'alert', 'log'].includes(e.getAttribute('role') ?? '') || (e.getAttribute('aria-live') ?? 'off') !== 'off');
      if (!live.includes(s)) throw new Error('the status line is not a live region');
      for (const e of [k, a, ...live]) mo.observe(e, opts);
      const isText = (r: MutationRecord): boolean => r.type !== 'attributes';
      const within = (e: Element) => (r: MutationRecord): boolean => e.contains(r.target);
      const textsOf = (rs: readonly MutationRecord[]): string[] => rs.filter((r) => r.type === 'childList' && r.addedNodes.length > 0).map((r) => [...r.addedNodes].map((n) => n.textContent ?? '').join(''));
      const log: WriteLog = {
        take() {
          records.push(...mo.takeRecords());
          const mine = (e: Element): MutationRecord[] => records.filter(within(e));
          const inLive = records.filter((r) => live.some((e) => e.contains(r.target)));
          return {
            kills: { text: mine(k).filter(isText).length, attr: mine(k).filter((r) => !isText(r)).length },
            ammo: { text: mine(a).filter(isText).length, attr: mine(a).filter((r) => !isText(r)).length, hidden: mine(a).filter((r) => r.attributeName === 'hidden').length },
            said: textsOf(mine(s)),
            live: inLive.filter(isText).length,
            liveSaid: textsOf(inLive),
          };
        },
      };
      // Configurable: a second watch replaces the log.
      Object.defineProperty(window, '__e2eWrites', { value: log, configurable: true });
    },
    { kills: KILLS_ID, ammo: AMMO_ID, status: AMMO_STATUS_ID },
  );
}

/** The writes since watchWrites(). */
export function writes(g: Game): Promise<Writes> {
  return g.page.evaluate(() => {
    const log = window.__e2eWrites;
    if (log === undefined) throw new Error('watchWrites() first');
    return log.take();
  });
}

/** A box in CSS px, viewport coordinates. */
export interface Box {
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
}

/** Element `id`'s border box, or null while it is hidden (no box). */
export function boxOf(g: Game, id: string): Promise<Box | null> {
  return g.page.evaluate((id) => {
    const r = document.getElementById(id)?.getClientRects()[0];
    return r === undefined ? null : { left: r.left, top: r.top, right: r.right, bottom: r.bottom };
  }, id);
}

/** The rectangle of `weapon`'s art on the page's grid (its piece's rows and columns, page.ts pieceOn), in CSS px: at dpr 1 the canvas's device px from its top left at (0, 0). */
export function weaponBox(g: Game, weapon: Weapon): Box {
  const L = g.layout;
  const { p, r0, c0 } = pieceOn(L, weapon);
  return { left: L.marginX + c0 * L.cellW, top: L.marginY + r0 * L.cellH, right: L.marginX + (c0 + p.w) * L.cellW, bottom: L.marginY + (r0 + p.h) * L.cellH };
}

/** Two boxes share some area. */
export const meets = (a: Box, b: Box): boolean => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;

/** A computed colour's R, G and B. */
function channels(css: string): number[] {
  const m = /^rgba?\(([^)]+)\)$/.exec(css);
  if (m === null) throw new Error(`not a colour: ${css}`);
  return (m[1] ?? '').split(/[\s,/]+/).filter((x) => x !== '').slice(0, 3).map(Number);
}

/** R, G and B within 8 of each other: a grey, never red. */
export function neutral(r: number, g: number, b: number): boolean {
  return Math.abs(r - g) <= 8 && Math.abs(r - b) <= 8;
}

/** Element `id`'s computed colours: its text, its ground and its four borders. */
export function coloursOf(g: Game, id: string): Promise<string[]> {
  return g.page.evaluate((id) => {
    const e = document.getElementById(id);
    if (e === null) throw new Error(`no #${id}`);
    const cs = getComputedStyle(e);
    return [cs.color, cs.backgroundColor, cs.borderTopColor, cs.borderRightColor, cs.borderBottomColor, cs.borderLeftColor];
  }, id);
}

/** Every computed colour of element `id` is neutral. */
export async function expectNeutralColours(g: Game, id: string, what: string): Promise<void> {
  for (const c of await coloursOf(g, id)) {
    const [r = -1, gr = -1, b = -1] = channels(c);
    expect(neutral(r, gr, b), `${what}: #${id}'s ${c} is a grey`).toBe(true);
  }
}

/**
 * Every pixel of element `id`'s box on screen (the whole pixels inside it, page.ts rgbAt) is neutral, and its text
 * shows: some pixels are light. The screenshot's pixels, so whatever paints there (the canvas's border band under it,
 * a palette row) would show.
 */
export async function expectNeutralOnScreen(g: Game, id: string, what: string): Promise<void> {
  const b = await boxOf(g, id);
  if (b === null) throw new Error(`${what}: #${id} is hidden`);
  const x = Math.ceil(b.left);
  const y = Math.ceil(b.top);
  const w = Math.floor(b.right) - x;
  const h = Math.floor(b.bottom) - y;
  const px = await g.rgbAt(x, y, w, h);
  let light = 0;
  const bad: string[] = [];
  for (let i = 0; i < w * h; i++) {
    const r = px[i * 3] ?? 0;
    const gr = px[i * 3 + 1] ?? 0;
    const bl = px[i * 3 + 2] ?? 0;
    if (r + gr + bl > 3 * 160) light++;
    if (!neutral(r, gr, bl) && bad.length < 5) bad.push(`(${x + (i % w)}, ${y + Math.floor(i / w)}) ${r},${gr},${bl}`);
  }
  expect(bad, `${what}: #${id}'s ${w}x${h} pixels on screen are greys`).toEqual([]);
  expect(light, `${what}: #${id}'s text and border show`).toBeGreaterThan(20);
}

/** The IMMORTAL label's layout: its border box, IMMORTAL's line (its first text node's box) and the stats' box, null while they have none. */
export interface StatsLayout {
  readonly box: Box;
  readonly word: Box;
  readonly stats: Box | null;
}

/** The IMMORTAL label's layout now (ui/immortal.ts: IMMORTAL, a line feed, then the stats' span). */
export function statsLayout(page: Page): Promise<StatsLayout> {
  return page.evaluate(
    ({ label, stats }) => {
      const l = document.getElementById(label);
      const t = document.getElementById(stats);
      const first = l?.firstChild;
      if (l === null || t === null || !l.contains(t) || first === null || first === undefined || first.nodeType !== Node.TEXT_NODE) {
        throw new Error(`no #${label} with IMMORTAL first and #${stats} inside it`);
      }
      const of = (r: DOMRect): Box => ({ left: r.left, top: r.top, right: r.right, bottom: r.bottom });
      const range = document.createRange();
      range.selectNodeContents(first);
      const s = t.getClientRects()[0];
      return { box: of(l.getBoundingClientRect()), word: of(range.getBoundingClientRect()), stats: s === undefined ? null : of(s) };
    },
    { label: IMMORTAL_ID, stats: IMMORTAL_STATS_ID },
  );
}

/** The stats laid out while the mode is on: a box of their own, of some width and height, inside the IMMORTAL label's and below IMMORTAL's line. Returns it. */
export async function expectStatsLaidOut(page: Page, what: string): Promise<Box> {
  const { box, word, stats } = await statsLayout(page);
  expect(stats, `${what}: the stats have a box`).not.toBeNull();
  const s = stats as Box;
  expect(s.right - s.left > 0 && s.bottom - s.top > 0, `${what}: the stats' box ${JSON.stringify(s)} has a width and a height`).toBe(true);
  expect(s.left >= box.left && s.right <= box.right && s.top >= box.top && s.bottom <= box.bottom, `${what}: the stats' box ${JSON.stringify(s)} inside the label's ${JSON.stringify(box)}`).toBe(true);
  expect(s.top, `${what}: the stats below IMMORTAL's line ${JSON.stringify(word)}`).toBeGreaterThanOrEqual(word.bottom);
  return s;
}

/** expectStatsLaidOut, and their ink on screen (page.ts rgbAt): light pixels in the stats' box, as their #ccc text draws. */
export async function expectStatsDrawn(g: Game, what: string): Promise<void> {
  const s = await expectStatsLaidOut(g.page, what);
  const x = Math.ceil(s.left);
  const y = Math.ceil(s.top);
  const w = Math.floor(s.right) - x;
  const h = Math.floor(s.bottom) - y;
  const px = await g.rgbAt(x, y, w, h);
  let light = 0;
  for (let i = 0; i < w * h; i++) if ((px[i * 3] ?? 0) + (px[i * 3 + 1] ?? 0) + (px[i * 3 + 2] ?? 0) > 3 * 160) light++;
  expect(light, `${what}: the stats' ${w}x${h} pixels on screen show their text`).toBeGreaterThan(20);
}
