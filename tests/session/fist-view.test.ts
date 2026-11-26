// The Session draws the fist (requirement R9; origin R24, at the user's
// request: "a melee attack (use a fist, moving during a strike)"). Before every
// typeset it fills the overlay's frame from sim state that is already encoded
// (the weapon, the shared cooldown, the strike bit, health), so a re-render, a
// layout change or a restore draws the same fist:
// - a strike's frames come from the strike bit and the cooldown: the blow on
//   the strike's own frame (its tick) and on, the recoil after it, then rest
//   (typeset/weapon.ts WEAPON_KICK and WEAPON_REST), landed or not; a strike
//   every FIST_PERIOD_TICKS with fire held;
// - after a gun's shot (the bit clear) the fist is drawn lowered by the whole
//   cooldown left and rising to rest, never in a blow or recoil, so a gun's
//   cooldown running out plays no blow; it strikes once the cooldown is 0;
// - a gun selected after a strike is lowered by the cooldown left above its
//   period, as after any swap, and never kicks for the strike; back to the
//   fist before a gun's shot, the strike's own frames go on;
// - a strike draws no shot trace or impact mark: it is no shot;
// - a dead player's fist rests, the strike on its death tick included;
// - every pose shows at 60 Hz, at 30 Hz and at a 3-tick catch-up.
// The pose is read whole: the overlay outside its edge marks and shot cells
// must equal the weapon pass's own frame for exactly one pose and lowering.
//
// Some cases set the player's health through a restore (an edited snapshot), as
// tests/session/hit-red.test.ts does.

import { describe, expect, it } from 'vitest';
import { createOverlayBuffer, ROLE, TEXEL_BYTES, type OverlayView } from '../../src/core/cells/buffer.ts';
import { Role } from '../../src/core/cells/roles.ts';
import { createSession } from '../../src/core/dev-formats.ts';
import { parseLevel } from '../../src/core/level/format.ts';
import { createShotView } from '../../src/core/render/contracts.ts';
import type { Session } from '../../src/core/session.ts';
import { IDLE_INTENT, type TickIntent } from '../../src/core/sim/input.ts';
import { createSim, encodeSim, type Sim } from '../../src/core/sim/state.ts';
import { FIST_DAMAGE, FIST_PERIOD_TICKS, GUNNER_HEALTH, LAUNCHER_AMMO, LAUNCHER_PERIOD_TICKS, PLAYER_START_AMMO, RIFLE_PERIOD_TICKS, WARN_TICKS } from '../../src/core/tuning.ts';
import { drawAim } from '../../src/core/typeset/aim.ts';
import type { OverlayFrame } from '../../src/core/typeset/typesetter.ts';
import { createWeaponPass, drawWeapon, WEAPON_KICK, WEAPON_PIECES, weaponSize } from '../../src/core/typeset/weapon.ts';
import { REPLAY_TIMEOUT_MS } from '../determinism/shared.ts';

const PORTRAIT = 'pixel4a-portrait';
const LANDSCAPE = 'pixel4a-landscape';
const intent = (o: Partial<TickIntent>): TickIntent => ({ ...IDLE_INTENT, ...o });
const FIST = intent({ weapon: 3 });
const STRIKE = intent({ weapon: 3, fire: 1 });
const FIRE = intent({ fire: 1 });

/** The fist's blow and recoil, in ticks since the strike (WEAPON_KICK[3], pinned by tests/typeset/weapon.test.ts). */
const BLOW = WEAPON_KICK[3]!.findIndex((k) => k !== 0);
const RECOIL = WEAPON_KICK[3]!.length - BLOW;
/** The fist's pose `since` ticks after its strike. */
const poseAt = (since: number): string => (since < 0 ? 'rest' : since < BLOW ? 'blow' : since < BLOW + RECOIL ? 'recoil' : 'rest');

/** A lit room 12 cells wide and 5 deep inside, the player in its middle row facing east, with `more` things. */
function roomText(more: readonly string[] = []): string {
  const wall = '#'.repeat(14);
  const plan = [wall, ...Array.from({ length: 5 }, () => `#${'.'.repeat(12)}#`), wall];
  const fill = (d: string): string[] => plan.map((r) => [...r].map((c) => (c === '#' ? '0' : d)).join(''));
  return ['#level format=v1 id=fist-view', '[plan]', ...plan, '[floor]', ...fill('0'), '[ceil]', ...fill('8'), '[light]', ...plan.map((r) => 'z'.repeat(r.length)), '[things]', 'player 1.5 3.5 0', ...more, ''].join('\n');
}
const session = (text: string, layout = PORTRAIT): Session => createSession({ level: text, seed: 1, layout, name: 'fist-view' });

