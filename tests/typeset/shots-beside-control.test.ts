// Negative control for the shot pass's blocked cells (typeset/shot-cells.ts;
// tests/determinism/onscreen.shared.test.ts): with the old beside(), which
// moved a hit's impact off the scene's actors only, the 1366x216 stage's
// on-screen check fails. This file swaps shot-cells.ts's shotBlocked for that
// rule (sceneActorAt alone), so both beside() and the condition that calls it
// use it: on the 113x9 grid a near hit's trace is one cell, the muzzle cell,
// under the target's letter, and its impact moves to the column left of the
// target, where the aim mark covers its `:` and the art refuses its `"`, so no
// cell of that shot shows.

import { describe, expect, it, vi } from 'vitest';
import { createCellBuffer, createOverlayBuffer, ROLE, TEXEL_BYTES } from '../../src/core/cells/buffer.ts';
import { Role } from '../../src/core/cells/roles.ts';
import { shotBlocked } from '../../src/core/typeset/shot-cells.ts';
import { onScreen } from '../determinism/onscreen.ts';
import { REPLAY_TIMEOUT_MS } from '../determinism/shared.ts';

vi.mock(import('../../src/core/typeset/shot-cells.ts'), async (importOriginal) => {
  const m = await importOriginal();
  return { ...m, shotBlocked: (scene, ov, _keep, c, r) => m.sceneActorAt(scene, ov.cols, ov.rows, c, r) };
});

describe('with the old beside(): a hit’s impact moved off the scene’s actors only', () => {
  it('the rule: a cell the overlay keeps (the art) no longer blocks the impact', () => {
    const ov = createOverlayBuffer(113, 9);
    ov.gpu[(5 * 113 + 55) * TEXEL_BYTES + ROLE] = Role.weapon; // the tiny rifle's `,` at (55, 5)
    expect(shotBlocked(createCellBuffer({ cols: 113, rows: 9, M: 480 }), ov, { muzzle: 5 * 113 + 56, mark: 1 }, 55, 5)).toBe(false);
  });

  it("the 1366x216 stage's check fails: a stress-arena hit at 60 Hz shows no cell of its trace or impact", () => {
    const r = onScreen('stress-arena', 1, 0, { devW: 1366, devH: 216 });
    expect([r.cols, r.rows]).toEqual([113, 9]);
    expect(r.failures.some((f) => f.endsWith('no cell of its trace or impact shows')), r.failures.join('\n')).toBe(true);
  }, REPLAY_TIMEOUT_MS);
});
