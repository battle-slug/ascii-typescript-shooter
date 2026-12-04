// The fist, weapon 3 (sim/actors.ts playerFire; origin R24, at the user's
// request: "a melee attack (use a fist, moving during a strike)"). Fire with
// the fist in hand strikes, behind the guns' own gate (fire held, the shared
// cooldown run out, the player alive):
// - the blow lands at once, in step 3 of the strike's own tick, on the
//   creature the rifle would hit (aimTarget: the nearest live one in front
//   within its radius of the aim line, in sight from the eye to its
//   mid-height), when its distance along the aim is at most FIST_REACH, for
//   FIST_DAMAGE through damageCreature: a creature it hurts is alerted, and
//   one it kills leaves its drop where it fell;
// - a strike sets the shared cooldown to FIST_PERIOD_TICKS and the strike bit,
//   whether the blow lands or not, so held fire strikes once every
//   FIST_PERIOD_TICKS; a gun's shot clears the bit;
// - it costs no ammo, writes no shot report (no trace, no impact), lights no
//   muzzle and makes no noise, so it works the same at 0 rounds;
// - the player keeps walking and turning: stepPlayer runs before playerFire on
//   every tick, and a strike touches no movement.
// The weapon byte (u8 @16 of the combat header) takes 3 and the strike bit is
// bit 9 of its u16 @18 (tests/sim/combat-bytes.test.ts), so a restore mid-strike
// runs on as the run. The selection, the refusal of 2 and the automatic switch
// with the fist in hand are tests/sim/auto-switch.test.ts's.
//
// Some cases set a creature's health or the player's, or the weapon, by hand,
// as the sim tests set the player's numbers, to script a blow at a chosen
// moment; creatures are placed to the thousandth of a cell for a chosen reach.

import { describe, expect, it } from 'vitest';
import type { Level } from '../../src/core/level/format.ts';
import { ACTOR_HEADER_BYTES, CreatureState } from '../../src/core/sim/actors.ts';
import { IDLE_INTENT, type TickIntent } from '../../src/core/sim/input.ts';
import { createSim, creatureByteOffset, decodeSimInto, encodeSim, simHash, stepSim, type Sim } from '../../src/core/sim/state.ts';
import {
  AMMO_DROP,
  CREATURE_KEEP_GAP,
  CREATURE_RADIUS,
  FIST_DAMAGE,
  FIST_PERIOD_TICKS,
  FIST_REACH,
  GUNNER_HEALTH,
  KEY_TURN_BAM_PER_TICK,
  LAUNCHER_AMMO,
  LAUNCHER_PERIOD_TICKS,
  NOISE_RANGE,
  PLAYER_MAX_HEALTH,
  PLAYER_RADIUS,
  PLAYER_START_AMMO,
  RIFLE_AMMO,
  RIFLE_PERIOD_TICKS,
  SPITTER_HEALTH,
  WARN_TICKS,
} from '../../src/core/tuning.ts';
import { level } from '../render/scene.ts';

const intent = (o: Partial<TickIntent>): TickIntent => ({ ...IDLE_INTENT, ...o });
const FIST = intent({ weapon: 3 });
const STRIKE = intent({ weapon: 3, fire: 1 });
const FIRE = intent({ fire: 1 });
const TOGGLE = intent({ toggleImmortal: 1 });
const run = (s: Sim, n: number, i: TickIntent = IDLE_INTENT): void => {
  for (let t = 0; t < n; t++) stepSim(s, i);
};

/** An open room, 12 cells wide and `rows` deep inside (x 1-12, y 1-rows). */
const room = (rows: number, things: readonly string[]): Level => {
  const wall = '#'.repeat(14);
  return level({ plan: [wall, ...Array.from({ length: rows }, () => `#${'.'.repeat(12)}#`), wall], things: [...things] });
};
/** A level coordinate (at most 3 decimals). */
const at = (v: number): string => v.toFixed(3);
/** The player in the room's middle row facing east, and `kind` `d` cells ahead on its aim line, facing away (unaware: it never sees the player). */
const ahead = (kind: 'gunner' | 'spitter', d: number, more: readonly string[] = []): Level => room(3, ['player 1.5 2.5 0', `${kind} ${at(1.5 + d)} 2.5 0`, ...more]);
/** Within reach: a tenth of a cell inside FIST_REACH. */
const NEAR = FIST_REACH - 0.1;

