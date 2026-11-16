import { describe, expect, it } from 'vitest';
import {
  createTouchState,
  inEdgeGuard,
  touchClear,
  touchDown,
  touchDrop,
  touchHeld,
  touchMove,
  touchUp,
} from '../../src/core/input/touch.ts';
import { Button } from '../../src/core/sim/input.ts';
import { EDGE_GUARD_PX, TOUCH_DEAD_PX, TOUCH_TAP_MS, TOUCH_TAP_SLOP_PX } from '../../src/core/tuning.ts';

const W = 400;
const LEFT = W * 0.25;
const RIGHT = W * 0.75;
const MID_Y = 300;
const FAR = TOUCH_DEAD_PX + 1;

describe('debug touch: roles by pointerId', () => {
  it('a pointer that starts on the left half moves; one on the right half turns', () => {
    const s = createTouchState();
    touchDown(s, 1, LEFT, MID_Y, 0, W);
    touchDown(s, 2, RIGHT, MID_Y, 0, W);
    expect(s.pointers.map((p) => [p.id, p.role])).toEqual([
      [1, 'move'],
      [2, 'turn'],
    ]);
  });

  it('the exact centre belongs to the right (turn) half', () => {
    const s = createTouchState();
    touchDown(s, 1, W / 2, MID_Y, 0, W);
    expect(s.pointers[0]!.role).toBe('turn');
  });

  it('a role stays fixed for the life of the pointer, even after it crosses halves', () => {
    const s = createTouchState();
    touchDown(s, 1, RIGHT, MID_Y, 0, W);
    expect(touchMove(s, 1, LEFT, MID_Y)).toBe(LEFT - RIGHT); // still turning
    expect(touchHeld(s)).toBe(0);
    touchDown(s, 2, LEFT, MID_Y, 0, W);
    touchMove(s, 2, RIGHT, MID_Y); // still moving: a strafe, not a turn
    expect(touchHeld(s)).toBe(Button.StrafeRight);
  });

  it('a duplicate pointerdown for a live pointerId does not reassign its role', () => {
    const s = createTouchState();
    touchDown(s, 1, LEFT, MID_Y, 0, W);
    touchDown(s, 1, RIGHT, MID_Y, 0, W);
    expect(s.pointers).toHaveLength(1);
    expect(s.pointers[0]!.role).toBe('move');
  });
});

describe('debug touch: move half', () => {
  it('drag up is forward, down is back, right and left strafe, from the start point', () => {
    const s = createTouchState();
    touchDown(s, 1, LEFT, MID_Y, 0, W);
    expect(touchHeld(s)).toBe(0);
    touchMove(s, 1, LEFT, MID_Y - FAR);
    expect(touchHeld(s)).toBe(Button.Forward);
    touchMove(s, 1, LEFT + FAR, MID_Y - FAR);
    expect(touchHeld(s)).toBe(Button.Forward | Button.StrafeRight);
    touchMove(s, 1, LEFT - FAR, MID_Y + FAR);
    expect(touchHeld(s)).toBe(Button.Back | Button.StrafeLeft);
    expect(touchMove(s, 1, LEFT, MID_Y)).toBe(0); // a move pointer never turns
    expect(touchHeld(s)).toBe(0);
  });

  it('stays idle inside the dead zone', () => {
    const s = createTouchState();
    touchDown(s, 1, LEFT, MID_Y, 0, W);
    touchMove(s, 1, LEFT + TOUCH_DEAD_PX, MID_Y - TOUCH_DEAD_PX);
    expect(touchHeld(s)).toBe(0);
  });

  it('lifting the pointer clears its levels', () => {
    const s = createTouchState();
    touchDown(s, 1, LEFT, MID_Y, 0, W);
    touchMove(s, 1, LEFT, MID_Y - FAR);
    touchUp(s, 1, TOUCH_TAP_MS * 4);
    expect(touchHeld(s)).toBe(0);
    expect(s.pointers).toHaveLength(0);
  });
});

