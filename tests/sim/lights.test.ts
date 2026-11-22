// Sim lights (task 1.3; plan: "Lighting and visibility"): static cell light,
// the level's flickering lamps and point lights, and the placeholder muzzle
// light, emitted every tick as layout-free LightEvent records.

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { parseLevel, type Level } from '../../src/core/level/format.ts';
import { IDLE_INTENT, type TickIntent } from '../../src/core/sim/input.ts';
import { createLights, emitLights, lampIntensity, LightKind, staticLightAt, type LightEvent } from '../../src/core/sim/lights.ts';
import { createSim, decodeSimInto, encodeSim, simHash, stepSim, type Sim } from '../../src/core/sim/state.ts';
import {
  LAMP_DIM_INTENSITY,
  LAMP_FLICKER_TICKS,
  LAMP_INTENSITY,
  LAMP_RADIUS,
  MUZZLE_INTENSITY,
  MUZZLE_RADIUS,
  MUZZLE_TICKS,
  POINT_LIGHT_INTENSITY,
  POINT_LIGHT_RADIUS,
  RIFLE_PERIOD_TICKS,
} from '../../src/core/tuning.ts';

const PATH = fileURLToPath(new URL('../../levels/typesetter-test.txt', import.meta.url));
function load(): Level {
  const r = parseLevel(readFileSync(PATH, 'utf8'));
  if (!r.ok) throw new Error(r.reason);
  return r.level;
}
const LV = load();
const intent = (o: Partial<TickIntent>): TickIntent => ({ ...IDLE_INTENT, ...o });
const FIRE = intent({ fire: 1 });
const events = (s: Sim): LightEvent[] => s.lights.events.slice(0, s.lights.count).map((e) => ({ ...e }));
const ofKind = (s: Sim, k: number): LightEvent[] => events(s).filter((e) => e.kind === k);

describe('createLights', () => {
  it('has one source per lamp and light thing, in level order', () => {
    const l = createLights(LV);
    const things = LV.things.filter((t) => t.kind === 'lamp' || t.kind === 'light');
    expect(l.sources.map((s) => [s.kind, s.x, s.y])).toEqual(things.map((t) => [t.kind === 'lamp' ? LightKind.lamp : LightKind.point, t.x, t.y]));
    expect(l.events.length).toBe(things.length + 1); // + the muzzle light
  });
});

describe('staticLightAt', () => {
  it('reads the static light of the cell under a point, 0 off the grid', () => {
    const g = LV.grid;
    expect(staticLightAt(g, 3.5, 6.5)).toBe(g.staticLight[6 * g.w + 3]);
    expect(staticLightAt(g, -1, 2)).toBe(0);
    expect(staticLightAt(g, 2, g.h + 3)).toBe(0);
  });
});

describe('lamps and point lights', () => {
  it('every tick emits each lamp and point light, stamped with the tick', () => {
    const s = createSim(LV, 42);
    for (let t = 0; t < 30; t++) {
      expect(ofKind(s, LightKind.lamp).length).toBe(1);
      expect(ofKind(s, LightKind.point).length).toBe(4);
      for (const e of events(s)) expect(e.tick).toBe(s.tick);
      stepSim(s, IDLE_INTENT);
    }
  });

  it('point lights are steady; lamps flicker between their two levels, holding each for LAMP_FLICKER_TICKS', () => {
    const s = createSim(LV, 42);
    const lamp: number[] = [];
    for (let t = 0; t < 600; t++) {
      for (const e of ofKind(s, LightKind.point)) expect(e).toMatchObject({ radius: POINT_LIGHT_RADIUS, intensity: POINT_LIGHT_INTENSITY });
      const e = ofKind(s, LightKind.lamp)[0]!;
      expect(e.radius).toBe(LAMP_RADIUS);
      lamp.push(e.intensity);
      stepSim(s, IDLE_INTENT);
    }
    expect(new Set(lamp)).toEqual(new Set([LAMP_INTENSITY, LAMP_DIM_INTENSITY]));
    for (let t = 0; t < lamp.length; t++) if (t % LAMP_FLICKER_TICKS !== 0) expect(lamp[t], `tick ${t}`).toBe(lamp[t - 1]);
  });

  it('flicker is a pure function of seed, lamp and tick', () => {
    const a: number[] = [];
    const b: number[] = [];
    for (let t = 0; t < 600; t++) {
      a.push(lampIntensity(42, 0, t));
      b.push(lampIntensity(43, 0, t));
      expect(lampIntensity(42, 0, t)).toBe(a[t]);
    }
    expect(a).not.toEqual(b);
    const s = createSim(LV, 42);
    for (let t = 0; t < 100; t++) stepSim(s, IDLE_INTENT);
    expect(ofKind(s, LightKind.lamp)[0]!.intensity).toBe(lampIntensity(42, 0, 100));
  });
});

