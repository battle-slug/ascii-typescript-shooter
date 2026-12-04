// The refill count, the strike bit and the drops' taken bytes (sim/actors.ts;
// origin R24, at the user's request: a slow refill at 0 ammo, a fist, and ammo
// that killed creatures drop). They sit in actor bytes nothing wrote before, as
// immortal mode's did, so SIM_STATE_VERSION stays 3:
//
// - the combat header's u16 @18: bits 0-8 the refill count, 0 to REFILL_TICKS
//   and 0 whenever ammo is above 0; bit 9 the strike bit, set while the last
//   attack was the fist's; bits 10-15 reserved, 0;
// - each creature record's u8 @37: 1 once the creature's dropped ammo is
//   taken, which only a dead creature's can be.
//
// checkActors refuses any other value ('bad combat state', 'bad creature i
// state'), and decodeSimInto then leaves the sim untouched. decodeActors
// restores them, so a state round-trips, and a state from before them (the
// bytes 0) restores with no count, no strike and no drop taken. In the 8
// replays committed before them they are 0 in every state, so encodeSim,
// simHash and each of those sim columns are unchanged; the dry run
// (tests/replays/dry-run.replay.txt), committed with them, sets each.
//
// The tests set ActorState's fields by hand, so they pin the bytes whatever
// sets the fields.
//
// The bomb (R24, at the user's request) adds no byte either: the weapon byte
// (u8 @16 of the combat header) takes 4 with the bomb in hand, and a
// projectile slot's fromPlayer byte (u8 @1) takes 2 for a bomb in flight. Every
// committed stream that never selects 4 holds neither value, so its states are
// unchanged; checkActors refuses a weapon past 4 and a fromPlayer past 2.

import { describe, expect, it } from 'vitest';
import { parseLevel } from '../../src/core/level/format.ts';
import { expandReplay } from '../../src/core/replay/format.ts';
import { ACTOR_HEADER_BYTES, CREATURE_DROP_AT, CREATURE_STATE_AT, CreatureState, type CreatureStateId } from '../../src/core/sim/actors.ts';
import { IDLE_INTENT, type TickIntent } from '../../src/core/sim/input.ts';
import { createSim, creatureByteOffset, decodeSimInto, encodeSim, SIM_STATE_VERSION, simHash, simStateBytes, stepSim, warnByteRange, type SimDecode, type Sim } from '../../src/core/sim/state.ts';
import { BOMB_AMMO, GUNNER_HEALTH, MAX_PROJECTILES, REFILL_TICKS, RIFLE_DAMAGE, RIFLE_PERIOD_TICKS } from '../../src/core/tuning.ts';
import { level as levelText, replay, REPLAY_TIMEOUT_MS } from '../determinism/shared.ts';
import { level } from '../render/scene.ts';

const FIRE: TickIntent = { ...IDLE_INTENT, fire: 1 };

/** The replays committed before the bytes (tests/replays/): none runs dry, strikes or comes within take range of a death point. */
const REPLAYS = ['crowd-alert', 'door-use', 'lift-ride', 'stress-arena', 'turn-sweep', 'walk-route', 'warn-at-tick-100', 'weapon-switch'] as const;

/** Two gunners on the player's aim line in a room 12 by 3 cells inside (tests/sim/actors.test.ts's rifle room). */
function room() {
  const wall = '#'.repeat(14);
  return level({ plan: [wall, ...Array.from({ length: 3 }, () => `#${'.'.repeat(12)}#`), wall], things: ['player 1.5 2.5 0', 'gunner 6.5 2.5 0', 'gunner 9.5 2.5 0'] });
}

/** The rifle kills gunner 0 (gunner 1, behind it, lives), then the player is set to 0 ammo. */
function afterKill(): Sim {
  const s = createSim(room(), 1);
  for (let t = 0; t < (Math.ceil(GUNNER_HEALTH / RIFLE_DAMAGE) - 1) * RIFLE_PERIOD_TICKS + 1; t++) stepSim(s, FIRE);
  if (s.act.cState[0] !== CreatureState.dead || s.act.cState[1] === CreatureState.dead) throw new Error('want gunner 0 dead and gunner 1 alive');
  s.act.ammo = 0;
  return s;
}