describe('debug touch: turn half', () => {
  it('reports the horizontal delta since the last move, in px', () => {
    const s = createTouchState();
    touchDown(s, 2, RIGHT, MID_Y, 0, W);
    expect(touchMove(s, 2, RIGHT + 5, MID_Y + 40)).toBe(5);
    expect(touchMove(s, 2, RIGHT + 2, MID_Y)).toBe(-3);
    expect(touchHeld(s)).toBe(0);
  });

  it('moves for an unknown pointer report nothing', () => {
    const s = createTouchState();
    expect(touchMove(s, 9, RIGHT, MID_Y)).toBe(0);
  });
});

describe('debug touch: tap to fire', () => {
  it('a short, still touch on either half is a tap', () => {
    for (const x of [LEFT, RIGHT]) {
      const s = createTouchState();
      touchDown(s, 1, x, MID_Y, 1000, W);
      touchMove(s, 1, x + TOUCH_TAP_SLOP_PX, MID_Y);
      expect(touchUp(s, 1, 1000 + TOUCH_TAP_MS)).toBe(true);
    }
  });

  it('a long press is not a tap', () => {
    const s = createTouchState();
    touchDown(s, 1, LEFT, MID_Y, 1000, W);
    expect(touchUp(s, 1, 1000 + TOUCH_TAP_MS + 1)).toBe(false);
  });

  it('a drag that came back to its start is not a tap', () => {
    const s = createTouchState();
    touchDown(s, 1, RIGHT, MID_Y, 0, W);
    touchMove(s, 1, RIGHT + TOUCH_TAP_SLOP_PX + 1, MID_Y);
    touchMove(s, 1, RIGHT, MID_Y);
    expect(touchUp(s, 1, 1)).toBe(false);
  });

  it('pointerup for an unknown or dropped pointer is not a tap', () => {
    const s = createTouchState();
    expect(touchUp(s, 3, 0)).toBe(false);
    touchDown(s, 3, LEFT, MID_Y, 0, W);
    touchDrop(s, 3);
    expect(touchUp(s, 3, 1)).toBe(false);
  });
});

describe('debug touch: release rules', () => {
  it('pointercancel or lostpointercapture drops only that pointer, with no tap', () => {
    const s = createTouchState();
    touchDown(s, 1, LEFT, MID_Y, 0, W);
    touchMove(s, 1, LEFT, MID_Y - FAR);
    touchDown(s, 2, RIGHT, MID_Y, 0, W);
    touchDrop(s, 1);
    expect(touchHeld(s)).toBe(0);
    expect(s.pointers.map((p) => p.id)).toEqual([2]);
    expect(touchMove(s, 2, RIGHT + 4, MID_Y)).toBe(4);
  });

  it('lostpointercapture after a normal pointerup is a no-op', () => {
    const s = createTouchState();
    touchDown(s, 1, LEFT, MID_Y, 0, W);
    expect(touchUp(s, 1, 1)).toBe(true);
    touchDrop(s, 1);
    expect(s.pointers).toHaveLength(0);
  });

  it('touchClear (blur, hide) drops every pointer; their later events are ignored', () => {
    const s = createTouchState();
    touchDown(s, 1, LEFT, MID_Y, 0, W);
    touchMove(s, 1, LEFT, MID_Y - FAR);
    touchDown(s, 2, RIGHT, MID_Y, 0, W);
    touchClear(s);
    expect(touchHeld(s)).toBe(0);
    expect(touchMove(s, 1, LEFT, MID_Y - 2 * FAR)).toBe(0);
    expect(touchHeld(s)).toBe(0);
    expect(touchMove(s, 2, RIGHT + 4, MID_Y)).toBe(0);
    expect(touchUp(s, 2, 1)).toBe(false);
  });
});

describe('edge guard', () => {
  it('covers EDGE_GUARD_PX at both edges and nothing in between', () => {
    expect(inEdgeGuard(0, W)).toBe(true);
    expect(inEdgeGuard(EDGE_GUARD_PX - 1, W)).toBe(true);
    expect(inEdgeGuard(EDGE_GUARD_PX, W)).toBe(false);
    expect(inEdgeGuard(W / 2, W)).toBe(false);
    expect(inEdgeGuard(W - EDGE_GUARD_PX, W)).toBe(false);
    expect(inEdgeGuard(W - EDGE_GUARD_PX + 1, W)).toBe(true);
    expect(inEdgeGuard(W, W)).toBe(true);
  });
});
