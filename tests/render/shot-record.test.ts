// The shot record (render/shot-record.ts): the player's last SHOT_RING shots,
// Session render state beside the flash governor. recordShots reads the sim's
// derived shot report after every stepSim (sim/actors.ts: the weapon, its aim
// target, the shell's slot, the shooter and where autoaim aimed, and the stops
// of the player's shells) and keeps per shot its kind, tick, yaw, origin and
// end point (cells, z in cells):
// - a rifle hit ends on the aim line at the target's along-aim distance, at
//   its mid-height, where autoaim aimed: off the aim point when the target
//   stands off-centre or on another floor;
// - a rifle miss ends at the first cell that blocks the aim at eye height, by
//   lineOfSight's rule (closed, off the grid, a floor at or over the eye, a
//   ceiling at or under it), or, with none within MAX_RANGE (never rangeCut's
//   range, so no option changes it), MAX_RANGE cells out: far. A hit beyond
//   MAX_RANGE is far too, ending MAX_RANGE cells along its path;
// - a launch keeps its shell's slot. When that slot's shell stops, the newest
//   launch of the slot becomes a burst at the stop point and tick, even when a
//   creature's projectile takes the slot later in that tick.
// fillShotView turns it into the ShotView a typeset draws (render/contracts.ts),
// oldest first: a hit, wall or far trace at ages 0..TRACE_TICKS − 1, and a
// hit's, a wall's or a burst's impact at ages 0..IMPACT_TICKS − 1. Its snapshot
// bytes round-trip, and a bad record is refused without a change.

import { describe, expect, it } from 'vitest';
import { parseLevel, type Level } from '../../src/core/level/format.ts';
import { BAM_TURN } from '../../src/core/math/angle.ts';
import { detSinCos } from '../../src/core/math/detrig.ts';
import { createShotView, ShotKind, type ShotView } from '../../src/core/render/contracts.ts';
import {
  createShotRecord,
  decodeShotRecord,
  encodeShotRecord,
  fillShotView,
  IMPACT_TICKS,
  NO_SHELL,
  recordShots,
  RecordKind,
  SHOT_ENTRY_BYTES,
  SHOT_RECORD_BYTES,
  SHOT_RING,
  SHOT_VIEW_ROWS,
  TRACE_TICKS,
  type ShotRecord,
} from '../../src/core/render/shot-record.ts';
import { expandReplay } from '../../src/core/replay/format.ts';
import { SHOT_ALONG } from '../../src/core/sim/actors.ts';
import { IDLE_INTENT, type TickIntent } from '../../src/core/sim/input.ts';
import { createSim, stepSim, type Sim } from '../../src/core/sim/state.ts';
import { CREATURE_HEIGHT, EYE_HEIGHT, LAUNCHER_PERIOD_TICKS, MAX_RANGE, RIFLE_PERIOD_TICKS } from '../../src/core/tuning.ts';
import { level as levelText, replay } from '../determinism/shared.ts';
import { level } from './scene.ts';

const intent = (o: Partial<TickIntent>): TickIntent => ({ ...IDLE_INTENT, ...o });
const FIRE = intent({ fire: 1 });
const LAUNCH = intent({ weapon: 2, fire: 1 });
const EYE = EYE_HEIGHT / 16;

/** A bare sim and a record that reads it after every tick, as the Session does. */
function recorder(lv: Level, seed = 1): { s: Sim; r: ShotRecord; step: (i: TickIntent, n?: number) => void } {
  const s = createSim(lv, seed);
  const r = createShotRecord();
  return {
    s,
    r,
    step(i, n = 1) {
      for (let k = 0; k < n; k++) {
        stepSim(s, i);
        recordShots(r, s);
      }
    },
  };
}

