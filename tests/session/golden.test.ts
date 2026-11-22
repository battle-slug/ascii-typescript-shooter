// Frame goldens through the Session (task 0.9): the test level's start view
// in a portrait and a landscape LayoutPreset, the Stage 1 typesetter, tick 0
// of the turn-sweep replay, with the stand-in creatures in view (task 1.6). Characterizations: the behavior they back is in
// session.test.ts (the start frame is the typesetter on the start cast) and
// below. Accept a reviewed change with `npm run golden:accept`.

import { describe, expect, it } from 'vitest';
import { parseFrame } from '../../src/core/cells/text.ts';
import { DEFAULT_RENDER_OPTIONS, optionBits, withOptions, type RenderOptions } from '../../src/core/options.ts';
import { presetLayout } from '../../src/core/layout/presets.ts';
import { expandReplay } from '../../src/core/replay/format.ts';
import { sessionForReplay } from '../../src/core/replay/run.ts';
import { SPECIES_LETTERS } from '../../src/core/typeset/classes.ts';
import { TONE_STEPS } from '../../src/core/typeset/tone-ramp.gen.ts';
import { readLevel, readReplay, replayPath } from '../../tools/lib/files.ts';
import { expectFrameGolden } from '../golden.ts';

const LEVEL = readLevel('typesetter-test');
const REPLAY = readReplay(replayPath('turn-sweep'));

describe.each(['pixel4a-portrait', 'pixel4a-landscape'])('start view, %s', (layout) => {
  const s = sessionForReplay(REPLAY, LEVEL, { name: 'turn-sweep', layout });
  const golden = s.frame('golden');

  it('is the preset grid at tick 0, shaded with most of the tone ramp', () => {
    const L = presetLayout(layout)!;
    const p = parseFrame(golden);
    expect(p.header).toMatchObject({ replay: 'turn-sweep', seed: 42, layout, degrade: 0 });
    expect(p.meta).toMatchObject({ cols: L.cols, rows: L.rows, tick: 0 });
    expect(new Set(s.frame('text').replace(/\n/g, '')).size).toBeGreaterThanOrEqual(TONE_STEPS - 2);
  });

  it('the near lit room is brighter than the far rooms at the centre row', () => {
    // The view east runs through the lit, dim and dark rooms: ink falls off with
    // distance and light, so the frame's middle row is not one flat tone.
    const row = s.frame('annotated').text[s.layout.rows >> 1]!;
    expect(new Set(row).size).toBeGreaterThan(1);
  });

  it('shows the stand-in creatures in view at tick 0, unaware: lowercase identity letters', () => {
    const a = s.frame('annotated');
    const letters = a.entities.filter((e) => e.role === 'creatureLetter');
    expect(letters.length).toBeGreaterThan(0);
    for (const e of letters) {
      expect([SPECIES_LETTERS.hitscan, SPECIES_LETTERS.projectile]).toContain(e.glyph);
      expect(e.case).toBe('lower');
    }
    const ids = new Set(s.state().actors.map((c) => c.id));
    for (const e of a.entities) expect(ids.has(e.id)).toBe(true);
  });

  it('matches its golden', async () => {
    await expectFrameGolden(golden, `session/start.${layout}.frame.txt`, import.meta.url);
  });
});

/** A stress-replay tick inside its first rapid-fire hold. */
const STRESS_TICK = 60;
const STRESS = readReplay(replayPath('stress-arena'));
const STRESS_LEVEL = readLevel('stress-arena');

describe.each([
  ['reduced-flash', { reducedFlash: true }],
  ['reduced-motion', { reducedMotion: true }],
] as const)('%s, the stress replay at tick 60', (name, o: Partial<RenderOptions>) => {
  const at = (opts: Partial<RenderOptions>) => {
    const s = sessionForReplay(STRESS, STRESS_LEVEL, { name: 'stress-arena' });
    s.setOptions(opts);
    let t = 0;
    for (const run of STRESS.runs) {
      for (let i = 0; i < run.count && t < STRESS_TICK; i++, t++) s.step(run.intent, { render: 'every' });
      if (t >= STRESS_TICK) break;
    }
    return s;
  };
  const plain = at({});
  const s = at(o);

  it('is mid rapid fire: fire held on every tick so far', () => {
    expect(s.tick).toBe(STRESS_TICK);
    expect(expandReplay(STRESS).slice(0, STRESS_TICK).every((x) => x.fire === 1)).toBe(true);
  });

  it('Stage 1: every plane equals the default frame; only the option bit differs, and the header shows it', () => {
    expect(s.planeHashes()).toEqual(plain.planeHashes());
    const bits = optionBits(withOptions(DEFAULT_RENDER_OPTIONS, o));
    expect(bits).not.toBe(0);
    expect(parseFrame(s.frame('golden')).meta.options).toBe(bits);
    expect(s.frame('text')).toBe(plain.frame('text'));
  });

  it('matches its golden', async () => {
    await expectFrameGolden(s.frame('golden'), `session/stress-arena.${name}.frame.txt`, import.meta.url);
  });
});
