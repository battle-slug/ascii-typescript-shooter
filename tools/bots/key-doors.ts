// The bot that recorded tests/replays/key-doors.replay.txt: one committed stream
// through a key and the doors it opens and does not open (origin R7, at the
// user's request: a locked door shows which key opens it, and every door can be
// told from the wall), so the determinism suite and every check that runs the
// committed replays see a key door, a key taken, a refused use and a locked
// door opened, which then stays open for good (origin R24, at the user's
// request: a door, once opened, stays open), which no other committed replay
// holds. The bare sim on the test level, seed 42. Immortal mode goes on with the first tick
// (sim/state.ts), so no hit can end the walk. Then:
//   1. out of the lit room by its south exit, down to the corridor, east, and
//      north into the keys room (scene keys);
//   2. onto key 2's pickup, `{?}`: the sim takes it on touch (keys 16, Tag.key2);
//   3. facing the three locked doors (south) from the keys row, a wait;
//   4. to the `!` door, key 1's, which the player does not hold: a use, which
//      sim/world.ts useCell refuses (the keys held stay as they were), and a
//      wait;
//   5. to the `?` door: a use opens it and takes key 2 (keys 0 from then on;
//      DOOR_SPEED: 16 ticks to its open height, where it stays);
//   6. into its closet (the ammo pickup there is taken) and back out, facing
//      north, to stand beside the doors;
//   7. a full turn at KEY_TURN_BAM_PER_TICK, the keyboard's rate with Shift,
//      so the doors, their frames and the keys room enter and leave the view,
//      the `?` door open among them;
//   8. facing the doors again, a walk backwards north up the keys room, and a
//      wait, the doors far, the `?` door open and the others shut;
//   9. a last sweep at the keyboard rate, left then right, and a few idle ticks.
// Walks are snap turns (any Int32 turnBam, as a mouse gives) to face the next
// point, then up to 10 ticks of walking straight at it; the route plans every
// tick from the sim's own state, so a change to the sim that moved the walk
// changes the stream, and the byte compare (tests/tools/bots.test.ts) sees it.
// The output is the replay as committed, marks and comments included; the
// writer gives it intent=v2, as it toggles immortal mode.
//
// Usage: node tools/bots/key-doors.ts [--out <file>] [--check] [--json]
//   default: the replay on stdout; --out writes it; --check compares it byte
//   for byte with the committed replay.
// Exit codes: 0 written, or (--check) identical; 1 (--check) different; 2 usage.

import { parseLevel } from '../../src/core/level/format.ts';
import { DEFAULT_RENDER_OPTIONS, optionPairs } from '../../src/core/options.ts';
import { compressIntents, serializeReplay, type ReplayMark } from '../../src/core/replay/format.ts';
import { IDLE_INTENT, type TickIntent } from '../../src/core/sim/input.ts';
import { createSim, stepSim } from '../../src/core/sim/state.ts';
import { KEY_TURN_BAM_PER_TICK } from '../../src/core/tuning.ts';
import { runTool, ToolError } from '../lib/cli.ts';
import { readLevel } from '../lib/files.ts';
import { botMain } from './cli.ts';

export const NAME = 'key-doors';
const LEVEL = 'typesetter-test';
const SEED = 42;
const LAYOUT = 'pixel4a-portrait';

type Point = readonly [number, number];

export interface KeyBotOptions {
  /** The walk from the start to the keys room: points in cells, in order. */
  readonly walk: readonly Point[];
  /** Key 2's pickup, `{?}`, on the keys row. */
  readonly key: Point;
  /** Where the player stands to use the `!` door (key 1's: refused) and the `?` door (key 2's: it opens), facing south. */
  readonly refused: Point;
  readonly opened: Point;
  /** Inside the `?` door's closet, and back out beside the doors, where the full turn is made. */
  readonly closet: Point;
  readonly beside: Point;
  /** Idle ticks: facing the doors from the keys row; before each use; after the refused use; after the opening use. */
  readonly look: number;
  readonly settle: number;
  readonly refusedWait: number;
  readonly openWait: number;
  /** Ticks walked backwards (north) facing the doors, then idle. */
  readonly back: number;
  readonly rest: number;
  /** The last sweep at the keyboard rate: ticks turning left, then right; then idle ticks to the end. */
  readonly sweep: readonly [number, number];
  readonly tail: number;
}

/** The invocation that reproduces the committed replay. */
export const KEY_BOT: KeyBotOptions = Object.freeze<KeyBotOptions>({
  walk: [
    [6.9, 6.5],
    [6.9, 14.5],
    [40.6, 14.5],
    [40.6, 19],
  ],
  key: [39.5, 20.5],
  refused: [37.5, 27.5],
  opened: [41.5, 27.5],
  closet: [41.5, 30.2],
  beside: [41.5, 26.6],
  look: 30,
  settle: 5,
  refusedWait: 30,
  openWait: 18,
  back: 80,
  rest: 200,
  sweep: [60, 120],
  tail: 10,
});

