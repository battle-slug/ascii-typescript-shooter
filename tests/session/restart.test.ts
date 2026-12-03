// Play again after a death (R22, at the user's request: the player dies and
// the card says so; main.ts restart()): the page makes a new Session as boot
// does, from the dead one's options without degradeStep, which createSession
// refuses as an option, and its degrade step as the step. That Session is a
// fresh game: at ticks 0, 120 and 683 (the idle death) it equals a Session
// made afresh with the same options and step, in its sim hash, its golden
// frame and its map's hash, under mono and at step 2; and its sim hash is a
// default Session's, as the options and the step are render-only. The
// control: the options passed whole throw "unknown option 'degradeStep'".

import { describe, expect, it } from 'vitest';
import { mapHash } from '../../src/core/cells/planes.ts';
import { createSession } from '../../src/core/dev-formats.ts';
import type { Session } from '../../src/core/session.ts';
import { IDLE_INTENT } from '../../src/core/sim/input.ts';
import { level } from '../determinism/shared.ts';

const DEATH_TICK = 683;
const LEVEL = level('typesetter-test');
const LAYOUT = 'pixel4a-landscape';
const idle = (n: number): (typeof IDLE_INTENT)[] => Array.from({ length: n }, () => IDLE_INTENT);

/** Play again from `dead`, as main.ts's restart() makes it. */
function playAgain(dead: Session): Session {
  const { degradeStep, ...options } = dead.options;
  return createSession({ level: LEVEL, seed: 0, layout: LAYOUT, options, degradeStep });
}

describe('Play again: a new Session from the dead one', () => {
  for (const [name, opts, step] of [
    ['the default options, step 0', {}, 0],
    ['mono, step 2', { mono: true }, 2],
  ] as const) {
    it(`${name}: at ticks 0, 120 and ${DEATH_TICK} the fresh twin's sim hash, golden frame and map hash; the sim hash a default Session's`, () => {
      const dead = createSession({ level: LEVEL, seed: 0, layout: LAYOUT, options: opts, degradeStep: step });
      dead.step(idle(DEATH_TICK), { render: 'last' });
      expect(dead.state().player.alive).toBe(false);
      const again = playAgain(dead);
      expect(again.options).toEqual(dead.options);
      const twin = createSession({ level: LEVEL, seed: 0, layout: LAYOUT, options: opts, degradeStep: step });
      const plain = createSession({ level: LEVEL, seed: 0, layout: LAYOUT });
      let at = 0;
      for (const t of [0, 120, DEATH_TICK]) {
        for (const s of [again, twin, plain]) s.step(idle(t - at), { render: t === at ? 'none' : 'last' });
        if (t === 0) for (const s of [again, twin, plain]) s.render();
        at = t;
        expect([again.tick, again.simHash()], `tick ${t}`).toEqual([t, twin.simHash()]);
        expect(again.frame('golden'), `tick ${t}: the golden frame`).toBe(twin.frame('golden'));
        expect(mapHash(again.map.plate), `tick ${t}: the map`).toBe(mapHash(twin.map.plate));
        expect(again.simHash(), `tick ${t}: a default Session's sim hash`).toBe(plain.simHash());
      }
      expect(again.state().player.alive, 'the idle player dies again on the same tick').toBe(false);
    });
  }

  it("the control: the dead Session's options passed whole throw unknown option 'degradeStep'", () => {
    const dead = createSession({ level: LEVEL, seed: 0, layout: LAYOUT, degradeStep: 1 });
    expect(() => createSession({ level: LEVEL, seed: 0, layout: LAYOUT, options: dead.options })).toThrow("unknown option 'degradeStep'");
  });
});
