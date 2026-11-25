// The Session draws the selected weapon and the aim mark (requirement R9; the
// user's "the chosen weapon visible on the screen" and "the aim mark always on
// the screen"). Before every typeset it fills one OverlayFrame from sim state
// that is already encoded (the selected weapon, the shared fire cooldown, the
// muzzle count, health), so a re-render, a layout change or a restore draws
// the same frame:
// - the weapon kicks only after its own shot, never for a dead player;
// - after a launcher shot a selected rifle is drawn lowered while the shared
//   cooldown is above its period, and rises a row a tick to rest;
// - a dead player keeps the weapon (at rest, or as lowered as it was) and the
//   mark; only the dev bakeoff hides both.
// The shot pass (typeset/shots.ts) draws between the two: a rifle trace covers
// the art's muzzle cell, in column cols >> 1, at ages 0-3, so the weapon's pose
// is read in the barrel's other column and its shot cells are left out of the
// comparisons with the weapon pass's own frame.

import { describe, expect, it } from 'vitest';
import { cellIndex, createOverlayBuffer, FLAGS, GLYPH, overlayIndex, ROLE, TEXEL_BYTES, type OverlayView } from '../../src/core/cells/buffer.ts';
import { Flag, Role } from '../../src/core/cells/roles.ts';
import { createSession } from '../../src/core/dev-formats.ts';
import { expandReplay, type Replay } from '../../src/core/replay/format.ts';
import { sessionForReplay } from '../../src/core/replay/run.ts';
import { createProbeView, createShotView } from '../../src/core/render/contracts.ts';
import type { Session } from '../../src/core/session.ts';
import { IDLE_INTENT, type TickIntent } from '../../src/core/sim/input.ts';
import { LAUNCHER_AMMO, LAUNCHER_PERIOD_TICKS, PLAYER_START_AMMO, RIFLE_PERIOD_TICKS } from '../../src/core/tuning.ts';
import { aimMarkCells, drawAim } from '../../src/core/typeset/aim.ts';
import type { OverlayFrame } from '../../src/core/typeset/typesetter.ts';
import { createWeaponPass, drawWeapon, WEAPON_KICK, WEAPON_PIECES, weaponSize } from '../../src/core/typeset/weapon.ts';
import { level, REPLAY_TIMEOUT_MS, replay } from '../determinism/shared.ts';

const LANDSCAPE = 'pixel4a-landscape';

/** tests/replays/weapon-switch.replay.txt: both weapons fired and swapped (the rifle's 5 shots, 2 launcher shots, the rifle after them, the launcher again). */
const SWITCH: Replay = replay('weapon-switch');
const SWITCH_INTENTS: readonly TickIntent[] = expandReplay(SWITCH);
const TS_LEVEL = level('typesetter-test');
const switchSession = (): Session => sessionForReplay(SWITCH, TS_LEVEL, { name: 'weapon-switch' });

const NO_SHOTS = createShotView(0);
const SHOT_ROLES: ReadonlySet<number> = new Set([Role.shotTrace, Role.shotImpact]);

/** The overlay the weapon and aim passes draw for `f` on a cols × rows grid (no edge marks, no shots). */
function passes(cols: number, rows: number, f: Omit<OverlayFrame, 'shots'>): Uint8Array {
  const ov = createOverlayBuffer(cols, rows);
  const v: OverlayFrame = { ...f, shots: NO_SHOTS };
  drawWeapon(createWeaponPass(), ov, v);
  drawAim(ov, v);
  return ov.gpu;
}

/** The session's overlay without its edge marks (Role.marker texels) and its shot cells: its weapon and aim mark. */
function withoutEdgeMarks(ov: OverlayView): Uint8Array {
  const out = Uint8Array.from(ov.gpu);
  for (let i = 0; i < out.length; i += TEXEL_BYTES) if (out[i + ROLE] === Role.marker || SHOT_ROLES.has(out[i + ROLE]!)) out.fill(0, i, i + TEXEL_BYTES);
  return out;
}

interface Pose {
  readonly weapon: number;
  /** Rows the art is kicked down inside its footprint. */
  readonly kick: number;
  /** Rows it is lowered by. */
  readonly drop: number;
}

/**
 * The drawn weapon's pose, read off the overlay in the barrel's other column, (cols >> 1) − 1 (every piece has ink at
 * the top of both barrel columns; a rifle trace covers the muzzle cell in cols >> 1 at ages 0-3): the selected weapon,
 * the rows the art moved down inside its footprint (blank cells on top), and the rows the footprint itself moved
 * down. Checked against the weapon pass's own frame for that pose, outside the shot cells, so the whole art agrees.
 */
