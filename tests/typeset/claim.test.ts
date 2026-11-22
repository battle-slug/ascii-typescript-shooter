// claim() (task 1.4; plan: "Actor channel", "Research Insights: actor channel"):
// one primitive for every actor, effect, debug and outline writer. A strict
// priority compare, then the nearer depth, then the lower entity id, so the
// order of the writers never changes the result, even on exact ties.

import { describe, expect, it } from 'vitest';
import { PRIORITY_NONE, Role, ROLE_RULES } from '../../src/core/cells/roles.ts';
import { claim, createClaimBuffer, resetClaims, type ClaimBuffer } from '../../src/core/typeset/claim.ts';

const LETTER = ROLE_RULES.creatureLetter.priority;
const HEAD = ROLE_RULES.projectileHead.priority;
const BODY = ROLE_RULES.creatureBody.priority;
const OUTLINE = ROLE_RULES.outline.priority;
const WARN = ROLE_RULES.creatureLetter.warnPriority;

/** A claim: [cell, prio, dq, glyph, fg, role, ent, flags]. */
type C = readonly [number, number, number, number, number, number, number, number];
const apply = (cb: ClaimBuffer, cs: readonly C[]): void => {
  for (const [i, prio, dq, glyph, fg, role, ent, flags] of cs) claim(cb, i, prio, dq, glyph, fg, role, ent, flags);
};
const snapshot = (cb: ClaimBuffer): string =>
  JSON.stringify([...cb.prio, ...cb.depth, ...cb.glyph, ...cb.fg, ...cb.role, ...cb.flags, ...cb.ent]);
const winner = (cs: readonly C[]): number => {
  const cb = createClaimBuffer(4);
  apply(cb, cs);
  return cb.glyph[0]!;
};

/** A small deterministic PRNG (mulberry32) for the property test. */
function rng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

describe('claim()', () => {
  it('an unclaimed cell has PRIORITY_NONE and any claim takes it', () => {
    const cb = createClaimBuffer(4);
    expect([...cb.prio]).toEqual([PRIORITY_NONE, PRIORITY_NONE, PRIORITY_NONE, PRIORITY_NONE]);
    claim(cb, 2, OUTLINE, 900, 0, 0, Role.outline, 5, 0);
    expect(cb.prio[2]).toBe(OUTLINE);
    expect(cb.ent[2]).toBe(5);
    expect(cb.role[2]).toBe(Role.outline);
  });

  it('a strictly higher priority wins whatever its depth or entity id', () => {
    // [cell, prio, dq, glyph, fg, role, ent, flags]
    const near: C = [0, BODY, 10, 1, 0, Role.creatureBody, 1, 0];
    const far: C = [0, LETTER, 5000, 2, 0, Role.creatureLetter, 9, 0];
    expect(winner([near, far])).toBe(2);
    expect(winner([far, near])).toBe(2);
    const head: C = [0, HEAD, 6000, 3, 0, Role.projectileHead, 99, 0];
    expect(winner([far, head])).toBe(3);
    const warn: C = [0, WARN, 7000, 4, 0, Role.creatureLetter, 100, 1];
    expect(winner([head, warn, far])).toBe(4);
  });

  it('on equal priority the nearer depth wins', () => {
    const a: C = [0, LETTER, 300, 1, 0, Role.creatureLetter, 1, 0];
    const b: C = [0, LETTER, 299, 2, 0, Role.creatureLetter, 7, 0];
    expect(winner([a, b])).toBe(2);
    expect(winner([b, a])).toBe(2);
  });

  it('on equal priority and depth the lower entity id wins (the final tiebreak)', () => {
    const a: C = [0, LETTER, 300, 1, 0, Role.creatureLetter, 8, 0];
    const b: C = [0, LETTER, 300, 2, 0, Role.creatureLetter, 3, 0];
    expect(winner([a, b])).toBe(2);
    expect(winner([b, a])).toBe(2);
  });

  it('records each claimed cell once in the touched list; resetClaims clears exactly those', () => {
    const cb = createClaimBuffer(8);
    claim(cb, 3, BODY, 10, 1, 0, Role.creatureBody, 1, 0);
    claim(cb, 3, LETTER, 10, 2, 0, Role.creatureLetter, 2, 0);
    claim(cb, 5, BODY, 10, 1, 0, Role.creatureBody, 1, 0);
    expect(cb.n).toBe(2);
    expect([...cb.touched.subarray(0, cb.n)]).toEqual([3, 5]);
    resetClaims(cb);
    expect(cb.n).toBe(0);
    expect([...cb.prio].every((p) => p === PRIORITY_NONE)).toBe(true);
  });

  it('permutation property: shuffling the claims never changes the result (ties included)', () => {
    const next = rng(0x1d4);
    const PRIOS = [WARN, HEAD, LETTER, BODY, OUTLINE];
    for (let trial = 0; trial < 200; trial++) {
      const cells = 6;
      const seen = new Set<string>();
      const cs: C[] = [];
      const n = 1 + Math.floor(next() * 40);
      for (let k = 0; k < n; k++) {
        const i = Math.floor(next() * cells);
        const prio = PRIOS[Math.floor(next() * PRIOS.length)]!;
        const dq = 100 + Math.floor(next() * 3); // narrow, so depth ties are common
        const ent = 1 + Math.floor(next() * 4); // and entity ties too
        // One claim per (cell, priority, depth, entity): a writer claims a cell once.
        const key = `${i}:${prio}:${dq}:${ent}`;
        if (seen.has(key)) continue;
        seen.add(key);
        cs.push([i, prio, dq, Math.floor(next() * 95), Math.floor(next() * 64), Role.creatureLetter, ent, Math.floor(next() * 2)]);
      }
      const ref = createClaimBuffer(cells);
      apply(ref, cs);
      const want = snapshot(ref);
      for (let p = 0; p < 4; p++) {
        const shuffled = cs.slice();
        for (let k = shuffled.length - 1; k > 0; k--) {
          const j = Math.floor(next() * (k + 1));
          [shuffled[k], shuffled[j]] = [shuffled[j]!, shuffled[k]!];
        }
        const cb = createClaimBuffer(cells);
        apply(cb, shuffled);
        expect(snapshot(cb), `trial ${trial}`).toBe(want);
      }
    }
  });
});
