// Negative control for R5 over the shot trace (composite.test.ts, "on the shot
// trace and impact marks"): were the trace given the aim mark's exception
// (beating a creature body), the trace's body test would fail. This file swaps
// cells/buffer.ts's overlayWins for the rule built over the shipped table plus
// a [shotTrace, creatureBody] pair, so copy as text, the golden planes, the
// annotated frame, the shader's mirror and the flash checker all composite
// with it; a creature body under a trace cell then shows the trace, not the
// body.

import { describe, expect, it, vi } from 'vitest';
import { overlayWins } from '../../src/core/cells/buffer.ts';
import { Flag, Role } from '../../src/core/cells/roles.ts';
import { bodyOnTrace, expectBodyOverTrace, PATHS, shownBy, TRACE_CELL } from './composite-cases.ts';

vi.mock(import('../../src/core/cells/buffer.ts'), async (importOriginal) => {
  const m = await importOriginal();
  const { Role: R } = await import('../../src/core/cells/roles.ts');
  return { ...m, overlayWins: m.compositeRule(m.overActorMasks([...m.OVERLAY_OVER_ACTOR, [R.shotTrace, R.creatureBody]])) };
});

describe('with the trace beating creature bodies', () => {
  it('the rule lets the trace over a body (and keeps the aim mark’s exception)', () => {
    expect(overlayWins(Flag.actor, Role.creatureBody, Role.shotTrace)).toBe(true);
    expect(overlayWins(Flag.actor, Role.creatureBody, Role.aim)).toBe(true);
    expect(overlayWins(Flag.actor, Role.creatureLetter, Role.shotTrace)).toBe(false);
  });

  it('the trace’s body test fails, in every composite: each shows the trace', () => {
    expect(() => expectBodyOverTrace()).toThrow(/a creature body under a shot trace/);
    const { buf, ov } = bodyOnTrace();
    expect(shownBy(buf, ov, TRACE_CELL.c, TRACE_CELL.r)).toEqual(Object.fromEntries(PATHS.map((p) => [p, 'overlay'])));
  });
});