/** afterKill with the three fields set by hand: `count` ticks out of ammo, the strike bit, and gunner 0's drop taken. */
function planted(count: number = REFILL_TICKS, struck: 0 | 1 = 1): Sim {
  const s = afterKill();
  s.act.refillT = count;
  s.act.struck = struck;
  s.act.cDrop[0] = 1;
  return s;
}

/** Where the combat header starts in encodeSim's output. */
const header = (s: Sim): number => creatureByteOffset(s, 0) - ACTOR_HEADER_BYTES;

/** [offset, value] of every byte of encodeSim(s) that differs from `base`. */
function moved(s: Sim, base: Uint8Array): [number, number][] {
  const bytes = encodeSim(s);
  const out: [number, number][] = [];
  for (let i = 0; i < bytes.length; i++) if (bytes[i] !== base[i]) out.push([i, bytes[i] ?? 0]);
  return out;
}

describe('the bytes', () => {
  it('the refill count is bits 0-8 of the combat header’s u16 @18, the strike bit its bit 9, and a taken drop its creature’s u8 @37; each moves only its own bits', () => {
    const base = encodeSim(afterKill());
    const count = afterKill();
    count.act.refillT = REFILL_TICKS;
    const h = header(count);
    expect(moved(count, base)).toEqual([
      [h + 18, REFILL_TICKS & 0xff],
      [h + 19, REFILL_TICKS >> 8],
    ]);
    const struck = afterKill();
    struck.act.struck = 1;
    expect(moved(struck, base)).toEqual([[h + 19, (1 << 9) >> 8]]);
    const taken = afterKill();
    taken.act.cDrop[0] = 1;
    expect(CREATURE_DROP_AT).toBe(37);
    expect(moved(taken, base)).toEqual([[creatureByteOffset(taken, 0) + 37, 1]]);
    const all = planted(REFILL_TICKS, 1);
    expect(new DataView(encodeSim(all).buffer).getUint16(h + 18, true)).toBe(REFILL_TICKS | (1 << 9));
    expect(moved(all, base).map(([i]) => i)).toEqual([h + 18, h + 19, creatureByteOffset(all, 0) + 37]);
  });

  it('the count’s nine bits hold every count up to REFILL_TICKS, and the bytes need no new state version', () => {
    expect(REFILL_TICKS).toBeLessThan(1 << 9);
    expect(SIM_STATE_VERSION).toBe(3);
  });

  it.each([
    [1, 0],
    [255, 1],
    [256, 0],
    [REFILL_TICKS, 1],
  ] as const)('a state with count %i, strike bit %i and gunner 0’s drop taken round-trips, and the run goes on identically', (count, struck) => {
    const a = planted(count, struck);
    const bytes = encodeSim(a);
    const b = createSim(room(), 1);
    expect(decodeSimInto(b, bytes)).toEqual({ ok: true });
    expect([b.act.refillT, b.act.struck, [...b.act.cDrop]]).toEqual([count, struck, [1, 0]]);
    expect(encodeSim(b)).toEqual(bytes);
    for (let t = 0; t < 60; t++) {
      stepSim(a, IDLE_INTENT);
      stepSim(b, IDLE_INTENT);
      expect(simHash(b)).toBe(simHash(a));
    }
  });

  it.each([
    ['1 round', 1],
    ['50 rounds', 50],
  ] as const)('a state with the strike bit and %s in the pool (a fist strike made with rounds) round-trips, and the run goes on identically', (_, ammo) => {
    const a = planted(0, 1);
    a.act.ammo = ammo;
    const bytes = encodeSim(a);
    const b = createSim(room(), 1);
    expect(decodeSimInto(b, bytes)).toEqual({ ok: true });
    expect([b.act.refillT, b.act.struck, b.act.ammo]).toEqual([0, 1, ammo]);
    expect(encodeSim(b)).toEqual(bytes);
    for (let t = 0; t < 60; t++) {
      stepSim(a, IDLE_INTENT);
      stepSim(b, IDLE_INTENT);
      expect(simHash(b)).toBe(simHash(a));
    }
  });

  it('a state from before them (the bytes 0) restores with no count, no strike and no drop taken, even into a sim that had all three', () => {
    const a = planted();
    const old = encodeSim(a);
    const h = header(a);
    old[h + 18] = 0;
    old[h + 19] = 0;
    old[creatureByteOffset(a, 0) + 37] = 0;
    const b = planted();
    expect(decodeSimInto(b, old)).toEqual({ ok: true });
    expect([b.act.refillT, b.act.struck, [...b.act.cDrop]]).toEqual([0, 0, [0, 0]]);
    expect(encodeSim(b)).toEqual(old);
  });
});

