// The hit record (render/hit-record.ts): Session render state beside the shot
// record. hitBeforeTick copies the creatures' health before each stepSim and
// recordHits stamps, after it, each creature whose health fell (only the
// player's rifle and shells lower it) and the player when the sim's hurtN
// counts a landed hit, with sim.tick: so 0 is never a hit, and a hit on a tick
// that is a multiple of 2^32 is stamped one tick early. Ticks compare mod 2^32.
// - fillHurtView: per typeset, by entity id, each live creature's age since its
//   last hit while under HURT_TICKS (else HURT_NONE), and the dying rows: each
//   creature killed (its last hit is its kill) on every typeset before M, the
//   first multiple of SIZE_EPOCH_TICKS at or after kill + HURT_TICKS, with its
//   body where it fell. M is stateless: the record's kill tick fixes it.
// - borderOn: the frame border, for BORDER_TICKS ticks from the player's last
//   hit.
// - Its snapshot bytes (u32 player, u32 n, n × u32 creature ticks, then the
//   ledger below: u32 hits, health kept, armor kept) round-trip, and a record of
//   another length or creature count is refused unchanged.
// - Immortal mode's ledger (tests/render/immortal-ledger.test.ts) ends those
//   bytes, and decodeHitRecord, given the immortal mode and the armor of
//   the snapshot's own sim, takes only a ledger that sim can hold: refused
//   unchanged are hits or health kept over LEDGER_MAX, hits with no health
//   kept, health or armor kept with no hit (every hit takes more than armor's
//   share), anything kept while the mode is off, and more armor kept than the
//   sim's armor.
//
// The independent sources: the sim's shot report (a rifle hit names its
// target), the shell's stop report, health drops and hitBy; the controls: a
// shot that misses, a creature never hit, and M's wrong form ("the first epoch
// tick at or after kill + HURT_TICKS"), which ends a kill on tick 9 at 21.

import { describe, expect, it } from 'vitest';
import { parseLevel, type Level } from '../../src/core/level/format.ts';
import { createHurtView, HURT_NONE, type HurtView } from '../../src/core/render/contracts.ts';
import { BORDER_TICKS, borderOn, createHitRecord, decodeHitRecord, encodeHitRecord, fillHurtView, hitBeforeTick, hitRecordBytes, HURT_TICKS, LEDGER_MAX, recordHits, type HitRecord } from '../../src/core/render/hit-record.ts';
import { expandReplay } from '../../src/core/replay/format.ts';
import { CreatureState } from '../../src/core/sim/actors.ts';
import { IDLE_INTENT, type TickIntent } from '../../src/core/sim/input.ts';
import { createSim, stepSim, type Sim } from '../../src/core/sim/state.ts';
import { GUNNER_DAMAGE, RIFLE_PERIOD_TICKS, SPAWNER_PERIOD_TICKS, SPAWNER_SPEED, SPIT_SPEED, SPITTER_WINDUP_TICKS, WARN_TICKS } from '../../src/core/tuning.ts';
import { SIZE_EPOCH_TICKS } from '../../src/core/typeset/creature-art.ts';
import { level as levelText, replay } from '../determinism/shared.ts';
import { level } from './scene.ts';

const intent = (o: Partial<TickIntent>): TickIntent => ({ ...IDLE_INTENT, ...o });
const FIRE = intent({ fire: 1 });
const LAUNCH = intent({ weapon: 2, fire: 1 });
const TOGGLE = intent({ toggleImmortal: 1 });
const WRAP = 2 ** 32;

/** A bare sim and a hit record around every tick, as the Session keeps them. */
function recorder(lv: Level, seed = 1): { s: Sim; r: HitRecord; step: (i: TickIntent, n?: number) => void } {
  const s = createSim(lv, seed);
  const r = createHitRecord(s.act.n);
  return {
    s,
    r,
    step(i, n = 1) {
      for (let k = 0; k < n; k++) {
        hitBeforeTick(r, s);
        stepSim(s, i);
        recordHits(r, s);
      }
    },
  };
}

