// main.ts shows a player hit on the frame border (R15's margins turn red for
// a moment): uploadCurrent sets the renderer's border from the Session's
// hurtBorder on every upload, beside the immortal label. In Chromium and
// WebKit, booted with ?agent=1&lockstep=1 on index.html's own style and
// #shell (tests/gl/page.ts). Every frame the page presents is read back in its
// draw's task (a drawArrays probe installed before the boot) and held at zero
// tolerance to the mirror of the Session's frame (render/frag-mirror.ts), its
// map in the view's lower-right corner included (render/map-plate.ts), at the
// page's layout, pan, palette and row, the border on exactly while
// session.hurtBorder holds. The tests run in order, on the one boot.
//
// - Idle from Start: no border through tick 15; the band from tick 16 (gunner
//   1's shot, the idle stream's first hit), on every tick to 31, and off from
//   tick 32, BORDER_TICKS after it.
// - While it shows: a layout change re-presents it at the new grid and scale;
//   mono, the deutan preset and ?cvd=p (the F6, F9 and F10 debug keys, main.ts's
//   option path) draw it in their row's colour; paused (Esc), no tick runs and a
//   layout change re-presents the same tick with it, and resumed, the count
//   runs on; a context loss and restore presents it again; a canvas
//   replacement (the watchdog, RESTORE_WATCHDOG_MS after a lasting loss)
//   presents it on the fresh canvas's first draw.
// - Immortal mode shows it: the next hit lands (tick 74), health unchanged.

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { page as browserPage } from 'vitest/browser';
import type { Layout } from '../../src/core/layout/solve.ts';
import { createMirrorScratch, renderMirror } from '../../src/core/render/frag-mirror.ts';
import { buildAtlas } from '../../src/core/render/gpu-layout.ts';
import { BORDER_TICKS } from '../../src/core/render/hit-record.ts';
import { panPxFor } from '../../src/core/render/pixel-map.ts';
import type { Session } from '../../src/core/session.ts';
import { IDLE_INTENT, type TickIntent } from '../../src/core/sim/input.ts';
import { paletteRowFor } from '../../src/core/typeset/palette.ts';
import type { GlyphHook } from '../../src/web/agent-hook.ts';
import { paletteFor } from '../../src/web/render-options.ts';
import { mountPage, restoreFrame, type PageLayout } from './page.ts';
import { pixelMismatch } from './util.ts';

/** main.ts's watchdog: a context still lost this long while visible is replaced by a fresh canvas. */
const RESTORE_WATCHDOG_MS = 5000;
/** The idle stream's first hit on the player (seed 0): gunner 1's shot. */
const FIRST_HIT = 16;
/** Its next hit, which immortal mode must show too. */
const NEXT_HIT = 74;
const TOGGLE: TickIntent = { ...IDLE_INTENT, toggleImmortal: 1 };
const ATLAS = buildAtlas();
const scratch = createMirrorScratch();

/** One draw the page made, read back in its task (top row first). */
interface Drawn {
  readonly canvas: HTMLCanvasElement;
  readonly w: number;
  readonly h: number;
  readonly px: Uint8Array;
}

/** The draws since the last arm(), in order. */
let drawn: Drawn[] = [];
let probing = false;
const arm = (): void => {
  drawn = [];
  probing = true;
};

/** Reads back every drawArrays the page makes, in the draw's task (preserveDrawingBuffer is false), while armed. */
function installProbe(): void {
  const proto = WebGL2RenderingContext.prototype;
  const real = proto.drawArrays;
  proto.drawArrays = function (this: WebGL2RenderingContext, mode: GLenum, first: GLint, count: GLsizei): void {
    real.call(this, mode, first, count);
    if (!probing) return;
    const w = this.drawingBufferWidth;
    const h = this.drawingBufferHeight;
    const raw = new Uint8Array(w * h * 4);
    this.pixelStorei(this.PACK_ALIGNMENT, 1);
    this.readPixels(0, 0, w, h, this.RGBA, this.UNSIGNED_BYTE, raw);
    const px = new Uint8Array(w * h * 4);
    for (let y = 0; y < h; y++) px.set(raw.subarray((h - 1 - y) * w * 4, (h - y) * w * 4), y * w * 4);
    drawn.push({ canvas: this.canvas as HTMLCanvasElement, w, h, px });
  };
}

