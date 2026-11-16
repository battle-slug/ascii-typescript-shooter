import { describe, expect, it } from 'vitest';
import {
  createLockState,
  lockChanged,
  lockError,
  lockGesture,
  lockIssued,
  lockMove,
  lockRejected,
} from '../../src/core/input/pointer-lock.ts';
import { MOUSE_MAX_COUNTS } from '../../src/core/tuning.ts';

/** A lock acquired with the Promise API. */
function locked(): ReturnType<typeof createLockState> {
  const s = createLockState();
  lockGesture(s);
  lockIssued(s, true);
  lockChanged(s, true);
  return s;
}

describe('pointer lock: requests', () => {
  it('a gesture while unlocked requests an unadjustedMovement lock', () => {
    const s = createLockState();
    expect(lockGesture(s)).toEqual({ unadjusted: true });
    expect(s.phase).toBe('requesting');
  });

  it('a second gesture while a promised request is in flight does not request again', () => {
    const s = createLockState();
    lockGesture(s);
    lockIssued(s, true);
    expect(lockGesture(s)).toBeNull();
  });

  it('a legacy (non-Promise) request may be retried by a later gesture', () => {
    const s = createLockState();
    lockGesture(s);
    lockIssued(s, false);
    expect(lockGesture(s)).toEqual({ unadjusted: true });
  });

  it('a gesture while locked does nothing', () => {
    expect(lockGesture(locked())).toBeNull();
  });

  it('falls back to a plain lock only on NotSupportedError, and remembers it', () => {
    const s = createLockState();
    lockGesture(s);
    lockIssued(s, true);
    expect(lockRejected(s, 'NotSupportedError')).toEqual({ unadjusted: false });
    expect(s.phase).toBe('requesting');
    lockIssued(s, true);
    // The plain request also fails (say, the Esc cooldown): back to unlocked, no retry.
    expect(lockRejected(s, 'SecurityError')).toBeNull();
    expect(s.phase).toBe('unlocked');
    // The next gesture asks for a plain lock straight away.
    expect(lockGesture(s)).toEqual({ unadjusted: false });
  });

  it('any other rejection returns to unlocked without a retry', () => {
    for (const name of ['SecurityError', 'WrongDocumentError', 'InvalidStateError', '']) {
      const s = createLockState();
      lockGesture(s);
      lockIssued(s, true);
      expect(lockRejected(s, name)).toBeNull();
      expect(s.phase).toBe('unlocked');
      expect(lockGesture(s)).toEqual({ unadjusted: true });
    }
  });

  it('a rejection after the lock was granted is ignored', () => {
    const s = locked();
    expect(lockRejected(s, 'NotSupportedError')).toBeNull();
    expect(s.phase).toBe('locked');
  });

  it('pointerlockerror ends a legacy request but not a promised one (the Promise decides)', () => {
    const legacy = createLockState();
    lockGesture(legacy);
    lockIssued(legacy, false);
    lockError(legacy);
    expect(legacy.phase).toBe('unlocked');

    const promised = createLockState();
    lockGesture(promised);
    lockIssued(promised, true);
    lockError(promised);
    expect(promised.phase).toBe('requesting');
    expect(lockRejected(promised, 'NotSupportedError')).toEqual({ unadjusted: false });
  });
});

describe('pointer lock: changes', () => {
  it('acquiring the lock reports locked; losing it reports lost exactly once', () => {
    const s = createLockState();
    lockGesture(s);
    lockIssued(s, true);
    expect(lockChanged(s, true)).toBe('locked');
    expect(lockChanged(s, false)).toBe('lost');
    expect(lockChanged(s, false)).toBe('none');
    expect(s.phase).toBe('unlocked');
  });

  it('never re-locks without a gesture: Esc, immediate click (refused), Esc, then a click', () => {
    const s = locked();
    expect(lockChanged(s, false)).toBe('lost'); // Esc
    expect(s.phase).toBe('unlocked');
    expect(lockGesture(s)).toEqual({ unadjusted: true }); // immediate click
    lockIssued(s, true);
    expect(lockRejected(s, 'SecurityError')).toBeNull(); // the browser's cooldown
    expect(s.phase).toBe('unlocked');
    // Nothing happens until the next click.
    expect(lockGesture(s)).toEqual({ unadjusted: true });
    lockIssued(s, true);
    expect(lockChanged(s, true)).toBe('locked');
  });
});

describe('pointer lock: mouse movement', () => {
  it('is ignored while unlocked', () => {
    const s = createLockState();
    expect(lockMove(s, 10)).toBe(0);
  });

  it('drops the first mousemove after each lock', () => {
    const s = locked();
    expect(lockMove(s, 50)).toBe(0);
    expect(lockMove(s, 7)).toBe(7);
    lockChanged(s, false);
    lockGesture(s);
    lockIssued(s, true);
    lockChanged(s, true);
    expect(lockMove(s, -9)).toBe(0);
    expect(lockMove(s, -9)).toBe(-9);
  });

  it('clamps movementX to ±MOUSE_MAX_COUNTS', () => {
    const s = locked();
    lockMove(s, 0);
    expect(lockMove(s, MOUSE_MAX_COUNTS * 10)).toBe(MOUSE_MAX_COUNTS);
    expect(lockMove(s, -MOUSE_MAX_COUNTS * 10)).toBe(-MOUSE_MAX_COUNTS);
    expect(lockMove(s, MOUSE_MAX_COUNTS)).toBe(MOUSE_MAX_COUNTS);
  });

  it('treats a non-finite movement as none', () => {
    const s = locked();
    lockMove(s, 0);
    expect(lockMove(s, Number.NaN)).toBe(0);
  });
});