/** An open room, 12 by `rows` cells inside (tests/sim/actors.test.ts). */
const room = (rows: number, things: string[]): Level => {
  const wall = '#'.repeat(14);
  return level({ plan: [wall, ...Array.from({ length: rows }, () => `#${'.'.repeat(12)}#`), wall], things });
};
const corridor = (len: number, things: string[]): Level => {
  const wall = '#'.repeat(len + 2);
  const open = `#${'.'.repeat(len)}#`;
  return level({ plan: [wall, open, open, open, wall], things });
};
/** A gunner 5 cells east of the player, facing away (unaware until hit), and a spitter far off it never sees. */
const TARGET = (): Level => room(5, ['player 1.5 3.5 0', 'gunner 6.5 3.5 0', 'spitter 11.5 1.5 0']);

/** The gunner of tests/sim/actors.test.ts:202: it sees the player at once, and its shot lands on tick 1 + WARN_TICKS. */
const SHOT_TICK = 1 + WARN_TICKS;
const SOURCES: readonly (readonly [string, () => Level, number])[] = [
  ['a gunner’s hitscan shot', () => room(5, ['player 1.5 3.5 0', 'gunner 8.5 3.5 180']), SHOT_TICK + 1],
  ['a spitter’s projectile', () => room(7, ['player 1.5 1.5 0', 'spitter 9.5 1.5 180']), SPITTER_WINDUP_TICKS + 1 + Math.ceil(8 / SPIT_SPEED) + 2],
  ['a spawner’s projectile', () => corridor(12, ['player 6.5 2.5 180', 'spawner 2.5 2.5 0']), SPAWNER_PERIOD_TICKS + Math.ceil(5 / SPAWNER_SPEED)],
];

/** M: the first multiple of SIZE_EPOCH_TICKS at or after kill + HURT_TICKS. */
const holdEnd = (kill: number): number => Math.ceil((kill + HURT_TICKS) / SIZE_EPOCH_TICKS) * SIZE_EPOCH_TICKS;

/** The view's dying rows, as plain data. */
function dying(v: HurtView): { entity: number; species: number; age: number; at: number[] }[] {
  return Array.from({ length: v.count }, (_, k) => ({ entity: v.entity[k]!, species: v.species[k]!, age: v.killAge[k]!, at: [v.x[k]!, v.y[k]!, v.z[k]!, v.radius[k]!, v.height[k]!] }));
}
const viewAt = (r: HitRecord, s: Sim, tick: number): HurtView => {
  const v = createHurtView(s.act.n);
  fillHurtView(r, s, tick, v);
  return v;
};