/** A session on `text`, its sim's state at tick 0 edited by `edit` first (a restore of the edited snapshot). */
function sessionWith(text: string, edit: (s: Sim) => void): Session {
  const s = session(text);
  const lv = parseLevel(text);
  if (!lv.ok) throw new Error(lv.reason);
  const bare = createSim(lv.level, 1);
  edit(bare);
  const sim = encodeSim(bare);
  const snap = s.snapshot();
  expect(new DataView(snap.buffer).getUint32(8, true), 'the sim section').toBe(sim.length);
  snap.set(sim, 12);
  s.restore(snap);
  return s;
}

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

/** The overlay without its edge marks (Role.marker texels) and its shot cells: the weapon and the aim mark. */
function own(ov: OverlayView): Uint8Array {
  const out = Uint8Array.from(ov.gpu);
  for (let i = 0; i < out.length; i += TEXEL_BYTES) if (out[i + ROLE] === Role.marker || SHOT_ROLES.has(out[i + ROLE]!)) out.fill(0, i, i + TEXEL_BYTES);
  return out;
}

/** Each weapon's poses, by a sinceShot that draws it: the fist's blow, recoil and rest; a gun's kick rows and rest. */
const POSES: readonly (readonly { readonly name: string; readonly since: number }[])[] = [
  [],
  [{ name: 'kick1', since: 0 }, { name: 'rest', since: -1 }],
  [{ name: 'kick2', since: 0 }, { name: 'kick1', since: 2 }, { name: 'rest', since: -1 }],
  [{ name: 'blow', since: 0 }, { name: 'recoil', since: BLOW }, { name: 'rest', since: -1 }],
];

interface Drawn {
  readonly weapon: number;
  readonly pose: string;
  /** Rows the weapon is lowered by. */
  readonly drop: number;
}

/**
 * The weapon the session's overlay draws, read whole: the weapon in hand, and the one pose and lowering (0 to h − 2
 * rows) whose weapon-pass frame equals the overlay outside its edge marks and shot cells.
 */
function drawn(s: Session): Drawn {
  const { cols, rows } = s.layout;
  const weapon = s.state().player.weapon;
  const h = WEAPON_PIECES[weapon]![weaponSize(cols, rows)]!.h;
  const got = Buffer.from(own(s.overlay));
  const found: Drawn[] = [];
  for (const { name, since } of POSES[weapon]!) {
    for (let wait = 0; wait <= h - 2; wait++) {
      const want = passes(cols, rows, { weapon, sinceShot: since, wait, aim: 1 });
      for (let i = 0; i < want.length; i += TEXEL_BYTES) if (SHOT_ROLES.has(s.overlay.gpu[i + ROLE]!)) want.fill(0, i, i + TEXEL_BYTES);
      if (got.equals(Buffer.from(want))) found.push({ weapon, pose: name, drop: wait });
    }
  }
  expect(found, `tick ${s.tick}: exactly one pose of weapon ${weapon} is the overlay`).toHaveLength(1);
  return found[0]!;
}

/** Steps `s` one tick a typeset through ticks 1..n, tick t taking at(t); the weapon drawn on each frame, by tick (0 the start's). */
function frames(s: Session, n: number, at: (t: number) => TickIntent): Map<number, Drawn> {
  const out = new Map<number, Drawn>([[s.tick, drawn(s)]]);
  for (let t = 1; t <= n; t++) {
    s.step(at(t), { render: 'every' });
    out.set(s.tick, drawn(s));
  }
  return out;
}
const range = (from: number, to: number): number[] => Array.from({ length: to - from + 1 }, (_, i) => from + i);
/** The large fist's height at the portrait preset: a lowering is at most h − 2 rows. */
const H = WEAPON_PIECES[3]![weaponSize(60, 65)]!.h;

