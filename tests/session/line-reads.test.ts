// The top line's other numbers (R22's stand-in for #4's HUD; one full line in
// every build, at the user's request: "I prefer to have the top line only with
// all data"): Session.ammo, Session.weapon and Session.keys read the encoded
// player, with no state of their own, so every restore restores them, as
// Session.health and Session.armor do (tests/session/health-reads.test.ts).
// On every tick of every committed replay, tick 0 included, they are
// state().player's ammo, weapon and keys (the Tag.key1..3 bits), and the
// replays pin what the line shows from them:
// - key-doors: key 2 held from tick 708, and taken by the use that opens the
//   ? door on tick 944 (K-2-, then K---);
// - weapon-switch: the launcher in hand from tick 140 to its end (W2);
// - dry-run: its last round fired on tick 999 (AM 0);
// - bomb-throw: the bomb in hand from tick 1, thrown twice, and the rifle back
//   on tick 241, the 10 rounds left under a throw's cost (W4, then W1).
// A restore puts them back with the rest of the player: key-doors restored
// from tick 1000 (no key, 70 rounds) to 800 (key 2, 50 rounds), dry-run from
// tick 620 (the rifle, 9 rounds) to 390 (the fist, 0 rounds). A Session
// without the dev formats (the production page's) reads the same. They
// allocate nothing: tools/alloc-check.ts reads them on every typeset
// (tests/tools/bench-alloc.test.ts holds it to every getter uploadCurrent
// reads).

import { describe, expect, it } from 'vitest';
import { Tag } from '../../src/core/render/contracts.ts';
import { expandReplay } from '../../src/core/replay/format.ts';
import { sessionForReplay } from '../../src/core/replay/run.ts';
import { createSession as createBareSession, type Session } from '../../src/core/session.ts';
import type { TickIntent } from '../../src/core/sim/input.ts';
import { BOMB_AMMO } from '../../src/core/tuning.ts';
import { level, replay, REPLAY_NAMES, REPLAY_TIMEOUT_MS } from '../determinism/shared.ts';

/** A reading of the three: ammo, weapon, keys. */
type Reading = readonly [number, number, number];

/** What the getters read. */
const got = (s: Session): Reading => [s.ammo, s.weapon, s.keys];
/** What they must read: state().player's ammo, weapon and keys. */
const want = (s: Session): Reading => {
  const p = s.state().player;
  return [p.ammo, p.weapon, p.keys];
};

/** The ticks of `rs` (readings by tick, tick 0 first) where `f` holds. */
const ticksWhere = (rs: readonly Reading[], f: (r: Reading) => boolean): number[] => rs.flatMap((r, t) => (f(r) ? [t] : []));

/** What each of these replays must show, from its readings by tick. */
const PINNED: Readonly<Record<string, (rs: readonly Reading[]) => void>> = {
  'key-doors': (rs) => {
    const held = ticksWhere(rs, ([, , k]) => k !== 0);
    expect([held[0], held.at(-1), held.length], "key 2 held from tick 708 to 943: the ? door's use on 944 takes it").toEqual([708, 943, 943 - 708 + 1]);
    expect([...new Set(held.map((t) => rs[t]?.[2]))], 'key 2 alone').toEqual([Tag.key2]);
  },
  'weapon-switch': (rs) => {
    expect(rs[139]?.[1], 'the rifle on tick 139').toBe(1);
    expect(ticksWhere(rs.slice(140), ([, w]) => w !== 2), 'the launcher from tick 140 to the end').toEqual([]);
  },
  'dry-run': (rs) => {
    expect([rs[998]?.[0], rs[999]?.[0]], 'the last round fired on tick 999').toEqual([1, 0]);
  },
  'bomb-throw': (rs) => {
    expect([rs[0]?.[1], rs[1]?.[1], rs[240]?.[1], rs[241]?.[1]], 'the rifle at tick 0, the bomb from tick 1 to 240, the rifle back on 241').toEqual([1, 4, 4, 1]);
    expect(ticksWhere(rs.slice(1, 241), ([, w]) => w !== 4), 'the bomb in hand all along').toEqual([]);
    expect(rs[241]?.[0], 'under a throw’s cost').toBeLessThan(BOMB_AMMO);
  },
};

/** Replay `name`'s session and its intents. */
function run(name: string): { s: Session; xs: TickIntent[] } {
  const rp = replay(name);
  return { s: sessionForReplay(rp, level(rp.header.level), { name }), xs: [...expandReplay(rp)] };
}

/** A Session without the dev formats (the production page's), on replay `name`'s level, seed and layout. */
function bare(name: string): Session {
  const h = replay(name).header;
  return createBareSession({ level: level(h.level), seed: h.seed, layout: h.layout });
}

describe('Session.ammo, Session.weapon and Session.keys are the encoded player', () => {
  it.each(REPLAY_NAMES)('%s: on every tick, tick 0 included, state().player.ammo, .weapon and .keys', { timeout: REPLAY_TIMEOUT_MS }, (name) => {
    const { s, xs } = run(name);
    const readings: Reading[] = [got(s)];
    expect(got(s), 'tick 0').toEqual(want(s));
    for (const x of xs) {
      s.step(x, { render: 'none' });
      expect([s.tick, ...got(s)]).toEqual([s.tick, ...want(s)]);
      readings.push(got(s));
    }
    expect(readings.length, 'a reading a tick').toBe(xs.length + 1);
    PINNED[name]?.(readings);
  });

  it('the pinned replays are committed ones', () => {
    expect(Object.keys(PINNED).filter((n) => !REPLAY_NAMES.includes(n))).toEqual([]);
  });

  it('a restore restores them: key-doors from tick 1000 to 800 (key 2 and 50 rounds again), dry-run from tick 620 to 390 (the fist and 0 rounds again); a Session without the dev formats reads the same', () => {
    for (const [name, at, later, then, now] of [
      ['key-doors', 800, 1000, [50, 1, Tag.key2], [70, 1, 0]],
      ['dry-run', 390, 620, [0, 3, 0], [9, 1, 0]],
    ] as const) {
      const { s, xs } = run(name);
      s.step(xs.slice(0, at), { render: 'none' });
      expect(got(s), `${name}, tick ${at}`).toEqual(then);
      const snap = s.snapshot();
      s.step(xs.slice(at, later), { render: 'none' });
      expect(got(s), `${name}, tick ${later}`).toEqual(now);
      s.restore(snap);
      expect([s.tick, ...got(s)], `${name}, restored to tick ${at}`).toEqual([at, ...then]);
      expect(got(s), `${name}, restored: state().player's`).toEqual(want(s));
      const b = bare(name);
      b.step(xs.slice(0, at), { render: 'none' });
      expect(got(b), `${name}, tick ${at}, without the dev formats`).toEqual(then);
    }
  });
});