describe('the refusals: checkActors names each, and decodeSimInto leaves the sim untouched', () => {
  /** encodeSim(planted()) with the combat header's u16 @18 and the ammo (i32 @8) set. */
  function combat(u16: number, ammo: number): Uint8Array {
    const s = planted();
    const bytes = encodeSim(s);
    const v = new DataView(bytes.buffer);
    v.setUint16(header(s) + 18, u16, true);
    v.setInt32(header(s) + 8, ammo, true);
    return bytes;
  }

  /** encodeSim(planted()) with creature i's @37 set, and its state @36 too when given. */
  function drop(i: number, value: number, state?: CreatureStateId): Uint8Array {
    const s = planted();
    const bytes = encodeSim(s);
    bytes[creatureByteOffset(s, i) + 37] = value;
    if (state !== undefined) bytes[creatureByteOffset(s, i) + CREATURE_STATE_AT] = state;
    return bytes;
  }

  /** decodeSimInto a fresh sim; a refusal must leave it as it was. */
  function decode(bytes: Uint8Array): SimDecode {
    const b = createSim(room(), 1);
    const h = simHash(b);
    const r = decodeSimInto(b, bytes);
    if (!r.ok) expect(simHash(b), 'a refused state leaves the sim untouched').toBe(h);
    return r;
  }

  const BAD_COMBAT = { ok: false, reason: 'bad combat state' };

  it('a count above REFILL_TICKS (control: a count of REFILL_TICKS restores)', () => {
    expect(decode(combat(REFILL_TICKS + 1, 0))).toEqual(BAD_COMBAT);
    expect(decode(combat(0x1ff, 0))).toEqual(BAD_COMBAT);
    expect(decode(combat(REFILL_TICKS, 0))).toEqual({ ok: true });
  });

  it('a count above 0 with ammo above 0 (controls: a count of 1 at 0 ammo, a count of 0 at 1 round, and the strike bit alone with 1 and 50 rounds, the state after a strike with rounds in the pool)', () => {
    expect(decode(combat(1, 1))).toEqual(BAD_COMBAT);
    expect(decode(combat(REFILL_TICKS, 50))).toEqual(BAD_COMBAT);
    expect(decode(combat((1 << 9) | 1, 1))).toEqual(BAD_COMBAT);
    expect(decode(combat(1, 0))).toEqual({ ok: true });
    expect(decode(combat(0, 1))).toEqual({ ok: true });
    // The strike bit is no count: a strike sets it whatever the pool holds, and only a gun's shot clears it.
    expect(decode(combat(1 << 9, 1))).toEqual({ ok: true });
    expect(decode(combat(1 << 9, 50))).toEqual({ ok: true });
  });

  it('a reserved bit, each of bits 10-15 (control: bit 9, the strike bit, restores, alone and with a count)', () => {
    for (let bit = 10; bit < 16; bit++) expect(decode(combat(1 << bit, 0)), `bit ${bit}`).toEqual(BAD_COMBAT);
    expect(decode(combat(1 << 9, 0))).toEqual({ ok: true });
    expect(decode(combat((1 << 9) | REFILL_TICKS, 0))).toEqual({ ok: true });
  });

  it('a dead creature’s @37 above 1 (control: 1 restores)', () => {
    for (const x of [2, 0xff]) expect(decode(drop(0, x)), `@37 = ${x}`).toEqual({ ok: false, reason: 'bad creature 0 state' });
    expect(decode(drop(0, 1))).toEqual({ ok: true });
  });

  it('@37 = 1 on a creature that is not dead, in each live state (control: 0 restores)', () => {
    for (const st of [CreatureState.unaware, CreatureState.alerted, CreatureState.attacking]) {
      expect(decode(drop(1, 1, st)), `state ${st}`).toEqual({ ok: false, reason: 'bad creature 1 state' });
      expect(decode(drop(1, 0, st)), `state ${st}`).toEqual({ ok: true });
    }
  });
});