/** This tick's shot report, as plain data (tests/sim/shot-report.test.ts). */
const report = (s: Sim): unknown => ({ weapon: s.act.shotWeapon, target: s.act.shotTarget, slot: s.act.shotSlot, at: [...s.act.shotAt], ends: s.act.endN });
const NO_REPORT = { weapon: 0, target: -1, slot: -1, at: [0, 0, 0, 0, 0], ends: 0 };

describe('the blow: at once, on the aimed creature within FIST_REACH, for FIST_DAMAGE', () => {
  it.each([
    ['gunner', GUNNER_HEALTH, PLAYER_START_AMMO],
    ['spitter', SPITTER_HEALTH, PLAYER_START_AMMO],
    ['gunner', GUNNER_HEALTH, 0],
    ['spitter', SPITTER_HEALTH, 0],
  ] as const)('fire held with the fist from tick 1: a %s (%i health) falls to one blow every FIST_PERIOD_TICKS, each landing on its strike’s own tick, the last on its death tick; at %i rounds, none spent', (kind, health, rounds) => {
    const s = createSim(ahead(kind, NEAR), 1);
    s.act.ammo = rounds;
    s.act.immortal = 1;
    // A gunner falls to 2 blows and a spitter to 3 at today's tuning (tests/tuning.test.ts pins it).
    const blows = Math.ceil(health / FIST_DAMAGE);
    const strikes = Array.from({ length: blows }, (_, k) => 1 + k * FIST_PERIOD_TICKS);
    const kill = strikes[blows - 1]!;
    const hp: number[] = [];
    const states: number[] = [];
    for (let t = 1; t <= kill + FIST_PERIOD_TICKS; t++) {
      stepSim(s, STRIKE);
      hp[t] = s.act.cHealth[0]!;
      states[t] = s.act.cState[0]!;
      expect(s.act.ammo, `tick ${t}: no ammo spent`).toBe(rounds);
    }
    for (let t = 1; t <= kill + FIST_PERIOD_TICKS; t++) {
      const landed = strikes.filter((k) => k <= t).length;
      expect(hp[t], `tick ${t}`).toBe(health - landed * FIST_DAMAGE);
      expect(states[t] === CreatureState.dead, `tick ${t}: dead`).toBe(t >= kill);
    }
    expect(hp[kill]).toBeLessThanOrEqual(0);
    expect(hp[kill - 1]).toBeGreaterThan(0);
  });

  it('the blow lands in its strike’s own tick, and the creature it hurts is alerted', () => {
    const s = createSim(ahead('gunner', NEAR), 1);
    run(s, 5, FIST);
    expect([s.act.cHealth[0], s.act.cState[0]]).toEqual([GUNNER_HEALTH, CreatureState.unaware]);
    stepSim(s, FIRE);
    expect(s.act.cHealth[0]).toBe(GUNNER_HEALTH - FIST_DAMAGE);
    expect(s.act.cState[0]).not.toBe(CreatureState.unaware);
  });

  it(`reach: a creature ${at(FIST_REACH - 0.01)} along the aim is hit, one ${at(FIST_REACH + 0.01)} along it missed and left unaware`, () => {
    for (const [d, hit] of [
      [FIST_REACH - 0.01, true],
      [FIST_REACH + 0.01, false],
    ] as const) {
      const s = createSim(ahead('gunner', d), 1);
      stepSim(s, STRIKE);
      expect(s.act.cHealth[0], `at ${d}`).toBe(hit ? GUNNER_HEALTH - FIST_DAMAGE : GUNNER_HEALTH);
      expect(s.act.cState[0] === CreatureState.unaware, `at ${d}: unaware`).toBe(!hit);
    }
  });

  it('the reach is the distance along the aim: a creature 0.2 off the aim line, a hundredth inside FIST_REACH along it, is hit though its centre is farther than FIST_REACH', () => {
    const s = createSim(room(3, ['player 1.5 2.5 0', `gunner ${at(1.5 + FIST_REACH - 0.01)} 2.7 0`]), 1);
    const b = s.act.cBody[0]!;
    expect(Math.hypot(b.x - 1.5, b.y - 2.5)).toBeGreaterThan(FIST_REACH);
    stepSim(s, STRIKE);
    expect(s.act.cHealth[0]).toBe(GUNNER_HEALTH - FIST_DAMAGE);
  });

  it('a creature within reach behind a wall corner, out of sight, is missed (control: the corner open, it is hit)', () => {
    // The player in cell (1, 2) faces north-east at a gunner in cell (2, 1), 0.81 along the aim; the line from the eye
    // to its mid-height crosses cell (2, 2), the corner.
    for (const [corner, hit] of [
      ['#', false],
      ['.', true],
    ] as const) {
      const s = createSim(level({ plan: ['######', '#....#', `#.${corner}..#`, '######'], things: ['player 1.7 2.3 315', 'gunner 2.3 1.75 315'] }), 1);
      stepSim(s, STRIKE);
      expect(s.act.cHealth[0], `corner '${corner}'`).toBe(hit ? GUNNER_HEALTH - FIST_DAMAGE : GUNNER_HEALTH);
      expect(s.act.cState[0] === CreatureState.unaware, `corner '${corner}': unaware`).toBe(!hit);
    }
  });

  it('of two creatures on the aim line, both within reach, the nearer is struck and the farther left unhurt and unaware', () => {
    // Each 0.25 off the line, on either side, apart from each other and the player.
    const s = createSim(room(3, ['player 1.5 2.5 0', 'gunner 2.05 2.25 0', 'gunner 2.45 2.75 0']), 1);
    const along = s.act.cBody.map((b) => b.x - 1.5);
    expect(along[0]).toBeLessThan(along[1]!);
    expect(along[1]).toBeLessThanOrEqual(FIST_REACH);
    stepSim(s, STRIKE);
    expect([s.act.cHealth[0], s.act.cHealth[1]]).toEqual([GUNNER_HEALTH - FIST_DAMAGE, GUNNER_HEALTH]);
    expect(s.act.cState[1]).toBe(CreatureState.unaware);
  });

  it('a creature that came at the player stops within reach: the fist, fire held, kills a gunner that warned, shot and chased, the player never moving', () => {
    // FIST_REACH covers a chasing creature's stop, its radius and the player's and CREATURE_KEEP_GAP off.
    expect(FIST_REACH).toBeGreaterThanOrEqual(CREATURE_RADIUS + PLAYER_RADIUS + CREATURE_KEEP_GAP);
    // Immortal mode, so its shots land and lower nothing.
    const s = createSim(room(3, ['player 1.5 2.5 0', 'gunner 6.5 2.5 180']), 1);
    const p = { ...s.player.body };
    const blows: { tick: number; along: number }[] = [];
    let shots = 0;
    let closest = Infinity;
    stepSim(s, TOGGLE);
    for (let t = 2; t <= 600 && s.act.cState[0] !== CreatureState.dead; t++) {
      const before = s.act.cHealth[0]!;
      // Where it stood when the blow landed (step 3; it moves later in the tick).
      const along = s.act.cBody[0]!.x - p.x;
      stepSim(s, STRIKE);
      if (blows.length === 0) shots += s.act.hitN;
      closest = Math.min(closest, Math.hypot(s.act.cBody[0]!.x - p.x, s.act.cBody[0]!.y - p.y));
      if (s.act.cHealth[0]! < before) blows.push({ tick: s.tick, along });
    }
    expect(s.act.cState[0]).toBe(CreatureState.dead);
    expect(shots, 'it shot the player before the first blow').toBeGreaterThan(0);
    expect(blows).toHaveLength(Math.ceil(GUNNER_HEALTH / FIST_DAMAGE));
    expect(blows[1]!.tick - blows[0]!.tick).toBe(FIST_PERIOD_TICKS);
    for (const b of blows) expect(b.along, `the blow on tick ${b.tick}`).toBeLessThanOrEqual(FIST_REACH);
    expect(closest).toBeGreaterThanOrEqual(PLAYER_RADIUS + CREATURE_RADIUS - 1e-9);
    expect([s.player.body.x, s.player.body.y, s.act.health]).toEqual([p.x, p.y, PLAYER_MAX_HEALTH]);
  });
});