interface Entry {
  readonly kind: number;
  readonly slot: number;
  readonly tick: number;
  readonly end: number;
  readonly yaw: number;
  /** Origin x, y, z, then end x, y, z. */
  readonly at: readonly number[];
}
const entryAt = (r: ShotRecord, k: number): Entry => ({ kind: r.kind[k]!, slot: r.slot[k]!, tick: r.tick[k]!, end: r.end[k]!, yaw: r.yaw[k]!, at: [...r.at.subarray(6 * k, 6 * k + 6)] });
/** The newest entry. */
const newest = (r: ShotRecord): Entry => entryAt(r, (r.head + SHOT_RING - 1) % SHOT_RING);
/** The entries that hold a shot, oldest first. */
function entries(r: ShotRecord): Entry[] {
  const out: Entry[] = [];
  for (let j = 0; j < SHOT_RING; j++) {
    const k = (r.head + j) % SHOT_RING;
    if (r.kind[k] !== RecordKind.empty) out.push(entryAt(r, k));
  }
  return out;
}

/** The view's rows, as plain data. */
function rows(v: ShotView): { kind: number; age: number; at: number[] }[] {
  return Array.from({ length: v.count }, (_, n) => ({ kind: v.kind[n]!, age: v.age[n]!, at: [v.x[n]!, v.y[n]!, v.z[n]!] }));
}
const viewAt = (r: ShotRecord, tick: number, capacity = SHOT_VIEW_ROWS): ReturnType<typeof rows> => {
  const v = createShotView(capacity);
  fillShotView(r, tick, v);
  return rows(v);
};

/** [sin, cos] of a yaw, as the sim takes them. */
function dirOf(yaw: number): { s: number; c: number } {
  const sc = new Float64Array(2);
  detSinCos(yaw, BAM_TURN, sc);
  return { s: sc[0]!, c: sc[1]! };
}

/** One open row (y = 1) between walls; `row` is its plan, with optional tags, floor and ceiling digit rows for it. */
function corridor(row: string, things: string[], o: { tags?: string; floor?: string; ceil?: string } = {}): Level {
  const wall = '#'.repeat(row.length + 2);
  const solid = '0'.repeat(row.length + 2);
  const dots = '.'.repeat(row.length + 2);
  return level({
    plan: [wall, `#${row}#`, wall],
    ...(o.tags === undefined ? {} : { tags: [dots, `.${o.tags}.`, dots] }),
    ...(o.floor === undefined ? {} : { floor: [solid, `0${o.floor}0`, solid] }),
    ...(o.ceil === undefined ? {} : { ceil: [solid, `0${o.ceil}0`, solid] }),
    things,
  });
}
const PLAYER = ['player 1.5 1.5 0'];
/** A wall cell at x = 6, 4.5 cells east of the player. */
const SHORT = (): Level => corridor('.....#....', PLAYER);

