// The body invariant sweep (docs/solutions/logic-errors/moving-lift-floor-not-
// carrying-bodies-sim-20261116.md, Prevention 3). There is no gravity or jump,
// so after every stepSim every body (the player and each live creature):
//   - stands exactly on the floor under it (floorUnder);
//   - overlaps no solid cell;
//   - has at least its height of headroom in every cell it overlaps.
// Seeded intent streams (math/rng.ts sfc32) on the LIFT micro-level, the same
// level with a low ceiling beside the lift (the rise-check follow-up), and the
// typesetter test level with the player placed on its lift. The lifts are
// re-triggered often so both directions of travel are covered.

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { HEIGHT_PER_DIGIT, parseLevel, type Level } from '../../src/core/level/format.ts';
import { stream, nextFloat, type Sfc32 } from '../../src/core/math/rng.ts';
import { isClosed } from '../../src/core/render/contracts.ts';
import { IDLE_INTENT, type TickIntent } from '../../src/core/sim/input.ts';
import { createSim, stepSim, type Sim } from '../../src/core/sim/state.ts';
import { floorUnder, useCell, type Body } from '../../src/core/sim/world.ts';
import { LIFT_SPEED, LIFT_WAIT_TICKS } from '../../src/core/tuning.ts';
import { level } from '../render/scene.ts';

/** The first failed invariant of one body, or null. */
function bodyFault(s: Sim, b: Body): string | null {
  const g = s.world.grid;
  const under = floorUnder(s.world, b.x, b.y, b.radius);
  if (b.z !== under) return `z ${b.z} vs floorUnder ${under}`;
  for (let cy = Math.floor(b.y - b.radius); cy <= Math.floor(b.y + b.radius); cy++) {
    for (let cx = Math.floor(b.x - b.radius); cx <= Math.floor(b.x + b.radius); cx++) {
      const px = Math.min(Math.max(b.x, cx), cx + 1);
      const py = Math.min(Math.max(b.y, cy), cy + 1);
      if ((b.x - px) * (b.x - px) + (b.y - py) * (b.y - py) >= b.radius * b.radius) continue; // touching only
      const i = cy * g.w + cx;
      if (isClosed(g, i)) return `inside solid (${cx}, ${cy})`;
      if (g.ceilH[i]! - b.z < b.height) return `headroom ${g.ceilH[i]! - b.z} < ${b.height} at (${cx}, ${cy})`;
    }
  }
  return null;
}

function expectBodyInvariants(s: Sim, label: string): void {
  for (let k = 0; k < s.bodies.length; k++) {
    const b = s.bodies[k]!;
    const fault = bodyFault(s, b);
    if (fault !== null) expect.fail(`${label}: body ${k} at (${b.x.toFixed(3)}, ${b.y.toFixed(3)}): ${fault}`);
  }
}

const intentFrom = (r: Sfc32): TickIntent => {
  const turn = Math.floor((nextFloat(r) - 0.5) * 60_000_000);
  const strafe = nextFloat(r);
  return {
    ...IDLE_INTENT,
    move: nextFloat(r) < 0.6 ? 1 : 0,
    strafe: strafe < 0.15 ? -1 : strafe > 0.85 ? 1 : 0,
    turnBam: turn,
    fire: nextFloat(r) < 0.1 ? 1 : 0,
    use: nextFloat(r) < 0.05 ? 1 : 0,
  };
};

// The LIFT micro-level of tests/sim/world.test.ts: a platform (floor 2 digits)
// east of a lift cell (3, 1), a switch on the south wall.
const LIFT = {
  plan: ['#######', '#.....#', '#.....#', '#######'],
  floor: ['0000000', '0002220', '0000000', '0000000'],
  ceil: ['0000000', '0888cc0', '0888880', '0000000'],
  tags: ['.......', '...~...', '.......', '.......'],
  things: ['player 2.5 1.5'],
};
const LOW_NEIGHBOUR = { ...LIFT, ceil: ['0000000', '0848cc0', '0888880', '0000000'] };

const SEEDS = [1, 2, 3, 42, 9001];

/**
 * Runs `ticks` seeded ticks (after the scripted `prefix`), re-triggering the
 * lift every 150 ticks, and checks the invariants after each.
 */
function sweep(lv: Level, seed: number, liftCell: number, ticks: number, place?: (s: Sim) => void, prefix: readonly TickIntent[] = []): void {
  const s = createSim(lv, seed);
  place?.(s);
  expectBodyInvariants(s, `seed ${seed} start`);
  const r = stream(seed, 'test/invariants');
  for (let t = 0; t < ticks; t++) {
    if (t % 150 === 0) useCell(s.world, liftCell, 0); // re-trigger: cover lowering and rising
    stepSim(s, prefix[t] ?? intentFrom(r));
    expectBodyInvariants(s, `seed ${seed} tick ${s.tick}`);
  }
}

describe('body invariants after every stepSim', () => {
  for (const seed of SEEDS) {
    it(`LIFT, seed ${seed}: random walking while the lift cycles both ways`, () => {
      sweep(level(LIFT), seed, 1 * 7 + 3, 3000);
    });

    it(`LIFT with a low ceiling beside the lift, seed ${seed}: the rise check holds headroom`, () => {
      // Random walking rarely ends straddling the lift and the low cell when the
      // lift rises, so the stream starts there: wait for the lift to bottom out,
      // step east onto the seam (x ≈ 3.1), then idle through the wait.
      const travel = Math.ceil((2 * HEIGHT_PER_DIGIT) / LIFT_SPEED);
      const prefix = [...Array<TickIntent>(travel).fill(IDLE_INTENT), ...Array<TickIntent>(8).fill({ ...IDLE_INTENT, move: 1 }), ...Array<TickIntent>(LIFT_WAIT_TICKS + travel).fill(IDLE_INTENT)];
      sweep(level(LOW_NEIGHBOUR), seed, 1 * 7 + 3, 3000, undefined, prefix);
    });
  }

  const PATH = fileURLToPath(new URL('../../levels/typesetter-test.txt', import.meta.url));
  const parsed = parseLevel(readFileSync(PATH, 'utf8'));
  if (!parsed.ok) throw new Error(parsed.reason);
  const TEST = parsed.level;
  const w = TEST.grid.w;
  const liftCell = 21 * w + 10; // scene `lift`: cells (10, 21) and (11, 21)

  for (const seed of SEEDS) {
    it(`typesetter-test, seed ${seed}: the player starts on the lift; every creature too`, () => {
      sweep(TEST, seed, liftCell, 2000, (s) => {
        const b = s.player.body;
        b.x = 10.5;
        b.y = 21.5;
        b.z = floorUnder(s.world, b.x, b.y, b.radius);
      });
    });
  }
});
