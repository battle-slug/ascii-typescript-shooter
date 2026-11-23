// The flash governor (task 1.8; plan: "Flash safety", Governor): render-side,
// deterministic, advanced once per typeset by the ticks elapsed. It scales the
// sim's LightEvents before the light pass: large onsets take one global token
// (FLASH_ONSET_GAP_TICKS apart), sustained fire becomes a held firing glow, and
// its envelope persists across layout changes.

import { describe, expect, it } from 'vitest';
import { renderYawFor, createProjection } from '../../src/core/render/projection.ts';
import { castFrame, createCaster } from '../../src/core/render/caster.ts';
import { createLightPass, lightFrame } from '../../src/core/typeset/light.ts';
import { level } from './scene.ts';
import { createFlashGovernor, decodeGovernor, encodeGovernor, FALL_GAP_TICKS, governLights, predictedCells, type FlashGovernor } from '../../src/core/render/flash-governor.ts';
import { cellLuminance, headroomGain, N_THR_MIN } from '../../src/core/replay/flash-check.ts';
import { Family } from '../../src/core/typeset/palette.gen.ts';
import { TONE_FG, TONE_GLYPH } from '../../src/core/typeset/tone.ts';
import { LightKind, type LightEvent, type LightKindId } from '../../src/core/sim/lights.ts';
import { simYaw } from '../../src/core/math/angle.ts';
import {
  FLASH_CONCURRENT_TICKS,
  FLASH_DELTA,
  FLASH_FAIL_TRANSITIONS,
  FLASH_LIGHT_DELTA,
  FLASH_ONSET_GAP_TICKS,
  FLASH_SUSTAINED_GAP_TICKS,
  FLASH_SUSTAINED_TICKS,
  GLOW_HOLD_TICKS,
  GLOW_IDLE_TICKS,
  GLOW_INTENSITY,
  LAMP_DIM_INTENSITY,
  LAMP_INTENSITY,
  LAMP_RADIUS,
  MAX_RANGE,
  MUZZLE_INTENSITY,
  MUZZLE_RADIUS,
  MUZZLE_TICKS,
  POINT_LIGHT_RADIUS,
  RIFLE_PERIOD_TICKS,
  TICK_HZ,
} from '../../src/core/tuning.ts';

const PROJ = createProjection(60, 65, 70);
const WIDE = createProjection(130, 30, 85);
const POSE = { x: 10.5, y: 10.5, eyeZ: 10 / 16 };
const view = (proj = PROJ, nThr = N_THR_MIN) => ({ proj, pose: POSE, col0: renderYawFor(proj, simYaw(0)).col0, nThr });

const ev = (intensity: number, kind: LightKindId = LightKind.point, x = POSE.x + 1, y = POSE.y, radius = POINT_LIGHT_RADIUS): LightEvent => ({ tick: 0, x, y, radius, intensity, kind });

/** The governed intensity of the event of `kind` (0 when the governor emits none). */
function out(g: FlashGovernor, kind: LightKindId): number {
  for (let i = 0; i < g.count; i++) if (g.events[i]!.kind === kind) return g.events[i]!.intensity;
  return 0;
}

/** The sim's muzzle light for a weapon that shoots on the ticks in `shots` (sim/lights.ts stepMuzzle). */
function muzzleTrack(ticks: number, shot: (t: number) => boolean): number[] {
  const out: number[] = [];
  let m = 0;
  for (let t = 0; t < ticks; t++) {
    if (m > 0) m -= 1;
    if (shot(t)) m = MUZZLE_TICKS;
    out.push(((MUZZLE_INTENSITY * m) / MUZZLE_TICKS) | 0);
  }
  return out;
}

/** Runs the governor over a muzzle track with one source light of fixed intensity; returns the governed muzzle per tick. */
function governMuzzle(track: readonly number[], g = createFlashGovernor(0)): number[] {
  const res: number[] = [];
  for (const m of track) {
    const events = m > 0 ? [ev(m, LightKind.muzzle, POSE.x, POSE.y, MUZZLE_RADIUS)] : [];
    governLights(g, events, events.length, view(), 1);
    res.push(out(g, LightKind.muzzle));
  }
  return res;
}

/** The ticks on which a governed level rises above the lowest level since its previous rise. */
function rises(levels: readonly number[]): number[] {
  const at: number[] = [];
  let trough = levels[0] ?? 0;
  for (let t = 1; t < levels.length; t++) {
    const v = levels[t] ?? 0;
    if (v > (levels[t - 1] ?? 0) && v > trough) {
      at.push(t);
      trough = v;
    }
    trough = Math.min(trough, v);
  }
  return at;
}

