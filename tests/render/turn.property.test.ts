// Property tests for the projection and caster (task 0.6, plan "Projection and
// turning math" invariants):
// - the turn property on col0: two poses at the same position whose col0 differ
//   by k give frames that are exact k-column shifts, across the 0/360° seam,
//   in a portrait and a landscape layout;
// - layout independence: the sim keeps its yaw in BAM, so casting in any layout
//   (or switching layout mid-run) never changes sim state.
// The sim is the real one (sim/state.ts through the Session, task 0.9).

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { parseLevel, type Level } from '../../src/core/level/format.ts';
import { BAM_TURN, simYaw } from '../../src/core/math/angle.ts';
import { nextBelow, nextU32, stream } from '../../src/core/math/rng.ts';
import { castFrame, createCaster, type Caster, type Pose } from '../../src/core/render/caster.ts';
import { bamForCol256, createProjection, renderYawFor, type Projection } from '../../src/core/render/projection.ts';
import { createSession } from '../../src/core/session.ts';
import type { TickIntent } from '../../src/core/sim/input.ts';
import { createWorld, floorUnder } from '../../src/core/sim/world.ts';
import { MAX_RANGE, MAX_RANGE_CUT, PLAYER_RADIUS } from '../../src/core/tuning.ts';

const PATH = fileURLToPath(new URL('../../levels/typesetter-test.txt', import.meta.url));
function load(): Level {
  const r = parseLevel(readFileSync(PATH, 'utf8'));
  if (!r.ok) throw new Error(`typesetter-test.txt:${r.line}:${r.col}: ${r.reason}`);
  return r.level;
}
const LV = load();
const EYE = 0.625;
const start = LV.things.find((t) => t.kind === 'player')!;

const LAYOUTS = {
  portrait: createProjection(52, 44, 70),
  landscape: createProjection(160, 45, 90),
} as const;

/** True when ray ra of caster a and ray rb of caster b hold identical spans and samples. */
function sameRay(a: Caster, ra: number, b: Caster, rb: number): boolean {
  const ta = a.spans;
  const tb = b.spans;
  const n = ta.count[ra]!;
  if (n !== tb.count[rb] || !Object.is(a.samples.farOccluderDepth[ra], b.samples.farOccluderDepth[rb])) return false;
  for (const key of ['surf', 'kind', 'depth', 'planeZ', 'top', 'bot', 'u8', 'normal'] as const) {
    for (let i = 0; i < n; i++) if (!Object.is(ta[key][ra * ta.maxSpans + i], tb[key][rb * tb.maxSpans + i])) return false;
  }
  const SR = a.samples.SR;
  for (let sr = 0; sr < SR; sr++) {
    if (a.samples.spanIdx[ra * SR + sr] !== b.samples.spanIdx[rb * SR + sr]) return false;
    if (a.samples.v8[ra * SR + sr] !== b.samples.v8[rb * SR + sr]) return false;
  }
  return true;
}

/** Asserts that the frame at col256 c + 256k is the frame at c shifted left by k columns. */
function checkShift(p: Projection, pose: Pose, c: number, k: number, maxRange: number): void {
  const turn = p.M * 256;
  const ya = bamForCol256(p, c);
  const yb = bamForCol256(p, (((c + 256 * k) % turn) + turn) % turn);
  const ra = renderYawFor(p, ya);
  const rb = renderYawFor(p, yb);
  expect(rb.col0).toBe((((ra.col0 + k) % p.M) + p.M) % p.M);
  expect(rb.frac).toBe(ra.frac);
  const a = createCaster(p);
  const b = createCaster(p);
  castFrame(a, LV.grid, pose, ra, maxRange);
  castFrame(b, LV.grid, pose, rb, maxRange);
  let compared = 0;
  // B's column j has the bearing of A's column j + k.
  for (let j = -1; j <= p.N; j++) {
    const ja = j + k;
    if (ja < -1 || ja > p.N) continue;
    for (let s = 0; s < 2; s++) {
      const ok = sameRay(b, 2 * (j + 1) + s, a, 2 * (ja + 1) + s);
      if (!ok) throw new Error(`c=${c} k=${k}: column ${j} of the turned frame differs from column ${ja}`);
      compared++;
    }
  }
  expect(compared).toBe(2 * Math.max(0, p.N + 2 - Math.abs(k)));
}

