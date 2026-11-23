// Flickering line of sight (task 1.5; plan: "Actor channel", Edge Cases,
// "Flickering line of sight"; review finding sim-2). Line of sight that
// flickers at a pillar edge must not strobe the brightest cell on screen, must
// not starve the warn FIFO, and must never let a shot land unwarned.
//
// The geometry: five gunners in fenced one-cell pens (a raised-floor fence
// they cannot climb but see over) on the line x + y = 16 that grazes the
// pillar corner (8, 8). Pressing towards the player pins each one in its
// pen's corner on that same line, so for all five the shadow edge is the line
// itself: the player strafing across it changes all five sights at once.
// WARN_MAX + 2 more gunners in plain sight keep the warn slots and the FIFO
// busy. The strafe is an intent stream rather than a committed replay file:
// the level exists only here.
//
// The rule (plan, revised in review): each attacker's reverse-video cell
// flashes at most 3 times a second, that is at most 3 onsets and 6 state
// changes in any TICK_HZ ticks. The re-warn cooldown makes the shortest cycle
// a grant, a cancel one tick later, REWARN_COOLDOWN refused ticks, then a new
// grant: 26 ticks.

import { describe, expect, it } from 'vitest';
import { createWarnCheck, observeWarnTick } from '../../src/core/replay/warn-check.ts';
import { IDLE_INTENT } from '../../src/core/sim/input.ts';
import { createSim, stepSim } from '../../src/core/sim/state.ts';
import { Warn } from '../../src/core/sim/warn.ts';
import { REWARN_COOLDOWN, TICK_HZ, WARN_MAX, WARN_TICKS } from '../../src/core/tuning.ts';
import { level } from '../render/scene.ts';

const W = 18;
const H = 16;
const LINE = 16; // x + y on the shadow edge
const PILLAR: readonly [number, number] = [8, 8];
const FLICKER_PENS: readonly (readonly [number, number])[] = [2, 3, 4, 5, 6].map((k) => [k, LINE - 1 - k] as const);
/** Pens in plain sight of the player, with a facing (degrees, 0 east, 90 south) that sees it. */
const STEADY_PENS: readonly (readonly [number, number, number])[] = [
  [15, 2, 180],
  [15, 7, 180],
  [15, 11, 180],
  [10, 1, 45],
  [12, 13, 270],
];
const PLAYER_X = 12;
/** The player's y on the visible side: x + y is 0.04 short of the line, half a strafe step. */
const PLAYER_Y = LINE - PLAYER_X - 0.04;
const TICKS = 30 * TICK_HZ;
const QUEUE_WAIT_MAX = WARN_MAX * (WARN_TICKS + REWARN_COOLDOWN);

function flickerLevel() {
  const plan = Array.from({ length: H }, (_, y) => Array.from({ length: W }, (_, x) => (x === 0 || y === 0 || x === W - 1 || y === H - 1 ? '#' : '.')));
  const floor = plan.map((r) => r.map(() => '0'));
  const pens = [...FLICKER_PENS, ...STEADY_PENS.map(([x, y]) => [x, y] as const)];
  const isPen = (x: number, y: number): boolean => pens.some(([a, b]) => a === x && b === y);
  for (const [px, py] of pens) {
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
      const x = px + dx;
      const y = py + dy;
      if (plan[y]![x] === '.' && !isPen(x, y)) floor[y]![x] = '2'; // 8 units: over STEP_HEIGHT, under the eye line
    }
  }
  plan[PILLAR[1]]![PILLAR[0]] = '#';
  const things = [
    `player ${PLAYER_X} ${PLAYER_Y} 0`,
    ...FLICKER_PENS.map(([x, y]) => `gunner ${x + 0.5} ${y + 0.5} 315`),
    ...STEADY_PENS.map(([x, y, face]) => `gunner ${x + 0.5} ${y + 0.5} ${face}`),
  ];
  return level({ plan: plan.map((r) => r.join('')), floor: floor.map((r) => r.join('')), things });
}

/** A tiny deterministic PRNG, so a failing seed replays. */
const lcg = (seed: number) => (): number => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 2 ** 32);

interface Run {
  readonly sees: number[][];
  readonly on: number[][];
  readonly queuedMax: number[];
  readonly hits: number;
  readonly unwarned: number;
}