describe('in the 8 replays committed before them', () => {
  /** The OR of the combat header's @18-19 and every creature's @37 in one encoded state. */
  function scan(s: Sim, bytes: Uint8Array): number {
    const h = header(s);
    let k = (bytes[h + 18] ?? 0) | (bytes[h + 19] ?? 0);
    for (let i = 0; i < s.act.n; i++) k |= bytes[creatureByteOffset(s, i) + 37] ?? 0;
    return k;
  }

  it('the scan sees each field where it lands (control): a count, a count in bit 8, the strike bit and a taken drop', () => {
    const sets: ((s: Sim) => void)[] = [
      (s) => (s.act.refillT = 1),
      (s) => (s.act.refillT = 256),
      (s) => (s.act.struck = 1),
      (s) => (s.act.cDrop[0] = 1),
    ];
    for (const set of sets) {
      const s = afterKill();
      expect(scan(s, encodeSim(s))).toBe(0);
      set(s);
      expect(scan(s, encodeSim(s))).not.toBe(0);
    }
  });

  it.each(REPLAYS)('%s: @18-19 and every creature’s @37 are 0 in every state, tick 0 included, so its sim column stays', { timeout: REPLAY_TIMEOUT_MS }, (name) => {
    const rp = replay(name);
    const parsed = parseLevel(levelText(rp.header.level));
    if (!parsed.ok) throw new Error(parsed.reason);
    const s = createSim(parsed.level, rp.header.seed);
    let states = 1;
    let set = scan(s, encodeSim(s)) === 0 ? 0 : 1;
    for (const x of expandReplay(rp)) {
      stepSim(s, x);
      states++;
      if (scan(s, encodeSim(s)) !== 0) set++;
    }
    expect(states).toBe(rp.ticks + 1);
    expect(set).toBe(0);
  });

  it('the dry run, committed with them (tools/bots/dry-run.ts), sets each, and its bytes are the sim’s on every tick: the count on the ticks it is dry, the strike bit from its first strike to its next rifle shot, and the dim-room gunner’s drop taken from its kill on', { timeout: REPLAY_TIMEOUT_MS }, () => {
    const rp = replay('dry-run');
    const parsed = parseLevel(levelText(rp.header.level));
    if (!parsed.ok) throw new Error(parsed.reason);
    const s = createSim(parsed.level, rp.header.seed);
    const ticks = { dry: 0, counted: 0, struck: [] as number[], taken: [] as number[] };
    let cleared = -1;
    let clearedBy = 0;
    let kill = -1;
    for (const x of expandReplay(rp)) {
      stepSim(s, x);
      const bytes = encodeSim(s);
      const u16 = new DataView(bytes.buffer).getUint16(header(s) + 18, true);
      expect([u16 & 0x1ff, u16 >> 9, bytes[creatureByteOffset(s, 2) + 37]], `tick ${s.tick}`).toEqual([s.act.refillT, s.act.struck, s.act.cDrop[2]]);
      if (s.act.ammo === 0) ticks.dry++;
      if (s.act.refillT > 0) ticks.counted++;
      if (s.act.struck === 1) ticks.struck.push(s.tick);
      else if (ticks.struck.length > 0 && cleared < 0) [cleared, clearedBy] = [s.tick, s.act.shotWeapon];
      if (s.act.cDrop[2] === 1) ticks.taken.push(s.tick);
      if (kill < 0 && s.act.cState[2] === CreatureState.dead) kill = s.tick;
    }
    // The count is above 0 on every dry tick: a live player's spend's tick counts 1, and the refill's lands with rounds.
    expect(ticks.counted).toBe(ticks.dry);
    expect(ticks.dry).toBeGreaterThan(REFILL_TICKS);
    const [first, last] = [ticks.struck[0]!, ticks.struck.at(-1)!];
    expect(ticks.struck).toEqual(Array.from({ length: last - first + 1 }, (_, k) => first + k));
    expect([cleared, clearedBy], 'cleared by the rifle’s shot').toEqual([last + 1, 1]);
    expect(kill).toBeGreaterThan(first);
    expect(ticks.taken).toEqual(Array.from({ length: rp.ticks - kill + 1 }, (_, k) => kill + k));
  });
});