let page: PageLayout;
const hook = (): GlyphHook => {
  const g = window.__glyph;
  if (g === undefined) throw new Error('no window.__glyph');
  return g;
};
const live = (): Session => {
  const s = hook().session;
  if (s === null) throw new Error('no Session');
  return s;
};
const layoutNow = (): Layout => {
  const L = hook().layout();
  if (L === null) throw new Error('no layout');
  return L;
};
const stageCanvas = (): HTMLCanvasElement => {
  const c = page.stage.querySelector('canvas');
  if (!(c instanceof HTMLCanvasElement)) throw new Error('no canvas in #stage');
  return c;
};

/** Resolves when `cond` holds, polling each task; rejects after `ms`. */
async function until(cond: () => boolean, what: string, ms = 5000): Promise<void> {
  const t0 = performance.now();
  while (!cond()) {
    if (performance.now() - t0 > ms) throw new Error(`${what}: not within ${ms} ms`);
    await new Promise((r) => setTimeout(r, 0));
  }
}
/** Resolves in the task after `type` fires on `target` (a restore must wait for the loss event's dispatch to end). */
const after = (target: EventTarget, type: string): Promise<void> => new Promise((resolve) => target.addEventListener(type, () => setTimeout(resolve, 0), { once: true }));
const key = (code: string): boolean => window.dispatchEvent(new KeyboardEvent('keydown', { code, key: code, bubbles: true, cancelable: true }));

/** The mirror of the page's current frame: its Session's cells, overlay and map at its layout, pan, palette and row. */
function mirror(border: boolean): { readonly L: Layout; readonly px: Uint8Array } {
  const s = live();
  const L = layoutNow();
  const o = s.options;
  const cells = s.frame('cells');
  const px = new Uint8Array(L.devW * L.devH * 4);
  const paletteRow = paletteRowFor({ mono: o.mono, threatPreset: o.threatPreset, cvd: o.cvd });
  renderMirror({ grid: L, devW: L.devW, devH: L.devH, scene: cells.gpu, overlay: s.overlay.gpu, atlas: ATLAS, palette: paletteFor(o), paletteRow, panPx: panPxFor(cells.meta.frac, L.cellW), shakeX: 0, shakeY: 0, border, map: s.map.plate }, px, scratch);
  return { L, px };
}

/** The draw `d` is the page's current frame with the border as hurtBorder says, which must be `border`; with it on, the band shows. */
async function expectDrawn(d: Drawn | undefined, border: boolean, what: string): Promise<void> {
  expect(live().hurtBorder, `${what}: hurtBorder`).toBe(border);
  if (d === undefined) throw new Error(`${what}: nothing was drawn`);
  const want = mirror(border);
  expect([d.w, d.h], `${what}: the drawing buffer is the layout's`).toEqual([want.L.devW, want.L.devH]);
  const m = await pixelMismatch(`page-border-${what.replace(/\W+/g, '-')}`, d.w, d.h, want.px, d.px);
  expect(m, `${what}: ${m ?? ''}`).toBeNull();
  if (border) {
    const off = mirror(false).px;
    let n = 0;
    for (let i = 0; i < off.length; i += 4) if (off[i] !== want.px[i] || off[i + 1] !== want.px[i + 1] || off[i + 2] !== want.px[i + 2]) n++;
    expect(n, `${what}: the band changes pixels`).toBeGreaterThan(0);
  }
}

/** advance(1) through the agent's clock; its one draw (uploadCurrent, then presentCurrent). */
function step(intent: TickIntent = IDLE_INTENT): Drawn | undefined {
  arm();
  expect(hook().clock.advance(1, intent), 'the tick ran').toBe(1);
  probing = false;
  expect(drawn, 'one draw a tick').toHaveLength(1);
  return drawn[0];
}

beforeAll(async () => {
  installProbe();
  page = await mountPage(1280, 720);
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
  probing = false;
  await restoreFrame();
});