/** Runs TICKS ticks; `cross(t)` says whether the player strafes across the line on tick t (else it stands). */
function run(cross: (t: number) => boolean): Run {
  const s = createSim(flickerLevel(), 1);
  s.act.health = 1e9; // the steady gunners would kill the player otherwise
  const n = s.act.warn.n;
  expect(n).toBe(FLICKER_PENS.length + STEADY_PENS.length);
  const sees = Array.from({ length: n }, () => [] as number[]);
  const on = Array.from({ length: n }, () => [] as number[]);
  const queuedMax = new Array<number>(n).fill(0);
  const queuedRun = new Array<number>(n).fill(0);
  const check = createWarnCheck();
  const onIds = new Uint32Array(n);
  for (let t = 0; t < TICKS; t++) {
    const visibleSide = s.player.body.x + s.player.body.y < LINE;
    stepSim(s, { ...IDLE_INTENT, strafe: cross(t) ? (visibleSide ? 1 : -1) : 0 });
    expect(s.actors.count, 'nobody dies').toBe(n);
    let nOn = 0;
    for (let i = 0; i < n; i++) {
      const warning = s.act.warn.state[i] === Warn.warning;
      expect(s.actors.warn[i], `tick ${s.tick} gunner ${i}: the reverse-video flag is the warning`).toBe(warning ? 1 : 0);
      sees[i]!.push(s.act.cSees[i]!);
      on[i]!.push(s.actors.warn[i]!);
      if (warning) onIds[nOn++] = s.act.cId[i]!;
      queuedRun[i] = s.act.warn.state[i] === Warn.queued ? queuedRun[i]! + 1 : 0;
      queuedMax[i] = Math.max(queuedMax[i]!, queuedRun[i]!);
    }
    observeWarnTick(check, s.tick, onIds, nOn, s.act.hitBy, s.act.hitN);
  }
  return { sees, on, queuedMax, hits: check.hits, unwarned: check.unwarned };
}

/** The most entries of `ticks` (ascending) inside any window of TICK_HZ ticks. */
function maxPerSecond(ticks: readonly number[]): number {
  let best = 0;
  for (let a = 0, b = 0; a < ticks.length; a++) {
    while (b < ticks.length && ticks[b]! - ticks[a]! < TICK_HZ) b++;
    best = Math.max(best, b - a);
  }
  return best;
}

function expectFlickerRules(r: Run, label: string): void {
  const flickerers = FLICKER_PENS.length;
  for (let i = 0; i < r.on.length; i++) {
    const changes: number[] = [];
    const onsets: number[] = [];
    for (let t = 1; t < TICKS; t++) {
      if (r.on[i]![t] === r.on[i]![t - 1]) continue;
      changes.push(t);
      if (r.on[i]![t] === 1) onsets.push(t);
    }
    expect(maxPerSecond(onsets), `${label} gunner ${i}: onsets a second`).toBeLessThanOrEqual(3);
    expect(maxPerSecond(changes), `${label} gunner ${i}: state changes a second`).toBeLessThanOrEqual(6);
    expect(r.queuedMax[i], `${label} gunner ${i}: longest wait in the FIFO`).toBeLessThanOrEqual(QUEUE_WAIT_MAX);
    // Not vacuous: every flickering gunner's cell does flash, every steady one shoots.
    expect(onsets.length, `${label} gunner ${i}: warnings`).toBeGreaterThanOrEqual(i < flickerers ? 20 : 10);
  }
  expect(r.unwarned, `${label}: unwarned hits`).toBe(0);
  expect(r.hits, `${label}: hits`).toBeGreaterThanOrEqual(STEADY_PENS.length * 10);
  // Not vacuous: the slots were full and someone waited in the FIFO for a whole warning.
  expect(Math.max(...r.queuedMax), `${label}: the FIFO was used`).toBeGreaterThanOrEqual(WARN_TICKS - 1);
}

describe('flickering line of sight at a pillar edge', () => {
  it('strafing across the shadow edge every tick: all five lose and regain sight every tick, and the rules hold', () => {
    const r = run(() => true);
    for (let i = 0; i < FLICKER_PENS.length; i++) {
      for (let t = 1; t < TICKS; t++) expect(r.sees[i]![t], `gunner ${i} tick ${t + 1}: sight toggles`).not.toBe(r.sees[i]![t - 1]);
    }
    for (let i = FLICKER_PENS.length; i < r.sees.length; i++) expect(r.sees[i]!.every((v) => v === 1), `steady gunner ${i} always sees`).toBe(true);
    expectFlickerRules(r, 'every tick');
  });

  for (const seed of [1, 7, 42]) {
    it(`seed ${seed}: random runs of sight and no sight (crossing on a random half of the ticks)`, () => {
      const rnd = lcg(seed);
      const r = run(() => rnd() < 0.5);
      let toggles = 0;
      for (let t = 1; t < TICKS; t++) if (r.sees[0]![t] !== r.sees[0]![t - 1]) toggles++;
      expect(toggles, 'sight flickers often').toBeGreaterThan(TICKS / 3);
      expectFlickerRules(r, `seed ${seed}`);
    });
  }

  it('the shortest re-warn cycle is 2 + REWARN_COOLDOWN ticks, so 3 flashes a second is the most there can be', () => {
    const cycle = 2 + REWARN_COOLDOWN;
    expect(3 * cycle).toBeGreaterThan(TICK_HZ - 1); // a 4th onset would need 3 cycles inside one second
    const r = run(() => true);
    const onsets: number[] = [];
    for (let t = 1; t < TICKS; t++) if (r.on[0]![t] === 1 && r.on[0]![t - 1] === 0) onsets.push(t);
    const gaps = onsets.slice(1).map((t, k) => t - onsets[k]!);
    expect(Math.min(...gaps)).toBe(cycle);
  });
});
