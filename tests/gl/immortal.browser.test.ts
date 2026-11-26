// Immortal mode's indicator on the page (src/web/ui/immortal.ts; its text is
// src/core/input/immortal.ts, tested in Node), in Chromium and WebKit, on
// index.html's own style and #shell (tests/gl/page.ts).
//
// - The label: #glyph-immortal, IMMORTAL in a black box with a light border at
//   the top right of the 3D view (#view), aria-hidden, hidden while the mode is
//   off and with the shell (the text screen). It paints over the stage
//   (z-index 15) and under the dialog (20), the bottom dev bars (25) and the
//   copy fallback (30). On a phone 320 to 414 CSS px wide it never meets the
//   dev HUD, fixed at the top left with the longest readout it can show
//   (negative control: at the top centre it would).
// - The announcement: #glyph-immortal-status, a visually hidden role=status
//   line, empty at boot, then 'Immortal mode on' or 'Immortal mode off' after
//   each change.
// - show(on) writes only on a change: one label write and one status write per
//   toggle, however often it is called with the same state (a MutationObserver
//   counts them; negative control: rewriting the same status text is counted).
// - main.ts mounts it in #view at boot and shows the sim state on every
//   uploaded frame, never the keydown: with ?agent=1&lockstep=1 a toggle
//   through the agent's clock shows it on that tick's frame and the next one
//   hides it, with one write each; a held toggle, a Shift+I that the agent's
//   intents never take (only advance(n, 'keys') would), and a dead player's
//   toggle show nothing.

import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { immortalMessage, IMMORTAL_LABEL } from '../../src/core/input/immortal.ts';
import { Tag } from '../../src/core/render/contracts.ts';
import { IDLE_INTENT, type TickIntent } from '../../src/core/sim/input.ts';
import { AMMO_MAX, ARMOR_MAX, SPIT_DAMAGE } from '../../src/core/tuning.ts';
import type { GlyphHook } from '../../src/web/agent-hook.ts';
import { DEBUG_HUD_ID, hudText, mountDebugHud } from '../../src/web/debug-hud.ts';
import { COPY_FALLBACK_ID, mountCopy } from '../../src/web/ui/copy.ts';
import { DIALOG_ID, mountDialog } from '../../src/web/ui/dialog.ts';
import { IMMORTAL_ID, IMMORTAL_STATUS_ID, mountImmortal, type ImmortalUi } from '../../src/web/ui/immortal.ts';
import { mountPage, restoreFrame, type PageLayout } from './page.ts';

const rect = (el: Element): DOMRect => el.getBoundingClientRect();
const byId = (id: string): HTMLElement => {
  const el = document.getElementById(id);
  if (el === null) throw new Error(`no #${id}`);
  return el;
};
const meets = (a: DOMRect, b: DOMRect): boolean => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
const shown = (el: HTMLElement): boolean => el.getClientRects().length > 0;

/** Resolves when `cond` holds, polling each task; rejects after 5 s. */
async function until(cond: () => boolean, what: string): Promise<void> {
  const t0 = performance.now();
  while (!cond()) {
    if (performance.now() - t0 > 5000) throw new Error(`${what}: not within 5 s`);
    await new Promise((r) => setTimeout(r, 0));
  }
}