function poseOf(s: Session): Pose {
  const { cols, rows } = s.layout;
  const ov = s.overlay;
  const weapon = s.state().player.weapon;
  const p = WEAPON_PIECES[weapon]![weaponSize(cols, rows)]!;
  expect(p.top[(p.w >> 1) - 1]).toBe(0);
  const r0 = rows - p.h;
  const cc = (cols >> 1) - 1;
  const role = (r: number): number => ov.gpu[overlayIndex(cols, cc, r) * TEXEL_BYTES + ROLE]!;
  const glyph = (r: number): number => ov.gpu[overlayIndex(cols, cc, r) * TEXEL_BYTES + GLYPH]!;
  let top = r0;
  while (top < rows && role(top) !== Role.weapon) top++;
  let ink = top;
  while (ink < rows && glyph(ink) === 0) ink++;
  const pose = { weapon, kick: ink - top, drop: top - r0 };
  // The same frame as the pass draws for it: a kick of k is sinceShot 0 (both weapons) or 2 (the launcher's 1).
  const sinceShot = pose.kick === 0 ? -1 : weapon === 2 && pose.kick === 1 ? 2 : 0;
  const want = passes(cols, rows, { weapon: weapon as 1 | 2, sinceShot, wait: pose.drop, aim: 1 });
  // A shot cell covers the art only at the muzzle cell: the rest of the art is compared.
  for (let i = 0; i < want.length; i += TEXEL_BYTES) if (SHOT_ROLES.has(ov.gpu[i + ROLE]!)) want.fill(0, i, i + TEXEL_BYTES);
  expect(Buffer.from(withoutEdgeMarks(ov)).equals(Buffer.from(want)), `tick ${s.tick}: the passes' frame for ${JSON.stringify(pose)}`).toBe(true);
  return pose;
}

/** Whether both mark cells hold the aim mark in the overlay. */
const markDrawn = (s: Session): boolean =>
  aimMarkCells(s.layout.cols, s.layout.rows).every(([c, r]) => s.overlay.gpu[overlayIndex(s.layout.cols, c, r) * TEXEL_BYTES + ROLE] === Role.aim);

describe('the frame at the start', () => {
  it('the at-rest rifle and the aim mark, nothing else, on a portrait and a landscape grid', () => {
    const s = createSession({ level: TS_LEVEL, seed: 42, layout: 'pixel4a-portrait' });
    expect(Buffer.from(withoutEdgeMarks(s.overlay)).equals(Buffer.from(passes(60, 65, { weapon: 1, sinceShot: -1, wait: 0, aim: 1 })))).toBe(true);
    s.setLayout(LANDSCAPE);
    expect(Buffer.from(withoutEdgeMarks(s.overlay)).equals(Buffer.from(passes(130, 30, { weapon: 1, sinceShot: -1, wait: 0, aim: 1 })))).toBe(true);
    expect(poseOf(s)).toEqual({ weapon: 1, kick: 0, drop: 0 });
  });

  it('the dev bakeoff (a probe view) draws neither the weapon nor the mark', () => {
    const s = createSession({ level: TS_LEVEL, seed: 42, layout: 'pixel4a-portrait', probe: createProbeView(4) });
    s.step(SWITCH_INTENTS.slice(0, 60), { render: 'every' });
    for (let i = 0; i < s.overlay.gpu.length; i += TEXEL_BYTES) expect([Role.weapon, Role.aim]).not.toContain(s.overlay.gpu[i + ROLE]);
  });
});

/** The weapon's pose and the mark at every frame of the weapon-switch stream (run once, on first use). */
const switchRun = ((): (() => { poses: Map<number, Pose>; marks: Map<number, boolean> }) => {
  let run: { poses: Map<number, Pose>; marks: Map<number, boolean> } | null = null;
  return () => {
    if (run !== null) return run;
    const poses = new Map<number, Pose>();
    const marks = new Map<number, boolean>();
    const s = switchSession();
    poses.set(0, poseOf(s));
    for (const intent of SWITCH_INTENTS) {
      s.step(intent, { render: 'every' });
      poses.set(s.tick, poseOf(s));
      marks.set(s.tick, markDrawn(s));
    }
    run = { poses, marks };
    return run;
  };
})();

