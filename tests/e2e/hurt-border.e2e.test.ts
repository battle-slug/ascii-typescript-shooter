// The frame border on a player hit, on the built page (R15's margins turn red
// for a moment when the player is hit): real keys and the agent's clock at
// 1280x720 CSS px and dpr 1, ?agent=1&lockstep=1.
// The page measures its grid (106x28 at s 2 here: 12x24 px cells and a
// letterbox of 4 px at the sides and 6 at the top and bottom), and the band is
// the letterbox plus the grid's outer BORDER_FONT_PX·s device px.
//
// Each check screenshots four strips along the canvas's edges (each side's
// letterbox and band, and one cell further in; page.ts rgbAt) and holds every
// pixel that the page's own UI does not cover (the top line, the IMMORTAL
// label, the kill counter, the out-of-ammo signal while it shows, the
// dialog's box) to the CPU mirror of the twin's frame
// (render/frag-mirror.ts), with its map in the view's lower-right corner
// (render/map-plate.ts, whose square the bottom and right strips cross),
// drawn with the border off:
// - with the border off, the screen is that mirror: black where it is black
//   (max channel ≤ 20), and its ink's colour where it draws ink;
// - with it on, each band pixel the mirror draws black reads red (R ≥ 90,
//   R − G ≥ 40, R − B ≥ 40), each pixel it draws as ink keeps its ink's colour
//   (the border never paints a glyph), and outside the band nothing changes.
// The labels' boxes are among those left out, by id; the kill counter shows
// from boot, its border 4 px in, inside the bottom strip's band. The control:
// with its box not left out, the check fails, on that box's pixels only.
// Which ticks show it comes from the stream's own hits, not the hit record: a
// Node Session runs the idle stream and lists the player's hits (a hitscan
// hit in state().hits, or a drop in health and armor: a spit or a shell; the
// idle player takes no pickup), and the border must show on exactly the ticks
// within BORDER_TICKS of one, in Session.hurtBorder (read through the Look)
// and on screen:
// 1. Idle from Start: black through tick 15; gunner 1's hit on tick 16 (hits
//    [1]) turns it red, red to tick 31, then black on 32.
// 2. Immortal mode (Shift+I first): the hit on tick 16 lowers nothing, and the
//    band is red (the hit lands).
// 3. Paused (Esc on tick 20): no tick runs, and the band stays red under the
//    dialog's backdrop, dimmed (R − G ≥ 20), unchanged across 10 screenshots
//    at least 50 ms of the page's time and 3 animation frames apart; resumed,
//    the count runs on: black on tick 32.
// 4. Dead (tick 683, the idle stream's death by a spit): the killing hit shows
//    red, black BORDER_TICKS ticks later, and no later tick turns it red.
// 5. The top line over the band (R22's stand-in, one full line at the view's
//    top left in every build, never red): on tick 16's frame it reads
//    HP 94 AR 0 AM 50 W1 K---, its box reaches into the band's top rows, and
//    while the band around it is red its computed colours and every pixel of
//    its box on screen are greys (labels.ts expectNeutralOnScreen, as for
//    IMMORTAL and the signal): the line is never part of the red cue.

import { describe, expect, it } from 'vitest';
import { createSession } from '../../src/core/dev-formats.ts';
import type { Layout } from '../../src/core/layout/solve.ts';
import { createMirrorScratch, shadePixel, type MirrorInput } from '../../src/core/render/frag-mirror.ts';
import { buildAtlas, PaletteRow } from '../../src/core/render/gpu-layout.ts';
import { BORDER_TICKS } from '../../src/core/render/hit-record.ts';
import { BORDER_FONT_PX, panPxFor } from '../../src/core/render/pixel-map.ts';
import { IDLE_INTENT } from '../../src/core/sim/input.ts';
import { lineText } from '../../src/core/input/status.ts';
import { GUNNER_DAMAGE, PLAYER_MAX_HEALTH, PLAYER_START_AMMO } from '../../src/core/tuning.ts';
import { paletteTexture } from '../../src/core/typeset/palette.ts';
import { DIALOG_ID } from '../../src/web/ui/dialog.ts';
import { IMMORTAL_ID } from '../../src/web/ui/immortal.ts';
import { AMMO_ID, HEALTH_ID, KILLS_ID } from '../../src/web/ui/status.ts';
import { idle, intent, startAndSetup } from './keys.ts';
import { boxOf, expectNeutralColours, expectNeutralOnScreen } from './labels.ts';
import { framesPass, LEVEL, stateOf, useBrowser, type Game, type Look } from './page.ts';

