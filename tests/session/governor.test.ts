// The flash governor in the Session (task 1.8): it scales the sim's lights
// before every typeset, never touches the sim, and no option, URL or key can
// turn it off (only SessionConfig.governor = false, the checker's negative control).

import { describe, expect, it } from 'vitest';
import { createSession } from '../../src/core/dev-formats.ts';
import { DEFAULT_RENDER_OPTIONS, optionsFromQuery } from '../../src/core/options.ts';
import { SessionError } from '../../src/core/session.ts';
import { IDLE_INTENT } from '../../src/core/sim/input.ts';
import { level } from '../determinism/shared.ts';

const LEVEL = level('stress-arena');
const FIRE = { ...IDLE_INTENT, fire: 1 as const };

describe('the governor in the Session', () => {
  it('rapid fire: the governed frames differ from the ungoverned ones, and the sim is the same', () => {
    const on = createSession({ level: LEVEL, seed: 42, layout: 'pixel4a-portrait' });
    const off = createSession({ level: LEVEL, seed: 42, layout: 'pixel4a-portrait', governor: false });
    let differ = 0;
    for (let t = 0; t < 60; t++) {
      on.step(FIRE);
      off.step(FIRE);
      expect(on.simHash()).toBe(off.simHash());
      if (on.frame('golden') !== off.frame('golden')) differ++;
    }
    expect(differ).toBeGreaterThan(30);
  });

  it('no option or URL key reaches it', () => {
    const s = createSession({ level: LEVEL, seed: 42, layout: 'pixel4a-portrait' });
    expect(() => s.setOptions({ governor: false } as never)).toThrow(SessionError);
    expect(optionsFromQuery(DEFAULT_RENDER_OPTIONS, (k) => (k === 'governor' ? '0' : null))).toEqual(DEFAULT_RENDER_OPTIONS);
  });

  it('a snapshot carries its state: restored mid-burst, the governor goes on exactly as it did', () => {
    // Session.snapshot holds the governor's bytes, so equal snapshots tick by tick mean an equal governor.
    const a = createSession({ level: LEVEL, seed: 42, layout: 'pixel4a-portrait' });
    const intents = Array.from({ length: 100 }, (_, t) => (t % 20 < 3 ? FIRE : IDLE_INTENT));
    a.step(intents.slice(0, 40), { render: 'every' });
    const snap = a.snapshot();
    const later: Uint8Array[] = [];
    for (const i of intents.slice(40)) {
      a.step(i);
      later.push(a.snapshot());
    }
    expect(later[59]).not.toEqual(snap);
    a.restore(snap);
    expect(a.snapshot()).toEqual(snap);
    intents.slice(40).forEach((i, k) => {
      a.step(i);
      expect(a.snapshot(), `tick ${a.tick}`).toEqual(later[k]);
    });
    const b = a;
    // An ungoverned session's snapshot does not restore into a governed one.
    const off = createSession({ level: LEVEL, seed: 42, layout: 'pixel4a-portrait', governor: false });
    expect(() => b.restore(off.snapshot())).toThrow(/governor/);
  });
});