describe('the bomb’s values in bytes that were there: the weapon byte 4, a projectile’s fromPlayer 2', () => {
  /** Where projectile slot k's record starts in encodeSim's output, and each record's size. */
  function projectileAt(s: Sim, k: number): number {
    const [at, len] = warnByteRange(s);
    return at + len + k * PROJECTILE_BYTES;
  }
  /** Each projectile slot's bytes, from the state's size: what follows the slots is the pickups' bytes and the flow field's. */
  const PROJECTILE_BYTES = (() => {
    const s = createSim(room(), 1);
    const [at, len] = warnByteRange(s);
    return (simStateBytes(s) - at - len - s.act.nPickups - s.act.flow.dist.length * 2) / MAX_PROJECTILES;
  })();

  /** room() with the bomb thrown on tick 2 and `fly` more ticks run: autoaim takes gunner 0, at whose feet it bursts on tick 26, killing both. */
  function thrown(fly: number): Sim {
    const s = createSim(room(), 1);
    stepSim(s, { ...IDLE_INTENT, weapon: 4 });
    stepSim(s, FIRE);
    for (let t = 0; t < fly; t++) stepSim(s, IDLE_INTENT);
    return s;
  }

  it('a state with the bomb in hand writes 4 at the combat header’s @16, and one with a bomb in flight 2 at its slot’s @1; no byte more, and SIM_STATE_VERSION stays 3', () => {
    expect(PROJECTILE_BYTES).toBe(64);
    const s = thrown(10);
    const k = s.act.pFromPlayer.indexOf(2);
    expect(s.act.pAlive[k]).toBe(1);
    const bytes = encodeSim(s);
    expect(bytes[header(s) + 16]).toBe(4);
    expect([bytes[projectileAt(s, k)], bytes[projectileAt(s, k) + 1]]).toEqual([1, 2]);
    expect(bytes.length).toBe(encodeSim(createSim(room(), 1)).length);
    expect(SIM_STATE_VERSION).toBe(3);
  });

  it.each([0, 10, 23])('a state %i ticks into the bomb’s flight round-trips, and the run goes on identically through the burst and its kills', (fly) => {
    const a = thrown(fly);
    const bytes = encodeSim(a);
    const b = createSim(room(), 1);
    expect(decodeSimInto(b, bytes)).toEqual({ ok: true });
    expect(encodeSim(b)).toEqual(bytes);
    let burst = false;
    for (let t = 0; t < 80; t++) {
      stepSim(a, IDLE_INTENT);
      stepSim(b, IDLE_INTENT);
      expect(simHash(b), `tick ${a.tick}`).toBe(simHash(a));
      if (a.act.endN > 0) burst = true;
    }
    expect(burst).toBe(true);
    expect([...b.act.cState]).toEqual([CreatureState.dead, CreatureState.dead]);
  });

  it('a weapon byte of 5 is refused (bad weapon), and a fromPlayer byte of 3 (bad projectile k); the sim untouched either way (controls: 4 and 2 restore)', () => {
    const s = thrown(10);
    const k = s.act.pFromPlayer.indexOf(2);
    const edit = (at: number, v: number): Uint8Array => {
      const bytes = encodeSim(s);
      bytes[at] = v;
      return bytes;
    };
    const decode = (bytes: Uint8Array): SimDecode => {
      const b = createSim(room(), 1);
      const h = simHash(b);
      const r = decodeSimInto(b, bytes);
      if (!r.ok) expect(simHash(b)).toBe(h);
      return r;
    };
    expect(decode(edit(header(s) + 16, 5))).toEqual({ ok: false, reason: 'bad weapon' });
    expect(decode(edit(projectileAt(s, k) + 1, 3))).toEqual({ ok: false, reason: `bad projectile ${k}` });
    expect(decode(edit(header(s) + 16, 4))).toEqual({ ok: true });
    expect(decode(edit(projectileAt(s, k) + 1, 2))).toEqual({ ok: true });
  });

  it('BOMB_AMMO rounds in the pool and the bomb in hand: a restore keeps it; under BOMB_AMMO the next live tick makes it the rifle (tests/sim/bomb.test.ts)', () => {
    const a = createSim(room(), 1);
    stepSim(a, { ...IDLE_INTENT, weapon: 4 });
    a.act.ammo = BOMB_AMMO;
    const b = createSim(room(), 1);
    expect(decodeSimInto(b, encodeSim(a))).toEqual({ ok: true });
    stepSim(b, IDLE_INTENT);
    expect(b.act.weapon).toBe(4);
  });
});
