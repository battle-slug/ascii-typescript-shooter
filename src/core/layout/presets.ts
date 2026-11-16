// Layout presets: one per row of the plan's expected-grids table, by device
// size in device pixels (before HUD, deck and browser chrome). `?layout=<id>`
// (dev and preview only) and Session.setLayout() use them to bypass
// measurement; on a larger stage the grid is letterboxed (placeLayout).

import { solveLayout, type Layout } from './solve.ts';

export interface LayoutPreset {
  readonly devW: number;
  readonly devH: number;
  readonly label: string;
}

const preset = (devW: number, devH: number, label: string): LayoutPreset => Object.freeze({ devW, devH, label });

export const LAYOUT_PRESETS: Readonly<Record<string, LayoutPreset>> = Object.freeze({
  'iphone11-portrait': preset(828, 1792, 'iPhone 11, portrait'),
  'iphone11-landscape': preset(1792, 828, 'iPhone 11, landscape'),
  'iphone11-landscape-safe': preset(1600, 828, 'iPhone 11, landscape inside the safe areas'),
  'iphonese2-portrait': preset(750, 1334, 'iPhone SE 2020, portrait'),
  'iphonese2-landscape': preset(1334, 750, 'iPhone SE 2020, landscape'),
  'pixel4a-portrait': preset(1080, 2340, 'Pixel 4a, portrait'),
  'pixel4a-landscape': preset(2340, 1080, 'Pixel 4a, landscape'),
  'a51-portrait': preset(1080, 2400, 'Galaxy A51, portrait'),
  'a51-landscape': preset(2400, 1080, 'Galaxy A51, landscape'),
  'a51-landscape-nav': preset(2399, 1080, 'Galaxy A51, landscape, one pixel under the 4× threshold'),
  'motog7play-portrait': preset(720, 1512, 'Moto G7 Play, portrait'),
  'motog7play-landscape': preset(1512, 720, 'Moto G7 Play, landscape'),
  'a10-portrait': preset(720, 1520, 'Galaxy A10, portrait'),
  'a10-landscape': preset(1520, 720, 'Galaxy A10, landscape'),
  'desktop-1366': preset(1366, 768, '1366×768 desktop'),
  'desktop-1920': preset(1920, 1080, '1920×1080 desktop'),
  'desktop-2560': preset(2560, 1440, '2560×1440 desktop'),
});

/** The solved layout of a preset, or undefined for an unknown id. */
export function presetLayout(id: string): Layout | undefined {
  const p = Object.hasOwn(LAYOUT_PRESETS, id) ? LAYOUT_PRESETS[id] : undefined;
  return p === undefined ? undefined : solveLayout(p);
}