describe('weapon-switch: both weapons fired and swapped', () => {
  const poses = { get: (t: number): Pose | undefined => switchRun().poses.get(t) };
  const kicks = (from: number, to: number): number[] => Array.from({ length: to - from + 1 }, (_, i) => poses.get(from + i)!.kick);
  const drops = (from: number, to: number): number[] => Array.from({ length: to - from + 1 }, (_, i) => poses.get(from + i)!.drop);
  const weapons = (from: number, to: number): number[] => Array.from({ length: to - from + 1 }, (_, i) => poses.get(from + i)!.weapon);

  it('the aim mark on every frame', () => {
    const { marks } = switchRun();
    expect([...marks.values()].every(Boolean)).toBe(true);
    expect(marks.size).toBe(230);
  });

  it('the selected weapon on every frame: the rifle, the launcher from tick 58, the rifle from 119, the launcher from 140', () => {
    expect(weapons(0, 57).every((w) => w === 1)).toBe(true);
    expect(weapons(58, 118).every((w) => w === 2)).toBe(true);
    expect(weapons(119, 139).every((w) => w === 1)).toBe(true);
    expect(weapons(140, 230).every((w) => w === 2)).toBe(true);
  });

  it('the rifle kicks 1 row on each shot’s frame and the next (shots on 28, 34, 40, 46, 52), at rest otherwise', () => {
    const expected = Array.from({ length: 58 }, (_, t) => ([28, 34, 40, 46, 52].some((shot) => t === shot || t === shot + 1) ? 1 : 0));
    expect(kicks(0, 57)).toEqual(expected);
    expect(drops(0, 57).every((d) => d === 0)).toBe(true);
  });

  it('the launcher kicks 2, 2, 1, 1 on ticks 59-62 and 99-102, at rest otherwise', () => {
    const expected = Array.from({ length: 61 }, (_, i) => {
      const t = 58 + i;
      const since = t >= 99 ? t - 99 : t - 59;
      return since >= 0 && since < 4 ? [2, 2, 1, 1][since]! : 0;
    });
    expect(kicks(58, 118)).toEqual(expected);
    expect(drops(58, 118).every((d) => d === 0)).toBe(true);
  });

  it('the rifle selected on 119, after the launcher’s shot on 99: lowered 10 rows on 119-123, rising a row a tick on 124-132, at rest on 133-138', () => {
    expect(drops(119, 123)).toEqual([10, 10, 10, 10, 10]);
    expect(drops(124, 132)).toEqual([9, 8, 7, 6, 5, 4, 3, 2, 1]);
    expect(drops(133, 139)).toEqual([0, 0, 0, 0, 0, 0, 0]);
    expect(kicks(119, 138).every((k) => k === 0)).toBe(true);
  });

  it('no kick without a shot: at rest while the shared cooldown counts 6 to 1 (133-138); the first kick on 139, its shot', () => {
    const sim = switchSession();
    const cooldown = new Map<number, number>();
    const ammo = new Map<number, number>();
    for (const intent of SWITCH_INTENTS.slice(0, 140)) {
      sim.step(intent, { render: 'none' });
      cooldown.set(sim.tick, sim.state().player.fireCooldown);
      ammo.set(sim.tick, sim.state().player.ammo);
    }
    expect([133, 134, 135, 136, 137, 138].map((t) => cooldown.get(t))).toEqual([6, 5, 4, 3, 2, 1]);
    expect(ammo.get(139)).toBe(ammo.get(138)! - 1); // the rifle's shot on 139
    expect(kicks(133, 140)).toEqual([0, 0, 0, 0, 0, 0, 1, 0]); // 140: the launcher, selected after the rifle's shot, never kicks for it
  });

  it('the launcher after the rifle’s shot (140 on): at rest, never lowered by the rifle’s short cooldown', () => {
    expect(kicks(140, 230).every((k) => k === 0)).toBe(true);
    expect(drops(140, 230).every((d) => d === 0)).toBe(true);
  });
});

