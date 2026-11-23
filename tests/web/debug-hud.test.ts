// The debug health readout (src/web/debug-hud.ts; dev and preview builds;
// mounted by main.ts when core/url-params.ts debugHudWanted says so). It
// reads the allocating Session.state() and rewrites DOM text over the canvas,
// work production never does, so a ?perf=1 run (the R20 device runs on the
// preview build) never mounts it.

import { describe, expect, it } from 'vitest';
import { debugHudWanted } from '../../src/core/url-params.ts';

describe('debugHudWanted', () => {
  it('mounts in dev and preview, but never in a ?perf=1 run', () => {
    expect(debugHudWanted({ perf: false })).toBe(true);
    expect(debugHudWanted({ perf: true })).toBe(false);
  });
});
