// The Session draws the bomb in hand (R9; R24, at the user's request: "Design explosive weapon, when thrown it
// explodes when hits the floor, and then it draws a baloon saying BOOM, and all creatures are wiped in a reasonable
// distance"). Before every typeset it fills the overlay's frame from sim state that is already encoded (the weapon,
// the shared cooldown, health: session.ts overlayFrameInto), so a re-render, a layout change or a restore draws the
// same bomb:
// - at rest it sits one row down in its fixed footprint, as the fist does (typeset/weapon.ts WEAPON_REST);
// - a throw's frames come from the cooldown alone, a throw lighting no muzzle: the fist's blow on the throw's own frame
//   and the 7 after it, at the top of the footprint, then 2 rows down for 4, then rest (WEAPON_KICK), a throw every
//   BOMB_PERIOD_TICKS with fire held;
// - it is never lowered, as no cooldown runs above its period, the longest; and a cooldown another weapon left plays
//   no throw, its frames past the blow's;
// - after a throw that leaves fewer than BOMB_AMMO rounds the rifle takes over, lowered by the cooldown above its own
//   period and rising a row a tick, as after any swap;
// - a throw draws no trace at the hand (its burst's impact mark lies where it burst);
// - a dead player's bomb rests, a throw on the death tick included;
// - every pose shows at 60 Hz, at 30 Hz and at a 3-tick catch-up.
// The pose is read whole: the overlay outside its edge marks, shot cells and balloon cells must equal the weapon
// pass's own frame for exactly one pose and lowering (tests/session/fist-view.test.ts reads the fist so).
//
// Some cases set the rounds or the player's health through a restore (an edited snapshot), as
// tests/session/fist-view.test.ts does.

import { describe, expect, it } from 'vitest';
import { createOverlayBuffer, ROLE, TEXEL_BYTES, type OverlayView } from '../../src/core/cells/buffer.ts';
import { Role } from '../../src/core/cells/roles.ts';
import { createSession } from '../../src/core/dev-formats.ts';
import { parseLevel } from '../../src/core/level/format.ts';
import { createShotView } from '../../src/core/render/contracts.ts';
import type { Session } from '../../src/core/session.ts';
import { IDLE_INTENT, type TickIntent } from '../../src/core/sim/input.ts';
import { createSim, encodeSim, stepSim, type Sim } from '../../src/core/sim/state.ts';
import { AMMO_MAX, BOMB_AMMO, BOMB_PERIOD_TICKS, FIST_PERIOD_TICKS, LAUNCHER_PERIOD_TICKS, RIFLE_PERIOD_TICKS, WARN_TICKS } from '../../src/core/tuning.ts';
import { drawAim } from '../../src/core/typeset/aim.ts';
import type { OverlayFrame } from '../../src/core/typeset/typesetter.ts';
import { createWeaponPass, drawWeapon, WEAPON_KICK, WEAPON_PIECES, WEAPON_REST, weaponSize } from '../../src/core/typeset/weapon.ts';
import { REPLAY_TIMEOUT_MS } from '../determinism/shared.ts';

const PORTRAIT = 'pixel4a-portrait';
const LANDSCAPE = 'pixel4a-landscape';
const intent = (o: Partial<TickIntent>): TickIntent => ({ ...IDLE_INTENT, ...o });
const BOMB = intent({ weapon: 4 });
const FIRE = intent({ fire: 1 });
const THROW = intent({ weapon: 4, fire: 1 });

/** The throw's blow and recoil, in ticks since the throw (WEAPON_KICK[4], the fist's, pinned by tests/typeset/weapon.test.ts). */
const KICK = (): Uint8Array => WEAPON_KICK[4]!;
const blowTicks = (): number => KICK().findIndex((k) => k !== 0);
/** The bomb's pose `since` ticks after its throw. */
const poseAt = (since: number): string => (since < 0 ? 'rest' : since < blowTicks() ? 'blow' : since < KICK().length ? 'recoil' : 'rest');

/** A lit room 12 cells wide and 5 deep inside, the player in its middle row facing east, with `more` things. */
function roomText(more: readonly string[] = []): string {
  const wall = '#'.repeat(14);
  const plan = [wall, ...Array.from({ length: 5 }, () => `#${'.'.repeat(12)}#`), wall];
  const fill = (d: string): string[] => plan.map((r) => [...r].map((c) => (c === '#' ? '0' : d)).join(''));
  return ['#level format=v1 id=bomb-view', '[plan]', ...plan, '[floor]', ...fill('0'), '[ceil]', ...fill('8'), '[light]', ...plan.map((r) => 'z'.repeat(r.length)), '[things]', 'player 1.5 3.5 0', ...more, ''].join('\n');
}
const session = (text: string, layout = PORTRAIT): Session => createSession({ level: text, seed: 1, layout, name: 'bomb-view' });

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
/** AMMO_MAX rounds: a throw every BOMB_PERIOD_TICKS with fire held, for the whole of every case. */
const stocked = (text: string): Session =>
  sessionWith(text, (sim) => {
    sim.act.ammo = AMMO_MAX;
  });

