// The pause mask and the single rAF owner (plan: "Browser lifecycle and input").
// src/web/main.ts drives sim/pause.ts with the real requestAnimationFrame.

import { describe, expect, it } from 'vitest';
import { createPauseMask, frameStarted, kick, Pause, setPause, type FrameScheduler, type PauseBit } from '../../src/core/sim/pause.ts';

/** A fake scheduler: counts outstanding requests and resumes. */
function fake() {
  const s = { outstanding: 0, requests: 0, resumes: 0 };
  const sched: FrameScheduler = {
    request: () => {
      s.outstanding += 1;
      s.requests += 1;
    },
    cancel: () => {
      s.outstanding -= 1;
    },
    resume: () => {
      s.resumes += 1;
    },
  };
  return { s, sched };
}

const BITS = Object.values(Pause);

describe('pause mask', () => {
  it('has the five reasons as distinct bits', () => {
    expect(Object.keys(Pause).sort()).toEqual(['ctxLost', 'hidden', 'lockLost', 'modal', 'user']);
    expect(BITS.reduce((a, b) => a | b, 0)).toBe(0b11111);
  });

  it('every pair of bits, set and cleared in every order: exactly one pending rAF when the mask is 0, none otherwise', () => {
    for (const a of BITS) {
      for (const b of BITS) {
        if (a === b) continue;
        const ops: [PauseBit, boolean][] = [[a, true], [b, true], [a, false], [b, false]];
        // All orders where each bit is set before it is cleared.
        const orders: [PauseBit, boolean][][] = [];
        const perm = (rest: [PauseBit, boolean][], acc: [PauseBit, boolean][]): void => {
          if (rest.length === 0) {
            const ok = [a, b].every((bit) => acc.findIndex(([x, on]) => x === bit && on) < acc.findIndex(([x, on]) => x === bit && !on));
            if (ok) orders.push(acc);
            return;
          }
          rest.forEach((op, i) => perm([...rest.slice(0, i), ...rest.slice(i + 1)], [...acc, op]));
        };
        perm(ops, []);
        expect(orders.length).toBe(6);
        for (const order of orders) {
          const { s, sched } = fake();
          const pm = createPauseMask();
          kick(pm, sched);
          expect(s.outstanding).toBe(1);
          for (const [bit, on] of order) {
            setPause(pm, sched, bit, on);
            setPause(pm, sched, bit, on); // idempotent
            expect(s.outstanding, `mask ${pm.mask}`).toBe(pm.mask === 0 ? 1 : 0);
          }
          expect(pm.mask).toBe(0);
        }
      }
    }
  });

  it('every resume primes the loop (scheduler.resume), once per 0 transition', () => {
    const { s, sched } = fake();
    const pm = createPauseMask();
    kick(pm, sched);
    setPause(pm, sched, Pause.hidden, true);
    setPause(pm, sched, Pause.user, true);
    setPause(pm, sched, Pause.hidden, false);
    expect(s.resumes).toBe(0);
    setPause(pm, sched, Pause.user, false);
    expect(s.resumes).toBe(1);
  });

  it('a fired rAF runs only while unpaused, and only the owner re-requests', () => {
    const { s, sched } = fake();
    const pm = createPauseMask();
    kick(pm, sched);
    s.outstanding -= 1; // the browser fires it
    expect(frameStarted(pm)).toBe(true);
    kick(pm, sched);
    kick(pm, sched); // a second kick never doubles the request
    expect(s.outstanding).toBe(1);
    setPause(pm, sched, Pause.modal, true);
    expect(s.outstanding).toBe(0);
    kick(pm, sched);
    expect(s.outstanding).toBe(0);
  });

  it('a stale callback (fired after a pause cancelled it) does not run', () => {
    const pm = createPauseMask();
    const { sched } = fake();
    kick(pm, sched);
    setPause(pm, sched, Pause.hidden, true);
    expect(frameStarted(pm)).toBe(false);
  });
});
