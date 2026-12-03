// The map goldens (tests/golden/map/<scene>.map.txt; core/dev-formats.ts mapGolden): the map in the view's
// lower-right corner (render/map-plate.ts, at the user's request, before Stage 2) is in no cell, so the frame goldens
// leave it out and these hold it, one plate a scene, so a golden diff shows the map itself. Shared: Node writes them
// (npm run golden:accept) and checks them as file snapshots, and the browser projects (Chromium, WebKit) draw the
// same plates and compare them with the committed files (tests/determinism/shared.ts expectSharedMapGolden). The
// hash files' map column pins every tick of every replay at its header layout; these pin eight plates by sight.
// The scenes: the four of the session goldens (tests/session/golden.test.ts: turn-sweep's start at pixel4a-portrait
// and -landscape, and the stress replay's tick 60 under reduced flash and reduced motion, which the map ignores);
// turn-sweep at tick 100, mid-turn; crowd-alert at tick 930, in the corridor's opening above the crowd room facing
// south over the pen (the replay's mark at 913; the shot that alerts the pen is at 943), its seven creatures on the
// map; door-use at tick 205, the mech-room door open and its gap drawn; and door-use at tick 150 on the 1366×216
// stage, the mech-room door shut ahead, a creature's dot and the walls on a 36-px plate at 2 px a world cell (the
// 9-row grid's map, render/map-plate.ts MAP_K_SMALL): the other seven plates are all 108 px at 3 px a cell, as is
// every hash file's (pixel4a-portrait), so this one is the plate of another size and scale that both browsers draw
// (its header's layout is `custom`, the name the Session gives a stage size).

import { describe, expect, it } from 'vitest';
import { mapGolden } from '../../src/core/dev-formats.ts';
import { MAP_CREATURE, MAP_DOOR, MAP_K_SMALL, MAP_WALL, mapScale } from '../../src/core/render/map-plate.ts';
import { expandReplay } from '../../src/core/replay/format.ts';
import { sessionForReplay } from '../../src/core/replay/run.ts';
import type { Session } from '../../src/core/session.ts';
import { expectSharedMapGolden, level, REPLAY_TIMEOUT_MS, replay } from './shared.ts';

interface Scene {
  readonly scene: string;
  readonly replay: string;
  readonly tick: number;
  /** The replay header's when absent: another preset, or a stage size in device px. */
  readonly layout?: string | { readonly devW: number; readonly devH: number };
  readonly options?: { readonly reducedFlash?: boolean; readonly reducedMotion?: boolean };
  /** What the plate shows there, checked before the golden. */
  readonly shows: (s: Session, start: Session) => void;
}

/** How many of the plate's pixels hold value v. */
const count = (s: Session, v: number): number => {
  const { size, px } = s.map.plate;
  let n = 0;
  for (let i = 0; i < size * size; i++) if (px[i] === v) n++;
  return n;
};
/** Whether two Sessions' plates are byte for byte one (no Buffer: the browsers run this too). */
const samePlate = (a: Session, b: Session): boolean => {
  const n = a.map.plate.size * a.map.plate.size;
  if (a.map.plate.size !== b.map.plate.size) return false;
  for (let i = 0; i < n; i++) if (a.map.plate.px[i] !== b.map.plate.px[i]) return false;
  return true;
};
const dots = (s: Session): number => MAP_CREATURE.reduce((n, v) => n + count(s, v), 0);

const SCENES: readonly Scene[] = [
  { scene: 'start.pixel4a-portrait', replay: 'turn-sweep', tick: 0, layout: 'pixel4a-portrait', shows: (s) => expect([s.map.plate.size, count(s, MAP_WALL) > 0]).toEqual([108, true]) },
  { scene: 'start.pixel4a-landscape', replay: 'turn-sweep', tick: 0, layout: 'pixel4a-landscape', shows: (s) => expect([s.map.plate.size, count(s, MAP_WALL) > 0]).toEqual([108, true]) },
  { scene: 'stress-arena.reduced-flash', replay: 'stress-arena', tick: 60, options: { reducedFlash: true }, shows: (s) => expect(dots(s), 'the arena’s crowd').toBeGreaterThan(0) },
  { scene: 'stress-arena.reduced-motion', replay: 'stress-arena', tick: 60, options: { reducedMotion: true }, shows: (s) => expect(dots(s), 'the arena’s crowd').toBeGreaterThan(0) },
  { scene: 'turn-sweep.tick-100', replay: 'turn-sweep', tick: 100, shows: (s, start) => expect(samePlate(s, start), 'turned from the start').toBe(false) },
  { scene: 'crowd-alert.tick-930', replay: 'crowd-alert', tick: 930, shows: (s) => expect(dots(s), 'the pen’s seven creatures, a 2 × 2 dot each').toBe(7 * 4) },
  { scene: 'door-use.tick-205', replay: 'door-use', tick: 205, shows: (s, start) => expect([count(start, MAP_DOOR) > 0, count(s, MAP_DOOR)], 'the mech-room door shut at the start, open here: its block gone').toEqual([true, 0]) },
  {
    scene: 'door-use.tick-150.1366x216',
    replay: 'door-use',
    tick: 150,
    layout: { devW: 1366, devH: 216 },
    shows: (s) =>
      expect([s.map.plate.size, mapScale(s.map.plate.size), count(s, MAP_DOOR) > 0, count(s, MAP_WALL) > 0, dots(s) > 0], 'a 36-px plate at 2 px a cell: the shut door’s block, the walls and a dot').toEqual([36, MAP_K_SMALL, true, true, true]),
  },
];

/** The Session of `sc` at its tick, typeset every tick, its options set first as the session goldens set them. */
function sessionAt(sc: Scene): Session {
  const rp = replay(sc.replay);
  const s = sessionForReplay(rp, level(rp.header.level), { name: sc.replay, ...(sc.layout === undefined ? {} : { layout: sc.layout }) });
  if (sc.options !== undefined) s.setOptions(sc.options);
  const intents = expandReplay(rp);
  for (let t = 0; t < sc.tick; t++) s.step(intents[t]!, { render: 'every' });
  return s;
}

describe.each(SCENES)('the map golden $scene', (sc) => {
  it(`its plate at ${sc.replay}'s tick ${sc.tick}${sc.layout === undefined ? '' : ` at ${typeof sc.layout === 'string' ? sc.layout : `${sc.layout.devW}x${sc.layout.devH}`}`} matches tests/golden/map/${sc.scene}.map.txt`, async () => {
    const s = sessionAt(sc);
    expect(s.tick).toBe(sc.tick);
    sc.shows(s, sessionAt({ ...sc, tick: 0 }));
    await expectSharedMapGolden(sc.scene, mapGolden(s.map, { replay: sc.replay, tick: s.tick, layout: s.layoutName }), import.meta.url);
  }, REPLAY_TIMEOUT_MS);
});

it('the stress replay’s two scenes draw one plate: the map reads no render option', () => {
  const [a, b] = SCENES.filter((sc) => sc.replay === 'stress-arena').map(sessionAt);
  expect(samePlate(a!, b!)).toBe(true);
}, REPLAY_TIMEOUT_MS);
