// The only reader of `location` (plan module map). The allowlist itself is pure
// and lives in core/url-params.ts; this passes it the query and the build flag:
// - the safety options (mono, reducedFlash, reducedMotion) are honoured in
//   every build, and only ever turn on;
// - the dev and preview params (the threat preset and ?cvd= views, layout,
//   tier, record, agent, lockstep, perf) only when __DEV_TOOLS__ is set; a
//   production build ignores them.

import { parseUrlParams, type UrlParams } from '../core/url-params.ts';

export type { UrlParams };

export function readUrlOptions(): UrlParams {
  return parseUrlParams(location.search, __DEV_TOOLS__);
}