const TOGGLE = intent({ toggleImmortal: 1 });
const ATLAS = buildAtlas();
const PALETTE = paletteTexture();
/** Black on screen: no channel above this (page.ts inkAt's threshold). */
const BLACK_MAX = 20;
/** An ink pixel's colour on screen against the mirror's, per channel (both engines measured exact at dpr 1). */
const INK_TOLERANCE = 8;

/** The idle stream's player hits and death, from a Node Session (render 'none'): the sim's own facts, not the hit record's. */
const IDLE = ((ticks: number): { readonly hits: readonly number[]; readonly death: number } => {
  const s = createSession({ level: LEVEL, seed: 0, layout: 'desktop-1920' });
  const hits: number[] = [];
  let death = 0;
  let p = s.state().player;
  for (let t = 1; t <= ticks; t++) {
    s.step(IDLE_INTENT, { render: 'none' });
    const st = s.state();
    if (st.hits.length > 0 || st.player.health + st.player.armor < p.health + p.armor) hits.push(t);
    if (death === 0 && !st.player.alive) death = t;
    p = st.player;
  }
  return { hits, death };
})(900);

/** The page's labels over the view: IMMORTAL, the kill counter and the out-of-ammo signal. */
const LABEL_IDS = [IMMORTAL_ID, KILLS_ID, AMMO_ID];

/** The border shows on tick t: a hit landed on one of the BORDER_TICKS ticks to t. */
const borderAt = (t: number): boolean => IDLE.hits.some((h) => h <= t && t - h < BORDER_TICKS);

