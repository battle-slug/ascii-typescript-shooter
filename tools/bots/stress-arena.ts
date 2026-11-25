// The bot that recorded tests/replays/stress-arena.replay.txt (task 1.8), the
// flash-safety stress replay on levels/stress-arena.txt, through a Session.
// The player stands still. While a creature lives it locks on one (an awake
// one by bearing, distance, gunners and attackers first; else any), turns
// towards it by 0.35 of the bearing error a tick, at most turnFactor ×
// KEY_TURN_BAM_PER_TICK, and holds fire while it has ammo and lives. Once all
// are dead it fires 18-tick bursts every 36 ticks for 180 ticks, one tap every
// 20 ticks until 300, pauses 60 ticks, then holds fire.
//
// It never selects a weapon, and must not start to: the flash gate judges the
// headroom gain on this replay alone, and a weapon swap, or a rifle lowered
// after a launcher shot rising a row a tick, changes the weapon art's
// footprint, which that gain counts as transitions where lit surfaces sit
// behind it. A kick moves the art inside its fixed footprint, so the rifle's
// fire adds none (typeset/weapon.ts; tests/determinism/replays.shared.test.ts
// pins the replay's weapon field at 0). Holding the rifle throughout, it never
// meets the automatic switch either, the rifle taking over a launcher left
// under LAUNCHER_AMMO rounds (sim/actors.ts selectWeapon): neither a swap nor
// that switch ever happens in it.
//
// Usage: node tools/bots/stress-arena.ts [--out <file>] [--check] [--json]
// Exit codes: 0 written, or (--check) identical; 1 (--check) different; 2 usage.

import { createSession } from '../../src/core/dev-formats.ts';
import { DEFAULT_RENDER_OPTIONS, optionPairs } from '../../src/core/options.ts';
import { compressIntents, serializeReplay } from '../../src/core/replay/format.ts';
import type { ActorSummary } from '../../src/core/session.ts';
import { IDLE_INTENT, type TickIntent } from '../../src/core/sim/input.ts';
import { KEY_TURN_BAM_PER_TICK } from '../../src/core/tuning.ts';
import { runTool } from '../lib/cli.ts';
import { readLevel } from '../lib/files.ts';
import { botMain } from './cli.ts';

export const NAME = 'stress-arena';
const LEVEL = 'stress-arena';
const SEED = 42;
const LAYOUT = 'pixel4a-portrait';

export interface StressBotOptions {
  readonly ticks: number;
  /** The turn limit, in keyboard turn rates (KEY_TURN_BAM_PER_TICK). */
  readonly turnFactor: number;
}

/** The invocation that reproduces the committed replay. */
export const STRESS_BOT: StressBotOptions = Object.freeze({ ticks: 900, turnFactor: 2 });

// As committed. The turn limit is in fact twice the keyboard rate (turnFactor 2).
const COMMENT = [
  '# The flash-safety stress replay (task 1.8), recorded by an aim-and-fire script: the player',
  '# stands just inside the stress arena (12 creatures, 20 projectile spawners, 4 point lights)',
  '# and holds rapid fire (10 shots a second) on the creatures, turning smoothly, at most the keyboard',
  '# rate, until all are dead; then, standing still, it fires 3-shot bursts, single taps, pauses',
  '# and holds fire again.',
];

/** A signed angle in (−π, π]. */
const norm = (d: number): number => {
  let x = d;
  while (x > Math.PI) x -= 2 * Math.PI;
  while (x < -Math.PI) x += 2 * Math.PI;
  return x;
};

/** Runs the bot; returns the replay text. */
export function recordStressArena(o: StressBotOptions = STRESS_BOT): string {
  const s = createSession({ level: readLevel(LEVEL), seed: SEED, layout: LAYOUT });
  const maxTurn = Math.round(KEY_TURN_BAM_PER_TICK * o.turnFactor);
  const intents: TickIntent[] = [];
  let lock = -1;
  let freeStart = -1;
  for (let t = 0; t < o.ticks; t++) {
    const st = s.state();
    const p = st.player;
    const live = st.actors.filter((a) => a.state !== 'dead' && a.state !== 'unaware').concat(st.actors.filter((a) => a.state === 'unaware'));
    const have = (p.yaw / 2 ** 32) * 2 * Math.PI;
    const ang = (a: ActorSummary): number => Math.abs(norm(Math.atan2(a.y - p.y, a.x - p.x) - have));
    const score = (a: ActorSummary): number => ang(a) * 3 + Math.sqrt((a.x - p.x) ** 2 + (a.y - p.y) ** 2) * 0.05 - (a.kind === 'gunner' ? 0.6 : 0) - (a.state === 'attacking' ? 0.8 : 0);
    let tgt = live.find((a) => a.id === lock);
    if (tgt === undefined) {
      tgt = live.filter((a) => a.state !== 'unaware').sort((a, b) => score(a) - score(b))[0] ?? live[0];
      lock = tgt === undefined ? -1 : tgt.id;
    }
    let turn = 0;
    let fire = 0;
    if (tgt !== undefined) {
      const d = norm(Math.atan2(tgt.y - p.y, tgt.x - p.x) - have);
      turn = Math.max(-maxTurn, Math.min(maxTurn, Math.round(((0.35 * d) / (2 * Math.PI)) * 2 ** 32)));
      fire = p.ammo > 0 && p.alive ? 1 : 0;
    } else {
      if (freeStart < 0) freeStart = t;
      const u = t - freeStart;
      fire = u < 180 ? (u % 36 < 18 ? 1 : 0) : u < 300 ? (u % 20 === 0 ? 1 : 0) : u < 360 ? 0 : 1;
    }
    const it: TickIntent = { ...IDLE_INTENT, turnBam: turn, fire: fire as 0 | 1 };
    intents.push(it);
    s.step(it, { render: 'none' }); // the bot reads only the sim state
  }
  const text = serializeReplay({ header: { level: LEVEL, seed: SEED, layout: LAYOUT, options: optionPairs(DEFAULT_RENDER_OPTIONS), build: null }, runs: compressIntents(intents), marks: [], ticks: intents.length });
  const lines = text.split('\n');
  lines.splice(2, 0, ...COMMENT);
  return lines.join('\n');
}

runTool(import.meta.url, (argv) => botMain(argv, NAME, () => recordStressArena()));
