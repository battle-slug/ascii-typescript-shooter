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
//   creature's projectile takes the slot later in that tick;
// - a bomb's throw (R24, at the user's request) is a toss, kept as a launch is,
//   and its slot's stop, the burst, makes it a boom at the burst point and tick.
// fillShotView turns it into the ShotView a typeset draws (render/contracts.ts),
// oldest first: a hit, wall or far trace at ages 0..TRACE_TICKS − 1, a hit's, a
// wall's, a burst's or a boom's impact at ages 0..IMPACT_TICKS − 1, and a
// boom's balloon row at ages 0..BOOM_TICKS − 1. The ring is the fewest entries
// that keep a launch, under continuous rifle fire after it, through its shell's
// longest flight and its burst's whole impact mark (the worst case, in 'the
// ring'); a toss it keeps through its balloon. Its snapshot bytes round-trip,
// and a bad record is refused without a change.

import { describe, expect, it } from 'vitest';
import { ROLE, TEXEL_BYTES } from '../../src/core/cells/buffer.ts';
import { Role } from '../../src/core/cells/roles.ts';
import { HEIGHT_PER_DIGIT, LEVEL_MAX_DIGIT, parseLevel, type Level } from '../../src/core/level/format.ts';
import { BAM_TURN } from '../../src/core/math/angle.ts';
import { detSinCos } from '../../src/core/math/detrig.ts';
import { createShotView, ShotKind, type ShotView } from '../../src/core/render/contracts.ts';
import {
  BOOM_TICKS,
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
import { createSession, type Session } from '../../src/core/session.ts';
import { SHOT_ALONG } from '../../src/core/sim/actors.ts';
import { IDLE_INTENT, type TickIntent } from '../../src/core/sim/input.ts';
import { createSim, stepSim, type Sim } from '../../src/core/sim/state.ts';
import { BOMB_FALL, BOMB_PERIOD_TICKS, CREATURE_HEIGHT, EYE_HEIGHT, LAUNCHER_PERIOD_TICKS, MAX_RANGE, PROJECTILE_TTL_TICKS, RIFLE_PERIOD_TICKS } from '../../src/core/tuning.ts';
import { level as levelText, replay } from '../determinism/shared.ts';
import { level } from './scene.ts';

const intent = (o: Partial<TickIntent>): TickIntent => ({ ...IDLE_INTENT, ...o });
const FIRE = intent({ fire: 1 });
const LAUNCH = intent({ weapon: 2, fire: 1 });
const THROW = intent({ weapon: 4, fire: 1 });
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
/** Three ammo pickups under the player at (1.5, 1.5), taken on the first tick: 50 + 3·20 = 110 rounds, a launch and 95 rifle shots. */
const AMMO = ['ammo 1.5 1.5', 'ammo 1.5 1.5', 'ammo 1.5 1.5'];

/** The range's row, and the yaw the rifle fires along after the launch: 10° left of the shell's, so its shots go far and leave no impact. */
const RANGE_Y = 13.5;
const AIM_OFF = intent({ weapon: 1, fire: 1, turnBam: -Math.round((BAM_TURN * 10) / 360) });
const HOLD = intent({ weapon: 1, fire: 1 });
/**
 * An open room `w` cells wide and 14 tall inside, the player on its bottom row at (x0, RANGE_Y) facing east over
 * three ammo pickups, and, with `pillar`, a wall cell on that row at x = pillar for the shell to stop on. The rifle's
 * line, 10° to the left, meets no wall within MAX_RANGE.
 */
function rangeText(w: number, x0: number, pillar: number | null): string {
  const plan = Array.from({ length: 16 }, (_, y) => [...Array(w + 2).keys()].map((x) => (x === 0 || y === 0 || x === w + 1 || y === 15 || (x === pillar && y === 13) ? '#' : '.')).join(''));
  const digits = (d: string): string[] => plan.map((row) => [...row].map((ch) => (ch === '#' ? '0' : d)).join(''));
  const at = `${x0} ${RANGE_Y}`;
  return ['#level format=v1 id=t', '[plan]', ...plan, '[floor]', ...digits('0'), '[ceil]', ...digits('8'), '[things]', `player ${at} 0`, `ammo ${at}`, `ammo ${at}`, `ammo ${at}`, ''].join('\n');
}
function parsed(text: string): Level {
  const r = parseLevel(text);
  if (!r.ok) throw new Error(`${r.line}:${r.col}: ${r.reason}`);
  return r.level;
}
const range = (w: number, x0: number, pillar: number | null): Level => parsed(rangeText(w, x0, pillar));

/** The overlay texels of a Session's frame that hold an impact mark. */
function impactCells(s: Session): number {
  const gpu = s.overlay.gpu;
  let n = 0;
  for (let o = 0; o < gpu.length; o += TEXEL_BYTES) if (gpu[o + ROLE] === Role.shotImpact) n++;
  return n;
}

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

describe('recordShots: the bomb', () => {
  /** A level lane 20 cells long: a toss from (1.5, 1.5) east bursts on the floor 7.9 cells out. */
  const LANE = (): Level => corridor('.'.repeat(20), PLAYER);

  it('a throw is a toss: it keeps the bomb’s slot and ends at its origin, the eye; when the bomb bursts it becomes a boom at the burst point and tick', () => {
    const { s, r, step } = recorder(LANE());
    step(THROW);
    const yaw = s.player.yaw;
    const toss = { kind: RecordKind.toss, slot: 0, tick: 1, end: 0, yaw, at: [1.5, 1.5, EYE, 1.5, 1.5, EYE] };
    expect(newest(r)).toEqual(toss);
    while (s.act.pAlive[0] === 1) {
      step(IDLE_INTENT);
      if (s.act.pAlive[0] === 1) expect(newest(r), `tick ${s.tick}`).toEqual(toss);
    }
    expect(s.tick).toBe(40);
    expect(newest(r)).toEqual({ ...toss, kind: RecordKind.boom, end: 40, at: [1.5, 1.5, EYE, s.act.endAt[0]!, 1.5, 0] });
    expect(newest(r).at[3]).toBeCloseTo(9.4, 9);
    expect(entries(r)).toHaveLength(1);
  });

  it('kinds: a stopped kind is its flying kind + 1, launch to burst and toss to boom, and a stop turns the newest of its slot’s, whichever it is', () => {
    expect([RecordKind.burst - RecordKind.launch, RecordKind.boom - RecordKind.toss]).toEqual([1, 1]);
    const { s, r } = recorder(LANE());
    for (const [k, kind] of [[1, RecordKind.toss], [2, RecordKind.launch]] as const) {
      r.kind[k] = kind;
      r.slot[k] = 7;
      r.tick[k] = 10 + k;
    }
    r.head = 3;
    s.act.endN = 1;
    s.act.endSlot[0] = 7;
    s.act.endAt.set([7.25, 1.5, 0]);
    s.tick = 40;
    recordShots(r, s);
    expect([r.kind[1], r.kind[2]]).toEqual([RecordKind.toss, RecordKind.burst]);
  });

  it('fillShotView: a toss in flight gives no row (the bomb draws as a projectile); its boom an impact at ages 0..IMPACT_TICKS − 1 and a balloon row at 0..BOOM_TICKS − 1 from the burst, both at the burst point; never a trace', () => {
    const { s, r, step } = recorder(LANE());
    step(THROW);
    expect(viewAt(r, s.tick)).toEqual([]);
    while (s.act.pAlive[0] === 1) {
      step(IDLE_INTENT);
      if (s.act.pAlive[0] === 1) expect(viewAt(r, s.tick), `tick ${s.tick}`).toEqual([]);
    }
    const burst = s.tick;
    const end = newest(r).at.slice(3) as number[];
    for (let age = 0; age <= BOOM_TICKS; age++) {
      const want = [...(age < IMPACT_TICKS ? [{ kind: ShotKind.impact, age, at: end }] : []), ...(age < BOOM_TICKS ? [{ kind: ShotKind.boom, age, at: end }] : [])];
      expect(viewAt(r, burst + age), `age ${age}`).toEqual(want);
    }
    expect(BOOM_TICKS, 'one second').toBe(60);
  });

  it('the ring keeps a toss through its balloon under continuous rifle fire after it: overwritten 60 + 6·(SHOT_RING − 1) ticks after the throw, past the longest fall’s burst and BOOM_TICKS', () => {
    // The longest fall: from the eye over the deepest floor a level holds, at no start speed (tests/tuning.test.ts).
    let fall = 1;
    while ((BOMB_FALL * fall * (fall + 1)) / 2 < EYE_HEIGHT + LEVEL_MAX_DIGIT * HEIGHT_PER_DIGIT) fall++;
    expect(BOMB_PERIOD_TICKS + RIFLE_PERIOD_TICKS * (SHOT_RING - 1)).toBeGreaterThanOrEqual(fall + BOOM_TICKS);
    // On the lane: the throw, then the rifle held from the tick the cooldown allows; the balloon on every tick of it.
    const { s, r, step } = recorder(corridor('.'.repeat(20), [...PLAYER, ...AMMO]));
    step(THROW);
    let burst = -1;
    const shown: number[] = [];
    const rifle: number[] = [];
    for (let t = 0; t < 200; t++) {
      step(t < BOMB_PERIOD_TICKS - 1 ? IDLE_INTENT : HOLD);
      if (burst < 0 && s.act.endN > 0) burst = s.tick;
      if (s.act.shotWeapon === 1) rifle.push(s.tick);
      if (viewAt(r, s.tick).some((row) => row.kind === ShotKind.boom)) shown.push(s.tick);
    }
    expect(burst).toBe(40);
    expect(rifle[0], 'the rifle’s first shot, the tick the throw’s cooldown allows').toBe(1 + BOMB_PERIOD_TICKS);
    expect(rifle.length).toBeGreaterThan(20);
    expect(shown).toEqual(Array.from({ length: BOOM_TICKS }, (_, age) => burst + age));
  });
});

describe('the ring', () => {
  it(`keeps the last SHOT_RING (${SHOT_RING}) shots: the ${SHOT_RING + 1}th overwrites the oldest`, () => {
    const { r, step } = recorder(corridor('.....#....', [...PLAYER, ...AMMO]));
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

  // The ring's worst case: a launcher shot, then the rifle held from the first tick the shared cooldown allows. The
  // launch's entry must outlive the shell's flight plus IMPACT_TICKS, its burst's impact mark. The rifle's first shot
  // comes LAUNCHER_PERIOD_TICKS (40) after the launch and one comes every RIFLE_PERIOD_TICKS (6) after it, each into
  // the next entry, so the SHOT_RING-th takes the launch's entry 40 + 6·(SHOT_RING − 1) ticks after it. The longest
  // flight is a shell's time-out, PROJECTILE_TTL_TICKS − 1 (599) ticks after its launch, about 179.7 cells out: so
  // 40 + 6·(SHOT_RING − 1) ≥ 599 + 8, and SHOT_RING ≥ 96. (With 16, a shell stopping more than 39 cells out lost its
  // burst; with 18, one stopping more than 40.5 cells out would lose part of its mark, and past 42.6 its burst.)
  it(`SHOT_RING (${SHOT_RING}) is the smallest ring whose launch outlives the longest flight and its burst's mark under continuous rifle fire`, () => {
    const mustOutlive = PROJECTILE_TTL_TICKS - 1 + IMPACT_TICKS;
    const overwrittenAfter = (ring: number): number => LAUNCHER_PERIOD_TICKS + RIFLE_PERIOD_TICKS * (ring - 1);
    expect(overwrittenAfter(SHOT_RING)).toBeGreaterThanOrEqual(mustOutlive);
    expect(overwrittenAfter(SHOT_RING - 1)).toBeLessThan(mustOutlive);
  });

  /** The worst case's stops: [what, the range's width, the player's x, the pillar's x (none: the shell times out), how far out it stops]. */
  const STOPS: readonly (readonly [string, number, number, number | null, number])[] = [
    ['times out, the farthest a shell flies', 190, 1.5, null, 0.3 * (PROJECTILE_TTL_TICKS - 1)],
    ['stops 40 cells out', 46, 2, 42, 40],
    ['stops 39.5 cells out', 46, 1.5, 41, 39.5],
  ];

  it.each(STOPS)('the worst case, a shell that %s: its burst and its whole impact mark are in the view at 60 Hz and at both 30 Hz phases', (_, w, x0, pillar, out) => {
    const { s, r, step } = recorder(range(w, x0, pillar));
    const v = createShotView(SHOT_VIEW_ROWS);
    /** Per tick after each step: the impact rows of the view at that tick (the rifle's far shots have none: only the burst's). */
    const impacts = new Map<number, { age: number; at: number[] }[]>();
    let stop = -1;
    const look = (): void => {
      fillShotView(r, s.tick, v);
      impacts.set(s.tick, rows(v).filter((row) => row.kind === ShotKind.impact).map(({ age, at }) => ({ age, at })));
    };
    step(LAUNCH);
    const launch = s.tick;
    look();
    step(AIM_OFF);
    look();
    let stopAt: number[] = [];
    while (stop < 0 || s.tick < stop + IMPACT_TICKS + 2) {
      step(HOLD);
      look();
      if (s.act.endN > 0) {
        stop = s.tick;
        stopAt = [s.act.endAt[0]!, s.act.endAt[1]!, s.act.endAt[2]! / 16];
      }
    }
    expect(Math.hypot(stopAt[0]! - x0, stopAt[1]! - RANGE_Y), 'how far out it stopped').toBeCloseTo(out, 9);
    expect(s.act.ammo, 'the rifle never ran dry').toBeGreaterThan(0);
    // Its mark's ticks, the stop and the IMPACT_TICKS − 1 after it, and the burst's row on each; none before or after.
    const want = Array.from({ length: IMPACT_TICKS }, (_, age) => stop + age);
    for (const [cadence, typeset] of [
      ['60 Hz', (): boolean => true],
      ['30 Hz, even ticks', (t: number): boolean => t % 2 === 0],
      ['30 Hz, odd ticks', (t: number): boolean => t % 2 === 1],
    ] as const) {
      const shown = [...impacts].filter(([t, rs]) => t > launch && typeset(t) && rs.length > 0);
      expect(shown.map(([t]) => t), `${cadence}: the ticks the burst shows`).toEqual(want.filter(typeset));
      for (const [t, rs] of shown) expect(rs, `${cadence}, tick ${t}`).toEqual([{ age: t - stop, at: stopAt }]);
    }
  });

  it('a stop whose launch has left the ring changes no entry', () => {
    // The ring full of rifle shots, none a launch of slot 0, and slot 0's shell reported stopping.
    const { s, r } = recorder(SHORT());
    for (let k = 0; k < SHOT_RING; k++) {
      r.kind[k] = RecordKind.far;
      r.tick[k] = 1 + k;
    }
    r.head = 3;
    const before = encodeShotRecord(r);
    s.act.endN = 1;
    s.act.endSlot[0] = 0;
    s.act.endAt.set([7.25, 1.5, 9]);
    s.tick = SHOT_RING + 10;
    recordShots(r, s);
    expect(encodeShotRecord(r)).toEqual(before);
  });

  it('on screen, in a Session: a shell that stops 39.5 or 39.9 cells out (the last stop the shot pass draws, within MAX_RANGE) shows its burst on every typeset of its mark with the rifle held after it, at 60 Hz and at both 30 Hz phases', () => {
    // A stop 40 cells out lies 40 + 3e-13 out (the shell's steps round up), past MAX_RANGE: the record keeps it (above),
    // but the pass draws no mark there, so the last stop it draws is 39.9 cells out.
    for (const [x0, pillar, out] of [
      [1.5, 41, 39.5],
      [2.1, 42, 39.9],
    ] as const) {
      const text = rangeText(46, x0, pillar);
      const intents = [LAUNCH, AIM_OFF, ...Array<TickIntent>(IMPACT_TICKS + 160).fill(HOLD)];
      // The stop tick and point, from a bare sim beside it.
      const bare = recorder(parsed(text));
      let stop = -1;
      for (const i of intents) {
        bare.step(i);
        if (bare.s.act.endN > 0) {
          stop = bare.s.tick;
          expect(Math.hypot(bare.s.act.endAt[0]! - x0, bare.s.act.endAt[1]! - RANGE_Y)).toBeCloseTo(out, 9);
        }
      }
      expect(stop, 'the shell stopped').toBeGreaterThan(LAUNCHER_PERIOD_TICKS);
      const want = Array.from({ length: IMPACT_TICKS }, (_, age) => stop + age);
      for (const [cadence, lead] of [
        ['60 Hz', 0],
        ['30 Hz, even ticks', 0],
        ['30 Hz, odd ticks', 1],
      ] as const) {
        const s = createSession({ level: text, seed: 1, layout: 'pixel4a-portrait' });
        const shown: number[] = [];
        const typesets: number[] = [];
        const after = (): void => {
          typesets.push(s.tick);
          if (impactCells(s) > 0) shown.push(s.tick);
        };
        if (cadence === '60 Hz') {
          for (const i of intents) {
            s.step(i, { render: 'every' });
            after();
          }
        } else {
          let t = 0;
          if (lead === 1) {
            s.step(intents[t++]!);
            after();
          }
          for (; t + 1 < intents.length; t += 2) {
            s.step(intents.slice(t, t + 2), { render: 'last' });
            after();
          }
        }
        expect(typesets.filter((t) => t >= stop && t < stop + IMPACT_TICKS).length, `${cadence}: its typesets`).toBe(cadence === '60 Hz' ? IMPACT_TICKS : IMPACT_TICKS / 2);
        expect(shown, `${cadence}, ${out} cells out: the typesets with the burst's mark`).toEqual(want.filter((t) => typesets.includes(t)));
      }
    }
  }, 60_000);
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
   * at its time-out, a launch in flight, then SHOT_RING − 5 far rifle shots, which overwrite the first hit.
   */
  function busy(): ShotRecord {
    const { r, step } = recorder(corridor('.'.repeat(200), ['player 1.5 1.5 0', 'gunner 6.5 1.5 0', ...AMMO]));
    step(FIRE, 4 * RIFLE_PERIOD_TICKS);
    step(LAUNCH);
    step(intent({ weapon: 2 }), PROJECTILE_TTL_TICKS);
    step(LAUNCH);
    step(intent({ weapon: 1 }), LAUNCHER_PERIOD_TICKS - 1);
    step(FIRE, (SHOT_RING - 5) * RIFLE_PERIOD_TICKS);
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
      ...Array.from({ length: SHOT_RING - 5 }, () => RecordKind.far),
    ]);
  });

  it('every kind 0 to boom (7) restores, a bomb’s toss and boom among them; 8 is refused', () => {
    const good = encodeShotRecord(busy());
    const e = 1 + 3 * SHOT_ENTRY_BYTES;
    for (let kind = 0; kind <= RecordKind.boom + 1; kind++) {
      const b = good.slice();
      b[e] = kind;
      expect(decodeShotRecord(createShotRecord(), b), `kind ${kind}`).toBe(kind <= RecordKind.boom);
    }
    expect(RecordKind.boom).toBe(7);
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
      ['kind', corrupt((b) => (b[e] = RecordKind.boom + 1))],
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
    // The edges that are fine: head SHOT_RING − 1, the last slot and none, a burst and a boom, the last kind.
    const edges = corrupt((b) => {
      b[0] = SHOT_RING - 1;
      b[e] = RecordKind.burst;
      b[e + 1] = 63;
      b[e + SHOT_ENTRY_BYTES] = RecordKind.boom;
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
