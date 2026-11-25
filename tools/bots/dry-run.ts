// The bot that recorded tests/replays/dry-run.replay.txt: one committed stream
// through every path the user's ammo and fist requests added (origin R24, at
// the user's request: ammo that killed creatures drop, the rifle taking over a
// launcher that cannot fire, a slow refill at 0, a fist), so the determinism
// suite (tests/determinism/*.shared.test.ts) replays them in Node, Chromium and
// WebKit. The bare sim on the test level, seed 42. Immortal mode goes on with
// the first tick (sim/state.ts), so no hit can end the script early. Then:
//   1. three rifle shots at the lit-room spitter (50 rounds to 47);
//   2. 2, the launcher, aimed at the spitter while it lives, until nine shells
//      have flown (47 to 2): the first kills it, a kill by the player's shell;
//   3. the rifle takes over the launcher on the tick after the last shell, as
//      the launcher cannot fire under LAUNCHER_AMMO (sim/actors.ts selectWeapon);
//   4. two more rifle rounds (to 0);
//   5. 2 again, refused at 0 rounds;
//   6. 3, the fist: a walk through the doorway to the dim-room gunner, fire held
//      whenever the gunner is the aim target, so the fist strikes as the player
//      walks (out of reach, a miss) and its two blows land as the player walks
//      on, the second a kill; the gunner's drop, AMMO_DROP rounds where it fell,
//      is taken (0 to 10: on the kill's own tick when the player stands within
//      the take radius of it, else the bot walks onto it);
//   7. 1, ten rifle rounds at the nearest creature in sight at least POINT_BLANK
//      cells away (to 0);
//   8. idle until the slow refill lands, REFILL_TICKS after ammo first read 0
//      (REFILL_AMMO rounds; sim/actors.ts stepRefill);
//   9. five rifle rounds the same way (to 0), then `tail` idle ticks, the refill
//      counting again;
//  10. immortal mode off, and one idle tick: so the stream looped from its
//      start (tools/alloc-check.ts) turns it on again with its first tick, and
//      every loop runs immortal (looped without it, the second loop would turn
//      it off and the player die in it).
// Turns are snap turns (any Int32 turnBam, as a mouse gives): the bearing to
// the point aimed at, less the yaw. The output is the replay as committed,
// marks and comments included; the writer gives it intent=v3, as it selects
// the fist (and toggles immortal mode).
//
// Usage: node tools/bots/dry-run.ts [--out <file>] [--check] [--json]
//   default: the replay on stdout; --out writes it; --check compares it byte
//   for byte with the committed replay.
// Exit codes: 0 written, or (--check) identical; 1 (--check) different; 2 usage.

import { parseLevel } from '../../src/core/level/format.ts';
import { BAM_TURN } from '../../src/core/math/angle.ts';
import { detSinCosIn } from '../../src/core/math/detrig.ts';
import { DEFAULT_RENDER_OPTIONS, optionPairs } from '../../src/core/options.ts';
import { compressIntents, serializeReplay, type ReplayMark } from '../../src/core/replay/format.ts';
import { CreatureState } from '../../src/core/sim/actors.ts';
import { IDLE_INTENT, type TickIntent } from '../../src/core/sim/input.ts';
import { lineOfSight } from '../../src/core/sim/los.ts';
import { createSim, stepSim } from '../../src/core/sim/state.ts';
import { EYE_HEIGHT } from '../../src/core/tuning.ts';
import { runTool, ToolError } from '../lib/cli.ts';
import { readLevel } from '../lib/files.ts';
import { botMain } from './cli.ts';

export const NAME = 'dry-run';
const LEVEL = 'typesetter-test';
const SEED = 42;
const LAYOUT = 'pixel4a-portrait';
/** The lit-room spitter (the level's second creature, entity 2) and the dim-room gunner (its third, entity 3). */
export const LIT_SPITTER = 1;
export const DIM_GUNNER = 2;

export interface DryBotOptions {
  /** The point in the doorway from the lit room to the dim room that the walk to the gunner goes through first. */
  readonly door: readonly [number, number];
  /** Idle ticks after the last round, before immortal mode goes off. */
  readonly tail: number;
}

/** The invocation that reproduces the committed replay. */
export const DRY_BOT: DryBotOptions = Object.freeze<DryBotOptions>({ door: [15.5, 7], tail: 60 });

const COMMENT = [
  '# Recorded by tools/bots/dry-run.ts: immortal mode on, three rifle shots at the lit-room spitter, then',
  '# the launcher at it until nine shells have flown (the first kills it), the rifle taking over at 2 rounds,',
  '# two more rounds, a refused 2 at 0, the fist walked to the dim-room gunner (two blows kill it, its drop',
  '# is taken), ten rifle rounds, idle until the slow refill, its five rounds, the refill counting again, and',
  '# immortal mode off (looped, the stream turns it on again).',
];