describe('FLASH_LIGHT_DELTA', () => {
  it('is no larger than the smallest light change that moves a surface cell by FLASH_DELTA at the headroom gain', () => {
    for (const pal of ['color', 'mono'] as const) {
      const gain = headroomGain(pal);
      let least = Infinity;
      for (const f of [Family.stone, Family.metal, Family.wood, Family.tech, Family.floor, Family.ceiling, Family.splatter]) {
        const L = (l: number): number => Math.min(1, gain * cellLuminance(TONE_GLYPH[f * 256 + l]!, TONE_FG[f * 256 + l]!, 0, pal));
        for (let a = 0; a < 256; a++) for (let b = a + 1; b < 256 && b - a < least; b++) if (L(b) - L(a) >= FLASH_DELTA) least = b - a;
      }
      expect(FLASH_LIGHT_DELTA, pal).toBeLessThanOrEqual(least);
    }
  });
});

describe('predicted area', () => {
  it('a light at the eye covers the whole view; one far behind covers nothing; a far, small one in front covers less than N_THR_MIN', () => {
    const v = view();
    expect(predictedCells(v.proj, v.pose, v.col0, POSE.x, POSE.y, MUZZLE_RADIUS, MUZZLE_INTENSITY)).toBe(PROJ.N * PROJ.rows);
    expect(predictedCells(v.proj, v.pose, v.col0, POSE.x - 30, POSE.y, POINT_LIGHT_RADIUS, 255)).toBe(0);
    const far = predictedCells(v.proj, v.pose, v.col0, POSE.x + 60, POSE.y, 2, 255);
    expect(far).toBeGreaterThan(0);
    expect(far).toBeLessThan(N_THR_MIN);
  });
});

describe('predicted area against the light pass', () => {
  // An open 40 × 32 room: no occlusion, so the prediction (which ignores it) is tight.
  const W = 40;
  const wallRow = '#'.repeat(W);
  const open = `#${'.'.repeat(W - 2)}#`;
  const plan = [wallRow, ...Array.from({ length: 30 }, () => open), wallRow];
  const grid = level({ plan, light: plan.map(() => '2'.repeat(W)), things: ['player 1.5 3.5'] }).grid;
  const proj = createProjection(60, 65, 70);
  const caster = createCaster(proj);
  const lp = createLightPass(caster.samples.rays);
  const lit = (pose: { x: number; y: number; eyeZ: number }, yaw: number, e: LightEvent): Uint8Array => {
    const ry = renderYawFor(proj, simYaw(yaw));
    castFrame(caster, grid, pose, ry, MAX_RANGE);
    lightFrame(lp, caster, grid, pose, ry, [e], 1, false);
    return Uint8Array.from(caster.samples.light);
  };
  /** The cells whose light level (the mean of their 8 samples) a change of the light from `lo` to `hi` moves by FLASH_LIGHT_DELTA or more. */
  const changed = (a: Uint8Array, b: Uint8Array): number => {
    let cells = 0;
    for (let j = 0; j < proj.N; j++) {
      for (let row = 0; row < proj.rows; row++) {
        let sa = 0;
        let sb = 0;
        for (let side = 0; side < 2; side++) {
          for (let q = 0; q < 4; q++) {
            const i = (2 * (j + 1) + side) * proj.SR + 4 * row + q;
            sa += a[i]!;
            sb += b[i]!;
          }
        }
        if (Math.abs((sb >> 3) - (sa >> 3)) >= FLASH_LIGHT_DELTA) cells++;
      }
    }
    return cells;
  };

  it('never underestimates the cells a lamp or point light changes (random poses and lights, the real lamp levels)', () => {
    let seed = 12345;
    const rnd = (): number => (seed = (Math.imul(seed, 1103515245) + 12345) >>> 0) / 2 ** 32;
    const under: string[] = [];
    for (let it = 0; it < 400; it++) {
      const pose = { x: 2 + rnd() * 36, y: 2 + rnd() * 28, eyeZ: 10 / 16 };
      const yaw = Math.floor(rnd() * 2 ** 32) >>> 0;
      const lx = 1.5 + Math.floor(rnd() * 37);
      const ly = 1.5 + Math.floor(rnd() * 29);
      const radius = rnd() < 0.5 ? LAMP_RADIUS : POINT_LIGHT_RADIUS;
      const a = lit(pose, yaw, ev(LAMP_DIM_INTENSITY, LightKind.lamp, lx, ly, radius));
      const b = lit(pose, yaw, ev(LAMP_INTENSITY, LightKind.lamp, lx, ly, radius));
      const actual = changed(a, b);
      const predicted = predictedCells(proj, pose, renderYawFor(proj, simYaw(yaw)).col0, lx, ly, radius, LAMP_INTENSITY - LAMP_DIM_INTENSITY);
      if (actual > predicted) under.push(JSON.stringify({ pose, lx, ly, radius, actual, predicted }));
    }
    expect(under, under.slice(0, 3).join('\n')).toEqual([]);
  });
});