describe('a strike’s frames: from the strike bit and the shared cooldown', () => {
  it('fire held with the fist in an empty room, every strike a miss: the blow on each strike’s frame and the next ones, the recoil after it, then rest; a strike every FIST_PERIOD_TICKS', () => {
    const s = session(roomText());
    expect(s.layout).toMatchObject({ cols: 60, rows: 65 });
    const got = frames(s, 5 * FIST_PERIOD_TICKS, (t) => (t === 1 ? FIST : FIRE));
    // The fist from tick 1, its first strike on tick 2.
    expect(got.get(0)).toEqual({ weapon: 1, pose: 'rest', drop: 0 });
    for (const t of range(1, 5 * FIST_PERIOD_TICKS)) {
      const since = t < 2 ? -1 : (t - 2) % FIST_PERIOD_TICKS;
      expect(got.get(t), `tick ${t}`).toEqual({ weapon: 3, pose: poseAt(since), drop: 0 });
    }
    expect(s.state().player.ammo).toBe(PLAYER_START_AMMO);
  });

  it('a blow that lands draws the same frames as a miss: a gunner within reach, struck twice and killed', () => {
    const near = session(roomText(['gunner 2.4 3.5 0']));
    const empty = session(roomText());
    const at = (t: number): TickIntent => (t === 1 ? STRIKE : FIRE);
    const a = frames(near, 3 * FIST_PERIOD_TICKS, at);
    const b = frames(empty, 3 * FIST_PERIOD_TICKS, at);
    expect(near.state().actors[0]!.state).toBe('dead');
    expect([...a.values()]).toEqual([...b.values()]);
    expect([...a.values()].filter((d) => d.pose === 'blow').length).toBe(3 * BLOW);
  });

  it('a strike draws no trace and no impact: no shot texel on any frame of strikes that land and miss; control: one rifle shot down the same room draws its trace and impact', () => {
    const shotTexels = (x: Session): number => {
      let k = 0;
      for (let i = 0; i < x.overlay.gpu.length; i += TEXEL_BYTES) if (SHOT_ROLES.has(x.overlay.gpu[i + ROLE]!)) k++;
      return k;
    };
    const s = session(roomText(['gunner 2.4 3.5 0']));
    for (let t = 1; t <= 3 * FIST_PERIOD_TICKS; t++) {
      s.step(STRIKE, { render: 'every' });
      expect(shotTexels(s), `tick ${t}`).toBe(0);
      expect(s.state().player.shot, `tick ${t}`).toBe(0);
    }
    expect(s.state().actors[0]!.state, 'struck twice: dead').toBe('dead');
    const rifle = session(roomText());
    rifle.step(FIRE, { render: 'every' });
    expect(rifle.state().player.shot).toBe(1);
    expect(shotTexels(rifle)).toBeGreaterThan(0);
  });

  it('after a launcher shot, then 3: the fist lowered by the whole cooldown left, rising a row a tick to rest, never in a blow or recoil; then its strikes’ frames', () => {
    // A launcher shot on tick 1 (cooldown LAUNCHER_PERIOD_TICKS), the fist on 2, idle to 60, fire held from 61.
    const s = session(roomText());
    const got = frames(s, 100, (t) => (t === 1 ? intent({ weapon: 2, fire: 1 }) : t === 2 ? FIST : t >= 61 ? FIRE : IDLE_INTENT));
    expect(got.get(1)).toEqual({ weapon: 2, pose: 'kick2', drop: 0 });
    const free = 1 + LAUNCHER_PERIOD_TICKS;
    for (const t of range(2, 60)) expect(got.get(t), `tick ${t}`).toEqual({ weapon: 3, pose: 'rest', drop: Math.min(H - 2, Math.max(0, free - t)) });
    expect(got.get(2)!.drop).toBe(H - 2);
    for (const t of range(61, 100)) expect(got.get(t), `tick ${t}`).toEqual({ weapon: 3, pose: poseAt((t - 61) % FIST_PERIOD_TICKS), drop: 0 });
  });

  it('the same with fire held from the fist’s tick: its first strike the tick the launcher’s cooldown runs out, 1 + LAUNCHER_PERIOD_TICKS', () => {
    const s = session(roomText());
    const got = frames(s, 70, (t) => (t === 1 ? intent({ weapon: 2, fire: 1 }) : STRIKE));
    const free = 1 + LAUNCHER_PERIOD_TICKS;
    for (const t of range(2, free - 1)) expect(got.get(t)!.pose, `tick ${t}`).toBe('rest');
    expect(got.get(free)).toEqual({ weapon: 3, pose: 'blow', drop: 0 });
    expect(s.state().player.ammo).toBe(PLAYER_START_AMMO - LAUNCHER_AMMO);
  });

  it('the fist after a rifle shot: lowered by the rifle’s cooldown left, rising to rest, then it strikes', () => {
    const s = session(roomText());
    const got = frames(s, 30, (t) => (t === 1 ? FIRE : STRIKE));
    expect(got.get(1)).toEqual({ weapon: 1, pose: 'kick1', drop: 0 });
    for (const t of range(2, RIFLE_PERIOD_TICKS)) expect(got.get(t), `tick ${t}`).toEqual({ weapon: 3, pose: 'rest', drop: RIFLE_PERIOD_TICKS + 1 - t });
    const first = 1 + RIFLE_PERIOD_TICKS;
    expect(got.get(first)).toEqual({ weapon: 3, pose: 'blow', drop: 0 });
  });
});

