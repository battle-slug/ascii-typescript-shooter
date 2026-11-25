// Property tests for the projection and caster (task 0.6, plan "Projection and
// turning math" invariants):
// - the turn property on col0: two poses at the same position whose col0 differ
//   by k give frames that are exact k-column shifts, across the 0/360° seam,
//   in a portrait and a landscape layout, and (task 1.7) on whole Session
//   frames after a mid-run rotation, with the rebuilt M;
// - layout independence: the sim keeps its yaw in BAM, so casting in any layout
//   (or switching layout mid-run) never changes sim state.
// The sim is the real one (sim/state.ts through the Session, task 0.9).

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { createSession } from '../../src/core/dev-formats.ts';
import { parseLevel, type Level } from '../../src/core/level/format.ts';
import { BAM_TURN, simYaw, yawDiff } from '../../src/core/math/angle.ts';
import { TEXEL_BYTES, type CellView } from '../../src/core/cells/buffer.ts';
import { presetLayout } from '../../src/core/layout/presets.ts';
import { fovFor } from '../../src/core/layout/solve.ts';
import { nextBelow, nextU32, stream } from '../../src/core/math/rng.ts';
import { castFrame, createCaster, type Caster, type Pose } from '../../src/core/render/caster.ts';
import { bamForCol256, createProjection, renderYawFor, type Projection } from '../../src/core/render/projection.ts';
import type { TickIntent } from '../../src/core/sim/input.ts';
import { createWorld, floorUnder } from '../../src/core/sim/world.ts';
import { MAX_RANGE, MAX_RANGE_CUT, PLAYER_RADIUS } from '../../src/core/tuning.ts';
import { GATE, gateLayouts, gateTimeout } from '../gate-matrix.ts';

const PATH = fileURLToPath(new URL('../../levels/typesetter-test.txt', import.meta.url));
function load(): Level {
  const r = parseLevel(readFileSync(PATH, 'utf8'));
  if (!r.ok) throw new Error(`typesetter-test.txt:${r.line}:${r.col}: ${r.reason}`);
  return r.level;
}
const LV = load();
const EYE = 0.625;
const start = LV.things.find((t) => t.kind === 'player')!;

const projFor = (preset: string): Projection => {
  const l = presetLayout(preset);
  if (l === undefined) throw new Error(`no preset ${preset}`);
  return createProjection(l.cols, l.rows, fovFor(l));
};

/**
 * The caster-level layouts, by preset: the Pixel 4a portrait and landscape
 * grids (the goldens' and replays' layouts) and the widest preset grid,
 * iPhone 11 landscape (the most columns per turn of M). In a gate run
 * (tests/gate-matrix.ts), every preset.
 */
const LAYOUTS: Readonly<Record<string, Projection>> = Object.freeze(
  Object.fromEntries(gateLayouts(['pixel4a-portrait', 'pixel4a-landscape', 'iphone11-landscape']).map((id) => [id, projFor(id)])),
);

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

describe('the caster-level layouts', () => {
  it('are the grids (columns, rows, M) of current layout presets', () => {
    for (const [id, p] of Object.entries(LAYOUTS)) {
      const l = presetLayout(id);
      expect(l, id).toBeDefined();
      const q = createProjection(l!.cols, l!.rows, fovFor(l!));
      expect([p.N, p.rows, p.M], id).toEqual([q.N, q.rows, q.M]);
    }
  });
});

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
    }, gateTimeout(5_000));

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
    }, gateTimeout(5_000));
  }

  it('a full turn (k = M) is the identity', () => {
    const p = LAYOUTS['pixel4a-portrait']!;
    const ra = renderYawFor(p, bamForCol256(p, 1234));
    const rb = renderYawFor(p, bamForCol256(p, 1234 + p.M * 256));
    expect(rb).toEqual(ra);
  });
});

describe('the test level renders within MAX_SPANS', () => {
  it('from the player start, 16 headings, every caster-level layout: stats.spanOverflow stays 0', () => {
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
    if (GATE) {
      // Every preset, and a rotation through all of them.
      const all = gateLayouts([]);
      for (const id of all) expect(run(T, () => id), id).toEqual(none);
      expect(run(T, (t) => all[Math.floor(t / 13) % all.length])).toEqual(none);
    }
  }, gateTimeout(30_000));
});

// ---------------------------------------------------------------------------
// The turn property after a rotation (task 1.7): a Session that changes layout
// mid-run rebuilds M and the direction table, and whole typeset frames (glyph,
// fg, role, flags, entity and depth, every view row) then shift by exactly k
// columns for a k-bearing turn in the new M, across the 0/360° seam too. The
// level is the test level with only the player and the lamp, so no actor's
// render state (sticky offsets, hysteresis) is in play.

const SCENERY_TEXT = (() => {
  const lines = LEVEL_TEXT.split('\n');
  const at = lines.indexOf('[things]');
  let end = at + 1;
  while (end < lines.length && !(lines[end] ?? '').startsWith('[')) end++;
  const kept = lines.slice(at + 1, end).filter((l) => l.startsWith('player ') || l.startsWith('lamp '));
  return [...lines.slice(0, at + 1), ...kept, ...lines.slice(end)].join('\n');
})();

const ROTATE_AT = 30;

/**
 * Walks and turns in portrait, rotates at ROTATE_AT, walks on in the new
 * layout, then one last standing tick turns to the yaw whose col256 is c
 * (picked with the new layout's M).
 */
