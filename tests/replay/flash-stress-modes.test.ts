// The governed stress replay in mono and reduced-flash, and the negative control
// (no governor), at a portrait, a landscape and a desktop preset
// (tests/replay/flash-stress.ts; `npm run flash` covers every preset).

import { describe, expect, it } from 'vitest';
import { runFlashCheck } from '../../src/core/replay/flash-check.ts';
import { governedStressPasses, SAMPLE_LAYOUTS, STRESS, STRESS_LEVEL, STRESS_TIMEOUT_MS } from './flash-stress.ts';

governedStressPasses('mono', SAMPLE_LAYOUTS);
governedStressPasses('reduced', SAMPLE_LAYOUTS);

describe('the stress replay, governor off (the negative control)', () => {
  it.each(SAMPLE_LAYOUTS)('%s: FAILs at the headroom gain', (layout) => {
    const r = runFlashCheck(STRESS, STRESS_LEVEL, { layout, governor: false, cells: 'surfaces' });
    expect(r.headroom.verdict, JSON.stringify(r.headroom)).toBe('FAIL');
  }, STRESS_TIMEOUT_MS);
});