describe('recordShots: the rifle', () => {
  it('a hit ends where autoaim aimed: on the aim line at the target’s along-aim distance, at its mid-height, off the aim point', () => {
    // Facing 30°, the gunner stands 6 cells along the aim and 0.15 to its side, on a floor 8/16 up.
    const plan = ['#'.repeat(16), ...Array.from({ length: 7 }, () => `#${'.'.repeat(14)}#`), '#'.repeat(16)];
    const floor = plan.map((row, y) => [...row].map((_, x) => (x === 6 && y === 4 ? '2' : '0')).join(''));
    const { s, r, step } = recorder(level({ plan, floor, things: ['player 1.5 1.5 30', 'gunner 6.621 4.63 210'] }));
    const { x: gx, y: gy, z: gz } = { ...s.act.cBody[0]! };
    step(FIRE);
    const yaw = s.player.yaw;
    const { s: sn, c } = dirOf(yaw);
    const t = (gx - 1.5) * c + (gy - 1.5) * sn;
    expect(s.act.shotAt[SHOT_ALONG]).toBe(t);
    expect(newest(r)).toEqual({ kind: RecordKind.hit, slot: NO_SHELL, tick: 1, end: 0, yaw, at: [1.5, 1.5, EYE, 1.5 + t * c, 1.5 + t * sn, (gz + CREATURE_HEIGHT / 2) / 16] });
    const [, , , ex, ey, ez] = newest(r).at as number[];
    // On the aim line, off the creature's centre by its offset, and off the eye's height.
    expect(Math.abs((ex! - 1.5) * sn - (ey! - 1.5) * c)).toBeLessThan(1e-12);
    expect(Math.hypot(ex! - gx, ey! - gy)).toBeCloseTo(0.15, 3);
    expect(ez).not.toBe(EYE);
    expect(entries(r)).toHaveLength(1);
  });

  it('a miss ends at the first cell that blocks the aim at eye height: a wall, a closed door, a floor over the eye, a ceiling under it', () => {
    const open = '..........';
    const cases: [string, Level, number][] = [
      ['wall', SHORT(), 6],
      ['closed door', corridor(open, PLAYER, { tags: '.....=....' }), 6],
      ['sill over the eye', corridor(open, PLAYER, { floor: '0000030000', ceil: '8888888888' }), 6],
      ['lintel under the eye', corridor(open, PLAYER, { floor: '0000000000', ceil: '8888828888' }), 6],
      // Neither blocks: the shot goes on to the end wall at x = 11.
      ['sill under the eye', corridor(open, PLAYER, { floor: '0000020000', ceil: '8888888888' }), 11],
      ['lintel over the eye', corridor(open, PLAYER, { floor: '0000000000', ceil: '8888838888' }), 11],
    ];
    for (const [what, lv, x] of cases) {
      const { s, r, step } = recorder(lv);
      step(FIRE);
      expect(s.act.shotTarget, what).toBe(-1);
      expect(newest(r), what).toEqual({ kind: RecordKind.wall, slot: NO_SHELL, tick: 1, end: 0, yaw: 0, at: [1.5, 1.5, EYE, x, 1.5, EYE] });
    }
  });

  it('at any bearing, the walk stops where a fine march along the aim first meets a blocking cell', () => {
    // A room with pillars, a raised block (over the eye), a low ceiling (under it) and a sill and lintel that pass.
    const plan = [
      '################',
      '#..............#',
      '#..#......#....#',
      '#..............#',
      '#.....##.......#',
      '#..............#',
      '#.........#....#',
      '#..............#',
      '################',
    ];
    const digits = (special: Record<string, string>, base: string): string[] =>
      plan.map((row, y) => [...row].map((ch, x) => (ch === '#' ? '0' : (special[`${x},${y}`] ?? base))).join(''));
    const floor = digits({ '12,2': '3', '5,6': '2' }, '0');
    const ceil = digits({ '7,2': '2', '13,5': '3' }, '8');
    const g = parseLevel(['#level format=v1 id=t', '[plan]', ...plan, '[floor]', ...floor, '[ceil]', ...ceil, '[things]', 'player 1.5 1.5 0', ''].join('\n'));
    if (!g.ok) throw new Error(g.reason);
    const grid = g.level.grid;
    const blocks = (x: number, y: number, z: number): boolean => {
      const cx = Math.floor(x);
      const cy = Math.floor(y);
      if (cx < 0 || cy < 0 || cx >= grid.w || cy >= grid.h) return true;
      const i = cy * grid.w + cx;
      const f = grid.floorH[i]!;
      const ce = grid.ceilH[i]!;
      return ce <= f || z <= f || z >= ce;
    };
    let walls = 0;
    for (const [px, py] of [[1.5, 1.5], [4.3, 3.7], [9.25, 5.5], [14.5, 7.5]] as const) {
      for (let deg = 0; deg < 360; deg += 13) {
        const { s, r, step } = recorder(parseOk(plan, floor, ceil, `player ${px} ${py} ${deg}`));
        step(FIRE);
        const e = newest(r);
        const [ox, oy, oz, ex, ey] = e.at as number[];
        const { s: sn, c } = dirOf(s.player.yaw);
        const d = Math.hypot(ex! - ox!, ey! - oy!);
        let t = 0;
        while (t <= MAX_RANGE + 1 && !blocks(ox! + t * c, oy! + t * sn, oz! * 16)) t += 1e-4;
        expect(e.kind, `(${px}, ${py}) at ${deg}°`).toBe(RecordKind.wall);
        expect(t - d, `(${px}, ${py}) at ${deg}°: march ${t} against the walk's ${d}`).toBeGreaterThanOrEqual(-1e-9);
        expect(t - d, `(${px}, ${py}) at ${deg}°: march ${t} against the walk's ${d}`).toBeLessThan(2e-4);
        walls++;
      }
    }
    expect(walls).toBe(4 * 28);
  });

  it(`a miss with nothing blocking within MAX_RANGE (${MAX_RANGE}) is far, ending ${MAX_RANGE} cells along the aim at eye height`, () => {
    const { r, step } = recorder(corridor('.'.repeat(60), PLAYER));
    step(FIRE);
    expect(newest(r)).toEqual({ kind: RecordKind.far, slot: NO_SHELL, tick: 1, end: 0, yaw: 0, at: [1.5, 1.5, EYE, 1.5 + MAX_RANGE, 1.5, EYE] });
  });

  it(`MAX_RANGE bounds the walk: a wall the aim enters ${MAX_RANGE - 0.5} or exactly ${MAX_RANGE} cells out is a wall shot; ${MAX_RANGE + 0.5} cells out, far`, () => {
    // [how far out the aim enters the corridor's end wall, the player's x, the kind]. The end wall is the cell at
    // x = x0 + d, after x0 + d − 1 open cells.
    for (const [d, x0, kind] of [
      [MAX_RANGE - 0.5, 1.5, RecordKind.wall],
      [MAX_RANGE, 2, RecordKind.wall],
      [MAX_RANGE + 0.5, 1.5, RecordKind.far],
    ] as const) {
      const { s, r, step } = recorder(corridor('.'.repeat(x0 + d - 1), [`player ${x0} 1.5 0`]));
      step(FIRE);
      const what = `the end wall ${d} cells out`;
      expect(s.act.shotTarget, what).toBe(-1);
      // A wall shot ends where the aim enters the wall; a far one MAX_RANGE cells along the aim, at eye height.
      const ex = kind === RecordKind.wall ? x0 + d : x0 + MAX_RANGE;
      expect(newest(r), what).toEqual({ kind, slot: NO_SHELL, tick: 1, end: 0, yaw: 0, at: [x0, 1.5, EYE, ex, 1.5, EYE] });
    }
  });

  it('firing east at the end of walk-route, down the test level’s 76-cell corridor: far', () => {
    const rp = replay('walk-route');
    const lv = parseLevel(levelText(rp.header.level));
    if (!lv.ok) throw new Error(lv.reason);
    const { s, r, step } = recorder(lv.level, rp.header.seed);
    for (const i of expandReplay(rp)) step(i);
    expect(entries(r)).toEqual([]);
    expect(s.player.yaw).toBe(0);
    step(FIRE);
    const b = s.player.body;
    expect(newest(r)).toEqual({ kind: RecordKind.far, slot: NO_SHELL, tick: s.tick, end: 0, yaw: 0, at: [b.x, b.y, EYE, b.x + MAX_RANGE, b.y, EYE] });
  });

  it(`a hit beyond MAX_RANGE is far, ending ${MAX_RANGE} cells along the shot’s path`, () => {
    // A gunner on the aim line 50 cells out: autoaim aims down at its mid-height, 7/16 against the eye's 10/16.
    const { s, r, step } = recorder(corridor('.'.repeat(60), ['player 1.5 1.5 0', 'gunner 51.5 1.5 180']));
    step(FIRE);
    expect(s.act.shotTarget).toBe(0);
    expect(s.act.shotAt[SHOT_ALONG]).toBe(50);
    const e = newest(r);
    expect(e).toMatchObject({ kind: RecordKind.far, slot: NO_SHELL, tick: 1, end: 0 });
    expect(e.at.slice(0, 5)).toEqual([1.5, 1.5, EYE, 1.5 + MAX_RANGE, 1.5]);
    expect(e.at[5]).toBeCloseTo((EYE_HEIGHT + ((CREATURE_HEIGHT / 2 - EYE_HEIGHT) * MAX_RANGE) / 50) / 16, 12);
  });

  it(`MAX_RANGE bounds a hit too: a target ${MAX_RANGE - 0.5} or exactly ${MAX_RANGE} cells along the aim is a hit; ${MAX_RANGE + 0.5} cells along, far`, () => {
    for (const [along, kind] of [
      [MAX_RANGE - 0.5, RecordKind.hit],
      [MAX_RANGE, RecordKind.hit],
      [MAX_RANGE + 0.5, RecordKind.far],
    ] as const) {
      const { s, r, step } = recorder(corridor('.'.repeat(60), ['player 1.5 1.5 0', `gunner ${1.5 + along} 1.5 180`]));
      step(FIRE);
      const what = `a gunner ${along} cells along`;
      expect([s.act.shotTarget, s.act.shotAt[SHOT_ALONG]], what).toEqual([0, along]);
      const e = newest(r);
      expect(e, what).toMatchObject({ kind, slot: NO_SHELL, tick: 1, end: 0 });
      // A hit ends at the target's along-aim distance and mid-height; a far one MAX_RANGE cells along its path.
      const ex = kind === RecordKind.hit ? 1.5 + along : 1.5 + MAX_RANGE;
      const ez = kind === RecordKind.hit ? CREATURE_HEIGHT / 2 : EYE_HEIGHT + ((CREATURE_HEIGHT / 2 - EYE_HEIGHT) * MAX_RANGE) / along;
      expect(e.at.slice(0, 5), what).toEqual([1.5, 1.5, EYE, ex, 1.5]);
      expect(e.at[5], what).toBeCloseTo(ez / 16, 12);
    }
  });
});