/** Ticks any one step of the script may take before the bot gives up. */
const STEP_LIMIT = 1200;
/** A turn this small (under 0.01 degree) towards a fixed point is the bearing's rounding: the walk takes none. */
const SETTLED_BAM = 1 << 17;
/**
 * The rifle's rounds (steps 7 and 9) aim at no creature nearer than this, in cells. On the 9-row grid of a 1366x216
 * stage a creature that close covers the muzzle cell, the one cell of a trace the tiny art leaves it, and its hit's
 * end point projects below the grid, so the shot shows neither trace nor impact; tests/determinism/onscreen.ts judges
 * every rifle shot of the firing replays there, so the stream fires no such shot.
 */
const POINT_BLANK = 2;

const TURN = 2 ** 32;
/** A BAM difference as the shortest signed turn. */
const wrap = (b: number): number => {
  const m = ((b % TURN) + TURN) % TURN;
  return m >= TURN / 2 ? m - TURN : m;
};
const yawTo = (dx: number, dy: number): number => Math.round((Math.atan2(dy, dx) / (2 * Math.PI)) * TURN);

type Step = 'rifle' | 'launcher' | 'drain' | 'refuse' | 'fist' | 'walk' | 'take' | 'rifleAgain' | 'ten' | 'idle' | 'five' | 'tail' | 'mortal' | 'end';

/** The marks, by the step they open (at the tick before its first intent). */
const MARKS: Readonly<Partial<Record<Step, string>>> = {
  rifle: 'immortal mode on: three rifle shots at the lit-room spitter',
  launcher: 'the launcher at the spitter until nine shells have flown',
  drain: 'the rifle takes over the launcher at 2 rounds: two more rounds',
  refuse: 'at 0 rounds, 2 is refused',
  fist: 'the fist: walk to the dim-room gunner, striking',
  rifleAgain: 'the rifle: ten rounds',
  idle: 'out of ammo: idle until the refill',
  five: 'the refill: five rounds',
  tail: 'out of ammo again',
  mortal: 'immortal mode off',
};