/** Counts the DOM writes to the label and to the status line (read with take()). */
function writes(): { take(): { label: number; status: number }; stop(): void } {
  const label = byId(IMMORTAL_ID);
  const status = byId(IMMORTAL_STATUS_ID);
  const mo = new MutationObserver(() => {});
  const all = { attributes: true, childList: true, characterData: true, subtree: true };
  mo.observe(label, all);
  mo.observe(status, all);
  return {
    take() {
      const rs = mo.takeRecords();
      return { label: rs.filter((r) => label.contains(r.target)).length, status: rs.filter((r) => status.contains(r.target)).length };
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

describe('the label and its announcement', () => {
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

  it('mounts in #view: the label IMMORTAL, aria-hidden and hidden while off; the status line role=status, empty, visually hidden but not out of the accessibility tree', async () => {
    const { page } = await mount();
    const label = byId(IMMORTAL_ID);
    const status = byId(IMMORTAL_STATUS_ID);
    expect([label.parentElement, status.parentElement]).toEqual([page.view, page.view]);
    expect([label.textContent, label.getAttribute('aria-hidden'), label.hidden, shown(label)]).toEqual([IMMORTAL_LABEL, 'true', true, false]);
    expect([status.getAttribute('role'), status.textContent, status.hidden]).toEqual(['status', '', false]);
    const cs = getComputedStyle(status);
    expect([cs.position, cs.width, cs.height, cs.overflow, cs.whiteSpace, cs.display]).toEqual(['absolute', '1px', '1px', 'hidden', 'nowrap', 'block']);
    expect(cs.clipPath).toBe('inset(50%)');
  });

  it('show(true) puts it at the top right of the view in its box, over the stage; show(false) hides it; the status line says each change', async () => {
    const { page, ui } = await mount();
    ui.show(true);
    const label = byId(IMMORTAL_ID);
    expect([label.hidden, shown(label), byId(IMMORTAL_STATUS_ID).textContent]).toEqual([false, true, immortalMessage(true)]);
    const v = rect(page.view);
    const l = rect(label);
    expect([Math.round(l.top - v.top), Math.round(v.right - l.right)], 'top right, 4 px in').toEqual([4, 4]);
    const cs = getComputedStyle(label);
    expect([cs.position, cs.zIndex, cs.fontSize, cs.lineHeight, cs.color, cs.backgroundColor, cs.borderTopWidth, cs.borderTopStyle, cs.borderTopColor, cs.pointerEvents, cs.userSelect])
      .toEqual(['absolute', '15', '12px', '18px', 'rgb(204, 204, 204)', 'rgb(0, 0, 0)', '1px', 'solid', 'rgb(204, 204, 204)', 'none', 'none']);
    // Over the stage: with pointer events on for the probe, the label is what its centre hits.
    label.style.pointerEvents = 'auto';
    expect(document.elementFromPoint(l.left + l.width / 2, l.top + l.height / 2)).toBe(label);
    ui.show(false);
    expect([label.hidden, shown(label), byId(IMMORTAL_STATUS_ID).textContent]).toEqual([true, false, immortalMessage(false)]);
  });

  it('under the dialog, the bottom dev bars and the copy fallback, which cover it where they meet it', async () => {
    const { page, ui } = await mount(667, 375);
    ui.show(true);
    const label = byId(IMMORTAL_ID);
    label.style.pointerEvents = 'auto';
    const l = rect(label);
    const hit = (): Element | null => document.elementFromPoint(l.left + l.width / 2, l.top + l.height / 2);
    expect(hit()).toBe(label);
    // The dialog (z-index 20) covers the whole view.
    const dialog = mountDialog(page.view, { opened: () => {}, closed: () => {}, modalOpen: () => false, keys: [] });
    cleanups.push(() => dialog.dispose());
    expect(byId(DIALOG_ID).contains(hit()), 'the dialog covers it').toBe(true);
    dialog.resume();
    expect(hit(), 'closed, the label again').toBe(label);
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
    Object.assign(bar.style, { position: 'absolute', right: '0', top: '0', width: '200px', height: '40px', zIndex: '25' });
    page.view.append(bar);
    expect(hit(), 'a z-index 25 bar covers it').toBe(bar);
    bar.remove();
    expect(hit()).toBe(label);
  });

  it('hidden with the shell (the text screen hides the shell)', async () => {
    const { page, ui } = await mount();
    ui.show(true);
    expect(shown(byId(IMMORTAL_ID))).toBe(true);
    expect(page.shell.contains(byId(IMMORTAL_ID))).toBe(true);
    page.shell.setAttribute('hidden', '');
    expect(shown(byId(IMMORTAL_ID))).toBe(false);
  });

  it('on a phone 320 to 414 CSS px wide it never meets the dev HUD at the top left, even with the longest readout; at the top centre it would (the negative control)', async () => {
    expect(LONGEST_HUD).toBe('DEAD -7 AR 100 AM 200 W2 K123');
    for (const w of [320, 360, 375, 390, 393, 412, 414]) {
      const { ui } = await mount(w, 640);
      mountDebugHud(document);
      cleanups.push(() => document.getElementById(DEBUG_HUD_ID)?.remove());
      const el = byId(DEBUG_HUD_ID);
      el.textContent = LONGEST_HUD;
      ui.show(true);
      const label = byId(IMMORTAL_ID);
      const what = `${w} px: the HUD ${JSON.stringify(rect(el))}, the label ${JSON.stringify(rect(label))}`;
      expect(meets(rect(el), rect(label)), what).toBe(false);
      expect(rect(label).left - rect(el).right, what).toBeGreaterThan(8);
      // The control: the same label centred at the top.
      Object.assign(label.style, { right: 'auto', left: '50%', transform: 'translateX(-50%)' });
      expect(meets(rect(el), rect(label)), `${what}, centred`).toBe(true);
      for (const f of cleanups.splice(0).reverse()) f();
    }
  });

  it('show() writes only on a change: one label write and one status write a toggle, whatever the calls between; rewriting the same status text would count (the control)', async () => {
    const { ui } = await mount();
    const w = writes();
    cleanups.push(() => w.stop());
    for (let i = 0; i < 100; i++) ui.show(false);
    expect(w.take(), 'off at mount: 100 calls, no write').toEqual({ label: 0, status: 0 });
    for (let i = 0; i < 100; i++) ui.show(true);
    expect(w.take(), 'on: one write each').toEqual({ label: 1, status: 1 });
    for (let i = 0; i < 100; i++) ui.show(i % 2 === 0 ? false : true);
    expect(w.take(), '50 changes each way').toEqual({ label: 100, status: 100 });
    byId(IMMORTAL_STATUS_ID).textContent = immortalMessage(true);
    expect(w.take().status, 'the control: the same text again is a write').toBe(1);
  });

  it('dispose() removes both', async () => {
    const { ui } = await mount();
    ui.dispose();
    expect([document.getElementById(IMMORTAL_ID), document.getElementById(IMMORTAL_STATUS_ID)]).toEqual([null, null]);
  });
});

describe('main.ts shows the sim state, never the keydown (?agent=1&lockstep=1)', () => {
  let page: PageLayout;
  const hook = (): GlyphHook => {
    const g = window.__glyph;
    if (g === undefined) throw new Error('no window.__glyph');
    return g;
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

  it('it is mounted in #view at boot, hidden, with an empty status line; the dev HUD is clear of it', () => {
    const label = byId(IMMORTAL_ID);
    expect([label.parentElement, byId(IMMORTAL_STATUS_ID).parentElement]).toEqual([page.view, page.view]);
    expect([label.hidden, byId(IMMORTAL_STATUS_ID).textContent]).toEqual([true, '']);
    label.hidden = false;
    expect(meets(rect(byId(DEBUG_HUD_ID)), rect(label))).toBe(false);
    label.hidden = true;
  });

  it("a toggle through the agent's clock shows it on that tick's frame and the next toggle hides it, one write each; a held toggle and idle frames write nothing", () => {
    const g = hook();
    g.start();
    expect(g.clock.paused).toBe(false);
    const w = writes();
    try {
      expect(g.clock.advance(30)).toBe(30);
      expect(w.take(), 'idle frames').toEqual({ label: 0, status: 0 });
      expect(g.clock.advance(1, TOGGLE)).toBe(1);
      expect([g.session?.immortal, byId(IMMORTAL_ID).hidden, byId(IMMORTAL_STATUS_ID).textContent]).toEqual([true, false, immortalMessage(true)]);
      expect(w.take(), 'the toggle').toEqual({ label: 1, status: 1 });
      expect(g.clock.advance(60, TOGGLE)).toBe(60);
      expect(g.clock.advance(30)).toBe(30);
      expect(w.take(), 'held, then idle: still on, no write').toEqual({ label: 0, status: 0 });
      expect(g.clock.advance(1, TOGGLE)).toBe(1);
      expect([g.session?.immortal, byId(IMMORTAL_ID).hidden, byId(IMMORTAL_STATUS_ID).textContent]).toEqual([false, true, immortalMessage(false)]);
      expect(w.take(), 'toggled off').toEqual({ label: 1, status: 1 });
    } finally {
      w.stop();
    }
  });

  it("a Shift+I keydown shows nothing by itself: the agent's intents (advance(n), advance(n, intent)) never take the keyboard's latch", () => {
    const g = hook();
    window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyI', key: 'I', shiftKey: true, bubbles: true, cancelable: true }));
    expect(g.clock.advance(5)).toBe(5);
    expect([g.session?.immortal, byId(IMMORTAL_ID).hidden]).toEqual([false, true]);
  });

  it("a dead player's toggle shows nothing", () => {
    const g = hook();
    for (let i = 0; i < 100 && g.session?.state().player.alive === true; i++) g.clock.advance(60);
    expect(g.session?.state().player.alive, 'the player died').toBe(false);
    const w = writes();
    try {
      expect(g.clock.advance(1, TOGGLE)).toBe(1);
      expect([g.session?.immortal, byId(IMMORTAL_ID).hidden]).toEqual([false, true]);
      expect(w.take()).toEqual({ label: 0, status: 0 });
    } finally {
      w.stop();
    }
  });
});