describe('a swap mid-strike, both ways', () => {
  it.each([
    ['the rifle', 1, RIFLE_PERIOD_TICKS, 'kick1'],
    ['the launcher', 2, LAUNCHER_PERIOD_TICKS, 'kick2'],
  ] as const)('%s after a strike: lowered by the cooldown left above its period, rising to rest, never kicked by the strike; its own shot kicks', (_, weapon, period, kick) => {
    // A strike on tick 1, then the gun with fire held: it fires once the strike's cooldown runs out.
    const s = session(roomText());
    const got = frames(s, 30, (t) => (t === 1 ? STRIKE : intent({ weapon, fire: 1 })));
    expect(got.get(1)).toEqual({ weapon: 3, pose: 'blow', drop: 0 });
    const shot = 1 + FIST_PERIOD_TICKS;
    for (const t of range(2, shot - 1)) {
      const left = shot - t;
      expect(got.get(t), `tick ${t}`).toEqual({ weapon, pose: 'rest', drop: Math.min(H - 2, Math.max(0, left - period)) });
    }
    expect(got.get(shot)).toEqual({ weapon, pose: kick, drop: 0 });
  });

  it('back to the fist before any gun’s shot: the strike’s own frames go on, the blow, the recoil, then rest', () => {
    // A strike on tick 1, the rifle on 3, the fist again on 6.
    const s = session(roomText());
    const got = frames(s, 30, (t) => (t === 1 ? STRIKE : t === 3 ? intent({ weapon: 1 }) : t === 6 ? FIST : IDLE_INTENT));
    for (const t of range(3, 5)) expect(got.get(t), `tick ${t}`).toMatchObject({ weapon: 1, pose: 'rest' });
    for (const t of range(6, 30)) expect(got.get(t), `tick ${t}`).toEqual({ weapon: 3, pose: poseAt(t - 1), drop: 0 });
  });
});

describe('every pose at every cadence', () => {
  it.each([
    ['30 Hz, the typesets on even ticks', 2, 0],
    ['30 Hz, the typesets on odd ticks', 2, 1],
    ['a 3-tick catch-up', 3, 0],
  ] as const)('%s: each strike shows its blow, its recoil and its rest', (_, every, phase) => {
    const s = session(roomText());
    const xs = [FIST, ...Array<TickIntent>(8 * FIST_PERIOD_TICKS).fill(FIRE)];
    const seen = new Map<number, string>();
    let i = 0;
    while (i < xs.length) {
      const n = i === 0 && phase === 1 ? 1 : every;
      s.step(xs.slice(i, i + n), { render: 'last' });
      i += n;
      seen.set(s.tick, drawn(s).pose);
    }
    // Strikes on ticks 2, 2 + FIST_PERIOD_TICKS, ...: each one's typesets in its period.
    let strikes = 0;
    for (let k = 2; k + FIST_PERIOD_TICKS <= xs.length; k += FIST_PERIOD_TICKS) {
      const poses = new Set([...seen].filter(([t]) => t >= k && t < k + FIST_PERIOD_TICKS).map(([, p]) => p));
      expect([...poses].sort(), `the strike on tick ${k}`).toEqual(['blow', 'recoil', 'rest']);
      strikes++;
    }
    expect(strikes).toBeGreaterThanOrEqual(7);
  });
});

describe('a dead player’s fist rests', () => {
  // A gunner within reach facing the player: it warns from tick 1 and its shot lands on tick 1 + WARN_TICKS. The fist
  // in hand from tick 1, fire on that tick only: the blow lands (step 3) before the shot (step 7).
  const SHOT = 1 + WARN_TICKS;
  const text = roomText(['gunner 2.4 3.5 180']);
  const at = (t: number): TickIntent => (t === 1 ? FIST : t === SHOT ? FIRE : IDLE_INTENT);

  it('at 1 health, struck on its death tick: the blow lands, and the death frame and every frame after draw the fist at rest', () => {
    const s = sessionWith(text, (sim) => {
      sim.act.health = 1;
    });
    const got = frames(s, SHOT + 2 * FIST_PERIOD_TICKS, at);
    const st = s.state();
    expect(st.player.alive).toBe(false);
    expect(st.actors[0]!.health).toBe(GUNNER_HEALTH - FIST_DAMAGE);
    expect(st.player.fireCooldown).toBe(FIST_PERIOD_TICKS);
    for (const t of range(1, SHOT + 2 * FIST_PERIOD_TICKS)) expect(got.get(t), `tick ${t}`).toEqual({ weapon: 3, pose: 'rest', drop: 0 });
  });

  it('control: alive (full health), the same strike draws its blow on that frame', () => {
    const s = session(text);
    const got = frames(s, SHOT + 1, at);
    expect(s.state().player.alive).toBe(true);
    expect(got.get(SHOT)).toEqual({ weapon: 3, pose: 'blow', drop: 0 });
  });
});