describe('turn property on col0', () => {
  const pose: Pose = { x: start.x, y: start.y, eyeZ: floorUnder(createWorld(LV), start.x, start.y, PLAYER_RADIUS) / 16 + EYE };

  for (const [name, p] of Object.entries(LAYOUTS)) {
    it(`${name}: a turn by k bearings shifts col0 by exactly k and the frame by k columns`, () => {
      const rng = stream(0x6c796870, `test/turn/${name}`);
      for (let n = 0; n < 24; n++) {
        const c = nextBelow(rng, p.M * 256);
        const k = (nextBelow(rng, p.N) + 1) * ((nextU32(rng) & 1) === 0 ? 1 : -1);
        checkShift(p, pose, c, k, (nextU32(rng) & 1) === 0 ? MAX_RANGE : MAX_RANGE_CUT);
      }
    });

    it(`${name}: across the 0/360° seam, in both directions`, () => {
      const turn = p.M * 256;
      for (const [c, k] of [
        [0, -1],
        [0, 1],
        [3 * 256 + 17, -7],
        [turn - 1, 1],
        [turn - 5 * 256 + 100, 9],
        [p.N * 128, -p.N],
      ] as const) {
        checkShift(p, pose, c, k, MAX_RANGE);
      }
    });
  }

  it('a full turn (k = M) is the identity', () => {
    const p = LAYOUTS.portrait;
    const ra = renderYawFor(p, bamForCol256(p, 1234));
    const rb = renderYawFor(p, bamForCol256(p, 1234 + p.M * 256));
    expect(rb).toEqual(ra);
  });
});

describe('the test level renders within MAX_SPANS', () => {
  it('from the player start, 16 headings, both layouts: stats.spanOverflow stays 0', () => {
    const pose: Pose = { x: start.x, y: start.y, eyeZ: EYE };
    for (const p of Object.values(LAYOUTS)) {
      const c = createCaster(p);
      for (let h = 0; h < 16; h++) castFrame(c, LV.grid, pose, renderYawFor(p, simYaw((h * BAM_TURN) / 16)), MAX_RANGE);
      expect(c.stats.spanOverflow).toBe(0);
    }
  });
});

// ---------------------------------------------------------------------------
// Layout independence of sim state: the real sim through the Session, hashed
// per tick by sim/state.ts simHash.

const LEVEL_TEXT = readFileSync(PATH, 'utf8');

/** A scripted walk: random turns, walking, `use` every 40 ticks. */
function script(ticks: number): TickIntent[] {
  const rng = stream(0x6c796870, 'test/layout-independence');
  return Array.from({ length: ticks }, (_, t) => ({ move: 1, strafe: 0, turnBam: (nextU32(rng) | 0) >> 6, fire: 0, use: t % 40 === 0 ? 1 : 0, weapon: 0 }) as const);
}

/**
 * Runs the script; `layout(t)` picks the preset rendered after tick t
 * (undefined: no render). Every third tick runs with degrade.rangeCut.
 */
function run(ticks: number, layout: (t: number) => string | undefined): number[] {
  const s = createSession({ level: LEVEL_TEXT, seed: 42, layout: 'pixel4a-portrait' });
  const hashes: number[] = [];
  for (const [t, intent] of script(ticks).entries()) {
    const preset = layout(t);
    if (preset !== undefined && preset !== s.layoutName) s.setLayout(preset);
    if (preset !== undefined) s.setOptions({ degradeStep: t % 3 === 0 ? 1 : 0 });
    s.step(intent, { render: preset === undefined ? 'none' : 'every' });
    hashes.push(s.simHash());
  }
  return hashes;
}

describe('layout independence', () => {
  it('per-tick simHash is identical in portrait, landscape, no render, and with a rotation every 25 ticks', () => {
    const T = 240;
    const none = run(T, () => undefined);
    expect(new Set(none).size).toBe(T); // the state actually moves
    expect(run(T, () => 'pixel4a-portrait')).toEqual(none);
    expect(run(T, () => 'pixel4a-landscape')).toEqual(none);
    expect(run(T, (t) => (Math.floor(t / 25) % 2 === 0 ? 'pixel4a-portrait' : 'pixel4a-landscape'))).toEqual(none);
  }, 30_000);
});