describe('a strike, landed or not: the shared cooldown and the strike bit, nothing else', () => {
  it('a miss swings all the same: the cooldown at FIST_PERIOD_TICKS and the strike bit set; no ammo, no shot report, no muzzle light', () => {
    const s = createSim(room(3, ['player 1.5 2.5 0']), 1);
    expect([s.act.fireCooldown, s.act.struck]).toEqual([0, 0]);
    stepSim(s, STRIKE);
    expect([s.act.weapon, s.act.fireCooldown, s.act.struck, s.act.ammo]).toEqual([3, FIST_PERIOD_TICKS, 1, PLAYER_START_AMMO]);
    expect(report(s)).toEqual(NO_REPORT);
    expect(s.lights.muzzle).toBe(0);
  });

  it('a landed blow: no shot report and no muzzle light either; the creature only is hurt', () => {
    const s = createSim(ahead('gunner', NEAR), 1);
    stepSim(s, STRIKE);
    expect(s.act.cHealth[0]).toBe(GUNNER_HEALTH - FIST_DAMAGE);
    expect(report(s)).toEqual(NO_REPORT);
    expect([s.lights.muzzle, s.act.ammo, s.act.struck]).toEqual([0, PLAYER_START_AMMO, 1]);
    for (let t = 0; t < FIST_PERIOD_TICKS; t++) {
      stepSim(s, FIRE);
      expect(s.lights.muzzle, `tick ${s.tick}`).toBe(0);
    }
  });

  it(`no noise: an unaware creature 3 cells off, well within NOISE_RANGE (${NOISE_RANGE}), stays unaware through strikes that miss; control: one rifle shot wakes it`, () => {
    const things = ['player 1.5 2.5 0', 'gunner 4.5 1.5 0'];
    const s = createSim(room(3, things), 1);
    run(s, 4 * FIST_PERIOD_TICKS, STRIKE);
    expect(s.act.cState[0]).toBe(CreatureState.unaware);
    expect(s.act.cHealth[0]).toBe(GUNNER_HEALTH);
    const rifle = createSim(room(3, things), 1);
    stepSim(rifle, FIRE);
    expect(rifle.act.cState[0]).not.toBe(CreatureState.unaware);
  });

  it('held fire strikes once every FIST_PERIOD_TICKS, from its first tick: the cooldown counts down between, the bit stays set', () => {
    const s = createSim(room(3, ['player 1.5 2.5 0']), 1);
    const struck: number[] = [];
    for (let t = 1; t <= 5 * FIST_PERIOD_TICKS; t++) {
      stepSim(s, STRIKE);
      if (s.act.fireCooldown === FIST_PERIOD_TICKS) struck.push(t);
      expect(s.act.struck, `tick ${t}`).toBe(1);
      expect(s.act.fireCooldown, `tick ${t}`).toBe(FIST_PERIOD_TICKS - ((t - 1) % FIST_PERIOD_TICKS));
    }
    expect(struck).toEqual(Array.from({ length: 5 }, (_, k) => 1 + k * FIST_PERIOD_TICKS));
    expect(s.act.ammo).toBe(PLAYER_START_AMMO);
  });

  it('a dead player cannot strike: the fist in hand, fire held, no cooldown, no bit, no blow', () => {
    const s = createSim(ahead('gunner', NEAR), 1);
    s.act.weapon = 3;
    s.act.health = 0;
    run(s, 2 * FIST_PERIOD_TICKS, STRIKE);
    expect([s.act.fireCooldown, s.act.struck, s.act.cHealth[0]]).toEqual([0, 0, GUNNER_HEALTH]);
  });

  it.each([
    ['the rifle', 1, RIFLE_PERIOD_TICKS, RIFLE_AMMO],
    ['the launcher', 2, LAUNCHER_PERIOD_TICKS, LAUNCHER_AMMO],
  ] as const)('a gun’s shot clears the bit: %s, selected after a strike with fire held, fires once the shared cooldown runs out, and the bit is 0 from that shot', (_, weapon, period, cost) => {
    const s = createSim(room(3, ['player 1.5 2.5 0']), 1);
    stepSim(s, STRIKE);
    for (let t = 2; t <= FIST_PERIOD_TICKS; t++) {
      stepSim(s, intent({ weapon, fire: 1 }));
      expect([s.act.weapon, s.act.struck, s.act.shotWeapon], `tick ${t}`).toEqual([weapon, 1, 0]);
    }
    stepSim(s, FIRE);
    expect([s.act.shotWeapon, s.act.struck, s.act.fireCooldown, s.act.ammo]).toEqual([weapon, 0, period, PLAYER_START_AMMO - cost]);
  });

  it('a gun that does not fire leaves the bit: the rifle at 0 rounds, fire held, after a strike', () => {
    const s = createSim(room(3, ['player 1.5 2.5 0']), 1);
    s.act.ammo = 0;
    stepSim(s, STRIKE);
    run(s, 3 * FIST_PERIOD_TICKS, intent({ weapon: 1, fire: 1 }));
    expect([s.act.weapon, s.act.struck, s.act.ammo]).toEqual([1, 1, 0]);
  });

  it('a kill by the fist leaves AMMO_DROP rounds where the creature fell, taken by walking over it', () => {
    const s = createSim(ahead('gunner', NEAR), 1);
    s.act.cHealth[0] = FIST_DAMAGE;
    stepSim(s, STRIKE);
    expect(s.act.cState[0]).toBe(CreatureState.dead);
    const b = s.act.cBody[0]!;
    expect([s.act.dX[0], s.act.dY[0], s.act.cDrop[0]]).toEqual([b.x, b.y, 0]);
    let t = 0;
    while (s.act.cDrop[0] === 0 && t++ < 60) stepSim(s, intent({ move: 1 }));
    expect(s.act.cDrop[0]).toBe(1);
    expect(s.act.ammo).toBe(PLAYER_START_AMMO + AMMO_DROP);
  });
});

