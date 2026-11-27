// The R7 lint (plan task 2.3: "Plain walls never produce interactive glyphs"; origin R7, interactive architecture
// stands out, and R1's door frames, drawn before Stage 2 at the user's request): on every replayed tick of every
// committed replay, at its header's layout (in a gate run, tests/gate-matrix.ts, at every preset), the frame's door,
// switch and lift cells are exactly where a recount of the cast puts them, each drawn as its class, and every other
// cell is the cell the typesetter drew; and every key door's sign is in its key's colour, no door, switch or lift cell
// in a key's. The recount (tests/lint/r7.ts) is R7's rule written out, not render/door-look.ts imported: two copies of
// one rule, each tested, so the lint catches the two drifting apart. The negative controls come first: a lint that
// cannot fail proves nothing.

import { describe, expect, it } from 'vitest';
import { FG, GLYPH, ROLE, TEXEL_BYTES } from '../../src/core/cells/buffer.ts';
import { Role } from '../../src/core/cells/roles.ts';
import { Family } from '../../src/core/typeset/palette.gen.ts';
import { level, REPLAY_NAMES, REPLAY_TIMEOUT_MS, replay } from '../determinism/shared.ts';
import { GATE, gateLayouts, gateTimeout } from '../gate-matrix.ts';
import { lintR7, type R7Options, type R7Run } from './r7.ts';

const glyph = (ch: string): number => ch.charCodeAt(0) - 0x20;
const KD = 'key-doors';
const kdLevel = (): string => level(replay(KD).header.level);

/** Each replay's lint at its header's layout, run once for this file's tests. */
const runs = new Map<string, R7Run>();
const atHeader = (name: string): R7Run => {
  let r = runs.get(name);
  if (r === undefined) {
    r = lintR7(replay(name), level(replay(name).header.level), name);
    runs.set(name, r);
  }
  return r;
};

/** The first logical cell of a drawn frame copy for which `pick` holds, as its texel offset; -1 if none. */
function firstCell(drawn: Uint8Array, stride: number, cols: number, rows: number, pick: (o: number) => boolean): number {
  for (let row = 0; row < rows; row++) {
    for (let x = 1; x <= cols; x++) {
      const o = (row * stride + x) * TEXEL_BYTES;
      if (pick(o)) return o;
    }
  }
  return -1;
}

/** The key-doors run to `to` with a control's edit of the drawn frame at that tick; returns the run and whether it planted. */
function planted(to: number, edit: (drawn: Uint8Array, off: Uint8Array, stride: number, cols: number, rows: number) => boolean): { r: R7Run; did: boolean } {
  let did = false;
  const plant: R7Options['plant'] = (tick, drawn, off, stride, cols, rows) => {
    if (tick === to) did = edit(drawn, off, stride, cols, rows);
  };
  return { r: lintR7(replay(KD), kdLevel(), KD, { plant, to }), did };
}

/** The tick the controls plant at: the keys room, the three locked doors framed in view at the header's layout. */
const PLANT_AT = 720;