interface Rect {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

/** The four strips along the canvas's edges: each side's letterbox and band, and one cell further in. */
function strips(L: Layout): Rect[] {
  const b = BORDER_FONT_PX * L.s;
  const sx = L.marginX + b + L.cellW;
  const sy = L.marginY + b + L.cellH;
  return [
    { x: 0, y: 0, w: L.devW, h: sy },
    { x: 0, y: L.devH - sy, w: L.devW, h: sy },
    { x: 0, y: sy, w: sx, h: L.devH - 2 * sy },
    { x: L.devW - sx, y: sy, w: sx, h: L.devH - 2 * sy },
  ];
}

/** The border's region, R15's margins: the letterbox, and the grid's outer BORDER_FONT_PX·s device px. */
function inBand(L: Layout, x: number, y: number): boolean {
  const b = BORDER_FONT_PX * L.s;
  const px = x - L.marginX;
  const py = y - L.marginY;
  return px < b || py < b || px >= L.cols * L.cellW - b || py >= L.rows * L.cellH - b;
}

/** A box of the page's own UI over the canvas, in device px (CSS px at dpr 1), half-open. */
interface Box {
  readonly x0: number;
  readonly y0: number;
  readonly x1: number;
  readonly y1: number;
}

/**
 * The boxes of every element painted over the canvas (the top line, the IMMORTAL label, the dialog's box): their
 * pixels are not the canvas's. The dialog's backdrop, a translucent layer over the whole view, is not one: it dims
 * what it covers.
 */
function uiBoxes(g: Game): Promise<Box[]> {
  return g.page.evaluate((dialogId) => {
    const canvas = document.querySelector('#stage canvas');
    if (canvas === null) throw new Error('no canvas');
    const skip = new Set<Element>([canvas]);
    for (let e = canvas.parentElement; e !== null; e = e.parentElement) skip.add(e);
    const backdrop = document.getElementById(dialogId);
    if (backdrop !== null) skip.add(backdrop);
    const c = canvas.getBoundingClientRect();
    const out: { x0: number; y0: number; x1: number; y1: number }[] = [];
    for (const el of document.body.querySelectorAll('*')) {
      if (skip.has(el) || getComputedStyle(el).visibility !== 'visible') continue;
      for (const r of el.getClientRects()) {
        if (r.width <= 0 || r.height <= 0 || r.right <= c.left || r.left >= c.right || r.bottom <= c.top || r.top >= c.bottom) continue;
        out.push({ x0: Math.floor(r.left), y0: Math.floor(r.top), x1: Math.ceil(r.right), y1: Math.ceil(r.bottom) });
      }
    }
    return out;
  }, DIALOG_ID);
}

const covered = (ui: readonly Box[], x: number, y: number): boolean => ui.some((b) => x >= b.x0 && x < b.x1 && y >= b.y0 && y < b.y1);
const sameBox = (a: Box, b: Box): boolean => a.x0 === b.x0 && a.y0 === b.y0 && a.x1 === b.x1 && a.y1 === b.y1;

/**
 * The page's labels over the view that are shown, by id, in device px as uiBoxes gives them: IMMORTAL (top right, while
 * the mode is on), the kill counter (bottom left, always) and the out-of-ammo signal (stacked over the counter, at 5
 * rounds or fewer). The counter's border sits 4 px in, inside the bottom strip's band, so the check must leave its
 * pixels out.
 */
function labelBoxes(g: Game): Promise<Record<string, Box>> {
  return g.page.evaluate((ids) => {
    const out: Record<string, { x0: number; y0: number; x1: number; y1: number }> = {};
    for (const id of ids) {
      const el = document.getElementById(id);
      const r = el?.getClientRects()[0];
      if (r === undefined) continue;
      out[id] = { x0: Math.floor(r.left), y0: Math.floor(r.top), x1: Math.ceil(r.right), y1: Math.ceil(r.bottom) };
    }
    return out;
  }, LABEL_IDS);
}

/** The mirror of the twin's current frame, its map included, over `r` with the border off, in the colour row: RGBA per pixel, row-major. */
function mirrorOff(g: Game, r: Rect): Uint8Array {
  const L = g.layout;
  const t = g.twin();
  const cells = t.frame('cells');
  const f: MirrorInput = {
    grid: L,
    devW: L.devW,
    devH: L.devH,
    scene: cells.gpu,
    overlay: t.overlay.gpu,
    atlas: ATLAS,
    palette: PALETTE,
    paletteRow: PaletteRow.color,
    panPx: panPxFor(cells.meta.frac, L.cellW),
    shakeX: 0,
    shakeY: 0,
    border: false,
    map: t.map.plate,
  };
  const k = createMirrorScratch();
  const out = new Uint8Array(r.w * r.h * 4);
  for (let j = 0; j < r.h; j++) for (let i = 0; i < r.w; i++) shadePixel(f, r.x + i, r.y + j, k, out, (j * r.w + i) * 4);
  return out;
}

/** What one look at the strips found: pixels checked by kind, and the ones that broke their rule (the first few named). */
interface StripCheck {
  /** Band pixels the mirror draws black: red while the border shows, else black. */
  ground: number;
  /** Band pixels the mirror draws as ink: that ink's colour. */
  ink: number;
  /** Pixels outside the band: the mirror's, black or its ink's colour. */
  outside: number;
  bad: number;
  readonly examples: string[];
  /** Every pixel that broke its rule, [x, y]. */
  readonly badAt: [number, number][];
}

/** The strips on screen against the mirror of the twin's frame with the border off, the border `on` or not, outside the boxes `ui` (the header's rules). */
async function checkBand(g: Game, on: boolean, ui: readonly Box[]): Promise<StripCheck> {
  const L = g.layout;
  const c: StripCheck = { ground: 0, ink: 0, outside: 0, bad: 0, examples: [], badAt: [] };
  for (const r of strips(L)) {
    const screen = await g.rgbAt(r.x, r.y, r.w, r.h);
    const m = mirrorOff(g, r);
    for (let j = 0; j < r.h; j++) {
      for (let i = 0; i < r.w; i++) {
        const x = r.x + i;
        const y = r.y + j;
        if (covered(ui, x, y)) continue;
        const o = (j * r.w + i) * 3;
        const s = [screen[o] ?? 0, screen[o + 1] ?? 0, screen[o + 2] ?? 0] as const;
        const mm = [m[(j * r.w + i) * 4] ?? 0, m[(j * r.w + i) * 4 + 1] ?? 0, m[(j * r.w + i) * 4 + 2] ?? 0] as const;
        const black = mm[0] === 0 && mm[1] === 0 && mm[2] === 0;
        const band = inBand(L, x, y);
        let ok: boolean;
        if (black && band && on) {
          c.ground++;
          ok = s[0] >= 90 && s[0] - s[1] >= 40 && s[0] - s[2] >= 40;
        } else if (black) {
          if (band) c.ground++;
          else c.outside++;
          ok = Math.max(...s) <= BLACK_MAX;
        } else {
          if (band) c.ink++;
          else c.outside++;
          ok = Math.max(Math.abs(s[0] - mm[0]), Math.abs(s[1] - mm[1]), Math.abs(s[2] - mm[2])) <= INK_TOLERANCE;
        }
        if (!ok) {
          c.bad++;
          c.badAt.push([x, y]);
          if (c.examples.length < 5) c.examples.push(`(${x}, ${y}) ${band ? 'band' : 'inside'}: mirror ${mm.join(',')}, screen ${s.join(',')}`);
        }
      }
    }
  }
  return c;
}

/**
 * The strips on screen against the mirror of the twin's frame with the border off, the border `on` or not (the
 * header's rules), after the page's frame is checked to be the twin's; every element painted over the canvas is left
 * out, the labels named among them.
 */
async function expectBand(g: Game, on: boolean, what: string): Promise<void> {
  await g.expectTwinFrame(what);
  const L = g.layout;
  const ui = await uiBoxes(g);
  const labels = await labelBoxes(g);
  expect(Object.keys(labels), `${what}: the kill counter shows`).toContain(KILLS_ID);
  for (const [id, b] of Object.entries(labels)) expect(ui.some((u) => sameBox(u, b)), `${what}: #${id}'s box ${JSON.stringify(b)} left out`).toBe(true);
  const c = await checkBand(g, on, ui);
  expect(c.bad, `${what}: the band ${on ? 'red over its black pixels only' : 'black'}, ink kept, nothing else changed (${c.ground} band pixels black without the border, ${c.ink} ink, ${c.outside} outside): ${c.examples.join('; ')}`).toBe(0);
  // Not vacuous: most of the band is seen (the labels, the top line among them, cover a little of it), and so is ink inside it.
  const band = strips(L).reduce((n, r) => {
    let k = 0;
    for (let j = 0; j < r.h; j++) for (let i = 0; i < r.w; i++) if (inBand(L, r.x + i, r.y + j)) k++;
    return n + k;
  }, 0);
  expect(c.ground, `${what}: the band pixels checked (of ${band}, the strips' corners counted twice)`).toBeGreaterThan(band * 0.8);
  expect(c.ink, `${what}: ink pixels inside the band, kept`).toBeGreaterThanOrEqual(100);
  expect(c.outside, `${what}: pixels checked beyond the band`).toBeGreaterThan(0);
}

/** The control: the same check with the kill counter's box not left out fails, on pixels of that box only. */
async function expectCounterSeen(g: Game, on: boolean, what: string): Promise<void> {
  const ui = await uiBoxes(g);
  const k = (await labelBoxes(g))[KILLS_ID];
  if (k === undefined) throw new Error(`${what}: no kill counter`);
  const c = await checkBand(g, on, ui.filter((b) => !sameBox(b, k)));
  expect(c.bad, `${what}: the counter ${JSON.stringify(k)} unmasked breaks the band's rules`).toBeGreaterThan(0);
  expect(c.badAt.filter(([x, y]) => !(x >= k.x0 && x < k.x1 && y >= k.y0 && y < k.y1)), `${what}: on the counter's pixels only`).toEqual([]);
}

/** Advances one keyboard tick (no key down: idle) to tick t, and checks hurtBorder there against the stream's hits; the look. */
async function idleTick(g: Game, t: number): Promise<Look> {
  const v = await g.advanceKeys(IDLE_INTENT);
  expect(v.read.tick, 'one tick').toBe(t);
  expect(v.hurtBorder, `tick ${t}: Session.hurtBorder, within BORDER_TICKS of a hit`).toBe(borderAt(t));
  expect(g.twin().hurtBorder, `tick ${t}: the twin's`).toBe(borderAt(t));
  return v;
}

describe('the frame border on a player hit, on the built page', () => {
  const browser = useBrowser();

  it("idle: black through tick 15; gunner 1's hit on tick 16 turns the band red over its black pixels only, ink kept and nothing else changed; red to tick 31, then black on tick 32", async () => {
    expect(IDLE.hits.filter((h) => h <= 32), "the idle stream's hits to tick 32: gunner 1's, on tick 16").toEqual([16]);
    const g = await browser.open();
    await startAndSetup(g);
    expect(BORDER_FONT_PX * g.layout.s, 'the band inside the grid, at least 3 CSS px at dpr 1').toBeGreaterThanOrEqual(3);
    for (let t = 1; t <= 32; t++) {
      const v = await idleTick(g, t);
      if (t === 16) expect(stateOf(v).hits, "tick 16: gunner 1's hit lands").toEqual([1]);
      if (t === 15 || t === 16 || t === 31 || t === 32) await expectBand(g, v.hurtBorder, `tick ${t}`);
      if (t === 15 || t === 16) await expectCounterSeen(g, v.hurtBorder, `the control, tick ${t}`);
    }
  });

  it("immortal mode (Shift+I first): gunner 1's hit on tick 16 lowers nothing, and the band is red", async () => {
    const g = await browser.open();
    await startAndSetup(g);
    await g.press('Shift+KeyI');
    expect(stateOf(await g.advanceKeys(TOGGLE)).player.immortal, 'on from tick 1').toBe(true);
    expect((await g.advanceKeys(...idle(14))).hurtBorder, 'tick 15: no border').toBe(false);
    const v = await g.advanceKeys(IDLE_INTENT);
    expect(stateOf(v).hits, "tick 16: gunner 1's hit lands").toEqual([1]);
    expect(stateOf(v).player).toMatchObject({ health: PLAYER_MAX_HEALTH, armor: 0, immortal: true });
    expect(v.hurtBorder, 'tick 16: Session.hurtBorder').toBe(true);
    await expectBand(g, true, 'immortal, tick 16');
  });

  it("paused on tick 20 (Esc): no tick runs, the band stays red under the dialog's backdrop, dimmed and unchanged across 10 screenshots; resumed, the count runs on: black on tick 32", async () => {
    const g = await browser.open();
    await startAndSetup(g);
    for (let t = 1; t <= 20; t++) await idleTick(g, t);
    await g.press('Escape');
    await g.expectDialog('paused');
    expect(await g.advance(1), 'no tick runs while paused').toBe(0);
    const v = await g.look('paused');
    expect([v.read.tick, v.hurtBorder], 'still tick 20, the border on').toEqual([20, true]);
    await g.expectTwinFrame('paused');
    const L = g.layout;
    const ui = await uiBoxes(g);
    const mirrors = strips(L).map((r) => mirrorOff(g, r));
    let first: Uint8Array[] | null = null;
    for (let n = 0; n < 10; n++) {
      if (n > 0) await framesPass(g, 3, 50);
      const shots: Uint8Array[] = [];
      for (const r of strips(L)) shots.push(await g.rgbAt(r.x, r.y, r.w, r.h));
      if (first !== null) {
        for (let k = 0; k < shots.length; k++) expect(Buffer.compare(shots[k] as Uint8Array, first[k] as Uint8Array), `paused, screenshot ${n + 1}: strip ${k} unchanged`).toBe(0);
        continue;
      }
      first = shots;
      // The band's pixels that are black without the border, outside the dialog's box (and the top line): red, dimmed by the backdrop.
      let seen = 0;
      let dim = 0;
      const examples: string[] = [];
      strips(L).forEach((r, k) => {
        const m = mirrors[k] as Uint8Array;
        const s = shots[k] as Uint8Array;
        for (let j = 0; j < r.h; j++) {
          for (let i = 0; i < r.w; i++) {
            const x = r.x + i;
            const y = r.y + j;
            const q = j * r.w + i;
            if (!inBand(L, x, y) || covered(ui, x, y) || (m[q * 4] ?? 0) + (m[q * 4 + 1] ?? 0) + (m[q * 4 + 2] ?? 0) !== 0) continue;
            seen++;
            if ((s[q * 3] ?? 0) - (s[q * 3 + 1] ?? 0) >= 20) continue;
            dim++;
            if (examples.length < 5) examples.push(`(${x}, ${y}) ${s[q * 3] ?? 0},${s[q * 3 + 1] ?? 0},${s[q * 3 + 2] ?? 0}`);
          }
        }
      });
      expect(dim, `paused: the band red under the backdrop, R − G ≥ 20 (${seen} pixels): ${examples.join('; ')}`).toBe(0);
      expect(seen, 'paused: the band pixels checked').toBeGreaterThan(10_000);
    }
    await g.press('Escape');
    await g.expectDialog(null);
    for (let t = 21; t <= 32; t++) {
      const v = await idleTick(g, t);
      if (t === 31 || t === 32) await expectBand(g, v.hurtBorder, `resumed, tick ${t}`);
    }
  });

  it("the top line over the band: on tick 16's frame, gunner 1's hit, it reads HP 94 AR 0 AM 50 W1 K---, its box reaches into the band, and while the band around it is red every pixel of it on screen is a grey", async () => {
    const g = await browser.open();
    await startAndSetup(g);
    let v = await idleTick(g, 1);
    for (let t = 2; t <= 16; t++) v = await idleTick(g, t);
    expect(stateOf(v).hits, "tick 16: gunner 1's hit lands").toEqual([1]);
    expect(v.line, "tick 16's frame: the hit's health").toBe(lineText(PLAYER_MAX_HEALTH - GUNNER_DAMAGE, 0, PLAYER_START_AMMO, 1, 0));
    await expectBand(g, true, 'tick 16, around the top line');
    const b = await boxOf(g, HEALTH_ID);
    if (b === null) throw new Error('no top line');
    const L = g.layout;
    let over = 0;
    for (let y = Math.ceil(b.top); y < Math.floor(b.bottom); y++) for (let x = Math.ceil(b.left); x < Math.floor(b.right); x++) if (inBand(L, x, y)) over++;
    expect(over, `the top line ${JSON.stringify(b)}: its pixels in the band`).toBeGreaterThan(0);
    await expectNeutralColours(g, HEALTH_ID, 'tick 16');
    await expectNeutralOnScreen(g, HEALTH_ID, 'tick 16, the band red');
  });

  it(`dead (the idle stream's death, by a spit): the killing hit turns the band red, black BORDER_TICKS ticks later, and no later tick turns it red`, async () => {
    const death = IDLE.death;
    expect(death, "the idle stream's death tick").toBe(683);
    expect(IDLE.hits.at(-1), 'the last hit is the killing one').toBe(death);
    const g = await browser.open();
    await startAndSetup(g);
    expect(await g.advance(death - 1)).toBe(death - 1);
    expect(stateOf(await g.look('the tick before')).player.alive, 'alive on the tick before').toBe(true);
    for (let t = death; t <= death + BORDER_TICKS; t++) {
      const v = await idleTick(g, t);
      expect(stateOf(v).player.alive, `tick ${t}: dead`).toBe(false);
      if (t === death || t === death + BORDER_TICKS) await expectBand(g, v.hurtBorder, `dead, tick ${t}`);
    }
    // A hit shows the border on BORDER_TICKS ticks in a row, so a look every BORDER_TICKS / 2 ticks sees any later one.
    const every = BORDER_TICKS >> 1;
    for (let t = death + BORDER_TICKS + every; t <= death + BORDER_TICKS + 120; t += every) {
      const v = await g.advanceKeys(...idle(every));
      expect([v.read.tick, v.hurtBorder, g.twin().hurtBorder, borderAt(t)], `tick ${t}: no border, the twin's neither, and no hit since the death`).toEqual([t, false, false, false]);
    }
    await expectBand(g, false, `dead, tick ${death + BORDER_TICKS + 120}`);
  });
});