describe('recordShots: the launcher', () => {
  it('a launch keeps its shell’s slot and ends at the origin; when the shell stops it becomes a burst at the stop point and tick', () => {
    const { s, r, step } = recorder(SHORT());
    step(LAUNCH);
    const yaw = s.player.yaw;
    const launch = { kind: RecordKind.launch, slot: 0, tick: 1, end: 0, yaw, at: [1.5, 1.5, EYE, 1.5, 1.5, EYE] };
    expect(newest(r)).toEqual(launch);
    while (s.act.pAlive[0] === 1) {
      step(IDLE_INTENT);
      if (s.act.pAlive[0] === 1) expect(newest(r), `tick ${s.tick}`).toEqual(launch);
    }
    expect(newest(r)).toEqual({ ...launch, kind: RecordKind.burst, end: s.tick, at: [1.5, 1.5, EYE, s.act.pX[0]!, s.act.pY[0]!, s.act.pZ[0]! / 16] });
    expect(Math.floor(newest(r).at[3]!)).toBe(6);
    expect(entries(r)).toHaveLength(1);
  });

  it('a burst whose slot a creature’s projectile takes later in the same tick keeps the stop point', () => {
    // The player's shell (slot 0) hits the wall cell at (4, 4) on tick 150, the tick spawner 0 throws (every 150
    // ticks), into the first free slot: the one the shell has just left.
    const plan = ['#'.repeat(14), '#............#', '#............#', '#............#', '#...#........#', '#............#', '#'.repeat(14)];
    const { s, r, step } = recorder(level({ plan, things: ['player 1.5 4.5 0', 'spawner 8.5 1.5 270'] }));
    step(IDLE_INTENT, 141);
    step(LAUNCH);
    expect(newest(r)).toMatchObject({ kind: RecordKind.launch, slot: 0, tick: 142 });
    step(IDLE_INTENT, 8);
    expect(s.tick).toBe(150);
    expect([s.act.endN, s.act.endSlot[0]]).toEqual([1, 0]);
    expect([s.act.pAlive[0], s.act.pFromPlayer[0]], 'a creature shell holds slot 0 now').toEqual([1, 0]);
    const stop = [...s.act.endAt.subarray(0, 3)];
    expect(Math.floor(stop[0]!)).toBe(4);
    expect(newest(r)).toMatchObject({ kind: RecordKind.burst, slot: 0, tick: 142, end: 150 });
    expect(newest(r).at.slice(3)).toEqual([stop[0], stop[1], stop[2]! / 16]);
    expect(newest(r).at.slice(3)).not.toEqual([s.act.pX[0], s.act.pY[0], s.act.pZ[0]! / 16]);
  });

  it('a stop bursts the newest launch of its slot only', () => {
    // Two launches of slot 3 in the ring (the older one's stop went unseen), and one of slot 5.
    const { s, r } = recorder(SHORT());
    for (const [k, slot] of [[2, 3], [4, 5], [5, 3]] as const) {
      r.kind[k] = RecordKind.launch;
      r.slot[k] = slot;
      r.tick[k] = 10 + k;
    }
    r.head = 6;
    s.act.endN = 1;
    s.act.endSlot[0] = 3;
    s.act.endAt.set([7.25, 1.5, 9]);
    s.tick = 40;
    recordShots(r, s);
    expect([2, 4, 5].map((k) => r.kind[k])).toEqual([RecordKind.launch, RecordKind.launch, RecordKind.burst]);
    expect(entryAt(r, 5)).toMatchObject({ end: 40, at: [0, 0, 0, 7.25, 1.5, 9 / 16] });
    expect(r.head).toBe(6);
  });
});

