// The only reader of `location` (plan module map). An allowlist of query
// parameters, read from at most URL_MAX_CHARS characters; unknown keys are
// ignored and values never reach the DOM.
// - Safety and accessibility options (core/options.ts: mono, reducedFlash,
//   reducedMotion) are honoured in every build, and only ever turn on.
// - The debug keys (layout, tier, agent, lockstep, perf, cvd) are honoured only
//   in dev and preview builds.

import { LAYOUT_PRESETS } from '../core/layout/presets.ts';
import { DEFAULT_RENDER_OPTIONS, optionsFromQuery, type RenderOptions } from '../core/options.ts';
import { parseCvd, type CvdKind } from '../core/typeset/palette.ts';

export const URL_MAX_CHARS = 256;

export interface UrlOptions {
  /** `?mono=1`, `?reducedFlash=1`, `?reducedMotion=1`: on only. */
  readonly options: RenderOptions;
  /** `?layout=<preset>`: bypass measurement with a LAYOUT_PRESETS entry (dev and preview only). */
  readonly layout: string | null;
  /** `?tier=30`: force the 30 Hz pacing tier (dev and preview only; the floor gate protocol). */
  readonly forceTier30: boolean;
  /** `?agent=1`: install window.__glyph (dev and preview only). */
  readonly agent: boolean;
  /** `?lockstep=1` with `?agent=1`: no rAF ticks; window.__glyph.clock advances the game. */
  readonly lockstep: boolean;
  /** `?perf=1`: the frame recorder (dev and preview only). */
  readonly perf: boolean;
  /** `?cvd=p|d|t`: draw palette row 3, the colour row under that CVD simulation (dev and preview only). */
  readonly cvd: CvdKind | null;
}

export function readUrlOptions(): UrlOptions {
  const q = new URLSearchParams(location.search.slice(0, URL_MAX_CHARS));
  const get = (k: string): string | null => q.get(k);
  const options = optionsFromQuery(DEFAULT_RENDER_OPTIONS, get);
  if (!__DEV_TOOLS__) return { options, layout: null, forceTier30: false, agent: false, lockstep: false, perf: false, cvd: null };
  const layout = get('layout');
  const agent = get('agent') === '1';
  return {
    options,
    layout: layout !== null && Object.hasOwn(LAYOUT_PRESETS, layout) ? layout : null,
    forceTier30: get('tier') === '30',
    agent,
    lockstep: agent && get('lockstep') === '1',
    perf: get('perf') === '1',
    cvd: parseCvd(get('cvd')),
  };
}
