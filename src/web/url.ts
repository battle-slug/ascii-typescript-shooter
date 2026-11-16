// The only reader of `location` (plan module map). An allowlist of query
// parameters; the debug ones are honoured only in dev and preview builds.

import { LAYOUT_PRESETS } from '../core/layout/presets.ts';

export interface UrlOptions {
  /** `?layout=<preset>`: bypass measurement with a LAYOUT_PRESETS entry (dev and preview only). */
  readonly layout: string | null;
  /** `?tier=30`: force the 30 Hz pacing tier (dev and preview only; the floor gate protocol). */
  readonly forceTier30: boolean;
}

export function readUrlOptions(): UrlOptions {
  if (!__DEV_TOOLS__) return { layout: null, forceTier30: false };
  const q = new URLSearchParams(location.search);
  const layout = q.get('layout');
  return {
    layout: layout !== null && Object.hasOwn(LAYOUT_PRESETS, layout) ? layout : null,
    forceTier30: q.get('tier') === '30',
  };
}
