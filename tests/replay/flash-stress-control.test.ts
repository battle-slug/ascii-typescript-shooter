// The negative control: the stress replay with no governor FAILs at the headroom
// gain at every layout preset, judging every cell against the layout's own
// threshold (tests/replay/flash-stress.ts).

import { describe, expect, it } from 'vitest';
import { runFlashCheck } from '../../src/core/replay/flash-check.ts';
import { LAYOUTS, STRESS, STRESS_LEVEL, STRESS_TIMEOUT_MS } from './flash-stress.ts';

describe('the stress replay, governor off (the negative control)', () => {
  it.each(LAYOUTS)('%s: FAILs at the headroom gain', (layout) => {
    const r = runFlashCheck(STRESS, STRESS_LEVEL, { layout, governor: false });
    expect(r.headroom.verdict, JSON.stringify(r.headroom)).toBe('FAIL');
  }, STRESS_TIMEOUT_MS);
});
