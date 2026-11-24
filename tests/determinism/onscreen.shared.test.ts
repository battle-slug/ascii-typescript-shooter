// Every shot's trace and impact on screen (tests/determinism/onscreen.ts; the
// user's "the trace of player's shot should also be shown every time the
// player shoots") off the replays' header layout, so a covering body and the
// short grids are on a committed check too:
// - a51-landscape (100x22, the small art), where some near bodies cover a
//   rifle shot's whole trace and only its impact, moved beside the body,
//   shows;
// - the 1366x216 stage, 113x9 at DPR 1, a 9-row grid with an odd column count:
//   there the tiny art's top row is the row under the aim mark's, so a hit's
//   impact must keep off the art, the muzzle cell and the aim mark as well as
//   off the scene's actors (typeset/shots.ts), or a near hit shows nothing.
//   A shell's streak may find no free cell there as it nears the aim point;
//   its own `*` head then shows its flight.
// At 60 Hz and at 30 Hz at both phases, as at the header layout
// (replays.shared.test.ts). A file of its own, so vitest runs it beside that
// one. Shared: Node and the browser projects run it.

import { describe, it } from 'vitest';
import { CADENCES, expectOnScreen, FIRING } from './onscreen.ts';
import { REPLAY_TIMEOUT_MS } from './shared.ts';

const LAYOUTS = [
  ['a51-landscape', 'a51-landscape'],
  ['the 1366x216 stage (113x9)', { devW: 1366, devH: 216 }],
] as const;

describe.each(LAYOUTS)('at %s', (_, layout) => {
  describe.each(FIRING)('%s: every shot’s trace and impact on screen', (name) => {
    it.each(CADENCES)('$label: each rifle trace at its muzzle cell in each typeset of ages 0-3 (2 at 30 Hz), a cell of each shot shown, each impact at its end point, each streak or shell shown and reaching its head, the aim mark kept', ({ every, phase }) => {
      expectOnScreen(name, every, phase, layout);
    }, REPLAY_TIMEOUT_MS);
  });
});
