// The URL allowlist (plan: "Security and supply chain"; task 1.9). Pure: the
// query text and the build flag come in, src/web/url.ts (the only reader of the
// page URL) passes them. At most URL_MAX_CHARS characters are read; unknown
// keys are ignored; values are compared as raw text against fixed allowlists
// (an encoded value never matches) and never reach the DOM; the first of a
// repeated key wins.
//
// - The safety options (core/options.ts URL policy 'on': mono, reducedFlash,
//   reducedMotion) only ever turn on, in every build.
// - With `devTools` (the __DEV_TOOLS__ build flag: dev and preview builds) only:
//   the dev views `?threatPreset=` and `?cvd=p|d|t`, `?layout=<preset>`,
//   `?tier=30`, `?record=1`, `?agent=1`, `?lockstep=1` (with agent) and `?perf=1`;
//   the font-trial harness (task 0.3): `?font=<id>` (a font/registry.ts id: the
//   GPU atlas), `?bakeoff=1` (the bakeoff scene, levels/bakeoff.txt) and
//   `?trials=<seed>` (the trial order's seed, a uint32 in plain decimal).

import { FONT_IDS } from './font/registry.ts';
import { isLayoutPreset } from './layout/presets.ts';
import { DEFAULT_RENDER_OPTIONS, optionsFromQuery, type RenderOptions } from './options.ts';

export const URL_MAX_CHARS = 256;

export interface DevParams {
  /** `?layout=<preset>`: bypass measurement with a LAYOUT_PRESETS entry. */
  readonly layout: string | null;
  /** `?tier=30`: force the 30 Hz pacing tier (the floor gate protocol). */
  readonly forceTier30: boolean;
  /** `?record=1`: record the TickIntent stream and offer it as replay text. */
  readonly record: boolean;
  /** `?agent=1`: install window.__glyph. */
  readonly agent: boolean;
  /** `?lockstep=1` with `?agent=1`: no rAF ticks; window.__glyph.clock advances the game. */
  readonly lockstep: boolean;
  /** `?perf=1`: the frame recorder. */
  readonly perf: boolean;
  /** `?font=<id>`: the glyph atlas's font, a registered font id (font/registry.ts). */
  readonly font: string | null;
  /** `?bakeoff=1`: the font-trial bakeoff scene instead of the test level. */
  readonly bakeoff: boolean;
  /** `?trials=<seed>`: the trial order's seed (trial/trials.ts), a uint32. */
  readonly trialSeed: number | null;
}

export interface UrlParams extends DevParams {
  /** The URL's options over the defaults: the safety options (on only), and the dev views in dev builds. */
  readonly options: RenderOptions;
}

/** What a production build reads for every dev and preview param. */
/**
 * Whether main.ts mounts the debug health readout (web/debug-hud.ts, dev and
 * preview builds): never in a ?perf=1 run, whose numbers must not carry its
 * allocating Session.state() reads and DOM writes.
 */
export function debugHudWanted(p: Pick<DevParams, 'perf'>): boolean {
  return !p.perf;
}

export const NO_DEV_PARAMS: DevParams = Object.freeze({ layout: null, forceTier30: false, record: false, agent: false, lockstep: false, perf: false, font: null, bakeoff: false, trialSeed: null });

/** A uint32 in plain decimal: no sign, exponent or leading zero. */
const RE_UINT = /^(?:0|[1-9][0-9]{0,9})$/;
const UINT32_MAX = 0xffffffff;

function uint32(v: string | null): number | null {
  if (v === null || !RE_UINT.test(v)) return null;
  const n = Number(v);
  return n <= UINT32_MAX ? n : null;
}

/**
 * `search` (with or without its leading '?') → the allowlisted params.
 * `fonts` is `?font=`'s allowlist (the registry's ids by default).
 */
export function parseUrlParams(search: string, devTools: boolean, fonts: readonly string[] = FONT_IDS): UrlParams {
  const text = search.slice(0, URL_MAX_CHARS);
  const pairs = (text.startsWith('?') ? text.slice(1) : text).split('&');
  const get = (key: string): string | null => {
    for (const p of pairs) {
      const eq = p.indexOf('=');
      if ((eq < 0 ? p : p.slice(0, eq)) === key) return eq < 0 ? '' : p.slice(eq + 1);
    }
    return null;
  };
  const options = optionsFromQuery(DEFAULT_RENDER_OPTIONS, get, devTools);
  if (!devTools) return { options, ...NO_DEV_PARAMS };
  const layout = get('layout');
  const font = get('font');
  const agent = get('agent') === '1';
  return {
    options,
    layout: layout !== null && isLayoutPreset(layout) ? layout : null,
    forceTier30: get('tier') === '30',
    record: get('record') === '1',
    agent,
    lockstep: agent && get('lockstep') === '1',
    perf: get('perf') === '1',
    font: font !== null && fonts.includes(font) ? font : null,
    bakeoff: get('bakeoff') === '1',
    trialSeed: uint32(get('trials')),
  };
}