describe('the firing glow', () => {
  it('a first shot, or one after GLOW_IDLE_TICKS idle, gets the full relight', () => {
    const track = muzzleTrack(120, (t) => t === 10 || t === 10 + 2 * GLOW_IDLE_TICKS);
    const g = governMuzzle(track);
    expect(g[10]).toBe(MUZZLE_INTENSITY);
    expect(g[10 + 2 * GLOW_IDLE_TICKS]).toBe(MUZZLE_INTENSITY);
  });

  it('sustained fire becomes a held glow: after the first shot, no per-shot ripple at all, and one rise per burst', () => {
    const track = muzzleTrack(400, (t) => t >= 10 && t < 250 && (t - 10) % RIFLE_PERIOD_TICKS === 0);
    const g = governMuzzle(track);
    // The relight's fade to the glow takes falls FALL_GAP_TICKS apart; from then on the glow is held.
    const held = g.slice(10 + 2 * FALL_GAP_TICKS + 2 * RIFLE_PERIOD_TICKS, 250);
    expect(Math.max(...held) - Math.min(...held)).toBe(0);
    expect(held[0]).toBe(GLOW_INTENSITY);
    expect(rises(g)).toEqual([10]);
    // After the last shot it fades to nothing in a few steps FALL_GAP_TICKS apart (a large light: each step is a
    // large fall), and never rises again.
    const steps = g.map((v, t) => (t > 250 && v < g[t - 1]! ? t : -1)).filter((t) => t >= 0);
    for (let i = 1; i < steps.length; i++) expect(steps[i]! - steps[i - 1]!).toBeGreaterThanOrEqual(FALL_GAP_TICKS);
    expect(g[250 + GLOW_HOLD_TICKS + 2 * TICK_HZ]).toBeLessThan(GLOW_INTENSITY / 16);
    expect(g[399]).toBe(0);
    for (let t = 251; t < 400; t++) expect(g[t]).toBeLessThanOrEqual(g[t - 1]!);
  });

  it('tap fire faster than the token allows: governed rises stay FLASH_ONSET_GAP_TICKS apart', () => {
    const track = muzzleTrack(600, (t) => t % 20 === 0);
    const r = rises(governMuzzle(track));
    expect(r.length).toBeGreaterThan(5);
    for (let i = 1; i < r.length; i++) expect(r[i]! - r[i - 1]!).toBeGreaterThanOrEqual(FLASH_ONSET_GAP_TICKS);
  });
});

describe('the onset token', () => {
  /** A light beside the eye toggling between `lo` and `hi` every `half` ticks. */
  const strobe = (ticks: number, half: number, elapsed = 1, g = createFlashGovernor(1), radius = POINT_LIGHT_RADIUS, x = POSE.x + 1): number[] => {
    const res: number[] = [];
    for (let t = 0; t < ticks; t += elapsed) {
      const e = [ev(Math.floor(t / half) % 2 === 0 ? 40 : 220, LightKind.point, x, POSE.y, radius)];
      governLights(g, e, 1, view(), elapsed);
      for (let k = 0; k < elapsed; k++) res.push(out(g, LightKind.point));
    }
    return res;
  };

  it('a large strobe rises at most once per FLASH_ONSET_GAP_TICKS; falls pass at once', () => {
    const levels = strobe(240, 3);
    const r = rises(levels);
    expect(r.length).toBeGreaterThanOrEqual(240 / FLASH_ONSET_GAP_TICKS - 1);
    for (let i = 1; i < r.length; i++) expect(r[i]! - r[i - 1]!).toBeGreaterThanOrEqual(FLASH_ONSET_GAP_TICKS);
    // The first rise passes whole, and every fall reaches the sim's level on its tick.
    expect(Math.max(...levels)).toBe(220);
    expect(Math.min(...levels.slice(1))).toBe(40);
  });

  it('counts ticks, not typesets: at 2 ticks a typeset the spacing is the same', () => {
    const r = rises(strobe(240, 3, 2));
    for (let i = 1; i < r.length; i++) expect(r[i]! - r[i - 1]!).toBeGreaterThanOrEqual(FLASH_ONSET_GAP_TICKS);
  });

  it('a small event (a far, small light) passes untouched', () => {
    const levels = strobe(120, 3, 1, createFlashGovernor(1), 0.5, POSE.x + 60);
    expect(rises(levels).length).toBe(Math.floor(120 / 6));
  });

  it('after FLASH_SUSTAINED_TICKS of continuous large onsets the spacing widens to FLASH_SUSTAINED_GAP_TICKS', () => {
    const r = rises(strobe(FLASH_SUSTAINED_TICKS + 300, 3));
    const late = r.filter((t) => t > FLASH_SUSTAINED_TICKS + FLASH_SUSTAINED_GAP_TICKS);
    expect(late.length).toBeGreaterThan(3);
    for (let i = 1; i < late.length; i++) expect(late[i]! - late[i - 1]!).toBeGreaterThanOrEqual(FLASH_SUSTAINED_GAP_TICKS);
  });

  it('never writes the sim events it reads', () => {
    const g = createFlashGovernor(1);
    const e = [ev(40)];
    governLights(g, e, 1, view(), 1);
    e[0]!.intensity = 220;
    governLights(g, e, 1, view(), 1);
    expect(e[0]!.intensity).toBe(220);
  });
});