describe('the blow and the creatures’ attacks on one tick', () => {
  // A gunner within reach, facing the player: it sees the player on tick 1 and warns, and its shot lands on the tick the
  // run without a strike finds (1 + WARN_TICKS). The fist strikes on that tick only, in step 3, before the shot lands in
  // step 7.
  const warned = (): Level => room(3, ['player 1.5 2.5 0', `gunner ${at(1.5 + NEAR)} 2.5 180`]);
  /** The fist selected on tick 1, fire on tick `t` only. */
  const strikeOn = (t: number) => (k: number): TickIntent => (k === 0 ? FIST : k + 1 === t ? FIRE : IDLE_INTENT);
  /** The tick the gunner's shot lands with no strike. */
  function shotTick(): number {
    const s = createSim(warned(), 1);
    for (let t = 1; t < 100; t++) {
      stepSim(s, t === 1 ? FIST : IDLE_INTENT);
      if (s.act.hurtN > 0) return t;
    }
    throw new Error('the gunner never shot');
  }

  it('the control: with no strike the gunner’s shot lands on tick 1 + WARN_TICKS', () => {
    expect(shotTick()).toBe(1 + WARN_TICKS);
  });

  it('a killing blow on the tick the warning would land cancels the shot: the gunner dies, the player is unhurt', () => {
    const t = shotTick();
    const s = createSim(warned(), 1);
    s.act.cHealth[0] = FIST_DAMAGE;
    const script = strikeOn(t);
    for (let k = 0; k < t + 30; k++) {
      stepSim(s, script(k));
      if (k + 1 === t) expect(s.act.cState[0], 'dead on the strike’s tick').toBe(CreatureState.dead);
    }
    expect(s.act.health).toBe(PLAYER_MAX_HEALTH);
  });

  it('a blow that does not kill on that tick: the gunner hurt, and its shot lands all the same', () => {
    const t = shotTick();
    const s = createSim(warned(), 1);
    const script = strikeOn(t);
    for (let k = 0; k < t; k++) stepSim(s, script(k));
    expect([s.act.cHealth[0], s.act.hurtN]).toEqual([GUNNER_HEALTH - FIST_DAMAGE, 1]);
  });

  it('a strike on the player’s death tick lands: at 1 health, the blow on the tick the shot lands hurts the gunner, and the player dies on it', () => {
    const t = shotTick();
    const s = createSim(warned(), 1);
    s.act.health = 1;
    const script = strikeOn(t);
    for (let k = 0; k < t; k++) {
      stepSim(s, script(k));
      if (k + 1 < t) expect(s.act.health, `tick ${k + 1}`).toBe(1);
    }
    expect(s.act.health).toBeLessThanOrEqual(0);
    expect([s.act.cHealth[0], s.act.struck, s.act.fireCooldown]).toEqual([GUNNER_HEALTH - FIST_DAMAGE, 1, FIST_PERIOD_TICKS]);
    // Dead: the cooldown freezes with the strike's, and fire strikes no more.
    run(s, 2 * FIST_PERIOD_TICKS, FIRE);
    expect([s.act.cHealth[0], s.act.fireCooldown]).toEqual([GUNNER_HEALTH - FIST_DAMAGE, FIST_PERIOD_TICKS]);
  });
});