describe('the ring', () => {
  it(`keeps the last SHOT_RING (${SHOT_RING}) shots: the ${SHOT_RING + 1}th overwrites the oldest`, () => {
    const { r, step } = recorder(SHORT());
    const ticks: number[] = [];
    for (let n = 0; n < SHOT_RING + 1; n++) {
      step(FIRE);
      ticks.push(newest(r).tick);
      step(FIRE, RIFLE_PERIOD_TICKS - 1);
    }
    expect(r.head).toBe(1);
    expect(entries(r).map((e) => e.tick)).toEqual(ticks.slice(1));
    expect(entries(r).every((e) => e.kind === RecordKind.wall)).toBe(true);
  });

  it(`a shell that stops within 39 cells bursts though SHOT_RING − 1 rifle shots followed it (40 ticks of cooldown, then 90)`, () => {
    // The wall cell at x = 39: the shell reaches it 37.5 cells out, on tick 125 or 126, with the 15th rifle shot (41 + 14·6).
    const { s, r, step } = recorder(corridor(`${'.'.repeat(38)}#${'.'.repeat(10)}`, PLAYER));
    step(LAUNCH);
    step(intent({ weapon: 1 }), LAUNCHER_PERIOD_TICKS - 1);
    let shots = 0;
    while (s.act.pAlive[0] === 1) {
      step(FIRE);
      if (s.act.shotWeapon === 1) shots++;
    }
    expect(shots).toBe(SHOT_RING - 1);
    const kinds = entries(r).map((e) => e.kind);
    expect(kinds).toEqual([RecordKind.burst, ...Array.from({ length: SHOT_RING - 1 }, () => RecordKind.wall)]);
    expect(Math.floor(entries(r)[0]!.at[3]!)).toBe(38 + 1);
  });

  it('a launch overwritten before its shell stops leaves no burst behind', () => {
    // The shell flies 70 cells; 40 ticks of cooldown, then 16 rifle shots, take 130 ticks (39 cells of its flight).
    const { s, r, step } = recorder(corridor('.'.repeat(70), PLAYER));
    step(LAUNCH);
    step(intent({ weapon: 1 }), LAUNCHER_PERIOD_TICKS - 1);
    let shots = 0;
    while (shots < SHOT_RING) {
      step(FIRE);
      if (s.act.shotWeapon === 1) shots++;
    }
    expect(s.act.pAlive[0]).toBe(1);
    expect(entries(r).map((e) => e.kind)).toEqual(Array.from({ length: SHOT_RING }, () => RecordKind.far));
    while (s.act.pAlive[0] === 1) step(IDLE_INTENT);
    expect(entries(r).map((e) => e.kind)).toEqual(Array.from({ length: SHOT_RING }, () => RecordKind.far));
  });
});