describe('the strike bit in the summary, and the same fist on a re-render, a layout change or a restore', () => {
  it('state().player.struck: false at the start, true from a strike (a miss too), through a swap to a gun, false from the gun’s shot', () => {
    const s = session(roomText());
    expect(s.state().player.struck).toBe(false);
    s.step(STRIKE);
    expect(s.state().player).toMatchObject({ weapon: 3, struck: true, fireCooldown: FIST_PERIOD_TICKS });
    s.step(Array<TickIntent>(FIST_PERIOD_TICKS - 1).fill(intent({ weapon: 1 })));
    expect(s.state().player).toMatchObject({ weapon: 1, struck: true });
    s.step(FIRE);
    expect(s.state().player).toMatchObject({ weapon: 1, struck: false, shot: 1 });
  });

  // Two Sessions, a restore and two golden frames a tick for 160 ticks: a replay's length of work, timed as one.
  it('a twin restored at every tick of a stream of strikes, blows, a kill, swaps and gun shots draws the same frame, and the next one', { timeout: REPLAY_TIMEOUT_MS }, () => {
    // Ticks 1-50 the fist, fire held (it kills the gunner within reach); 51-70 the rifle, fire held; 71-80 the
    // launcher, fire on 76; 81-85 the fist, lowered; then fire every third tick, walking back and forth.
    const text = roomText(['gunner 2.4 3.5 0', 'spitter 9.5 1.5 0']);
    const script = (t: number): TickIntent => {
      if (t <= 50) return STRIKE;
      if (t <= 70) return intent({ weapon: 1, fire: 1 });
      if (t <= 80) return intent({ weapon: 2, fire: t === 76 ? 1 : 0 });
      if (t <= 85) return FIST;
      return intent({ fire: t % 3 === 0 ? 1 : 0, move: t % 40 < 20 ? 1 : -1 });
    };
    const a = session(text);
    const b = session(text);
    const poses = new Set<string>();
    for (let t = 1; t <= 160; t++) {
      b.restore(a.snapshot());
      expect(b.frame('golden'), `restored at tick ${a.tick}`).toBe(a.frame('golden'));
      a.step(script(t), { render: 'every' });
      b.step(script(t), { render: 'every' });
      expect(b.frame('golden'), `tick ${a.tick}`).toBe(a.frame('golden'));
      const d = drawn(a);
      poses.add(`${d.weapon} ${d.pose}${d.drop > 0 ? ' lowered' : ''}`);
    }
    expect(a.state().actors[0]!.state).toBe('dead');
    for (const p of ['3 blow', '3 recoil', '3 rest', '3 rest lowered', '1 kick1', '1 rest lowered', '2 kick2']) expect(poses.has(p), p).toBe(true);
  });

  it('setOptions and setLayout away and back redraw the same overlay, in the blow and lowered', () => {
    const s = session(roomText());
    // The blow on tick 1; the fist lowered after a launcher shot on tick 60, on 62.
    const at = (t: number): TickIntent => (t === 1 ? STRIKE : t === 60 ? intent({ weapon: 2, fire: 1 }) : t === 61 ? FIST : IDLE_INTENT);
    for (const [t, want] of [
      [1, { weapon: 3, pose: 'blow', drop: 0 }],
      [62, { weapon: 3, pose: 'rest', drop: H - 2 }],
    ] as const) {
      while (s.tick < t) s.step(at(s.tick + 1), { render: 'every' });
      expect(drawn(s)).toEqual(want);
      const before = Buffer.from(s.overlay.gpu);
      s.setOptions({ mono: true, reducedMotion: true, reducedFlash: true });
      expect(Buffer.from(s.overlay.gpu).equals(before), `tick ${t}: setOptions`).toBe(true);
      s.setOptions({ mono: false, reducedMotion: false, reducedFlash: false });
      s.setLayout(LANDSCAPE);
      expect(drawn(s)).toMatchObject({ weapon: 3, pose: want.pose });
      s.setLayout(PORTRAIT);
      expect(Buffer.from(s.overlay.gpu).equals(before), `tick ${t}: setLayout away and back`).toBe(true);
    }
  });
});