describe('a re-render, a layout change or a restore draws the same weapon', () => {
  const AT = [28, 29, 59, 60, 61, 62, 99, 119, 121, 124, 128, 132, 133, 139, 140] as const;

  it.each(AT)('restored at tick %i into a fresh session: the same frame, and the same frames on', (t) => {
    const a = switchSession();
    a.step(SWITCH_INTENTS.slice(0, t), { render: 'every' });
    const b = switchSession();
    b.restore(a.snapshot());
    expect(b.frame('golden')).toBe(a.frame('golden'));
    for (const intent of SWITCH_INTENTS.slice(t, t + 5)) {
      a.step(intent, { render: 'every' });
      b.step(intent, { render: 'every' });
      expect(b.frame('golden'), `tick ${a.tick}`).toBe(a.frame('golden'));
    }
  });

  it.each(AT)('at tick %i, setLayout away and back, then on: the uninterrupted frames', (t) => {
    const a = switchSession();
    a.step(SWITCH_INTENTS.slice(0, t), { render: 'every' });
    const b = switchSession();
    b.step(SWITCH_INTENTS.slice(0, t), { render: 'every' });
    b.setLayout(LANDSCAPE);
    expect(markDrawn(b)).toBe(true);
    expect(poseOf(b).weapon).toBe(poseOf(a).weapon);
    b.setLayout('pixel4a-portrait');
    expect(Buffer.from(b.overlay.gpu).equals(Buffer.from(a.overlay.gpu))).toBe(true);
    for (const intent of SWITCH_INTENTS.slice(t, t + 5)) {
      a.step(intent, { render: 'every' });
      b.step(intent, { render: 'every' });
      expect(Buffer.from(b.overlay.gpu).equals(Buffer.from(a.overlay.gpu)), `tick ${a.tick}`).toBe(true);
    }
  });

  it('setOptions re-renders the same overlay, kicked or lowered', () => {
    const a = switchSession();
    for (const t of [60, 121]) {
      a.step(SWITCH_INTENTS.slice(a.tick, t), { render: 'every' });
      const before = Buffer.from(a.overlay.gpu);
      a.setOptions({ mono: true, reducedFlash: true, reducedMotion: true });
      expect(Buffer.from(a.overlay.gpu).equals(before), `tick ${t}`).toBe(true);
      a.setOptions({ mono: false, reducedFlash: false, reducedMotion: false });
    }
  });
});

describe('a dead player keeps the weapon and the mark', () => {
  // stress-arena's stream with fire only on tick 464, the player's death tick: the shot's cooldown freezes at its
  // period while the muzzle count still runs down, so only the health gate keeps the rifle from holding a kick.
  const STRESS = replay('stress-arena');
  const STRESS_LEVEL = level('stress-arena');
  const DEATH = 464;
  const stream = expandReplay(STRESS).map((x, t) => ({ ...x, fire: t + 1 === DEATH ? 1 : 0 }) as TickIntent);

  it('dies on 464 with a shot that tick; on 464-470 and at 524 the at-rest rifle, never kicked, and both mark cells; after a restore and a layout change too', () => {
    const s = sessionForReplay(STRESS, STRESS_LEVEL, { name: 'stress-arena' });
    s.step(stream.slice(0, DEATH - 1), { render: 'every' });
    const alive = s.state().player;
    expect(alive.alive).toBe(true);
    s.step(stream[DEATH - 1]!, { render: 'every' });
    const dead = s.state().player;
    expect(dead.alive).toBe(false);
    expect(dead.ammo).toBe(alive.ammo - 1); // it fired on its death tick
    expect(dead.fireCooldown).toBe(6);
    const rest = (x: Session): void => {
      expect(poseOf(x), `tick ${x.tick}`).toEqual({ weapon: 1, kick: 0, drop: 0 });
      expect(markDrawn(x), `tick ${x.tick}`).toBe(true);
    };
    rest(s);
    let snap = new Uint8Array(0);
    for (let t = DEATH + 1; t <= 470; t++) {
      s.step(stream[t - 1]!, { render: 'every' });
      rest(s);
      if (t === 470) snap = s.snapshot();
    }
    s.step(stream.slice(470, 524), { render: 'every' });
    expect(s.tick).toBe(524);
    rest(s);
    // A twin restored from the snapshot at 470 and run on to 524.
    const twin = sessionForReplay(STRESS, STRESS_LEVEL, { name: 'stress-arena' });
    twin.restore(snap);
    rest(twin);
    twin.step(stream.slice(470, 524), { render: 'every' });
    expect(twin.frame('golden')).toBe(s.frame('golden'));
    rest(twin);
    // Another grid: the medium rifle at rest and the mark.
    s.setLayout(LANDSCAPE);
    rest(s);
  }, REPLAY_TIMEOUT_MS);

  it('control: the same shot a tick earlier, while the player lives, kicks', () => {
    const s = sessionForReplay(STRESS, STRESS_LEVEL, { name: 'stress-arena' });
    const early = expandReplay(STRESS).map((x, t) => ({ ...x, fire: t + 1 === DEATH - 1 ? 1 : 0 }) as TickIntent);
    s.step(early.slice(0, DEATH - 1), { render: 'every' });
    expect(s.state().player.alive).toBe(true);
    expect(poseOf(s).kick).toBe(1);
  }, REPLAY_TIMEOUT_MS);
});