describe('recordHits: the creatures', () => {
  it('a rifle hit stamps its target with the tick, and every hit after it, the kill included; a miss and a creature never hit stay 0', () => {
    const { s, r, step } = recorder(TARGET());
    step(intent({ fire: 1, turnBam: -(2 ** 28) }));
    expect([s.act.shotWeapon, s.act.shotTarget], 'a miss, aimed away').toEqual([1, -1]);
    expect([...r.creature]).toEqual([0, 0]);
    step(IDLE_INTENT, RIFLE_PERIOD_TICKS);
    step(intent({ turnBam: 2 ** 28 }));
    const hits: number[] = [];
    while (s.act.cState[0] !== CreatureState.dead) {
      step(FIRE);
      if (s.act.shotTarget === 0) {
        hits.push(s.tick);
        expect([...r.creature], `the hit of tick ${s.tick}`).toEqual([s.tick, 0]);
      } else expect(r.creature[0], `tick ${s.tick}`).toBe(hits.at(-1) ?? 0);
    }
    expect(hits).toHaveLength(4);
    expect(r.creature[0], 'the kill').toBe(hits[3]);
    step(FIRE, 30);
    expect([...r.creature], 'a dead creature takes no hit; the spitter none').toEqual([hits[3], 0]);
  });

  it('a shell’s hit stamps its creature on the tick the shell stops (no committed replay has one), and it kills', () => {
    const { s, r, step } = recorder(room(3, ['player 1.5 2.5 0', 'spitter 7.5 2.5 0']));
    step(LAUNCH);
    let stop = -1;
    for (let t = 0; t < 100 && stop < 0; t++) {
      step(IDLE_INTENT);
      if (s.act.endN > 0) stop = s.tick;
      else expect(r.creature[0], `tick ${s.tick}`).toBe(0);
    }
    expect(s.act.cState[0]).toBe(CreatureState.dead);
    expect(r.creature[0]).toBe(stop);
  });

  it.each(['crowd-alert', 'stress-arena', 'weapon-switch'])('%s: every rifle hit the shot report names, and nothing else, on its tick', (name) => {
    const rp = replay(name);
    const lv = parseLevel(levelText(rp.header.level));
    if (!lv.ok) throw new Error(lv.reason);
    const { s, r, step } = recorder(lv.level, rp.header.seed);
    const before = new Uint32Array(r.creature.length);
    let hits = 0;
    for (const i of expandReplay(rp)) {
      before.set(r.creature);
      step(i);
      const target = s.act.shotWeapon === 1 ? s.act.shotTarget : -1;
      if (target >= 0) hits++;
      for (let c = 0; c < s.act.n; c++) expect(r.creature[c], `${name} at ${s.tick}: creature ${c}`).toBe(c === target ? s.tick : before[c]);
    }
    expect(hits).toBe({ 'crowd-alert': 18, 'stress-arena': 60, 'weapon-switch': 4 }[name]);
  });
});

describe('recordHits: the player', () => {
  it.each(SOURCES)('%s stamps the player on the tick it lands, in immortal mode too', (_, lv, n) => {
    /** The run's stamps, tick by tick, and the ticks its health fell. */
    const run = (immortal: boolean): { stamps: number[]; fell: number[] } => {
      const { s, r, step } = recorder(lv());
      const stamps: number[] = [];
      const fell: number[] = [];
      while (s.tick < n) {
        const health = s.act.health;
        step(immortal && s.tick === 0 ? TOGGLE : IDLE_INTENT);
        if (s.act.health < health) fell.push(s.tick);
        stamps.push(r.player);
      }
      return { stamps, fell };
    };
    const mortal = run(false);
    expect(mortal.fell, 'one hit lands').toHaveLength(1);
    const hit = mortal.fell[0]!;
    expect(mortal.stamps).toEqual(mortal.stamps.map((_, k) => (k + 1 >= hit ? hit : 0)));
    const immortal = run(true);
    expect(immortal.fell, 'immortal: no damage').toEqual([]);
    expect(immortal.stamps, 'immortal: the same stamp').toEqual(mortal.stamps);
  });

  it('stress-arena: every tick a hit lands (the sim’s hurtN), a same-tick health pickup’s included, and no other', () => {
    const rp = replay('stress-arena');
    const lv = parseLevel(levelText(rp.header.level));
    if (!lv.ok) throw new Error(lv.reason);
    const { s, r, step } = recorder(lv.level, rp.header.seed);
    const ticks: number[] = [];
    for (const i of expandReplay(rp)) {
      step(i);
      if (s.act.hurtN > 0) ticks.push(s.tick);
      expect(r.player, `tick ${s.tick}`).toBe(ticks.at(-1) ?? 0);
    }
    expect(ticks).toHaveLength(16);
    for (const t of [16, 31, 62, 106]) expect(ticks, `the pickup tick ${t}`).toContain(t);
  });
});