describe('the placeholder muzzle light', () => {
  it('none until the player fires; then MUZZLE_TICKS ticks at the player, fading', () => {
    const s = createSim(LV, 42);
    stepSim(s, IDLE_INTENT);
    expect(ofKind(s, LightKind.muzzle)).toEqual([]);
    stepSim(s, FIRE);
    const seen: number[] = [];
    for (let t = 0; t < MUZZLE_TICKS + 3; t++) {
      const m = ofKind(s, LightKind.muzzle);
      if (m.length > 0) {
        expect(m[0]).toMatchObject({ x: s.player.body.x, y: s.player.body.y, radius: MUZZLE_RADIUS });
        seen.push(m[0]!.intensity);
      }
      stepSim(s, IDLE_INTENT);
    }
    expect(seen.length).toBe(MUZZLE_TICKS);
    expect(seen[0]).toBe(MUZZLE_INTENSITY);
    for (let i = 1; i < seen.length; i++) expect(seen[i]!).toBeLessThan(seen[i - 1]!);
  });

  it('held fire relights it at every shot (weapon 1: every RIFLE_PERIOD_TICKS)', () => {
    const s = createSim(LV, 42);
    const full: number[] = [];
    for (let t = 0; t < 5 * RIFLE_PERIOD_TICKS; t++) {
      stepSim(s, FIRE);
      if (ofKind(s, LightKind.muzzle)[0]?.intensity === MUZZLE_INTENSITY) full.push(s.tick);
    }
    for (let i = 1; i < full.length; i++) expect(full[i]! - full[i - 1]!).toBe(RIFLE_PERIOD_TICKS);
    expect(full.length).toBe(5);
  });

  it('fire with no ammo is no shot: no muzzle light', () => {
    const s = createSim(LV, 42);
    s.act.ammo = 0;
    for (let t = 0; t < 3 * RIFLE_PERIOD_TICKS; t++) {
      stepSim(s, FIRE);
      expect(ofKind(s, LightKind.muzzle)).toEqual([]);
    }
  });

  it('the muzzle state is sim state: it changes simHash, and a snapshot restores it with its events', () => {
    const a = createSim(LV, 42);
    const b = createSim(LV, 42);
    stepSim(a, FIRE);
    stepSim(b, IDLE_INTENT);
    expect(simHash(a)).not.toBe(simHash(b));
    const bytes = encodeSim(a);
    stepSim(a, IDLE_INTENT);
    stepSim(a, IDLE_INTENT);
    expect(decodeSimInto(a, bytes)).toEqual({ ok: true });
    expect(encodeSim(a)).toEqual(bytes);
    expect(ofKind(a, LightKind.muzzle)[0]?.intensity).toBe(MUZZLE_INTENSITY);
  });

  it('a sim that never fires keeps the muzzle bytes at 0 (the Phase 0 state bytes are unchanged)', () => {
    const s = createSim(LV, 42);
    for (let t = 0; t < 20; t++) stepSim(s, intent({ move: 1 }));
    const bytes = encodeSim(s);
    expect([bytes[54], bytes[55]]).toEqual([0, 0]);
  });

  it('emitLights is idempotent: it rebuilds the events from sim state alone', () => {
    const s = createSim(LV, 42);
    stepSim(s, FIRE);
    stepSim(s, IDLE_INTENT);
    const before = events(s);
    emitLights(s.lights, s.seed, s.tick, s.player.body.x, s.player.body.y);
    expect(events(s)).toEqual(before);
  });
});
