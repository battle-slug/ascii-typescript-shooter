// The actor pass's render state between frames (typeset/actor-pass.ts
// encodeActorRender: the Session snapshot's render section): the crowd's
// sticky offsets, the BANDS.approach and BANDS.pickupForm latches, then the
// art's size list, u16 n then n × (u16 entity, u8 size): 0 the letter alone,
// 1 to SLOT_COUNT a slot index + 1 (typeset/creature-art.ts). Nothing writes the
// size list yet (the art is not drawn), so a session's is empty; its bytes, its
// bound and its lifecycle are fixed now so the snapshot's version holds them:
// - a size past SLOT_COUNT, an entity 0, a short or a padded list is refused,
//   and the pass is unchanged;
// - resetActorRender (a layout change, a restore into another grid) forgets it
//   with the sticky offsets, and carryActorRender (a new layout's pass) does not
//   carry it; the BANDS latches persist through both.

import { describe, expect, it } from 'vitest';
import { actorRenderValid, carryActorRender, createActorPass, decodeActorRender, encodeActorRender, resetActorRender, type ActorPass } from '../../src/core/typeset/actor-pass.ts';
import { SLOT_COUNT } from '../../src/core/typeset/creature-art.ts';

/** Render-state bytes: sticky offsets [entity, key, dir], then the approach, pickupForm and size lists [entity, value]. */
function bytes(sticky: readonly (readonly [number, number, number])[], approach: readonly (readonly [number, number])[], form: readonly (readonly [number, number])[], size: readonly (readonly [number, number])[]): Uint8Array {
  const out = new Uint8Array(2 + 7 * sticky.length + [approach, form, size].reduce((n, list) => n + 2 + 3 * list.length, 0));
  const v = new DataView(out.buffer);
  let o = 0;
  v.setUint16(o, sticky.length, true);
  o += 2;
  for (const [e, key, dir] of sticky) {
    v.setUint16(o, e, true);
    v.setInt32(o + 2, key, true);
    v.setUint8(o + 6, dir);
    o += 7;
  }
  for (const list of [approach, form, size]) {
    v.setUint16(o, list.length, true);
    o += 2;
    for (const [e, on] of list) {
      v.setUint16(o, e, true);
      v.setUint8(o + 2, on);
      o += 3;
    }
  }
  expect(o).toBe(out.length);
  return out;
}

const sizes = (ap: ActorPass): number[][] => Array.from({ length: ap.size.n }, (_, k) => [ap.size.ent[k]!, ap.size.on[k]!]);
const STATE = (): Uint8Array =>
  bytes(
    [[4, 7, 1]],
    [[70, 1]],
    [[90, 0]],
    [
      [1, 0],
      [2, SLOT_COUNT],
      [3, 1],
    ],
  );

describe('the size list in the actor render state', () => {
  it('a fresh pass encodes four empty lists: the sticky offsets, both latches and the size list (8 bytes)', () => {
    expect([...encodeActorRender(createActorPass(20, 10))]).toEqual([0, 0, 0, 0, 0, 0, 0, 0]);
  });

  it(`round-trips after the pickup-form latch, sizes 0 to SLOT_COUNT (${SLOT_COUNT})`, () => {
    const ap = createActorPass(20, 10);
    const b = STATE();
    expect(actorRenderValid(b)).toBe(true);
    expect(decodeActorRender(ap, b)).toBe(true);
    expect(sizes(ap)).toEqual([
      [1, 0],
      [2, SLOT_COUNT],
      [3, 1],
    ]);
    expect(encodeActorRender(ap)).toEqual(b);
  });

  it(`refuses a size of SLOT_COUNT + 1 (${SLOT_COUNT + 1}), an entity 0, a list cut short or padded; the pass unchanged`, () => {
    const ap = createActorPass(20, 10);
    decodeActorRender(ap, STATE());
    const before = encodeActorRender(ap);
    const good = STATE();
    for (const [what, b] of [
      ['size SLOT_COUNT + 1', bytes([], [], [], [[1, SLOT_COUNT + 1]])],
      ['size 0xff', bytes([], [], [], [[1, 0xff]])],
      ['entity 0', bytes([], [], [], [[0, 2]])],
      ['no size list (the layout before it)', good.subarray(0, good.length - 2 - 3 * 3)],
      ['cut in an entry', good.subarray(0, good.length - 1)],
      ['padded', new Uint8Array([...good, 0])],
    ] as const) {
      expect(actorRenderValid(b), what).toBe(false);
      expect(decodeActorRender(ap, b), what).toBe(false);
      expect(encodeActorRender(ap), `${what}: unchanged`).toEqual(before);
    }
  });

  it('resetActorRender forgets it with the sticky offsets; the BANDS latches persist', () => {
    const ap = createActorPass(20, 10);
    decodeActorRender(ap, STATE());
    resetActorRender(ap);
    expect(encodeActorRender(ap)).toEqual(bytes([], [[70, 1]], [[90, 0]], []));
  });

  it('carryActorRender (a new layout’s pass) carries the BANDS latches, not the size list nor the sticky offsets', () => {
    const from = createActorPass(20, 10);
    decodeActorRender(from, STATE());
    const to = createActorPass(30, 12);
    carryActorRender(from, to);
    expect(encodeActorRender(to)).toEqual(bytes([], [[70, 1]], [[90, 0]], []));
    expect(sizes(from), 'the old pass keeps its own').toHaveLength(3);
  });
});