describe('fillShotView', () => {
  it('a hit: its trace at ages 0..TRACE_TICKS − 1, its impact (hitImpact) at 0..IMPACT_TICKS − 1, both at the end point', () => {
    const { r, step } = recorder(room(['player 1.5 2.5 0', 'gunner 6.5 2.5 180']));
    step(FIRE);
    const e = newest(r);
    expect(e.kind).toBe(RecordKind.hit);
    const end = e.at.slice(3) as number[];
    for (let age = 0; age <= IMPACT_TICKS + 1; age++) {
      const want = [
        ...(age < TRACE_TICKS ? [{ kind: ShotKind.hit, age, at: end }] : []),
        ...(age < IMPACT_TICKS ? [{ kind: ShotKind.hitImpact, age, at: end }] : []),
      ];
      expect(viewAt(r, e.tick + age), `age ${age}`).toEqual(want);
    }
    expect(viewAt(r, e.tick - 1)).toEqual([]);
  });

  it('a wall: its trace and its impact; a far shot: its trace only, never an impact', () => {
    for (const [lv, trace, impact] of [
      [SHORT(), ShotKind.wall, true],
      [corridor('.'.repeat(60), PLAYER), ShotKind.far, false],
    ] as const) {
      const { r, step } = recorder(lv);
      step(FIRE);
      const e = newest(r);
      const end = e.at.slice(3) as number[];
      for (let age = 0; age <= IMPACT_TICKS; age++) {
        const want = [...(age < TRACE_TICKS ? [{ kind: trace, age, at: end }] : []), ...(impact && age < IMPACT_TICKS ? [{ kind: ShotKind.impact, age, at: end }] : [])];
        expect(viewAt(r, e.tick + age), `kind ${trace}, age ${age}`).toEqual(want);
      }
    }
  });

  it('a launch shows nothing (its streak comes from the ProjectileView); its burst an impact at ages 0..IMPACT_TICKS − 1 from the stop', () => {
    const { s, r, step } = recorder(SHORT());
    step(LAUNCH);
    expect(viewAt(r, s.tick)).toEqual([]);
    while (s.act.pAlive[0] === 1) {
      step(IDLE_INTENT);
      if (s.act.pAlive[0] === 1) expect(viewAt(r, s.tick), `tick ${s.tick}`).toEqual([]);
    }
    const stop = s.tick;
    const end = newest(r).at.slice(3) as number[];
    for (let age = 0; age <= IMPACT_TICKS; age++) expect(viewAt(r, stop + age), `age ${age}`).toEqual(age < IMPACT_TICKS ? [{ kind: ShotKind.impact, age, at: end }] : []);
  });

  it('oldest first: a shot’s rows come before a later shot’s', () => {
    const { r, step } = recorder(SHORT());
    step(FIRE);
    const first = newest(r);
    step(FIRE, RIFLE_PERIOD_TICKS);
    const second = newest(r);
    expect(second.tick - first.tick).toBe(RIFLE_PERIOD_TICKS);
    const at = second.tick + 1;
    expect(viewAt(r, at).map((row) => [row.kind, row.age])).toEqual([
      [ShotKind.impact, RIFLE_PERIOD_TICKS + 1],
      [ShotKind.wall, 1],
      [ShotKind.impact, 1],
    ]);
  });

  it(`a view of SHOT_VIEW_ROWS (${SHOT_VIEW_ROWS}) rows holds a trace and an impact for every entry; a smaller one fills to its capacity`, () => {
    // A ring of SHOT_RING hits on one tick (made up: the sim fires one shot a tick at most).
    const r = createShotRecord();
    for (let k = 0; k < SHOT_RING; k++) {
      r.kind[k] = RecordKind.hit;
      r.tick[k] = 5;
      r.at.set([0, 0, 0, k, 1, 0.5], 6 * k);
    }
    const all = viewAt(r, 5);
    expect(SHOT_VIEW_ROWS).toBe(2 * SHOT_RING);
    expect(all).toHaveLength(2 * SHOT_RING);
    expect(all.map((row) => row.at[0])).toEqual(Array.from({ length: SHOT_RING }, (_, k) => [k, k]).flat());
    expect(viewAt(r, 5, 5)).toEqual(all.slice(0, 5));
  });
});