describe('the automatic switch draws as any switch does', () => {
  // The shipped level, 2 and fire held from the start's rounds (tick 1 toggles immortal mode): the launcher's last
  // shell leaves 0 rounds on tick 363 at today's tuning, and on the next tick the rifle takes over (sim/actors.ts
  // selectWeapon) with the shared cooldown at LAUNCHER_PERIOD_TICKS - 1, so it is lowered by what is left above its
  // own period, as the rifle selected after a launcher shot is.
  const at = (k: number): TickIntent =>
    k === 0 ? { ...IDLE_INTENT, toggleImmortal: 1 } : k === 1 ? { ...IDLE_INTENT, weapon: 2 } : { ...IDLE_INTENT, fire: 1 };
  const LAST = 3 + (PLAYER_START_AMMO / LAUNCHER_AMMO - 1) * LAUNCHER_PERIOD_TICKS;

  it('the launcher’s kick on its last shell’s frame; then the rifle, lowered by the cooldown left above its period, rising a row a tick to rest, whole with no rounds', () => {
    const s = createSession({ level: TS_LEVEL, seed: 42, layout: 'pixel4a-portrait' });
    const poses = new Map<number, Pose>();
    const ammo = new Map<number, number>();
    for (let k = 0; k < LAST + 60; k++) {
      s.step(at(k), { render: 'every' });
      if (s.tick >= LAST - 1) {
        poses.set(s.tick, poseOf(s));
        ammo.set(s.tick, s.state().player.ammo);
      }
    }
    expect([ammo.get(LAST - 1), ammo.get(LAST)]).toEqual([LAUNCHER_AMMO, 0]);
    expect(poses.get(LAST - 1)).toEqual({ weapon: 2, kick: 0, drop: 0 });
    expect(poses.get(LAST)).toEqual({ weapon: 2, kick: WEAPON_KICK[2]![0], drop: 0 });
    const h = WEAPON_PIECES[1]![weaponSize(s.layout.cols, s.layout.rows)]!.h;
    const lowered: number[] = [];
    for (let t = LAST + 1; t < LAST + 60; t++) {
      const cooldown = Math.max(0, LAUNCHER_PERIOD_TICKS - (t - LAST));
      expect(poses.get(t), `tick ${t}`).toEqual({ weapon: 1, kick: 0, drop: Math.min(h - 2, Math.max(0, cooldown - RIFLE_PERIOD_TICKS)) });
      expect(ammo.get(t)).toBe(0);
      if (poses.get(t)!.drop > 0) lowered.push(t);
    }
    // Lowered the most at first, rising to rest on the tick the cooldown reaches the rifle's period.
    expect(poses.get(LAST + 1)!.drop).toBe(h - 2);
    expect(lowered[lowered.length - 1]).toBe(LAST + LAUNCHER_PERIOD_TICKS - RIFLE_PERIOD_TICKS - 1);
  }, REPLAY_TIMEOUT_MS);
});

describe('copy as text carries the weapon and the mark, also during a sub-cell pan', () => {
  it('every mark cell shows the mark unless a scene actor other than a body holds it; the weapon’s rows show its art where no actor is', () => {
    const s = switchSession();
    let panned = 0;
    for (const intent of SWITCH_INTENTS) {
      s.step(intent, { render: 'every' });
      const cells = s.frame('cells');
      if (cells.meta.frac !== 0) panned++;
      const lines = s.frame('text').split('\n');
      const { cols, stride } = cells.meta;
      const scene = (c: number, r: number): { role: number; flags: number; glyph: number } => {
        const o = cellIndex(stride, c, r) * TEXEL_BYTES;
        return { role: cells.gpu[o + ROLE]!, flags: cells.gpu[o + FLAGS]!, glyph: cells.gpu[o + GLYPH]! };
      };
      for (const [c, r] of aimMarkCells(cols, s.layout.rows)) {
        const sc = scene(c, r);
        const actorShows = (sc.flags & Flag.actor) !== 0 && sc.role !== Role.creatureBody;
        const want = actorShows ? sc.glyph : s.overlay.gpu[overlayIndex(cols, c, r) * TEXEL_BYTES + GLYPH]!;
        expect(lines[r]?.[c], `tick ${s.tick} (${c}, ${r})`).toBe(String.fromCharCode(0x20 + want));
      }
      const r = s.layout.rows - 1;
      for (let c = 0; c < cols; c++) {
        const o = overlayIndex(cols, c, r) * TEXEL_BYTES;
        if (s.overlay.gpu[o + ROLE] !== Role.weapon || (scene(c, r).flags & Flag.actor) !== 0) continue;
        expect(lines[r]?.[c], `tick ${s.tick} (${c}, ${r})`).toBe(String.fromCharCode(0x20 + s.overlay.gpu[o + GLYPH]!));
      }
    }
    expect(panned).toBeGreaterThan(20);
  });
});