describe('never rooted: the player walks and turns through every strike', () => {
  // W and ArrowLeft held: the player walks a circle (KEY_TURN_BAM_PER_TICK left a tick), the fist striking every
  // FIST_PERIOD_TICKS, through unaware gunners standing on its path, some of them within reach of a strike. Immortal
  // mode, so the gunners it wakes cannot kill it.
  const CIRCLE = (): Level => {
    const wall = '#'.repeat(18);
    const gunners = ['gunner 10.433 7.43 90', 'gunner 10.03 4.5 300', 'gunner 7.15 4.15 200', 'gunner 6.35 6.9 120', 'gunner 8.1 8.55 0'];
    return level({ plan: [wall, ...Array.from({ length: 12 }, () => `#${'.'.repeat(16)}#`), wall], things: ['player 8.5 8.5 0', ...gunners] });
  };
  const walk = (fire: 0 | 1) => (k: number): TickIntent => (k === 0 ? TOGGLE : intent({ weapon: 3, move: 1, turnBam: -KEY_TURN_BAM_PER_TICK, fire }));

  it('with the fist and fire held, the position and yaw on every tick, strike ticks included, equal a twin’s that never fires', () => {
    const a = createSim(CIRCLE(), 1);
    const b = createSim(CIRCLE(), 1);
    const strikes: number[] = [];
    let blows = 0;
    for (let k = 0; k < 360; k++) {
      const hp = [...a.act.cHealth];
      stepSim(a, walk(1)(k));
      stepSim(b, walk(0)(k));
      if (a.act.fireCooldown === FIST_PERIOD_TICKS) strikes.push(a.tick);
      if (a.act.cHealth.some((h, i) => h < hp[i]!)) blows++;
      const pa = a.player.body;
      const pb = b.player.body;
      expect([pa.x, pa.y, pa.z, a.player.yaw], `tick ${a.tick}`).toEqual([pb.x, pb.y, pb.z, b.player.yaw]);
    }
    expect(strikes.length).toBeGreaterThanOrEqual(Math.floor(358 / FIST_PERIOD_TICKS));
    expect(blows, 'blows that landed while walking').toBeGreaterThan(0);
    expect(b.act.fireCooldown).toBe(0);
    // It went round: a full turn and more.
    expect(Math.abs(a.player.body.x - 8.5) + Math.abs(a.player.body.y - 8.5)).toBeLessThan(1);
  });
});