const NO_SHOTS = createShotView(0);
/** The overlay cells no weapon pass draws: the shot marks and a burst's BOOM balloon (render/boom-look.ts). */
const NOT_WEAPON: ReadonlySet<number> = new Set([Role.shotTrace, Role.shotImpact, Role.boom]);

/** The overlay the weapon and aim passes draw for `f` on a cols × rows grid (no edge marks, no shots). */
function passes(cols: number, rows: number, f: Omit<OverlayFrame, 'shots'>): Uint8Array {
  const ov = createOverlayBuffer(cols, rows);
  const v: OverlayFrame = { ...f, shots: NO_SHOTS };
  drawWeapon(createWeaponPass(), ov, v);
  drawAim(ov, v);
  return ov.gpu;
}

/** The overlay without its edge marks (Role.marker texels), its shot cells and its balloon cells: the weapon and the aim mark. */
function own(ov: OverlayView): Uint8Array {
  const out = Uint8Array.from(ov.gpu);
  for (let i = 0; i < out.length; i += TEXEL_BYTES) if (out[i + ROLE] === Role.marker || NOT_WEAPON.has(out[i + ROLE]!)) out.fill(0, i, i + TEXEL_BYTES);
  return out;
}

/** Each weapon's poses, by a sinceShot that draws it: the guns' kick rows and rest; the fist's and the bomb's blow, recoil and rest. */
function poses(weapon: number): readonly { readonly name: string; readonly since: number }[] {
  if (weapon === 1) return [{ name: 'kick1', since: 0 }, { name: 'rest', since: -1 }];
  if (weapon === 2) return [{ name: 'kick2', since: 0 }, { name: 'kick1', since: 2 }, { name: 'rest', since: -1 }];
  const blow = WEAPON_KICK[weapon]!.findIndex((k) => k !== 0);
  return [{ name: 'blow', since: 0 }, { name: 'recoil', since: blow }, { name: 'rest', since: -1 }];
}

interface Drawn {
  readonly weapon: number;
  readonly pose: string;
  /** Rows the weapon is lowered by. */
  readonly drop: number;
}

/**
 * The weapon the session's overlay draws, read whole: the weapon in hand, and the one pose and lowering (0 to h − 2
 * rows) whose weapon-pass frame equals the overlay outside its edge marks, shot cells and balloon cells.
 */