function rotatedFrame(c: number, from: string, to: string): { s: ReturnType<typeof createSession>; yaw: number } {
  const s = createSession({ level: SCENERY_TEXT, seed: 42, layout: from });
  const rng = stream(0x6c796870, 'test/turn-after-rotation');
  for (let t = 0; t < 2 * ROTATE_AT; t++) {
    if (t === ROTATE_AT) s.setLayout(to);
    s.step({ move: t % 3 === 0 ? 0 : 1, strafe: 0, turnBam: (nextU32(rng) | 0) >> 7, fire: 0, use: 0, weapon: 0 }, { render: 'every' });
  }
  const yaw = bamForCol256(projFor(to), c);
  s.step({ move: 0, strafe: 0, turnBam: yawDiff(simYaw(s.state().player.yaw), yaw), fire: 0, use: 0, weapon: 0 }, { render: 'every' });
  expect(s.state().player.yaw).toBe(yaw);
  return { s, yaw };
}

/** Cells where B's column j and A's column j + k disagree (view rows, columns −1..N). */
function shiftMismatches(a: CellView, b: CellView, k: number): { compared: number; mismatched: number } {
  const { stride, cols, viewRow0, viewRows } = a.meta;
  let compared = 0;
  let mismatched = 0;
  for (let r = viewRow0; r < viewRow0 + viewRows; r++) {
    for (let j = -1; j <= cols; j++) {
      const ja = j + k;
      if (ja < -1 || ja > cols) continue;
      const ib = r * stride + j + 1;
      const ia = r * stride + ja + 1;
      let same = a.entity[ia] === b.entity[ib] && a.depth[ia] === b.depth[ib];
      for (let q = 0; q < TEXEL_BYTES; q++) same &&= a.gpu[ia * TEXEL_BYTES + q] === b.gpu[ib * TEXEL_BYTES + q];
      compared++;
      if (!same) mismatched++;
    }
  }
  return { compared, mismatched };
}

/**
 * Portrait to landscape and back; in a gate run, a rotation into every preset
 * from the first preset whose M differs.
 */
const ROTATIONS: readonly (readonly [string, string])[] = GATE
  ? gateLayouts([]).map((to) => [gateLayouts([]).find((from) => projFor(from).M !== projFor(to).M)!, to] as const)
  : [
      ['pixel4a-portrait', 'pixel4a-landscape'],
      ['pixel4a-landscape', 'pixel4a-portrait'],
    ];

describe('turn property on col0 after a rotation (Session, task 1.7)', () => {
  for (const [from, to] of ROTATIONS) {
    const p = projFor(to);
    const turn = p.M * 256;

    it(`${from} → ${to}: the Session rebuilds M and maps the yaw with the new layout`, () => {
      expect(projFor(from).M).not.toBe(p.M); // the rotation really changes M
      const c = 5 * 256 + 77;
      const { s, yaw } = rotatedFrame(c, from, to);
      const m = s.frame('cells').meta;
      const ry = renderYawFor(p, simYaw(yaw));
      expect(m.M).toBe(p.M);
      expect(m.cols).toBe(p.N);
      expect(ry.colLeft256).toBe((c - p.N * 128 + turn) % turn);
      expect(m.col0).toBe(ry.col0);
      expect(m.frac).toBe(ry.frac);
    });

    it(`${from} → ${to}: a k-bearing turn shifts col0 by k and the whole frame by k columns, across the seam`, () => {
      const rng = stream(0x6c796870, `test/turn-after-rotation/${to}`);
      const cases: [number, number][] = [
        [0, 1],
        [0, -1],
        [turn - 1, 3],
        [p.N * 128, -p.N],
        [7 * 256 + 200, -11],
      ];
      for (let n = 0; n < 3; n++) cases.push([nextBelow(rng, turn), (nextBelow(rng, p.N) + 1) * ((nextU32(rng) & 1) === 0 ? 1 : -1)]);
      let controls = 0;
      for (const [c, k] of cases) {
        const a = rotatedFrame(c, from, to).s;
        const b = rotatedFrame((((c + 256 * k) % turn) + turn) % turn, from, to).s;
        const pa = a.state().player;
        const pb = b.state().player;
        expect([pb.x, pb.y, pb.z]).toEqual([pa.x, pa.y, pa.z]);
        const fa = a.frame('cells');
        const fb = b.frame('cells');
        expect(fb.meta.col0).toBe((((fa.meta.col0 + k) % p.M) + p.M) % p.M);
        expect(fb.meta.frac).toBe(fa.meta.frac);
        const { compared, mismatched } = shiftMismatches(fa, fb, k);
        expect(compared).toBe(fa.meta.viewRows * Math.max(0, p.N + 2 - Math.abs(k)));
        if (mismatched !== 0) throw new Error(`c=${c} k=${k}: ${mismatched} of ${compared} cells differ from the ${k}-column shift`);
        // Negative control: with a wide overlap, the same frames are not a (k ± 1)-column shift.
        if (Math.abs(k) <= p.N / 2) {
          expect(shiftMismatches(fa, fb, k + 1).mismatched, `c=${c} k=${k}`).toBeGreaterThan(0);
          expect(shiftMismatches(fa, fb, k - 1).mismatched, `c=${c} k=${k}`).toBeGreaterThan(0);
          controls++;
        }
      }
      expect(controls).toBeGreaterThanOrEqual(3);
    }, gateTimeout(60_000));
  }
});
