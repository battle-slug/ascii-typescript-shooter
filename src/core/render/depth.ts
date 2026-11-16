// Per-sample depth (plan: "Caster contracts"). Split from caster.ts so the
// typesetter can read depths without importing the caster (typeset/* may not
// import render/caster.ts: the R21 library build must not pull it in).

import type { Caster } from './caster.ts';
import { BEYOND, SpanKind } from './contracts.ts';
import { NEAR } from '../tuning.ts';

/**
 * Per-sample depth in cells, on demand (only under actor footprints): a wall's
 * hit depth, a floor's or ceiling's (eye − planeZ)·K[sr], or for a sample
 * beyond range the ray's farOccluderDepth (+Infinity when no wall is hit).
 */
export function depthAt(c: Caster, ray: number, sr: number): number {
  const { SR, K } = c.proj;
  const si = c.samples.spanIdx[ray * SR + sr] ?? BEYOND;
  if (si === BEYOND) return c.samples.farOccluderDepth[ray] ?? Infinity;
  const t = c.spans;
  const k = ray * t.maxSpans + si;
  const kind = t.kind[k];
  if (kind === SpanKind.floor || kind === SpanKind.ceil) return Math.fround(Math.max(NEAR, Math.abs((c.eyeZ - (t.planeZ[k] ?? 0)) * (K[sr] ?? 0))));
  return t.depth[k] ?? Infinity;
}