describe('fillHurtView', () => {
  it(`a live creature's age by its entity id, 0 to HURT_TICKS − 1 (${HURT_TICKS - 1}) from its hit, HURT_NONE otherwise; every other entry HURT_NONE`, () => {
    const { s, r, step } = recorder(TARGET());
    step(FIRE);
    const hit = s.tick;
    expect(r.creature[0]).toBe(hit);
    expect(createHurtView(s.act.n).age).toHaveLength(s.act.n + 1);
    for (let t = hit - 1; t <= hit + HURT_TICKS + 1; t++) {
      const v = viewAt(r, s, t);
      const want = [HURT_NONE, t >= hit && t - hit < HURT_TICKS ? t - hit : HURT_NONE, HURT_NONE];
      expect([...v.age], `tick ${t}`).toEqual(want);
      expect(v.count).toBe(0);
    }
  });

  it('a killed creature: no age, and a dying row where it fell, alerted or not: its species, entity, age since the kill and body (feet and height in cells)', () => {
    const { s, r, step } = recorder(TARGET());
    while (s.act.cState[0] !== CreatureState.dead) step(FIRE);
    const kill = s.tick;
    const b = s.act.cBody[0]!;
    const v = viewAt(r, s, kill + 3);
    expect([...v.age]).toEqual([HURT_NONE, HURT_NONE, HURT_NONE]);
    expect(dying(v)).toEqual([{ entity: 1, species: s.act.cSpecies[0], age: 3, at: [b.x, b.y, b.z / 16, b.radius, b.height / 16] }]);
  });

  it.each([
    [1, 20],
    [8, 20],
    [9, 40],
    [28, 40],
  ])('a kill on tick %i is a dying row on every tick before M = %i and on none from it', (kill, m) => {
    expect(holdEnd(kill)).toBe(m);
    const { s, r } = recorder(TARGET());
    r.creature[0] = kill;
    s.act.cState[0] = CreatureState.dead;
    const listed: number[] = [];
    for (let t = kill; t < m + 2 * SIZE_EPOCH_TICKS; t++) {
      const v = viewAt(r, s, t);
      if (v.count > 0) {
        listed.push(t);
        expect(dying(v)[0]?.age, `tick ${t}`).toBe(t - kill);
      }
    }
    expect(listed).toEqual(Array.from({ length: m - kill }, (_, k) => kill + k));
  });

  it('a real kill holds until its M too: the gunner’s fourth rifle hit, then on to the epoch', () => {
    const { s, r, step } = recorder(TARGET());
    while (s.act.cState[0] !== CreatureState.dead) step(FIRE);
    const kill = s.tick;
    const shown: number[] = [];
    for (let t = kill; t < holdEnd(kill) + 5; t++) {
      if (viewAt(r, s, t).count > 0) shown.push(t);
      step(IDLE_INTENT);
    }
    expect(shown).toEqual(Array.from({ length: holdEnd(kill) - kill }, (_, k) => kill + k));
    expect(holdEnd(kill) % SIZE_EPOCH_TICKS).toBe(0);
  });
});

describe('borderOn', () => {
  it(`never before a hit (0 names none, from tick 0); then for BORDER_TICKS (${BORDER_TICKS}) ticks from the last hit, which a new hit restarts`, () => {
    const r = createHitRecord(0);
    for (let t = 0; t < 40; t++) expect(borderOn(r, t), `no hit, tick ${t}`).toBe(false);
    r.player = 16;
    const on = (from: number, to: number): number[] => Array.from({ length: to - from }, (_, k) => from + k).filter((t) => borderOn(r, t));
    expect(on(0, 60)).toEqual(Array.from({ length: BORDER_TICKS }, (_, k) => 16 + k));
    r.player = 25;
    expect(on(0, 60)).toEqual(Array.from({ length: BORDER_TICKS }, (_, k) => 25 + k));
  });
});

