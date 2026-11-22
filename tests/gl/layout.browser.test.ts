// The devicePixels() adapter (src/web/layout/measure.ts) per device row of the
// layout table (plan: "Layout solver" step 1 and "Research Insights: layout"),
// with real ResizeObserver entries from the engine under test.
//
// The headless page runs at its own devicePixelRatio (1). Each row sizes an
// element to the device's CSS size (devW / dpr × devH / dpr) and passes the
// real entry with the device's dpr, so a device-pixel box equal to the CSS box
// at dpr ≥ 1.25 is exactly the emulation case the distrust rule exists for:
// the adapter must answer round(contentBox × dpr) = the device size, and the
// solver must give that row's grid. WebKit has no devicePixelContentBoxSize
// (bug 219005) and takes the same fallback. At dpr 1 a trusted device-pixel
// box is used as is. Synthetic entries then pin the rule's other branches.

import { afterEach, describe, expect, it } from 'vitest';
import { LAYOUT_PRESETS, presetLayout } from '../../src/core/layout/presets.ts';
import { solveLayout } from '../../src/core/layout/solve.ts';
import { devicePixels } from '../../src/web/layout/measure.ts';

/** The device pixel ratio of each preset's device (CSS width = devW / dpr). */
const DPR: Readonly<Record<string, number>> = {
  'iphone11-portrait': 2,
  'iphone11-landscape': 2,
  'iphone11-landscape-safe': 2,
  'iphonese2-portrait': 2,
  'iphonese2-landscape': 2,
  'pixel4a-portrait': 2.75,
  'pixel4a-landscape': 2.75,
  'a51-portrait': 2.625,
  'a51-landscape': 2.625,
  'a51-landscape-nav': 2.625,
  'motog7play-portrait': 2,
  'motog7play-landscape': 2,
  'a10-portrait': 2,
  'a10-landscape': 2,
  'desktop-1366': 1,
  'desktop-1920': 1,
  'desktop-2560': 1,
};

const ROWS = Object.entries(LAYOUT_PRESETS).map(([id, p]) => [id, p.devW, p.devH, DPR[id] ?? NaN] as const);

const els: HTMLElement[] = [];
afterEach(() => {
  for (const el of els.splice(0)) el.remove();
});

/** The first ResizeObserver entry for an element of this CSS size. */
function observe(cssW: number, cssH: number): Promise<ResizeObserverEntry> {
  // A clipping 1 × 1 box, so the large stage never changes the page's scroll extent.
  const clip = document.createElement('div');
  Object.assign(clip.style, { position: 'fixed', left: '0px', top: '0px', width: '1px', height: '1px', overflow: 'hidden' });
  const el = document.createElement('div');
  Object.assign(el.style, { position: 'absolute', left: '0px', top: '0px', width: `${cssW}px`, height: `${cssH}px` });
  clip.append(el);
  document.body.append(clip);
  els.push(clip);
  return new Promise((resolve) => {
    const ro = new ResizeObserver((entries) => {
      const e = entries.at(-1);
      if (e === undefined) return;
      ro.disconnect();
      // Resume in the next task: a test continuing inside the delivery loop
      // would observe the next element there ("loop completed with undelivered notifications").
      setTimeout(() => resolve(e), 0);
    });
    try {
      ro.observe(el, { box: 'device-pixel-content-box' });
    } catch {
      ro.observe(el, { box: 'content-box' });
    }
  });
}

/** A synthetic entry: a CSS content box and, optionally, a device-pixel box. */
function entry(cssW: number, cssH: number, dev?: readonly [number, number]): ResizeObserverEntry {
  const box = (w: number, h: number): ResizeObserverSize => ({ inlineSize: w, blockSize: h });
  const e = {
    contentRect: { width: cssW, height: cssH },
    contentBoxSize: [box(cssW, cssH)],
    borderBoxSize: [box(cssW, cssH)],
    devicePixelContentBoxSize: dev === undefined ? undefined : [box(dev[0], dev[1])],
  };
  return e as unknown as ResizeObserverEntry;
}

describe('devicePixels: every device row, from a real ResizeObserver entry', () => {
  it('every preset has a device pixel ratio', () => {
    for (const [id, , , dpr] of ROWS) expect(dpr, id).toBeGreaterThanOrEqual(1);
  });

  it.each(ROWS)('%s (%i × %i at dpr %d) measures its device size and solves its grid', async (id, devW, devH, dpr) => {
    const e = await observe(devW / dpr, devH / dpr);
    expect(devicePixels(e, dpr)).toEqual([devW, devH]);
    const solved = solveLayout({ devW, devH });
    const preset = presetLayout(id)!;
    expect([solved.s, solved.cols, solved.rows]).toEqual([preset.s, preset.cols, preset.rows]);
  });

  it('at the page dpr (1) a device-pixel box, where the engine has one, is the CSS box', async () => {
    const e = await observe(333, 222);
    const d = e.devicePixelContentBoxSize?.[0];
    if (d !== undefined) expect([d.inlineSize, d.blockSize]).toEqual([333 * devicePixelRatio, 222 * devicePixelRatio]);
    expect(devicePixels(e, devicePixelRatio)).toEqual([333 * devicePixelRatio, 222 * devicePixelRatio]);
  });
});

describe('devicePixels: the distrust rule', () => {
  it('a device-pixel box that differs from the CSS box is trusted (a real high-dpr device)', () => {
    expect(devicePixels(entry(414, 896, [828, 1792]), 2)).toEqual([828, 1792]);
    // Fractional CSS sizes: the device box is exact where rounding would be off by one.
    expect(devicePixels(entry(392.71875, 850.90625, [1081, 2340]), 2.75)).toEqual([1081, 2340]);
  });

  it('a device-pixel box equal to the CSS box at dpr ≥ 1.25 is distrusted (emulation reports CSS px)', () => {
    expect(devicePixels(entry(414, 896, [414, 896]), 2)).toEqual([828, 1792]);
    expect(devicePixels(entry(1000, 500, [1000.4, 500]), 1.25)).toEqual([1250, 625]);
  });

  it('below dpr 1.25 an equal device-pixel box is trusted', () => {
    expect(devicePixels(entry(1366, 768, [1366, 768]), 1)).toEqual([1366, 768]);
    expect(devicePixels(entry(1000, 500, [1000, 500]), 1.2)).toEqual([1000, 500]);
  });

  it('without a device-pixel box (Safari) it is round(contentBox × dpr)', () => {
    expect(devicePixels(entry(392.72727, 850.90909), 2.75)).toEqual([1080, 2340]);
    expect(devicePixels(entry(913.9, 411.4), 2.625)).toEqual([2399, 1080]);
  });

  it('without a contentBoxSize it falls back to contentRect × dpr', () => {
    const e = { contentRect: { width: 375, height: 667 }, contentBoxSize: [] } as unknown as ResizeObserverEntry;
    expect(devicePixels(e, 2)).toEqual([750, 1334]);
  });
});
