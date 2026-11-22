// The bot that recorded tests/replays/crowd-alert.replay.txt (task 1.5): a
// waypoint-and-aim script over the bare sim (no render) on the test level.
// Each tick it aims at the nearest awake creature it can see (within 40 cells
// while west of x 40, else 14; never one in the crowd pen) and fires; with no
// target it walks to the next waypoint; past the last one it plays the tail:
// face south over the pen sill, wait, fire one shot (the whole pen hears it).
// The output is the replay as committed, marks and comments included.
//
// Usage: node tools/bots/crowd-alert.ts [--out <file>] [--check] [--json]
//   default: the replay on stdout; --out writes it; --check compares it byte
//   for byte with the committed replay.
// Exit codes: 0 written, or (--check) identical; 1 (--check) different; 2 usage.

import { parseLevel } from '../../src/core/level/format.ts';
import { DEFAULT_RENDER_OPTIONS, optionPairs } from '../../src/core/options.ts';
import { compressIntents, serializeReplay } from '../../src/core/replay/format.ts';
import { CreatureState } from '../../src/core/sim/actors.ts';
import { IDLE_INTENT, type TickIntent } from '../../src/core/sim/input.ts';
import { lineOfSight } from '../../src/core/sim/los.ts';
import { createSim, stepSim } from '../../src/core/sim/state.ts';
import { runTool, ToolError } from '../lib/cli.ts';
import { readLevel } from '../lib/files.ts';
import { botMain } from './cli.ts';

export const NAME = 'crowd-alert';
const LEVEL = 'typesetter-test';
const SEED = 42;
const LAYOUT = 'pixel4a-portrait';

export interface CrowdBotOptions {
  /** Cell positions to walk to, in order. */
  readonly waypoints: readonly (readonly [number, number])[];
  readonly ticks: number;
  /** Ticks between facing south over the sill and the one shot. */
  readonly wait: number;
}

/** The invocation that reproduces the committed replay. */
export const CROWD_BOT: CrowdBotOptions = Object.freeze<CrowdBotOptions>({
  waypoints: [
    [7, 6.5],
    [7, 14.6],
    [58.5, 14.6],
    [58.5, 17],
  ],
  ticks: 1080,
  wait: 29,
});

const COMMENT = [
  '# Recorded by an aim-and-walk script: fight out of the lit room (aiming every tick), walk the',
  '# corridor east (shooting the corridor gunner from afar, out of earshot of the pen), and stop',
  '# in the doorway north of the crowd pen. The 7 penned creatures stay unaware until one shot',
  '# alerts them all on the same tick; their letters turn uppercase on it.',
];

const TURN = 2 ** 32;
/** A BAM difference as the shortest signed turn. */
const wrap = (b: number): number => {
  const m = ((b % TURN) + TURN) % TURN;
  return m >= TURN / 2 ? m - TURN : m;
};
const yawTo = (dx: number, dy: number): number => Math.round((Math.atan2(dy, dx) / (2 * Math.PI)) * TURN);
/** The crowd pen: never shot at. */
const inPen = (x: number, y: number): boolean => x >= 55 && x <= 63 && y >= 20 && y <= 26;

/** Runs the bot; returns the replay text. */
export function recordCrowdAlert(o: CrowdBotOptions = CROWD_BOT): string {
  const lv = parseLevel(readLevel(LEVEL));
  if (!lv.ok) throw new ToolError(`${LEVEL}: ${lv.reason}`, 1);
  const sim = createSim(lv.level, SEED);
  const intents: TickIntent[] = [];
  const los = new Float64Array(6);
  let wi = 0;
  /** The tail's next step, and the ticks it faced south and fired. */
  let step = 0;
  let tail = -1;
  let shot = -1;
  while (sim.tick < o.ticks) {
    const p = sim.player.body;
    const a = sim.act;
    let target = -1;
    let best = Infinity;
    for (let i = 0; i < a.n; i++) {
      if (a.cState[i] === CreatureState.dead || a.cState[i] === CreatureState.unaware) continue;
      const b = a.cBody[i]!;
      if (inPen(b.x, b.y)) continue;
      const d = Math.hypot(b.x - p.x, b.y - p.y);
      if (d > (p.x < 40 ? 40 : 14)) continue;
      los[0] = p.x;
      los[1] = p.y;
      los[2] = p.z + 10;
      los[3] = b.x;
      los[4] = b.y;
      los[5] = b.z + 7;
      if (!lineOfSight(sim.world.grid, los)) continue;
      if (d < best) {
        best = d;
        target = i;
      }
    }
    let it: TickIntent = IDLE_INTENT;
    if (target >= 0) {
      const b = a.cBody[target]!;
      it = { ...IDLE_INTENT, turnBam: wrap(yawTo(b.x - p.x, b.y - p.y) - sim.player.yaw), fire: 1 };
    } else if (wi < o.waypoints.length) {
      const [wx, wy] = o.waypoints[wi]!;
      if (Math.hypot(wx - p.x, wy - p.y) < 0.1) wi++;
      else it = { ...IDLE_INTENT, move: 1, turnBam: wrap(yawTo(wx - p.x, wy - p.y) - sim.player.yaw) };
    } else {
      // The tail, one step per tick it gets (a target in sight comes first).
      if (step === 0) {
        tail = sim.tick;
        it = { ...IDLE_INTENT, turnBam: wrap(2 ** 30 - sim.player.yaw) }; // face south
      } else if (step === 1 + o.wait) {
        shot = sim.tick;
        it = { ...IDLE_INTENT, fire: 1 };
      }
      step++;
    }
    intents.push(it);
    stepSim(sim, it);
  }
  const marks = [
    ...(tail < 0 ? [] : [{ tick: tail, note: 'in the doorway: face south over the sill (lowercase letters)' }]),
    ...(shot < 0 ? [] : [{ tick: shot, note: 'one shot: the whole pen hears it' }]),
  ];
  const text = serializeReplay({ header: { level: LEVEL, seed: SEED, layout: LAYOUT, options: optionPairs(DEFAULT_RENDER_OPTIONS), build: null }, runs: compressIntents(intents), marks, ticks: intents.length });
  const lines = text.split('\n');
  lines.splice(2, 0, ...COMMENT);
  return lines.join('\n');
}

runTool(import.meta.url, (argv) => botMain(argv, NAME, () => recordCrowdAlert()));