describe('snapshot bytes', () => {
  /**
   * A wrapped record with every kind but wall in it: 4 hits on a gunner (the 4th kills it), a launch that has burst
   * at the end wall, a launch in flight, then 11 far rifle shots, which overwrite the first hit.
   */
  function busy(): ShotRecord {
    const { r, step } = recorder(corridor('.'.repeat(60), ['player 1.5 1.5 0', 'gunner 6.5 1.5 0']));
    step(FIRE, 4 * RIFLE_PERIOD_TICKS);
    step(LAUNCH);
    step(intent({ weapon: 2 }), 200);
    step(LAUNCH);
    step(intent({ weapon: 1 }), LAUNCHER_PERIOD_TICKS - 1);
    step(FIRE, 11 * RIFLE_PERIOD_TICKS);
    return r;
  }

  it(`round-trips: SHOT_RECORD_BYTES (${SHOT_RECORD_BYTES}) bytes, head then SHOT_RING entries of ${SHOT_ENTRY_BYTES}`, () => {
    expect(SHOT_RECORD_BYTES).toBe(1 + SHOT_RING * SHOT_ENTRY_BYTES);
    const fresh = encodeShotRecord(createShotRecord());
    expect(fresh).toHaveLength(SHOT_RECORD_BYTES);
    expect(fresh[0]).toBe(0);
    for (let k = 0; k < SHOT_RING; k++) expect([fresh[1 + k * SHOT_ENTRY_BYTES], fresh[2 + k * SHOT_ENTRY_BYTES]]).toEqual([RecordKind.empty, NO_SHELL]);
    const r = busy();
    const bytes = encodeShotRecord(r);
    const back = createShotRecord();
    expect(decodeShotRecord(back, bytes)).toBe(true);
    expect(encodeShotRecord(back)).toEqual(bytes);
    expect(entries(back)).toEqual(entries(r));
    expect(back.head).toBe(r.head);
    expect(r.head, 'wrapped').toBe(1);
    expect(entries(r).map((e) => e.kind)).toEqual([
      ...[1, 2, 3].map(() => RecordKind.hit),
      RecordKind.burst,
      RecordKind.launch,
      ...Array.from({ length: 11 }, () => RecordKind.far),
    ]);
  });

  it('refuses a wrong length, a head past the ring, an unknown kind, a slot past the pool, a non-finite point; and changes nothing', () => {
    const r = busy();
    const good = encodeShotRecord(r);
    const e = 1 + 3 * SHOT_ENTRY_BYTES; // entry 3
    const corrupt = (f: (b: Uint8Array, v: DataView) => void): Uint8Array => {
      const b = good.slice();
      f(b, new DataView(b.buffer));
      return b;
    };
    const bad: [string, Uint8Array][] = [
      ['short', good.subarray(0, good.length - 1)],
      ['long', new Uint8Array([...good, 0])],
      ['head', corrupt((b) => (b[0] = SHOT_RING))],
      ['kind', corrupt((b) => (b[e] = RecordKind.burst + 1))],
      ['slot 64', corrupt((b) => (b[e + 1] = 64))],
      ['slot 0xfe', corrupt((b) => (b[e + 1] = 0xfe))],
      ...[0, 1, 2, 3, 4, 5].flatMap((f): [string, Uint8Array][] => [
        [`NaN in float ${f}`, corrupt((_, v) => v.setFloat64(e + 14 + 8 * f, NaN, true))],
        [`Infinity in float ${f}`, corrupt((_, v) => v.setFloat64(e + 14 + 8 * f, -Infinity, true))],
      ]),
      ['all 0xff', new Uint8Array(SHOT_RECORD_BYTES).fill(0xff)],
    ];
    const target = busy();
    for (const [what, b] of bad) {
      expect(decodeShotRecord(target, b), what).toBe(false);
      expect(encodeShotRecord(target), `${what}: unchanged`).toEqual(good);
    }
    // The edges that are fine: head SHOT_RING − 1, the last slot and none, a burst.
    const edges = corrupt((b) => {
      b[0] = SHOT_RING - 1;
      b[e] = RecordKind.burst;
      b[e + 1] = 63;
      b[e + SHOT_ENTRY_BYTES + 1] = NO_SHELL;
    });
    expect(decodeShotRecord(createShotRecord(), edges)).toBe(true);
  });
});

/** An open room, 12 by 3 cells inside. */
function room(things: string[]): Level {
  const wall = '#'.repeat(14);
  return level({ plan: [wall, ...Array.from({ length: 3 }, () => `#${'.'.repeat(12)}#`), wall], things });
}

/** The pillar room of the bearing test, with the player thing given. */
function parseOk(plan: string[], floor: string[], ceil: string[], player: string): Level {
  const r = parseLevel(['#level format=v1 id=t', '[plan]', ...plan, '[floor]', ...floor, '[ceil]', ...ceil, '[things]', player, ''].join('\n'));
  if (!r.ok) throw new Error(`${r.line}:${r.col}: ${r.reason}`);
  return r.level;
}