const COMMENT = [
  '# Recorded by tools/bots/key-doors.ts: immortal mode on, out of the lit room and down the corridor to the',
  '# keys room, key 2 (?) taken, a use at the ! door refused (key 1 not held), the ? door opened, into its',
  '# closet and out, a full turn at the keyboard rate beside the doors, the ? door open for good, a walk',
  '# backwards north facing them, and a last sweep.',
];

/** A walk to a point gives up after this many ticks. */
const WALK_LIMIT = 2000;
/** A walk ends within this distance of its point, in cells. */
const ARRIVED = 0.09;

const TURN = 2 ** 32;
/** A BAM difference as the shortest signed turn, rounded to a whole BAM. */
const wrap = (b: number): number => {
  let d = ((b % TURN) + TURN) % TURN;
  if (d >= TURN / 2) d -= TURN;
  return Math.round(d);
};

/** Runs the bot; returns the replay text. */
export function recordKeyDoors(o: KeyBotOptions = KEY_BOT): string {
  const lv = parseLevel(readLevel(LEVEL));
  if (!lv.ok) throw new ToolError(`${LEVEL}: ${lv.reason}`, 1);
  const sim = createSim(lv.level, SEED);
  const p = sim.player.body;
  const intents: TickIntent[] = [];
  const marks: ReplayMark[] = [];
  const mark = (note: string): void => void marks.push({ tick: sim.tick, note });
  const step = (it: TickIntent, n = 1): void => {
    for (let k = 0; k < n; k++) {
      intents.push(it);
      stepSim(sim, it);
    }
  };
  const idle = (n: number): void => step(IDLE_INTENT, n);
  /** One tick's snap turn to face (x, y), or the bearing `deg` (0 east, 90 south). */
  const face = (x: number, y: number): void => step({ ...IDLE_INTENT, turnBam: wrap((Math.atan2(y - p.y, x - p.x) / (2 * Math.PI)) * TURN - sim.player.yaw) });
  const faceDeg = (deg: number): void => step({ ...IDLE_INTENT, turnBam: wrap((deg / 360) * TURN - sim.player.yaw) });
  /** Walks to `to`: a turn to face it, then up to 10 ticks straight at it, until within ARRIVED. */
  const go = ([x, y]: Point): void => {
    for (let t = 0; t < WALK_LIMIT; ) {
      const d = Math.hypot(x - p.x, y - p.y);
      if (d < ARRIVED) return;
      face(x, y);
      const n = Math.max(1, Math.min(10, Math.floor(d / 0.08)));
      step({ ...IDLE_INTENT, move: 1 }, n);
      t += n + 1;
    }
    throw new ToolError(`key-doors: the walk to (${x}, ${y}) stopped at (${p.x.toFixed(2)}, ${p.y.toFixed(2)}) by tick ${sim.tick}`, 1);
  };
  const use = (): void => {
    idle(o.settle);
    step({ ...IDLE_INTENT, use: 1 });
  };
  const turn = (bam: number, n: number): void => step({ ...IDLE_INTENT, turnBam: bam }, n);

  mark('immortal mode on for the walk');
  step({ ...IDLE_INTENT, toggleImmortal: 1 });
  idle(4);
  mark('out of the lit room, down the corridor, east and into the keys room');
  for (const at of o.walk) go(at);
  mark('onto key 2, the ? key');
  go(o.key);
  mark('facing the doors from the keys row');
  faceDeg(90);
  idle(o.look);
  mark('to the ! door: a use, refused (key 1 not held)');
  go(o.refused);
  faceDeg(90);
  use();
  idle(o.refusedWait);
  mark('to the ? door: a use opens it');
  go(o.opened);
  faceDeg(90);
  use();
  idle(o.openWait);
  mark('into its closet and out');
  go(o.closet);
  faceDeg(270);
  go(o.beside);
  mark('a full turn at the keyboard rate beside the doors, the ? door open');
  turn(KEY_TURN_BAM_PER_TICK, Math.ceil(TURN / KEY_TURN_BAM_PER_TICK));
  mark('facing the doors, backwards north up the keys room, the ? door open and the others shut');
  faceDeg(90);
  step({ ...IDLE_INTENT, move: -1 }, o.back);
  idle(o.rest);
  mark('a last sweep at the keyboard rate');
  turn(-KEY_TURN_BAM_PER_TICK, o.sweep[0]);
  turn(KEY_TURN_BAM_PER_TICK, o.sweep[1]);
  idle(o.tail);

  const text = serializeReplay({ header: { level: LEVEL, seed: SEED, layout: LAYOUT, options: optionPairs(DEFAULT_RENDER_OPTIONS), build: null }, runs: compressIntents(intents), marks, ticks: intents.length });
  const lines = text.split('\n');
  lines.splice(2, 0, ...COMMENT);
  return lines.join('\n');
}

runTool(import.meta.url, (argv) => botMain(argv, NAME, () => recordKeyDoors()));
