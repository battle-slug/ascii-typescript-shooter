// Layout presets, the LayoutPreset registry: one per row of the plan's
// expected-grids table, by device size in device pixels (before HUD, deck and
// browser chrome). `?layout=<id>` (dev and preview only, core/url-params.ts),
// Session.setLayout(), the replay headers, the goldens and the flash gate use
// them to bypass measurement; on a larger stage the grid is letterboxed
// (placeLayout).

import { solveLayout, type Layout } from './solve.ts';

export interface LayoutPreset {
  readonly devW: number;
  readonly devH: number;
  /**
   * The device's devicePixelRatio (docs/testing/device-matrix.md, DPR column):
   * a CSS px is dpr device px. The desktop presets take 1, the conservative end
   * of the matrix's 1–2 (the largest CSS cell, so the strictest flash threshold).
   */
  readonly dpr: number;
  readonly label: string;
}

const preset = (devW: number, devH: number, dpr: number, label: string): LayoutPreset => Object.freeze({ devW, devH, dpr, label });

/** Device pixel ratios (device-matrix.md). */
const IPHONE = 2;
const PIXEL4A = 2.75;
const A51 = 2.625;
const FLOOR = 2;
const DESKTOP = 1;

export const LAYOUT_PRESETS: Readonly<Record<string, LayoutPreset>> = Object.freeze({
  'iphone11-portrait': preset(828, 1792, IPHONE, 'iPhone 11, portrait'),
  'iphone11-landscape': preset(1792, 828, IPHONE, 'iPhone 11, landscape'),
  'iphone11-landscape-safe': preset(1600, 828, IPHONE, 'iPhone 11, landscape inside the safe areas'),
  'iphonese2-portrait': preset(750, 1334, IPHONE, 'iPhone SE 2020, portrait'),
  'iphonese2-landscape': preset(1334, 750, IPHONE, 'iPhone SE 2020, landscape'),
  'pixel4a-portrait': preset(1080, 2340, PIXEL4A, 'Pixel 4a, portrait'),
  'pixel4a-landscape': preset(2340, 1080, PIXEL4A, 'Pixel 4a, landscape'),
  'a51-portrait': preset(1080, 2400, A51, 'Galaxy A51, portrait'),
  'a51-landscape': preset(2400, 1080, A51, 'Galaxy A51, landscape'),
  'a51-landscape-nav': preset(2399, 1080, A51, 'Galaxy A51, landscape, one pixel under the 4× threshold'),
  'motog7play-portrait': preset(720, 1512, FLOOR, 'Moto G7 Play, portrait'),
  'motog7play-landscape': preset(1512, 720, FLOOR, 'Moto G7 Play, landscape'),
  'a10-portrait': preset(720, 1520, FLOOR, 'Galaxy A10, portrait'),
  'a10-landscape': preset(1520, 720, FLOOR, 'Galaxy A10, landscape'),
  'desktop-1366': preset(1366, 768, DESKTOP, '1366×768 desktop'),
  'desktop-1920': preset(1920, 1080, DESKTOP, '1920×1080 desktop'),
  'desktop-2560': preset(2560, 1440, DESKTOP, '2560×1440 desktop'),
});

/** The preset ids, in table order. */
export const LAYOUT_PRESET_IDS: readonly string[] = Object.freeze(Object.keys(LAYOUT_PRESETS));

/** Whether `id` names a LAYOUT_PRESETS entry (own keys only: never `__proto__` or `toString`). */
export const isLayoutPreset = (id: string): boolean => Object.hasOwn(LAYOUT_PRESETS, id);

/** A preset's device pixel ratio; 1 (CSS px = device px, the largest CSS cell) for anything else, such as a 'custom' layout. */
export function presetDpr(id: string): number {
  return Object.hasOwn(LAYOUT_PRESETS, id) ? (LAYOUT_PRESETS[id]?.dpr ?? DESKTOP) : DESKTOP;
}

/** The solved layout of a preset, or undefined for an unknown id. */
export function presetLayout(id: string): Layout | undefined {
  const p = Object.hasOwn(LAYOUT_PRESETS, id) ? LAYOUT_PRESETS[id] : undefined;
  return p === undefined ? undefined : solveLayout(p);
}