describe('the area threshold and the area budget', () => {
  /** A point light in front of the eye whose predicted area is in [lo, hi] cells, searched along the view axis. */
  const lightCovering = (lo: number, hi: number, radius = 1): { x: number; cells: number } => {
    const v = view();
    for (let d = 2; d < 200; d += 0.25) {
      const cells = predictedCells(v.proj, v.pose, v.col0, POSE.x + d, POSE.y, radius, 180);
      if (cells >= lo && cells <= hi) return { x: POSE.x + d, cells };
    }
    throw new Error(`no light covering ${lo}..${hi} cells`);
  };

  it('classifies against the live layout\'s own N_thr when it is under N_THR_MIN (a 4K monitor at DPR 1: 9)', () => {
    const { x, cells } = lightCovering(10, N_THR_MIN - 1);
    const strobe = (nThr: number): number[] => {
      const g = createFlashGovernor(1);
      const res: number[] = [];
      for (let t = 0; t < 120; t++) {
        governLights(g, [ev(Math.floor(t / 3) % 2 === 0 ? 40 : 220, LightKind.point, x, POSE.y, 1)], 1, view(PROJ, nThr), 1);
        res.push(out(g, LightKind.point));
      }
      return res;
    };
    expect(cells).toBeLessThan(N_THR_MIN);
    // Small under N_THR_MIN: every rise passes.
    expect(rises(strobe(N_THR_MIN)).length).toBe(120 / 6);
    // Large where the layout's own threshold is 9: token-limited.
    const r = rises(strobe(9));
    for (let i = 1; i < r.length; i++) expect(r[i]! - r[i - 1]!).toBeGreaterThanOrEqual(FLASH_ONSET_GAP_TICKS);
  });

  it('small rises a tick apart that add up to N_THR_MIN within ±FLASH_CONCURRENT_TICKS count as large: they take the token', () => {
    // Three small lights, each under N_THR_MIN and together over it, toggling every 6 ticks, one tick apart.
    const a = lightCovering(8, 12);
    const xs = [a.x, a.x + 0.25, a.x + 0.5];
    const each = xs.map((x) => predictedCells(PROJ, POSE, view().col0, x, POSE.y, 1, 180));
    for (const c of each) expect(c).toBeLessThan(N_THR_MIN);
    expect(each.reduce((p, c) => p + c, 0)).toBeGreaterThanOrEqual(N_THR_MIN);
    const g = createFlashGovernor(3);
    const risen: number[] = [];
    let prev: number[] | null = null;
    for (let t = 0; t < 240; t++) {
      const e = xs.map((x, i) => ev(Math.floor((t - i + 12) / 6) % 2 === 0 ? 40 : 220, LightKind.point, x, POSE.y, 1));
      governLights(g, e, 3, view(), 1);
      const now = [0, 1, 2].map((i) => g.events[i]!.intensity);
      prev ??= now;
      // The cells that rose on this tick (each light's predicted area).
      const was = prev;
      risen.push(now.reduce((sum, v, i) => sum + (v > was[i]! ? each[i]! : 0), 0));
      prev = now;
    }
    // The checker's view: a large rise wherever ±FLASH_CONCURRENT_TICKS of rises hold N_THR_MIN cells, counted again only FLASH_CONCURRENT_TICKS + 1 later.
    const events: number[] = [];
    for (let t = 0; t < risen.length; t++) {
      let sum = 0;
      for (let q = Math.max(0, t - FLASH_CONCURRENT_TICKS); q <= t; q++) sum += risen[q]!;
      if (sum >= N_THR_MIN && (events.length === 0 || t - events[events.length - 1]! > FLASH_CONCURRENT_TICKS)) events.push(t);
    }
    expect(events.length).toBeGreaterThan(2);
    for (let i = 1; i < events.length; i++) expect(events[i]! - events[i - 1]!, events.join(',')).toBeGreaterThanOrEqual(FLASH_ONSET_GAP_TICKS - FLASH_CONCURRENT_TICKS);
  });

  it('adversarial on/off timing never puts more than FLASH_FAIL_TRANSITIONS large changes in any second', () => {
    // A light beside the eye (every cell, so every change is large), wanted off on chosen ticks: the review's
    // pattern, then seeded random ones.
    const patterns: ((t: number) => boolean)[] = [(t) => t === 0 || t === 12 || t === 36 || t === 59];
    let seed = 99;
    const rnd = (): number => (seed = (Math.imul(seed, 1103515245) + 12345) >>> 0) / 2 ** 32;
    for (let k = 0; k < 20; k++) {
      const off = new Set<number>();
      for (let t = 0; t < 600; t++) if (rnd() < 0.15 + 0.02 * k) off.add(t);
      patterns.push((t) => off.has(t));
    }
    for (const [i, off] of patterns.entries()) {
      const g = createFlashGovernor(1);
      const levels: number[] = [];
      for (let t = 0; t < 600; t++) {
        governLights(g, [ev(off(t) ? 0 : 255, LightKind.point, POSE.x + 0.5, POSE.y)], 1, view(), 1);
        levels.push(out(g, LightKind.point));
      }
      const changes = levels.map((v, t) => (t > 0 && v !== levels[t - 1] ? t : -1)).filter((t) => t >= 0);
      for (const t of changes) {
        const inSecond = changes.filter((u) => u >= t && u < t + 60).length;
        expect(inSecond, `pattern ${i}, the second from tick ${t}: ${changes.filter((u) => u >= t && u < t + 60).join(',')}`).toBeLessThanOrEqual(FLASH_FAIL_TRANSITIONS);
      }
    }
  });
});