describe('the encoded state: weapon 3 and the strike bit', () => {
  /** Where the combat header starts in encodeSim's output. */
  const header = (s: Sim): number => creatureByteOffset(s, 0) - ACTOR_HEADER_BYTES;

  it('the weapon byte (u8 @16) holds 3 with the fist in hand, and a state with it restores the fist', () => {
    const s = createSim(ahead('gunner', NEAR), 1);
    stepSim(s, FIST);
    const bytes = encodeSim(s);
    expect(bytes[header(s) + 16]).toBe(3);
    const b = createSim(ahead('gunner', NEAR), 1);
    expect(decodeSimInto(b, bytes)).toEqual({ ok: true });
    expect(b.act.weapon).toBe(3);
    expect(encodeSim(b)).toEqual(bytes);
  });

  it('a weapon byte of 0 or 5 is refused (bad weapon), and the sim is untouched; 1 to 4 restore (4 the bomb, tests/sim/bomb.test.ts)', () => {
    const s = createSim(ahead('gunner', NEAR), 1);
    for (const w of [0, 1, 2, 3, 4, 5, 0xff]) {
      const bytes = encodeSim(s);
      bytes[header(s) + 16] = w;
      const b = createSim(ahead('gunner', NEAR), 1);
      const h = simHash(b);
      const r = decodeSimInto(b, bytes);
      if (w >= 1 && w <= 4) {
        expect(r, `weapon ${w}`).toEqual({ ok: true });
        expect(b.act.weapon).toBe(w);
      } else {
        expect(r, `weapon ${w}`).toEqual({ ok: false, reason: 'bad weapon' });
        expect(simHash(b)).toBe(h);
      }
    }
  });

  it('a strike sets bit 9 of the combat header’s u16 @18, and a gun’s shot clears it', () => {
    const s = createSim(room(3, ['player 1.5 2.5 0']), 1);
    const bit = (): number => (new DataView(encodeSim(s).buffer).getUint16(header(s) + 18, true) >> 9) & 1;
    expect(bit()).toBe(0);
    stepSim(s, STRIKE);
    expect(bit()).toBe(1);
    run(s, FIST_PERIOD_TICKS - 1, intent({ weapon: 1 }));
    expect(bit()).toBe(1);
    stepSim(s, FIRE);
    expect(s.act.shotWeapon).toBe(1);
    expect(bit()).toBe(0);
  });

  it('a restore at every tick of a stream of strikes, blows, a kill, swaps and gun shots runs on as the run, hash for hash', () => {
    // Ticks 1-50 the fist, fire held: it kills the gunner within reach (2 blows) and misses after. 51-70 the rifle, fire
    // held: it fires once the strike's cooldown runs out, clearing the bit. 71-80 the launcher, fire on 76; 81-85 the
    // fist, lowered by the launcher's cooldown; then fire every third tick, walking back and forth: strikes again.
    const lv = room(3, ['player 1.5 2.5 0', `gunner ${at(1.5 + NEAR)} 2.5 0`, 'spitter 9.5 1.5 0']);
    const script = (k: number): TickIntent => {
      if (k < 50) return STRIKE;
      if (k < 70) return intent({ weapon: 1, fire: 1 });
      if (k < 80) return intent({ weapon: 2, fire: k === 75 ? 1 : 0 });
      if (k < 85) return FIST;
      return intent({ fire: k % 3 === 0 ? 1 : 0, move: k % 40 < 20 ? 1 : -1 });
    };
    const a = createSim(lv, 1);
    const b = createSim(lv, 1);
    const seen = new Set<string>();
    for (let k = 0; k < 200; k++) {
      expect(decodeSimInto(b, encodeSim(a)), `tick ${a.tick}`).toEqual({ ok: true });
      stepSim(a, script(k));
      stepSim(b, script(k));
      expect(simHash(b), `tick ${a.tick}`).toBe(simHash(a));
      seen.add(`${a.act.weapon}:${a.act.struck}:${a.act.shotWeapon}`);
    }
    expect(a.act.cState[0]).toBe(CreatureState.dead);
    // The fist with the bit, the rifle's and the launcher's shots clearing it, and the fist again without it.
    for (const k of ['3:1:0', '1:0:1', '2:0:2', '3:0:0']) expect(seen.has(k), k).toBe(true);
  });
});
