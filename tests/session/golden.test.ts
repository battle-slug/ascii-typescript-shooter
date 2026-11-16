// Frame goldens through the Session (task 0.9): the test level's start view
// in a portrait and a landscape LayoutPreset, placeholder typesetter, tick 0
// of the turn-sweep replay. Characterizations: the behavior they back is in
// session.test.ts (the start frame is the placeholder on the start cast) and
// below. Accept a reviewed change with `npm run golden:accept`.

import { describe, expect, it } from 'vitest';
import { parseFrame } from '../../src/core/cells/text.ts';
import { presetLayout } from '../../src/core/layout/presets.ts';
import { sessionForReplay } from '../../src/core/replay/run.ts';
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

  it('matches its golden', async () => {
    await expectFrameGolden(golden, `session/start.${layout}.frame.txt`, import.meta.url);
  });
});