describe('the tick wrap: ticks compare mod 2^32', () => {
  it('a hit landing on tick 2^32 − 3: the border, a creature’s age and a kill’s hold run on across the wrap', () => {
    // The gunner's shot lands on the tick after its WARN_TICKS of warning, whatever the tick's value.
    const { s, r, step } = recorder(room(5, ['player 1.5 3.5 0', 'gunner 8.5 3.5 180']));
    step(IDLE_INTENT, SHOT_TICK - 1);
    s.tick = WRAP - 4;
    step(IDLE_INTENT);
    expect([s.tick, s.act.hurtN]).toEqual([WRAP - 3, 1]);
    expect(r.player).toBe(WRAP - 3);
    const on = Array.from({ length: 40 }, (_, k) => WRAP - 5 + k).filter((t) => borderOn(r, t));
    expect(on).toEqual(Array.from({ length: BORDER_TICKS }, (_, k) => WRAP - 3 + k));
    // A creature hit then, and a kill then.
    r.creature[0] = (WRAP - 3) >>> 0;
    for (let t = WRAP - 4; t < WRAP + HURT_TICKS; t++) expect(viewAt(r, s, t).age[1], `tick ${t}`).toBe(t >= WRAP - 3 && t < WRAP - 3 + HURT_TICKS ? t - (WRAP - 3) : HURT_NONE);
    s.act.cState[0] = CreatureState.dead;
    const m = holdEnd(WRAP - 3);
    expect(m).toBe(WRAP + 24);
    const held = Array.from({ length: 60 }, (_, k) => WRAP - 5 + k).filter((t) => viewAt(r, s, t).count > 0);
    expect(held).toEqual(Array.from({ length: m - (WRAP - 3) }, (_, k) => WRAP - 3 + k));
  });

  it('a hit landing on tick 2^32 itself, whose stamp would be 0 (none), is stamped a tick early: the border shows from its tick', () => {
    const { s, r, step } = recorder(room(5, ['player 1.5 3.5 0', 'gunner 8.5 3.5 180']));
    step(IDLE_INTENT, SHOT_TICK - 1);
    s.tick = WRAP - 1;
    step(IDLE_INTENT);
    expect([s.tick, s.act.hurtN]).toEqual([WRAP, 1]);
    expect(r.player).toBe(WRAP - 1);
    expect(borderOn(r, WRAP)).toBe(true);
    expect(borderOn(r, WRAP + BORDER_TICKS - 2)).toBe(true);
    expect(borderOn(r, WRAP + BORDER_TICKS - 1)).toBe(false);
  });
});

describe('snapshot bytes', () => {
  function busy(): HitRecord {
    const r = createHitRecord(5);
    r.player = 0xfffffff0;
    r.creature.set([0, 1, 77, 0xffffffff, 123456]);
    r.immHits = 7;
    r.keptHealth = 41;
    r.keptArmor = 9;
    return r;
  }

  it(`round-trip: 20 + 4n bytes, u32 player, u32 n, n × u32 creature ticks, then the ledger last: u32 hits, health kept, armor kept`, () => {
    const r = busy();
    const bytes = encodeHitRecord(r);
    expect(bytes).toHaveLength(hitRecordBytes(5));
    expect(hitRecordBytes(5)).toBe(20 + 4 * 5);
    const v = new DataView(bytes.buffer);
    expect([v.getUint32(0, true), v.getUint32(4, true), v.getUint32(8 + 4 * 2, true)]).toEqual([0xfffffff0, 5, 77]);
    expect([8, 12, 16].map((o) => v.getUint32(o + 4 * 5, true)), 'the ledger, after the creature ticks').toEqual([7, 41, 9]);
    const back = createHitRecord(5);
    expect(decodeHitRecord(back, bytes, true, 9)).toBe(true);
    expect([back.player, ...back.creature, back.immHits, back.keptHealth, back.keptArmor]).toEqual([r.player, ...r.creature, 7, 41, 9]);
    expect(encodeHitRecord(back)).toEqual(bytes);
    // A level with no creatures: 20 bytes, all 0 with no hit.
    expect(encodeHitRecord(createHitRecord(0))).toEqual(new Uint8Array(20));
  });

  it('refuses a short, a long or a wrong-count record, and changes nothing', () => {
    const good = encodeHitRecord(busy());
    const wrongCount = good.slice();
    new DataView(wrongCount.buffer).setUint32(4, 4, true);
    const other = encodeHitRecord(createHitRecord(4));
    const bad: [string, Uint8Array][] = [
      ['short', good.subarray(0, good.length - 4)],
      ['long', new Uint8Array([...good, 0, 0, 0, 0])],
      ['a byte short', good.subarray(0, good.length - 1)],
      ['wrong count', wrongCount],
      ['another level’s', other],
      ['empty', new Uint8Array(0)],
    ];
    const target = busy();
    target.player = 9;
    const before = encodeHitRecord(target);
    for (const [what, b] of bad) {
      expect(decodeHitRecord(target, b, true, 100), what).toBe(false);
      expect(encodeHitRecord(target), `${what}: unchanged`).toEqual(before);
    }
  });
});