describe('main.ts draws the Session’s frame border (?agent=1&lockstep=1)', () => {
  it(`from Start: no border through tick ${FIRST_HIT - 1}; the band from tick ${FIRST_HIT}, gunner 1’s hit`, async () => {
    const g = hook();
    g.start();
    expect(g.read().mask).toBe(0);
    for (let t = 1; t < FIRST_HIT; t++) {
      const d = step();
      expect(live().hurtBorder, `tick ${t}`).toBe(false);
      if (t === 1 || t === FIRST_HIT - 1) await expectDrawn(d, false, `tick ${t}`);
    }
    const d = step();
    expect([live().tick, g.read().state?.hits]).toEqual([FIRST_HIT, [1]]);
    await expectDrawn(d, true, `tick ${FIRST_HIT}`);
  });

  it('a layout change while it shows re-presents it at the new grid and scale', async () => {
    const before = layoutNow();
    arm();
    await browserPage.viewport(640, 480);
    await until(() => layoutNow() !== before && drawn.some((d) => d.w === layoutNow().devW && d.h === layoutNow().devH), 'the new layout, drawn');
    probing = false;
    const L = layoutNow();
    expect(L.s, `the scale falls (from ${before.s}, at dpr ${devicePixelRatio})`).toBeLessThan(before.s);
    expect(live().tick).toBe(FIRST_HIT);
    await expectDrawn(drawn.find((d) => d.w === L.devW && d.h === L.devH), true, 'the layout change');
  });

  it('mono, the deutan preset and ?cvd=p (F6, F9, F10: main.ts’s option path) draw it in their row’s colour', async () => {
    for (const [code, what, back] of [['F6', 'mono', 1], ['F9', 'the deutan preset', 3], ['F10', '?cvd=p', 3]] as const) {
      arm();
      key(code);
      probing = false;
      try {
        await expectDrawn(drawn.at(-1), true, what);
      } finally {
        // Step the option on round to its default.
        for (let i = 0; i < back; i++) key(code);
      }
    }
    expect(live().options).toMatchObject({ mono: false, threatPreset: 'default', cvd: null });
  });

  it('paused (Esc): no tick runs, a layout change re-presents the same tick with it; resumed, the count runs on', async () => {
    const g = hook();
    step();
    const tick = live().tick;
    key('Escape');
    try {
      expect(g.read().dialog).toBe('paused');
      expect(g.clock.advance(1)).toBe(0);
      const before = layoutNow();
      arm();
      await browserPage.viewport(700, 500);
      await until(() => layoutNow() !== before && drawn.some((d) => d.w === layoutNow().devW), 'the new layout, drawn');
      probing = false;
      expect(live().tick, 'no tick ran').toBe(tick);
      await expectDrawn(drawn.find((d) => d.w === layoutNow().devW && d.h === layoutNow().devH), true, 'paused, a layout change');
    } finally {
      probing = false;
      g.start();
    }
    expect(g.read().dialog).toBeNull();
    await expectDrawn(step(), true, 'resumed');
  });

  it('a context loss and restore while it shows: the restore presents it', async () => {
    const g = hook();
    const canvas = stageCanvas();
    const lost = after(canvas, 'webglcontextlost');
    g.loseContext();
    await lost;
    expect(g.read().pause.ctxLost).toBe(true);
    arm();
    const restored = after(canvas, 'webglcontextrestored');
    g.restoreContext();
    await restored;
    await until(() => g.read().mask === 0, 'the restore resumes');
    probing = false;
    await expectDrawn(drawn[0], true, 'the restore’s present');
  });

  it('a canvas replacement (the watchdog, after a lasting loss): the fresh canvas’s first draw shows it', async () => {
    const g = hook();
    expect(document.hidden, 'the watchdog arms only while visible').toBe(false);
    const old = stageCanvas();
    const lost = after(old, 'webglcontextlost');
    g.loseContext();
    await lost;
    arm();
    await until(() => page.stage.querySelector('canvas') !== old, 'the replacement', RESTORE_WATCHDOG_MS + 5000);
    await until(() => g.read().mask === 0, 'the replacement resumes');
    probing = false;
    const fresh = stageCanvas();
    await expectDrawn(drawn.find((d) => d.canvas === fresh), true, 'the fresh canvas’s first draw');
    // It goes on drawing it there.
    await expectDrawn(step(), true, 'the next tick, on the fresh canvas');
  }, RESTORE_WATCHDOG_MS + 30_000);

  it(`it goes off ${BORDER_TICKS} ticks after the hit: on through tick ${FIRST_HIT + BORDER_TICKS - 1}, off at ${FIRST_HIT + BORDER_TICKS}`, async () => {
    while (live().tick < FIRST_HIT + BORDER_TICKS - 2) {
      step();
      expect(live().hurtBorder, `tick ${live().tick}`).toBe(true);
    }
    await expectDrawn(step(), true, `tick ${FIRST_HIT + BORDER_TICKS - 1}`);
    await expectDrawn(step(), false, `tick ${FIRST_HIT + BORDER_TICKS}`);
  });

  it(`immortal mode shows it: the next hit (tick ${NEXT_HIT}) lands, health unchanged`, async () => {
    step(TOGGLE);
    expect(live().immortal).toBe(true);
    const health = live().state().player.health;
    while (live().tick < NEXT_HIT - 1) {
      step();
      expect(live().hurtBorder, `tick ${live().tick}`).toBe(false);
    }
    await expectDrawn(step(), true, `immortal, tick ${NEXT_HIT}`);
    expect(live().state().player.health).toBe(health);
  });
});