describe('R7 lint: negative controls', () => {
  it('a `=` with role door planted on a plain wall cell (a stone tone cell the pass left) fails it, at that cell alone', () => {
    const { r, did } = planted(PLANT_AT, (drawn, off, stride, cols, rows) => {
      const o = firstCell(drawn, stride, cols, rows, (k) => off[k + ROLE] === Role.architecture && off[k + GLYPH] !== 0 && (off[k + FG]! >> 2) === Family.stone && drawn[k + ROLE] === Role.architecture);
      if (o < 0) return false;
      drawn[o + GLYPH] = glyph('=');
      drawn[o + FG] = Family.wood * 4;
      drawn[o + ROLE] = Role.door;
      return true;
    });
    expect(did).toBe(true);
    expect([r.violations, r.first.length], r.first.join('\n')).toEqual([1, 1]);
    expect(r.first[0]).toMatch(new RegExp(`^tick ${PLANT_AT}: cell \\(\\d+, \\d+\\) drawn "=" fg ${Family.wood * 4} role ${Role.door} `));
  }, REPLAY_TIMEOUT_MS);

  it('a key door’s cell left as the tone under it fails it, at that cell alone', () => {
    const { r, did } = planted(PLANT_AT, (drawn, off, stride, cols, rows) => {
      const o = firstCell(drawn, stride, cols, rows, (k) => drawn[k + ROLE] === Role.keyDoor);
      if (o < 0) return false;
      drawn.set(off.subarray(o, o + TEXEL_BYTES), o);
      return true;
    });
    expect(did).toBe(true);
    expect([r.violations, r.first.length], r.first.join('\n')).toEqual([1, 1]);
    expect(r.first[0]).toMatch(new RegExp(`^tick ${PLANT_AT}: cell \\(\\d+, \\d+\\) drawn .* role ${Role.architecture} .*; the recount .* role ${Role.keyDoor} `));
  }, REPLAY_TIMEOUT_MS);

  it('the `?` door’s sign drawn in key 1’s family (keyA, its entry) fails the key-sign lint, and the recount, on every such cell', () => {
    let swapped = 0;
    const { r, did } = planted(PLANT_AT, (drawn, _off, stride, cols, rows) => {
      for (let row = 0; row < rows; row++) {
        for (let x = 1; x <= cols; x++) {
          const o = (row * stride + x) * TEXEL_BYTES;
          if (drawn[o + ROLE] !== Role.keyDoor || drawn[o + GLYPH] !== glyph('?')) continue;
          drawn[o + FG] = Family.keyA * 4 + 3;
          swapped++;
        }
      }
      return swapped > 0;
    });
    expect(did).toBe(true);
    expect(r.keySignFaults).toBe(swapped);
    expect(r.keySignFirst[0]).toMatch(new RegExp(`^tick ${PLANT_AT}: cell \\(\\d+, \\d+\\) a key door's "\\?" in family ${Family.keyA}$`));
    expect(r.violations).toBe(swapped);
  }, REPLAY_TIMEOUT_MS);

  it('the recount without the post’s column rule fails on the key-doors run, on exactly the cells that rule draws', () => {
    const own = atHeader(KD);
    expect(own.columnRule, 'cells the column rule draws').toBeGreaterThan(0);
    const without = lintR7(replay(KD), kdLevel(), KD, { columnRule: false });
    expect(without.violations).toBe(own.columnRule);
    expect(without.first[0]).toMatch(/: cell \(\d+, \d+\) drawn "[[\]]" .* role 2 .*; the recount "[!?&=]" /);
  }, 2 * REPLAY_TIMEOUT_MS);
});

/** Each replay at its header's layout; in a gate run (tests/gate-matrix.ts), at every preset. */
const R7_LAYOUTS: readonly (string | undefined)[] = GATE ? gateLayouts([]) : [undefined];

describe.each(R7_LAYOUTS.map((l) => [l ?? 'the header layout', l] as const))('R7 lint: every replayed tick at %s', (_label, layout) => {
  it.each(REPLAY_NAMES)('%s: the door, switch and lift cells are the recount’s, the rest the typesetter’s; the key signs in their keys’ colours', (name) => {
    const r = layout === undefined ? atHeader(name) : lintR7(replay(name), level(replay(name).header.level), name, { layout });
    expect(r.ticks).toBe(replay(name).ticks + 1);
    expect(r.simMismatches, 'ticks the independent sim hashed otherwise').toBe(0);
    expect(r.first).toEqual([]);
    expect(r.violations).toBe(0);
    expect(r.keySignFirst).toEqual([]);
    expect(r.keySignFaults).toBe(0);
  }, gateTimeout(REPLAY_TIMEOUT_MS));
});

describe('R7 lint: the key-doors run exercises the whole recount at its header layout', () => {
  it('signs of all three locked doors and the plain door, posts, lintels and cells drawn by the post’s column rule; a key door’s sign on most of its ticks in the keys room', () => {
    const r = atHeader(KD);
    // A plain door's (the mech door, from the walk down to the corridor), and the locked doors' by key 1-3.
    expect(r.signsByKind.slice(0, 4).every((n) => n > 0), JSON.stringify(r.signsByKind)).toBe(true);
    expect(r.posts).toBeGreaterThan(0);
    expect(r.lintels).toBeGreaterThan(0);
    expect(r.columnRule).toBeGreaterThan(0);
    expect(r.keySignTicks).toBeGreaterThan(700);
  }, REPLAY_TIMEOUT_MS);
});
