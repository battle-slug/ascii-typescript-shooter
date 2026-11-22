// The flash governor (task 1.8; plan: "Flash safety", Governor): render-side,
// deterministic, advanced once per typeset by the ticks elapsed. It scales the
// sim's LightEvents before the light pass: large onsets take one global token
// (FLASH_ONSET_GAP_TICKS apart), sustained fire becomes a held firing glow, and
// its envelope persists across layout changes.

import { describe, expect, it } from 'vitest';
import { renderYawFor, createProjection } from '../../src/core/render/projection.ts';
import { createFlashGovernor, decodeGovernor, encodeGovernor, governLights, predictedCells, type FlashGovernor } from '../../src/core/render/flash-governor.ts';
import { cellLuminance, headroomGain, N_THR_MIN } from '../../src/core/replay/flash-check.ts';
import { Family } from '../../src/core/typeset/palette.gen.ts';
import { TONE_FG, TONE_GLYPH } from '../../src/core/typeset/tone.ts';
import { LightKind, type LightEvent, type LightKindId } from '../../src/core/sim/lights.ts';
import { simYaw } from '../../src/core/math/angle.ts';
import {
  FLASH_DELTA,
  FLASH_LIGHT_DELTA,
  FLASH_ONSET_GAP_TICKS,
  FLASH_SUSTAINED_GAP_TICKS,
  FLASH_SUSTAINED_TICKS,
  GLOW_IDLE_TICKS,
  GLOW_INTENSITY,
  MUZZLE_INTENSITY,
  MUZZLE_RADIUS,
  MUZZLE_TICKS,
  POINT_LIGHT_RADIUS,
  RIFLE_PERIOD_TICKS,
} from '../../src/core/tuning.ts';

const PROJ = createProjection(60, 65, 70);
const WIDE = createProjection(130, 30, 85);
const POSE = { x: 10.5, y: 10.5, eyeZ: 10 / 16 };
const view = (proj = PROJ) => ({ proj, pose: POSE, col0: renderYawFor(proj, simYaw(0)).col0 });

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

describe('the firing glow', () => {
  it('a first shot, or one after GLOW_IDLE_TICKS idle, gets the full relight', () => {
    const track = muzzleTrack(120, (t) => t === 10 || t === 10 + 2 * GLOW_IDLE_TICKS);
    const g = governMuzzle(track);
    expect(g[10]).toBe(MUZZLE_INTENSITY);
    expect(g[10 + 2 * GLOW_IDLE_TICKS]).toBe(MUZZLE_INTENSITY);
  });

  it('sustained fire becomes a held glow: after the first shot, no per-shot ripple at all, and one rise per burst', () => {
    const track = muzzleTrack(300, (t) => t >= 10 && t < 250 && (t - 10) % RIFLE_PERIOD_TICKS === 0);
    const g = governMuzzle(track);
    const held = g.slice(10 + 2 * RIFLE_PERIOD_TICKS, 250);
    expect(Math.max(...held) - Math.min(...held)).toBe(0);
    expect(held[0]).toBe(GLOW_INTENSITY);
    expect(rises(g)).toEqual([10]);
    // After the last shot it fades to nothing, and never rises again.
    expect(g[299]).toBeLessThan(GLOW_INTENSITY / 4);
    for (let t = 251; t < 300; t++) expect(g[t]).toBeLessThanOrEqual(g[t - 1]!);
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