function drawn(s: Session): Drawn {
  const { cols, rows } = s.layout;
  const weapon = s.state().player.weapon;
  const h = WEAPON_PIECES[weapon]![weaponSize(cols, rows)]!.h;
  const got = Buffer.from(own(s.overlay));
  const found: Drawn[] = [];
  for (const { name, since } of poses(weapon)) {
    for (let wait = 0; wait <= h - 2; wait++) {
      const want = passes(cols, rows, { weapon, sinceShot: since, wait, aim: 1 });
      for (let i = 0; i < want.length; i += TEXEL_BYTES) if (NOT_WEAPON.has(s.overlay.gpu[i + ROLE]!)) want.fill(0, i, i + TEXEL_BYTES);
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
/** A weapon's height at the portrait preset (60 × 65): a lowering is at most h − 2 rows. */
const heightOf = (weapon: number): number => WEAPON_PIECES[weapon]![weaponSize(60, 65)]!.h;

describe('the bomb at rest, and a throw’s frames from the cooldown alone', () => {
  it('4 draws the bomb at rest, one row down in its footprint as the fist rests; held fire throws every BOMB_PERIOD_TICKS: the blow on the throw’s frame and the 7 after it, the recoil for 4, then rest; never lowered', () => {
    expect(WEAPON_REST[4], 'one row down at rest, as the fist').toBe(WEAPON_REST[3]);
    expect([blowTicks(), KICK().length - blowTicks()], 'the fist’s blow, 8 ticks up then 4 down').toEqual([8, 4]);
    const s = stocked(roomText());
    expect(s.layout).toMatchObject({ cols: 60, rows: 65 });
    const got = frames(s, 3 * BOMB_PERIOD_TICKS + 20, (t) => (t === 1 ? BOMB : FIRE));
    expect(got.get(0)).toEqual({ weapon: 1, pose: 'rest', drop: 0 });
    expect(got.get(1)).toEqual({ weapon: 4, pose: 'rest', drop: 0 });
    for (const t of range(2, 3 * BOMB_PERIOD_TICKS + 20)) expect(got.get(t), `tick ${t}`).toEqual({ weapon: 4, pose: poseAt((t - 2) % BOMB_PERIOD_TICKS), drop: 0 });
    expect(s.state().player.ammo).toBe(AMMO_MAX - 4 * BOMB_AMMO);
  });

  it('a throw lights no muzzle and draws no trace or streak: no Role.shotTrace cell on any frame; the bare sim’s muzzle count stays 0', () => {
    const s = stocked(roomText());
    const text = roomText();
    const lv = parseLevel(text);
    if (!lv.ok) throw new Error(lv.reason);
    const bare = createSim(lv.level, 1);
    bare.act.ammo = AMMO_MAX;
    const traces = (x: Session): number => {
      let k = 0;
      for (let i = 0; i < x.overlay.gpu.length; i += TEXEL_BYTES) if (x.overlay.gpu[i + ROLE] === Role.shotTrace) k++;
      return k;
    };
    for (let t = 1; t <= 2 * BOMB_PERIOD_TICKS; t++) {
      const x = t === 1 ? BOMB : FIRE;
      s.step(x, { render: 'every' });
      stepSim(bare, x);
      expect(traces(s), `tick ${t}`).toBe(0);
      expect(bare.lights.muzzle, `tick ${t}`).toBe(0);
      if (t === 2 || t === 2 + BOMB_PERIOD_TICKS) expect(s.state().player.shot, `tick ${t}: the throw`).toBe(4);
    }
  });

  it.each([
    ['a launcher shot', intent({ weapon: 2, fire: 1 }), LAUNCHER_PERIOD_TICKS],
    ['a rifle shot', FIRE, RIFLE_PERIOD_TICKS],
    ['a strike', intent({ weapon: 3, fire: 1 }), FIST_PERIOD_TICKS],
  ] as const)('after %s, then 4: the bomb rests, never lowered and never in its blow, while that cooldown drains; its first throw, the tick it runs out, plays the blow', (_, first, period) => {
    const s = stocked(roomText());
    const got = frames(s, 60, (t) => (t === 1 ? first : t === 2 ? BOMB : FIRE));
    const free = 1 + period;
    for (const t of range(2, free - 1)) expect(got.get(t), `tick ${t}`).toEqual({ weapon: 4, pose: 'rest', drop: 0 });
    expect(got.get(free)).toEqual({ weapon: 4, pose: 'blow', drop: 0 });
  });
});

describe('after a throw that leaves fewer than BOMB_AMMO rounds: the rifle', () => {
  it('from 30 rounds: the throw’s frame plays the blow; from the next frame the rifle, lowered by the cooldown above its period and rising a row a tick to rest', () => {
    const s = sessionWith(roomText(), (sim) => {
      sim.act.ammo = 30;
    });
    const got = frames(s, BOMB_PERIOD_TICKS + 10, (t) => (t === 1 ? BOMB : t === 2 ? FIRE : IDLE_INTENT));
    expect(got.get(2)).toEqual({ weapon: 4, pose: 'blow', drop: 0 });
    expect(s.state().player.ammo).toBe(30 - BOMB_AMMO);
    const H = heightOf(1);
    // The cooldown after tick t is BOMB_PERIOD_TICKS − (t − 2); the rifle is lowered by what runs above its period.
    for (const t of range(3, BOMB_PERIOD_TICKS + 10)) expect(got.get(t), `tick ${t}`).toEqual({ weapon: 1, pose: 'rest', drop: Math.min(H - 2, Math.max(0, BOMB_PERIOD_TICKS + 2 - t - RIFLE_PERIOD_TICKS)) });
    expect(got.get(3)!.drop).toBe(H - 2);
  });
});

describe('a dead player’s bomb rests', () => {
  // A gunner a cell ahead facing the player: it warns from tick 1 and its shot lands on tick 1 + WARN_TICKS. The bomb in
  // hand from tick 1, fire on that tick only: the throw (step 3) comes before the shot (step 7).
  const SHOT = 1 + WARN_TICKS;
  const text = roomText(['gunner 2.4 3.5 180']);
  const at = (t: number): TickIntent => (t === 1 ? BOMB : t === SHOT ? FIRE : IDLE_INTENT);

  it('at 1 health, thrown on its death tick: the throw goes, and the death frame and every frame after draw the bomb at rest', () => {
    const s = sessionWith(text, (sim) => {
      sim.act.health = 1;
    });
    const got = frames(s, SHOT + 20, at);
    expect(s.state().player.alive).toBe(false);
    expect(s.state().player.fireCooldown).toBe(BOMB_PERIOD_TICKS);
    for (const t of range(1, SHOT + 20)) expect(got.get(t), `tick ${t}`).toEqual({ weapon: 4, pose: 'rest', drop: 0 });
  });

  it('control: alive (full health), the same throw draws its blow on that frame', () => {
    const s = session(text);
    const got = frames(s, SHOT + 1, at);
    expect(s.state().player.alive).toBe(true);
    expect(got.get(SHOT)).toEqual({ weapon: 4, pose: 'blow', drop: 0 });
  });
});

describe('every pose at every cadence', () => {
  it.each([
    ['30 Hz, the typesets on even ticks', 2, 0],
    ['30 Hz, the typesets on odd ticks', 2, 1],
    ['a 3-tick catch-up', 3, 0],
  ] as const)('%s: each throw shows its blow, its recoil and its rest', (_, every, phase) => {
    const s = stocked(roomText());
    const xs = [BOMB, ...Array<TickIntent>(4 * BOMB_PERIOD_TICKS).fill(FIRE)];
    const seen = new Map<number, string>();
    let i = 0;
    while (i < xs.length) {
      const n = i === 0 && phase === 1 ? 1 : every;
      s.step(xs.slice(i, i + n), { render: 'last' });
      i += n;
      seen.set(s.tick, drawn(s).pose);
    }
    // Throws on ticks 2, 2 + BOMB_PERIOD_TICKS, ...: each one's typesets in its period.
    let throws = 0;
    for (let k = 2; k + BOMB_PERIOD_TICKS <= xs.length; k += BOMB_PERIOD_TICKS) {
      const shown = new Set([...seen].filter(([t]) => t >= k && t < k + BOMB_PERIOD_TICKS).map(([, p]) => p));
      expect([...shown].sort(), `the throw on tick ${k}`).toEqual(['blow', 'recoil', 'rest']);
      throws++;
    }
    expect(throws).toBeGreaterThanOrEqual(3);
  });
});

describe('the same bomb on a re-render, a layout change or a restore', () => {
  // Two Sessions, a restore and two golden frames a tick for 150 ticks: a replay's length of work, timed as one.
  it('a twin restored at every tick of a stream of throws, bursts, swaps and shots draws the same frame, and the next one', { timeout: REPLAY_TIMEOUT_MS }, () => {
    // Tick 1 a throw, fire held to 30 (it bursts on 40); 31-60 the rifle, lowered by the throw's cooldown; 61-80 the
    // rifle, fire held; 81-90 the launcher, fire on 85; then the bomb, fire every third tick: thrown again once the
    // launcher's cooldown runs out.
    const text = roomText(['gunner 9.5 1.5 0', 'spitter 10.5 5.5 0']);
    const script = (t: number): TickIntent => {
      if (t <= 30) return THROW;
      if (t <= 60) return intent({ weapon: 1 });
      if (t <= 80) return intent({ weapon: 1, fire: 1 });
      if (t <= 90) return intent({ weapon: 2, fire: t === 85 ? 1 : 0 });
      return intent({ weapon: 4, fire: t % 3 === 0 ? 1 : 0 });
    };
    const a = stocked(text);
    const b = stocked(text);
    const seen = new Set<string>();
    for (let t = 1; t <= 150; t++) {
      b.restore(a.snapshot());
      expect(b.frame('golden'), `restored at tick ${a.tick}`).toBe(a.frame('golden'));
      a.step(script(t), { render: 'every' });
      b.step(script(t), { render: 'every' });
      expect(b.frame('golden'), `tick ${a.tick}`).toBe(a.frame('golden'));
      const d = drawn(a);
      seen.add(`${d.weapon} ${d.pose}${d.drop > 0 ? ' lowered' : ''}`);
    }
    for (const p of ['4 blow', '4 recoil', '4 rest', '1 kick1', '1 rest lowered', '2 kick2']) expect(seen.has(p), p).toBe(true);
    expect(seen.has('4 rest lowered'), 'the bomb is never lowered').toBe(false);
  });

  it('setOptions and setLayout away and back redraw the same overlay, in the blow', () => {
    const s = stocked(roomText());
    s.step([BOMB, FIRE], { render: 'every' });
    expect(drawn(s)).toEqual({ weapon: 4, pose: 'blow', drop: 0 });
    const before = Buffer.from(s.overlay.gpu);
    s.setOptions({ mono: true, reducedMotion: true, reducedFlash: true });
    expect(Buffer.from(s.overlay.gpu).equals(before), 'setOptions').toBe(true);
    s.setOptions({ mono: false, reducedMotion: false, reducedFlash: false });
    s.setLayout(LANDSCAPE);
    expect(drawn(s)).toMatchObject({ weapon: 4, pose: 'blow' });
    s.setLayout(PORTRAIT);
    expect(Buffer.from(s.overlay.gpu).equals(before), 'setLayout away and back').toBe(true);
  });
});
