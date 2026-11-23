// Negative control for the composite's one exception (composite.test.ts):
// with the exception removed, the body test fails. This file swaps
// cells/buffer.ts's overlayWins for the same rule built over an empty
// exception table (R5 alone), so copy as text, the golden planes, the
// annotated frame, the shader's mirror and the flash checker all composite
// without it; a creature body under the aim mark then shows, not the mark.

import { describe, expect, it, vi } from 'vitest';
import { overlayWins } from '../../src/core/cells/buffer.ts';
import { Flag, Role } from '../../src/core/cells/roles.ts';
import { bodyOnMark, expectMarkOverBody, MARK_CELL, PATHS, shownBy } from './composite-cases.ts';

vi.mock(import('../../src/core/cells/buffer.ts'), async (importOriginal) => {
  const m = await importOriginal();
  return { ...m, overlayWins: m.compositeRule(m.overActorMasks([])) };
});

describe('with the exception removed', () => {
  it('the rule is R5 alone: a creature body shows through the aim mark', () => {
    expect(overlayWins(Flag.actor, Role.creatureBody, Role.aim)).toBe(false);
    expect(overlayWins(0, Role.architecture, Role.aim)).toBe(true);
  });

  it('the body test fails, in every composite: each shows the body', () => {
    expect(() => expectMarkOverBody()).toThrow(/a creature body under the aim mark/);
    const { buf, ov } = bodyOnMark();
    expect(shownBy(buf, ov, MARK_CELL.c, MARK_CELL.r)).toEqual(Object.fromEntries(PATHS.map((p) => [p, 'scene'])));
  });
});