describe('layout changes and snapshots', () => {
  it('the envelope persists across a layout change: a re-render (0 ticks) in a new layout is no onset; a fresh governor would grant one', () => {
    const g = createFlashGovernor(1);
    governLights(g, [ev(40)], 1, view(), 1);
    governLights(g, [ev(220)], 1, view(), 1); // the onset: the token is taken
    expect(out(g, LightKind.point)).toBe(220);
    governLights(g, [ev(40)], 1, view(), 1);
    // Rotate: the re-render consumes no ticks and keeps the presented level.
    governLights(g, [ev(40)], 1, view(WIDE), 0);
    expect(out(g, LightKind.point)).toBe(40);
    governLights(g, [ev(220)], 1, view(WIDE), 1);
    expect(out(g, LightKind.point)).toBe(40);
    // The negative control: a governor created at the rotation (a reset envelope) lets the same rise through.
    const fresh = createFlashGovernor(1);
    governLights(fresh, [ev(40)], 1, view(WIDE), 1);
    governLights(fresh, [ev(220)], 1, view(WIDE), 1);
    expect(out(fresh, LightKind.point)).toBe(220);
  });

  it('encodes to deterministic bytes and decodes to a governor that runs on identically', () => {
    const a = createFlashGovernor(1);
    const track = muzzleTrack(90, (t) => t % 7 === 0);
    for (const m of track.slice(0, 45)) governLights(a, [ev(m % 200), ev(m, LightKind.muzzle, POSE.x, POSE.y, MUZZLE_RADIUS)], m > 0 ? 2 : 1, view(), 1);
    const bytes = encodeGovernor(a);
    const b = createFlashGovernor(1);
    expect(decodeGovernor(b, bytes)).toBe(true);
    expect(encodeGovernor(b)).toEqual(bytes);
    for (const m of track.slice(45)) {
      const e = [ev(m % 200), ev(m, LightKind.muzzle, POSE.x, POSE.y, MUZZLE_RADIUS)];
      governLights(a, e, m > 0 ? 2 : 1, view(), 1);
      governLights(b, e, m > 0 ? 2 : 1, view(), 1);
      expect(encodeGovernor(b)).toEqual(encodeGovernor(a));
    }
    expect(decodeGovernor(createFlashGovernor(2), bytes)).toBe(false);
  });
});