/** Runs the bot; returns the replay text. */
export function recordDryRun(o: DryBotOptions = DRY_BOT): string {
  const lv = parseLevel(readLevel(LEVEL));
  if (!lv.ok) throw new ToolError(`${LEVEL}: ${lv.reason}`, 1);
  const sim = createSim(lv.level, SEED);
  const a = sim.act;
  const p = sim.player.body;
  const los = new Float64Array(6);
  const sc = new Float64Array(2);
  const intents: TickIntent[] = [];
  const marks: ReplayMark[] = [];

  /** The player's line of sight to creature i: eye to mid-height, as sim/actors.ts aimTarget looks. */
  const sees = (i: number): boolean => {
    const b = a.cBody[i]!;
    los[0] = p.x;
    los[1] = p.y;
    los[2] = p.z + EYE_HEIGHT;
    los[3] = b.x;
    los[4] = b.y;
    los[5] = b.z + b.height / 2;
    return lineOfSight(sim.world.grid, los);
  };
  const turnTo = (x: number, y: number): number => wrap(yawTo(x - p.x, y - p.y) - sim.player.yaw);
  const turnToCreature = (i: number): number => turnTo(a.cBody[i]!.x, a.cBody[i]!.y);
  /** The creature a shot or strike after `turn` aims at: sim/actors.ts aimTarget's rule, on its trig. */
  const aimedAt = (turn: number): number => {
    sc[0] = (sim.player.yaw + turn) >>> 0;
    detSinCosIn(sc, BAM_TURN);
    const s = sc[0] ?? 0;
    const c = sc[1] ?? 0;
    let best = -1;
    let bestT = 1e30;
    for (let i = 0; i < a.n; i++) {
      if (a.cState[i] === CreatureState.dead) continue;
      const b = a.cBody[i]!;
      const dx = b.x - p.x;
      const dy = b.y - p.y;
      const t = dx * c + dy * s;
      if (t <= 0 || t >= bestT || dx * dx + dy * dy - t * t > b.radius * b.radius || !sees(i)) continue;
      best = i;
      bestT = t;
    }
    return best;
  };
  /** The nearest live creature in line of sight, POINT_BLANK cells away or more, or −1. */
  const nearestSeen = (): number => {
    let best = -1;
    let bestD = Infinity;
    for (let i = 0; i < a.n; i++) {
      if (a.cState[i] === CreatureState.dead || !sees(i)) continue;
      const d = Math.hypot(a.cBody[i]!.x - p.x, a.cBody[i]!.y - p.y);
      if (d >= POINT_BLANK && d < bestD) {
        bestD = d;
        best = i;
      }
    }
    return best;
  };

  // Typed wide: go() moves it on, inside a closure the compiler's narrowing does not see.
  let step = 'rifle' as Step;
  let since = 0;
  let count = 0;
  const go = (next: Step): void => {
    step = next;
    since = 0;
    count = 0;
    const note = MARKS[next];
    if (note !== undefined) marks.push({ tick: sim.tick, note });
  };
  // Tick 0's intent turns immortal mode on, so the first step's mark is at tick 1.
  const on: TickIntent = { ...IDLE_INTENT, toggleImmortal: 1 };
  intents.push(on);
  stepSim(sim, on);
  go('rifle');
  while (step !== 'end' || since === 0) {
    if (++since > STEP_LIMIT) throw new ToolError(`dry-run: step '${step}' did not finish by tick ${sim.tick}`, 1);
    let it: TickIntent = IDLE_INTENT;
    switch (step) {
      case 'rifle':
        it = { ...IDLE_INTENT, turnBam: turnToCreature(LIT_SPITTER), fire: 1 };
        break;
      case 'launcher':
        // 2 on the step's first tick, then fire held, aimed at the spitter while it lives.
        it = { ...IDLE_INTENT, turnBam: a.cState[LIT_SPITTER] === CreatureState.dead ? 0 : turnToCreature(LIT_SPITTER), fire: 1, weapon: since === 1 ? 2 : 0 };
        break;
      case 'drain':
        it = { ...IDLE_INTENT, fire: 1 };
        break;
      case 'refuse':
        it = { ...IDLE_INTENT, weapon: 2 };
        break;
      case 'fist':
        it = { ...IDLE_INTENT, weapon: 3 };
        break;
      case 'walk': {
        // Through the doorway (a turn of a few BAM, the bearing's rounding, is none), then straight at the gunner,
        // walking on into it as the blows land.
        const door = turnTo(o.door[0], o.door[1]);
        const turn = p.x < o.door[0] ? (Math.abs(door) < SETTLED_BAM ? 0 : door) : turnToCreature(DIM_GUNNER);
        it = { ...IDLE_INTENT, move: 1, turnBam: turn, fire: aimedAt(turn) === DIM_GUNNER ? 1 : 0 };
        break;
      }
      case 'take':
        it = { ...IDLE_INTENT, move: 1, turnBam: turnTo(a.dX[DIM_GUNNER]!, a.dY[DIM_GUNNER]!) };
        break;
      case 'rifleAgain':
        it = { ...IDLE_INTENT, weapon: 1 };
        break;
      case 'ten':
      case 'five': {
        const target = nearestSeen();
        it = { ...IDLE_INTENT, turnBam: target < 0 ? 0 : turnToCreature(target), fire: 1 };
        break;
      }
      case 'mortal':
        it = on;
        break;
      case 'idle':
      case 'tail':
      case 'end':
        break;
    }
    intents.push(it);
    stepSim(sim, it);
    // What this tick did decides the next step.
    if (step === 'rifle' && a.shotWeapon === 1 && ++count === 3) go('launcher');
    else if (step === 'launcher' && a.shotWeapon === 2 && ++count === 9) go('drain');
    else if (step === 'drain' && a.ammo === 0) go('refuse');
    else if (step === 'refuse') go('fist');
    else if (step === 'fist') go('walk');
    else if ((step === 'walk' || step === 'take') && a.cState[DIM_GUNNER] === CreatureState.dead) {
      if (a.cDrop[DIM_GUNNER] === 1) go('rifleAgain');
      else if (step === 'walk') go('take');
    } else if (step === 'rifleAgain') go('ten');
    else if (step === 'ten' && a.ammo === 0) go('idle');
    else if (step === 'idle' && a.ammo > 0) go('five');
    else if (step === 'five' && a.ammo === 0) go('tail');
    else if (step === 'tail' && since === o.tail) go('mortal');
    else if (step === 'mortal') go('end');
  }
  const text = serializeReplay({ header: { level: LEVEL, seed: SEED, layout: LAYOUT, options: optionPairs(DEFAULT_RENDER_OPTIONS), build: null }, runs: compressIntents(intents), marks, ticks: intents.length });
  const lines = text.split('\n');
  lines.splice(2, 0, ...COMMENT);
  return lines.join('\n');
}

runTool(import.meta.url, (argv) => botMain(argv, NAME, () => recordDryRun()));