describe('immortal mode’s ledger in the snapshot bytes', () => {
  /** A record of 3 creatures with stamps, and the ledger [hits, health kept, armor kept]. */
  const rec = (l: readonly [number, number, number]): HitRecord => {
    const r = createHitRecord(3);
    r.player = 16;
    r.creature.set([0, 28, 46]);
    [r.immHits, r.keptHealth, r.keptArmor] = l;
    return r;
  };
  const fields = (r: HitRecord): number[] => [r.player, ...r.creature, r.immHits, r.keptHealth, r.keptArmor];

  it('a ledger the snapshot’s own sim can hold, given its immortal mode and armor, is restored with the stamps: none, whatever the mode and armor; while the mode is on, hits that kept health, and armor up to the armor; at the cap', () => {
    const legal: readonly (readonly [string, readonly [number, number, number], boolean, number])[] = [
      ['none, the mode off', [0, 0, 0], false, 0],
      ['none, the mode on', [0, 0, 0], true, 100],
      ['none, the armor below 0 (decodeSimInto refuses that sim, with its own reason)', [0, 0, 0], true, -1],
      ['a gunner’s hit at armor 0', [1, GUNNER_DAMAGE, 0], true, 0],
      ['three gunner hits through armor 100', [3, 12, 6], true, 100],
      ['armor kept up to the armor', [20, 130, 50], true, 50],
      ['at the cap', [LEDGER_MAX, LEDGER_MAX, 100], true, 100],
    ];
    for (const [what, l, on, armor] of legal) {
      const back = createHitRecord(3);
      expect(decodeHitRecord(back, encodeHitRecord(rec(l)), on, armor), what).toBe(true);
      expect(fields(back), what).toEqual(fields(rec(l)));
    }
  });

  it('refuses, changing nothing, a ledger no tick of that sim leaves: anything kept while the mode is off; more armor kept than the armor; hits with no health kept, health or armor kept with no hit; hits or health kept over LEDGER_MAX', () => {
    const bad: readonly (readonly [string, readonly [number, number, number], boolean, number])[] = [
      ['a hit kept while the mode is off', [1, GUNNER_DAMAGE, 0], false, 0],
      ['a full ledger while the mode is off', [LEDGER_MAX, LEDGER_MAX, 100], false, 100],
      ['50 armor kept against 0', [1, GUNNER_DAMAGE, 50], true, 0],
      ['7 armor kept against 6', [4, 20, 7], true, 6],
      ['hits with no health kept', [7, 0, 0], true, 0],
      ['health kept with no hit', [0, 5, 0], true, 0],
      ['armor kept with no hit', [0, 0, 1], true, 100],
      ['hits over LEDGER_MAX', [LEDGER_MAX + 1, LEDGER_MAX, 0], true, 0],
      ['health kept over LEDGER_MAX', [1, LEDGER_MAX + 1, 0], true, 0],
      ['u32s at their top', [0xffffffff, 0xffffffff, 0xffffffff], true, 100],
    ];
    const target = rec([2, 10, 4]);
    target.creature.set([3, 4, 5]);
    const before = fields(target);
    for (const [what, l, on, armor] of bad) {
      expect(decodeHitRecord(target, encodeHitRecord(rec(l)), on, armor), what).toBe(false);
      expect(fields(target), `${what}: unchanged`).toEqual(before);
    }
    // The control: the same records restore against a sim that can hold them.
    expect(decodeHitRecord(createHitRecord(3), encodeHitRecord(rec([1, GUNNER_DAMAGE, 0])), true, 0)).toBe(true);
    expect(decodeHitRecord(createHitRecord(3), encodeHitRecord(rec([4, 20, 7])), true, 7)).toBe(true);
  });
});
