// The committed replays (tests/replays/*.replay.txt), run through the Session
// in lockstep: behavior assertions per replay. Their per-tick hashes, recorded
// after these pass, are checked in hashes.shared.test.ts.
// Shared: Node and the browser projects (Chromium, WebKit) run this file.
// Since task 1.6 the test level's creatures are live: the lit-room pair sees
// the player at the start and chases, so frames compare scenery with the
// creature cells masked. A door, once opened, stays open for the rest of the
// session (origin R24, at the user's request): no committed replay sees one
// close.
// Task 1.5 added warn-at-tick-100 (a natural warning that begins at tick 100
// and fires at 115) and crowd-alert (the penned crowd alerted by one shot);
// the stress replay comes with task 1.8, and weapon-switch (both weapons fired
// and swapped) with the weapon view; bomb-throw (two bombs thrown from the
// start, each burst killing a pair) with the bomb (R24, at the user's request).

import { describe, expect, it } from 'vitest';
import { cellIndex, FLAGS, GLYPH, overlayIndex, ROLE, TEXEL_BYTES, type CellView } from '../../src/core/cells/buffer.ts';
import { Flag, Role } from '../../src/core/cells/roles.ts';
import { parseLevel } from '../../src/core/level/format.ts';
import { AMMO_DEAD, AMMO_LOW, AMMO_OFF, AMMO_OUT, AMMO_OUT_FIST } from '../../src/core/input/status.ts';
import { BAM_TURN } from '../../src/core/math/angle.ts';
import { detSinCosIn } from '../../src/core/math/detrig.ts';
import { isClosed, Tag } from '../../src/core/render/contracts.ts';
import { expandReplay, serializeReplay } from '../../src/core/replay/format.ts';
import { runReplay } from '../../src/core/replay/run.ts';
import type { Session } from '../../src/core/session.ts';
import { CreatureState } from '../../src/core/sim/actors.ts';
import type { TickIntent } from '../../src/core/sim/input.ts';
import { createSim, stepSim } from '../../src/core/sim/state.ts';
import { MoverPhase, useTarget } from '../../src/core/sim/world.ts';
import {
  AMMO_DROP,
  BOMB_AMMO,
  BOMB_PERIOD_TICKS,
  BOMB_RADIUS,
  DOOR_SPEED,
  FIST_DAMAGE,
  FIST_PERIOD_TICKS,
  GUNNER_DAMAGE,
  GUNNER_HEALTH,
  KEY_TURN_BAM_PER_TICK,
  LAUNCHER_AMMO,
  LIFT_SPEED,
  NOISE_RANGE,
  PLAYER_MAX_HEALTH,
  PLAYER_RADIUS,
  PLAYER_START_AMMO,
  REFILL_AMMO,
  REFILL_TICKS,
  RIFLE_AMMO,
  RIFLE_DAMAGE,
  RIFLE_PERIOD_TICKS,
  SPITTER_HEALTH,
  WARN_MAX,
  WARN_TICKS,
} from '../../src/core/tuning.ts';
import { aimMarkCells } from '../../src/core/typeset/aim.ts';
import { WEAPON_PIECES, weaponSize } from '../../src/core/typeset/weapon.ts';
import { CADENCES, expectOnScreen, FIRING } from './onscreen.ts';
import { level, REPLAY_NAMES as NAMES, REPLAY_TIMEOUT_MS, replay as readReplay } from './shared.ts';

const LEVEL = level('typesetter-test');

/** Runs a replay on its own level, calling `each` after every tick. */
const run = (name: string, each: (s: Session) => void) => {
  const rp = readReplay(name);
  return runReplay(rp, level(rp.header.level), { name, onTick: each });
};

/** The glyph plane only (meta lines differ by tick). */
const glyphs = (s: Session): string => s.frame('text');

const isCreatureCell = (role: number): boolean => role === Role.creatureLetter || role === Role.creatureBody || role === Role.outline;

/** The scene glyph plane as rows, with every cell a creature (letter, body or outline) holds in either frame blanked. */
function scenery(a: Pick<CellView, 'meta' | 'gpu'>, b: Pick<CellView, 'meta' | 'gpu'>): [string, string] {
  const { cols, rows, stride } = a.meta;
  let ta = '';
  let tb = '';
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const o = cellIndex(stride, c, r) * TEXEL_BYTES;
      const masked = isCreatureCell(a.gpu[o + ROLE]!) || isCreatureCell(b.gpu[o + ROLE]!);
      ta += masked ? '?' : String.fromCharCode(0x20 + a.gpu[o + GLYPH]!);
      tb += masked ? '?' : String.fromCharCode(0x20 + b.gpu[o + GLYPH]!);
    }
    ta += '\n';
    tb += '\n';
  }
  return [ta, tb];
}

/** Whether a circle at (x, y) of radius r overlaps cell (cx, cy). */
const overlapsCell = (x: number, y: number, r: number, cx: number, cy: number): boolean => {
  const px = Math.min(Math.max(x, cx), cx + 1);
  const py = Math.min(Math.max(y, cy), cy + 1);
  return (x - px) * (x - px) + (y - py) * (y - py) < r * r;
};

it('the replays are committed', () => {
  expect(NAMES).toEqual(['bomb-throw', 'crowd-alert', 'door-use', 'dry-run', 'key-doors', 'lift-ride', 'stress-arena', 'turn-sweep', 'walk-route', 'warn-at-tick-100', 'weapon-switch']);
});

describe('stress-arena', () => {
  it('12 creatures, about 20 projectiles in flight at the peak, 4 point lights, and rapid fire held for seconds at a time', () => {
    const replay = readReplay('stress-arena');
    expect(replay.header.level).toBe('stress-arena');
    const lv = parseLevel(level('stress-arena'));
    if (!lv.ok) throw new Error(lv.reason);
    expect(lv.level.things.filter((t) => t.kind === 'gunner' || t.kind === 'spitter')).toHaveLength(12);
    expect(lv.level.things.filter((t) => t.kind === 'spawner')).toHaveLength(20);
    expect(lv.level.things.filter((t) => t.kind === 'light')).toHaveLength(4);
    let peak = 0;
    let shots = 0;
    let runStart = -1;
    let lastShot = -1e9;
    let longest = 0;
    let lastAmmo = -1;
    let alerted = 0;
    runReplay(replay, level('stress-arena'), {
      onTick: (s) => {
        const st = s.state();
        peak = Math.max(peak, st.projectiles.filter((p) => !p.fromPlayer).length);
        alerted = Math.max(alerted, st.actors.filter((a) => a.state !== 'unaware').length);
        const fired = lastAmmo >= 0 && st.player.ammo < lastAmmo;
        lastAmmo = st.player.ammo;
        if (!fired) return;
        shots++;
        if (s.tick - lastShot > RIFLE_PERIOD_TICKS) runStart = s.tick;
        lastShot = s.tick;
        longest = Math.max(longest, s.tick - runStart);
      },
    });
    expect(alerted).toBe(12);
    expect(peak).toBeGreaterThanOrEqual(16);
    expect(shots).toBeGreaterThanOrEqual(100);
    // Rapid fire: one shot every RIFLE_PERIOD_TICKS for at least 5 seconds without a break.
    expect(longest).toBeGreaterThanOrEqual(300);
  }, REPLAY_TIMEOUT_MS);

  it('never selects a weapon: the headroom flash check judges this replay alone, and a swap or a rise would move the weapon art’s footprint (tools/bots/stress-arena.ts)', () => {
    const replay = readReplay('stress-arena');
    expect(replay.runs.every((r) => r.intent.weapon === 0)).toBe(true);
  });
});

describe('turn-sweep', () => {
  it('a keyboard turn moves col0 right by 1 or 2 columns a tick; turning back and a whole mouse turn restore the start frame', () => {
    const replay = readReplay('turn-sweep');
    const at = new Map<number, string>();
    const col0: number[] = [];
    let M = 0;
    let cells390: Pick<CellView, 'meta' | 'gpu'> | null = null;
    const { session } = runReplay(replay, LEVEL, {
      onTick: (s) => {
        const cv = s.frame('cells');
        M = cv.meta.M;
        col0[s.tick] = cv.meta.col0;
        at.set(s.tick, glyphs(s));
        if (s.tick === 390) cells390 = { meta: { ...cv.meta }, gpu: cv.gpu.slice() };
      },
    });
    const start = runReplay(replay, LEVEL, { to: 0 }).session;
    const at390 = cells390!;
    col0[0] = start.frame('cells').meta.col0;
    // Ticks 11..190 turn right at KEY_TURN_BAM_PER_TICK, about 1.7 columns.
    for (let t = 11; t <= 190; t++) expect([1, 2], `tick ${t}`).toContain((col0[t]! - col0[t - 1]! + M) % M);
    for (let t = 201; t <= 380; t++) expect([1, 2], `tick ${t}`).toContain((col0[t - 1]! - col0[t]! + M) % M);
    // The creatures moved (the lit-room pair chases): the scenery is the start frame's.
    expect(at.get(390)).not.toBe(glyphs(start));
    const [a, b] = scenery(at390, start.frame('cells'));
    expect(a).toBe(b);
    const [c, d] = scenery(session.frame('cells'), start.frame('cells'));
    expect(c).toBe(d);
    expect(at390.meta.col0).toBe(start.frame('cells').meta.col0);
    expect(session.frame('cells').meta.col0).toBe(start.frame('cells').meta.col0);
    expect(session.state().player.yaw).toBe(start.state().player.yaw);
    expect(session.state().player.x).toBe(start.state().player.x);
  });
});

describe('walk-route', () => {
  it('walks out of the lit room and east down the corridor without entering a solid cell', () => {
    let lastX = 0;
    const { session } = run('walk-route', (s) => {
      lastX = s.state().player.x;
    });
    const p = session.state().player;
    expect(p.y).toBeGreaterThanOrEqual(14 + PLAYER_RADIUS);
    expect(p.y).toBeLessThanOrEqual(16 - PLAYER_RADIUS);
    expect(lastX).toBeGreaterThan(30);
  });

  it('every tick: the player circle overlaps only open cells (no door or lift on the route)', () => {
    const replay = readReplay('walk-route');
    const lv = parseLevel(LEVEL);
    if (!lv.ok) throw new Error(lv.reason);
    const snapGrid = lv.level.grid;
    runReplay(replay, LEVEL, {
      onTick: (s) => {
        const { x, y } = s.state().player;
        for (const [dx, dy] of [[-1, -1], [1, -1], [-1, 1], [1, 1]] as const) {
          const cx = Math.floor(x + dx * PLAYER_RADIUS * 0.99);
          const cy = Math.floor(y + dy * PLAYER_RADIUS * 0.99);
          expect(isClosed(snapGrid, cy * snapGrid.w + cx), `tick ${s.tick} at (${x}, ${y})`).toBe(false);
        }
      },
    });
  });
});

describe('door-use', () => {
  it('the closed door stops the player; use opens it; the player walks through; it is open from its full travel to the end, as a door once opened stays', () => {
    const phases: [number, string][] = [];
    const ys: number[] = [];
    run('door-use', (s) => {
      const st = s.state();
      const door = st.movers.find((m) => m.kind === 'door' && m.at[0] === 7 && m.at[1] === 16)!;
      if (phases.at(-1)?.[1] !== door.phase) phases.push([s.tick, door.phase]);
      if (door.phase === 'open') expect(door.travel, `tick ${s.tick}`).toBe(door.span);
      ys[s.tick] = st.player.y;
    });
    // Ticks 57..186 walk south into the closed door at y = 16.
    expect(Math.max(...ys.slice(57, 187))).toBeLessThanOrEqual(16 - PLAYER_RADIUS);
    expect(ys[186]).toBeCloseTo(16 - PLAYER_RADIUS, 2);
    // Use at tick 187, walk through from tick 208.
    expect(Math.max(...ys.slice(1))).toBeGreaterThan(18 + PLAYER_RADIUS);
    // Open at its full travel 16 ticks after the use (its 32 at DOOR_SPEED), and open on every tick after, to the run's last (469).
    expect(phases).toEqual([
      [1, 'rest'],
      [187, 'active'],
      [202, 'open'],
    ]);
    expect(ys).toHaveLength(470);
  });

  it('the open door shows in the frame: the start frame differs from the frame at the door with it open', () => {
    const replay = readReplay('door-use');
    const before = runReplay(replay, LEVEL, { to: 186 }).session;
    const open = runReplay(replay, LEVEL, { to: 205 }).session;
    expect(open.frame('text')).not.toBe(before.frame('text'));
    // Looking south through the open doorway: the centre column has architecture rows.
    const cells = open.frame('cells');
    const mid = cells.meta.cols >> 1;
    expect(cells.gpu[cellIndex(cells.meta.stride, mid, cells.meta.rows >> 1) * TEXEL_BYTES + ROLE]).not.toBe(0);
  });
});

describe('lift-ride', () => {
  // Scene `lift`: cells (10, 21) and (11, 21), floor 16 (the top), span 16.
  const LIFT_TOP = 16;

  it('the lift runs rest → active → wait → returning → rest; the player rides it at its floor on every tick and walks off at the top', () => {
    const phases: string[] = [];
    let onLiftTicks = 0;
    let rodeUp = false;
    const { session } = run('lift-ride', (s) => {
      const st = s.state();
      const lift = st.movers.find((m) => m.kind === 'lift' && m.at[0] === 10 && m.at[1] === 21)!;
      if (phases.at(-1) !== lift.phase) phases.push(lift.phase);
      const p = st.player;
      const onLift = overlapsCell(p.x, p.y, PLAYER_RADIUS, 10, 21) || overlapsCell(p.x, p.y, PLAYER_RADIUS, 11, 21);
      const fullyOn = p.x - PLAYER_RADIUS > 10 && p.x + PLAYER_RADIUS < 12 && p.y - PLAYER_RADIUS > 21 && p.y + PLAYER_RADIUS < 22;
      if (fullyOn) {
        onLiftTicks++;
        expect(p.z, `tick ${s.tick}`).toBe(LIFT_TOP - lift.travel);
        if (lift.phase === 'returning') rodeUp = true;
      } else if (onLift) expect(p.z, `tick ${s.tick}`).toBeGreaterThanOrEqual(LIFT_TOP - lift.travel);
      expect(p.alive, `tick ${s.tick}`).toBe(true);
    });
    expect(phases).toEqual(['rest', 'active', 'wait', 'returning', 'rest']);
    expect(rodeUp).toBe(true);
    expect(onLiftTicks).toBeGreaterThan(Math.ceil(LIFT_TOP / LIFT_SPEED));
    const p = session.state().player;
    expect(p.z).toBe(LIFT_TOP);
    expect(p.y + PLAYER_RADIUS).toBeLessThan(21); // off the lift, on the platform (rows 18..20)
  });
});

// A door, once opened, stays open for the rest of the session (origin R24, at the user's request: "The door once
// opened by a player should never close"): on every tick of every committed replay, through the bare sim, no door's
// travel falls, no door waits or returns, and a door that has risen is open at its full travel from span / DOOR_SPEED
// ticks after its first rise to the run's end. The replays that open a door: door-use and lift-ride the mech-room
// door, key-doors the `?` door.
describe('every committed replay: a door, once opened, stays open', () => {
  /** The doors each replay opens, by their first cell. */
  const OPENS: Readonly<Record<string, readonly string[]>> = { 'door-use': ['7,16'], 'lift-ride': ['7,16'], 'key-doors': ['41,28'] };
  it.each(NAMES)('%s: no door’s travel falls, none waits or returns, and a door that has risen is open at its full travel within span / DOOR_SPEED ticks, to the end', (name) => {
    const rp = readReplay(name);
    const lv = parseLevel(level(rp.header.level));
    if (!lv.ok) throw new Error(lv.reason);
    const sim = createSim(lv.level, rp.header.seed);
    const w = sim.world.grid.w;
    const doors = sim.world.movers.filter((m) => m.kind === 'door');
    const last = doors.map(() => 0);
    const rose: (number | undefined)[] = doors.map(() => undefined);
    const faults: string[] = [];
    let tick = 0;
    for (const x of expandReplay(rp)) {
      stepSim(sim, x);
      tick++;
      doors.forEach((m, k) => {
        const at = `tick ${tick}, the door at ${(m.cells[0] ?? 0) % w},${Math.floor((m.cells[0] ?? 0) / w)}`;
        if (m.phase === MoverPhase.wait || m.phase === MoverPhase.returning) faults.push(`${at}: phase ${m.phase}`);
        if (m.travel < (last[k] ?? 0)) faults.push(`${at}: travel ${last[k]} to ${m.travel}`);
        last[k] = m.travel;
        if (m.travel > 0 && rose[k] === undefined) rose[k] = tick;
        const r = rose[k];
        if (r !== undefined && tick >= r + m.span / DOOR_SPEED - 1 && (m.phase !== MoverPhase.open || m.travel !== m.span)) faults.push(`${at}: phase ${m.phase}, travel ${m.travel} of ${m.span}, ${tick - r} ticks after it rose`);
      });
    }
    expect(faults.slice(0, 5)).toEqual([]);
    const opened = doors.flatMap((m, k) => (rose[k] === undefined ? [] : [`${(m.cells[0] ?? 0) % w},${Math.floor((m.cells[0] ?? 0) / w)}`]));
    expect(opened, 'the doors it opens').toEqual(OPENS[name] ?? []);
  }, REPLAY_TIMEOUT_MS);
});

interface LetterCell {
  readonly ent: number;
  readonly glyph: string;
  readonly reverse: boolean;
}

/** The creature letter cells of the visible frame. */
function letterCells(cv: Pick<CellView, 'meta' | 'gpu' | 'entity'>): LetterCell[] {
  const { cols, rows, stride } = cv.meta;
  const out: LetterCell[] = [];
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const i = cellIndex(stride, c, r);
      const o = i * TEXEL_BYTES;
      if (cv.gpu[o + ROLE] !== Role.creatureLetter) continue;
      out.push({ ent: cv.entity[i]!, glyph: String.fromCharCode(0x20 + cv.gpu[o + GLYPH]!), reverse: (cv.gpu[o + FLAGS]! & Flag.reverse) !== 0 });
    }
  }
  return out;
}

/** The entities of `ids` drawn as the 2-row figure (R4: a stick figure from 2 rows): their arms, `/` and `\`, either side of their letter. */
function stickFigures(cv: Pick<CellView, 'meta' | 'gpu' | 'entity'>, ids: readonly number[]): number[] {
  const { cols, rows, stride } = cv.meta;
  const out: number[] = [];
  const at = (c: number, r: number): [number, number, number] => {
    const i = cellIndex(stride, c, r);
    return [cv.entity[i]!, cv.gpu[i * TEXEL_BYTES + ROLE]!, cv.gpu[i * TEXEL_BYTES + GLYPH]!];
  };
  const slash = '/'.charCodeAt(0) - 0x20;
  const back = '\\'.charCodeAt(0) - 0x20;
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const [ent, role] = at(c, r);
      if (role !== Role.creatureLetter || !ids.includes(ent)) continue;
      const [le, lr, lg] = at(c - 1, r);
      const [re, rr, rg] = at(c + 1, r);
      if (le === ent && re === ent && lr === Role.creatureBody && rr === Role.creatureBody && lg === slash && rg === back) out.push(ent);
    }
  }
  return out;
}

/**
 * The size latch's list from a Session's snapshot, entity → size (0 the letter alone, 1 the 2-row slot, …): the last
 * part of its render section (session.ts's layout: "GSES", version, the sim's length and bytes, options, degrade,
 * untypeset, the governor's length and bytes, then the render section's length: its grid, the sticky offsets, the two
 * BANDS latches and the size list; typeset/actor-pass.ts encodeActorRender).
 */
function latchedSizes(s: Session): Map<number, number> {
  const bytes = s.snapshot();
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const t = 12 + v.getUint32(8, true);
  const g = t + 13 + v.getUint32(t + 9, true);
  let o = g + 4 + 6;
  o += 2 + 7 * v.getUint16(o, true);
  for (let l = 0; l < 2; l++) o += 2 + 3 * v.getUint16(o, true);
  const n = v.getUint16(o, true);
  expect(o + 2 + 3 * n, 'the size list ends the render section').toBe(g + 4 + v.getUint32(g, true));
  return new Map(Array.from({ length: n }, (_, k) => [v.getUint16(o + 2 + 3 * k, true), v.getUint8(o + 4 + 3 * k)]));
}

describe('warnings on every replay', () => {
  it.each(NAMES)('%s: at most WARN_MAX at once; only a warning attacker’s letter is reversed, and an on-screen one always is', (name) => {
    let warned = 0;
    run(name, (s) => {
      const st = s.state();
      expect(st.warnings.length, `tick ${s.tick}`).toBeLessThanOrEqual(WARN_MAX);
      const on = new Set(st.warnings.map((w) => w.attacker));
      for (const l of letterCells(s.frame('cells'))) {
        expect(l.reverse, `tick ${s.tick}: entity ${l.ent}`).toBe(on.has(l.ent));
        if (l.reverse) warned++;
      }
    });
    expect(warned).toBeGreaterThan(0);
  }, REPLAY_TIMEOUT_MS);
});

describe('warn-at-tick-100', () => {
  it('a warning begins at tick 100, lasts exactly WARN_TICKS with its letter reversed on screen, and its shot lands at tick 115', () => {
    let attacker = -1;
    let id = -1;
    let health = -1;
    const reversedTicks: number[] = [];
    run('warn-at-tick-100', (s) => {
      const st = s.state();
      if (s.tick === 99 + WARN_TICKS) health = st.player.health;
      if (s.tick === 100) {
        const fresh = st.warnings.filter((w) => w.ticks === 0);
        expect(fresh).toHaveLength(1);
        attacker = fresh[0]!.attacker;
        id = fresh[0]!.id;
        expect(st.actors.find((a) => a.id === attacker)!.kind).toBe('gunner');
      }
      if (s.tick >= 100 && s.tick < 100 + WARN_TICKS) {
        expect(st.warnings.find((w) => w.id === id), `tick ${s.tick}`).toMatchObject({ attacker, ticks: s.tick - 100 });
        expect(st.hits, `tick ${s.tick}`).not.toContain(attacker);
        if (letterCells(s.frame('cells')).some((l) => l.ent === attacker && l.reverse)) reversedTicks.push(s.tick);
      }
      if (s.tick === 100 + WARN_TICKS) {
        expect(st.warnings.map((w) => w.id)).not.toContain(id);
        expect(st.hits).toContain(attacker);
        expect(st.player.health).toBe(health - GUNNER_DAMAGE * st.hits.length);
        expect(letterCells(s.frame('cells')).some((l) => l.ent === attacker && l.reverse)).toBe(false);
      }
    });
    expect(attacker).toBeGreaterThan(0);
    expect(reversedTicks).toEqual(Array.from({ length: WARN_TICKS }, (_, k) => 100 + k));
  });
});

describe('crowd-alert', () => {
  const lv = parseLevel(LEVEL);
  if (!lv.ok) throw new Error(lv.reason);
  const pen = lv.level.scenes.find((sc) => sc.name === 'crowd')!;
  const inPen = (a: { x: number; y: number }): boolean => a.x >= pen.x0 && a.x < pen.x1 + 1 && a.y >= pen.y0 && a.y < pen.y1 + 1;

  it('the penned creatures stay unaware until one shot alerts them all on one tick; their letters turn uppercase on it; each keeps one letter cell behind the sill, 2-row figures among them; the replay draws 2-row figures', () => {
    const replay = readReplay('crowd-alert');
    const shot = replay.marks.find((m) => m.note.startsWith('one shot'))!.tick + 1;
    let penIds: number[] = [];
    let lowerBefore: string[] = [];
    let artLetters: number[] = [];
    let twoRowPenned: number[] = [];
    const stick = new Set<number>();
    run('crowd-alert', (s) => {
      const st = s.state();
      const penned = st.actors.filter(inPen);
      if (s.tick === 1) {
        penIds = penned.map((a) => a.id);
        expect(penIds.length).toBeGreaterThanOrEqual(6);
      }
      expect(penned.map((a) => a.id), `tick ${s.tick}: the sill keeps them in`).toEqual(penIds);
      const letters = letterCells(s.frame('cells')).filter((l) => penIds.includes(l.ent));
      // The penned creatures are far enough to be letters at every layout; the lit-room pair comes close.
      for (const e of stickFigures(s.frame('cells'), st.actors.map((a) => a.id))) stick.add(e);
      if (s.tick < shot) {
        expect(penned.every((a) => a.state === 'unaware'), `tick ${s.tick}`).toBe(true);
        if (s.tick === shot - 1) {
          lowerBefore = letters.map((l) => l.glyph);
          expect(lowerBefore.length).toBeGreaterThanOrEqual(3);
          expect(lowerBefore.every((g) => g === g.toLowerCase())).toBe(true);
          // Behind the sill a figure's art is hidden, and its letter goes to the visible cell of its projected box.
          const sizes = latchedSizes(s);
          artLetters = letters.map((l) => l.ent).filter((e) => (sizes.get(e) ?? 0) >= 1);
          twoRowPenned = penIds.filter((e) => sizes.get(e) === 1);
        }
      } else {
        expect(penned.every((a) => a.state !== 'unaware'), `tick ${s.tick}`).toBe(true);
        if (s.tick === shot) expect(letters.map((l) => l.glyph)).toEqual(lowerBefore.map((g) => g.toUpperCase()));
        // One letter cell per visible creature: the crowd never doubles or swallows a letter.
        expect(new Set(letters.map((l) => l.ent)).size, `tick ${s.tick}`).toBe(letters.length);
      }
      expect(st.player.alive, `tick ${s.tick}`).toBe(true);
    });
    expect(artLetters.length, 'penned letters of figures drawn as art, their art behind the sill').toBeGreaterThanOrEqual(3);
    expect(twoRowPenned.length, 'penned creatures latched at the 2-row slot').toBeGreaterThan(0);
    expect(stick.size, 'creatures drawn as the 2-row figure').toBeGreaterThan(0);
  }, REPLAY_TIMEOUT_MS);
});

describe('weapon-switch', () => {
  /**
   * Per frame: the selected weapon, the ammo, the player's shells in flight, the overlay, the drawn muzzle's row, the
   * aim mark, and the muzzle cell's texel (cols >> 1 on the art's top row).
   */
  interface Frame {
    readonly weapon: number;
    readonly ammo: number;
    readonly shells: number;
    readonly creatureShells: number;
    readonly overlay: Uint8Array;
    readonly muzzle: number;
    readonly mark: boolean;
    readonly muzzleCell: { readonly role: number; readonly glyph: number };
  }
  const frames = new Map<number, Frame>();
  const record = (s: Session): void => {
    const st = s.state();
    const { cols, rows } = s.layout;
    const ov = s.overlay.gpu;
    // The art's first inked row (the muzzle's): a kick moves it down, so does the lowering. It is read in the barrel's
    // other column, (cols >> 1) − 1, with ink at the top too: a rifle trace covers the muzzle cell in cols >> 1 on the
    // rifle's shot frames (typeset/shots.ts), so that cell is skipped.
    let muzzle = -1;
    let top = rows;
    for (let r = 0; r < rows && muzzle < 0; r++) {
      const o = overlayIndex(cols, (cols >> 1) - 1, r) * TEXEL_BYTES;
      if (ov[o + ROLE] === Role.weapon && top === rows) top = r;
      if (ov[o + ROLE] === Role.weapon && ov[o + GLYPH] !== 0) muzzle = r;
    }
    const mc = overlayIndex(cols, cols >> 1, top) * TEXEL_BYTES;
    const mark = aimMarkCells(cols, rows).every(([c, r]) => ov[overlayIndex(cols, c, r) * TEXEL_BYTES + ROLE] === Role.aim);
    frames.set(s.tick, {
      weapon: st.player.weapon,
      ammo: st.player.ammo,
      shells: st.projectiles.filter((p) => p.fromPlayer).length,
      creatureShells: st.projectiles.filter((p) => !p.fromPlayer).length,
      overlay: Uint8Array.from(ov),
      muzzle,
      mark,
      muzzleCell: { role: ov[mc + ROLE] ?? 0, glyph: ov[mc + GLYPH] ?? 0 },
    });
  };
  const at = (t: number): Frame => {
    if (frames.size === 0) {
      const rp = readReplay('weapon-switch');
      record(runReplay(rp, level(rp.header.level), { to: 0 }).session);
      run('weapon-switch', record);
    }
    return frames.get(t)!;
  };

  it('230 ticks on the test level, pixel4a-portrait (the large art), its header door-use’s', () => {
    const rp = readReplay('weapon-switch');
    expect(rp.ticks).toBe(230);
    expect(rp.header).toMatchObject({ level: 'typesetter-test', seed: 42, layout: 'pixel4a-portrait' });
    expect(at(230).weapon).toBe(2);
    expect(weaponSize(60, 65)).toBe(0);
  });

  it('the rifle until tick 58, the launcher on 58-118, the rifle on 119-139, the launcher from 140', () => {
    for (let t = 0; t <= 230; t++) expect(at(t).weapon, `tick ${t}`).toBe(t < 58 ? 1 : t < 119 ? 2 : t < 140 ? 1 : 2);
  });

  it('shots: the rifle on 28, 34, 40, 46, 52 and 139 (1 ammo each), the launcher on 59 and 99 (5 each, a shell of the player’s)', () => {
    const shots: string[] = [];
    for (let t = 1; t <= 230; t++) {
      const spent = at(t - 1).ammo - at(t).ammo;
      if (spent !== 0) shots.push(`${t}:${spent}`);
    }
    expect(shots).toEqual([28, 34, 40, 46, 52].map((t) => `${t}:${RIFLE_AMMO}`).concat([`59:${LAUNCHER_AMMO}`, `99:${LAUNCHER_AMMO}`, `139:${RIFLE_AMMO}`]));
    // Each launcher shot puts a shell of the player's (ProjectileView fromPlayer) in flight; the rifle never does.
    for (let t = 0; t < 59; t++) expect(at(t).shells, `tick ${t}`).toBe(0);
    for (const t of [59, 99]) expect(at(t).shells, `tick ${t}`).toBe(at(t - 1).shells + 1);
  });

  it('the frame changes on each swap tick, and the weapon and the mark hold still on the launcher at rest', () => {
    // No Buffer here: this file runs in the browsers too. A cell either frame gives to a shot (the rifle's trace over
    // the muzzle cell on 139-142, its impact to 146) is skipped.
    const shotCell = (role: number | undefined): boolean => role === Role.shotTrace || role === Role.shotImpact;
    const same = (a: Uint8Array, b: Uint8Array): boolean =>
      a.length === b.length && a.every((v, i) => v === b[i] || shotCell(a[i - (i % TEXEL_BYTES) + ROLE]) || shotCell(b[i - (i % TEXEL_BYTES) + ROLE]));
    for (const t of [58, 119, 140]) expect(same(at(t).overlay, at(t - 1).overlay), `tick ${t}`).toBe(false);
    for (let t = 141; t <= 230; t++) expect(same(at(t).overlay, at(140).overlay), `tick ${t}`).toBe(true);
    // The whole overlay holds still once the rifle's trace and impact are gone.
    for (let t = 148; t <= 230; t++) expect(at(t).overlay.every((v, i) => v === at(147).overlay[i]), `tick ${t}`).toBe(true);
  });

  it('each rifle shot’s trace covers the art’s muzzle cell with `\'` at ages 0-3 (28-31 … 52-55, 139-142, the launcher’s top from 140), then the art again', () => {
    const traced: number[] = [];
    for (let t = 0; t <= 230; t++) if (at(t).muzzleCell.role === Role.shotTrace && at(t).muzzleCell.glyph === "'".charCodeAt(0) - 0x20) traced.push(t);
    expect(traced).toEqual([28, 34, 40, 46, 52, 139].flatMap((t) => [t, t + 1, t + 2, t + 3]));
    for (let t = 0; t <= 230; t++) if (!traced.includes(t)) expect(at(t).muzzleCell.role, `tick ${t}`).toBe(Role.weapon);
  });

  it('the aim mark on every frame', () => {
    for (let t = 0; t <= 230; t++) expect(at(t).mark, `tick ${t}`).toBe(true);
  });

  it('the weapon’s muzzle row: the launcher kicks 2, 2, 1, 1 on 59-62 and 99-102; the rifle selected on 119 is lowered 10 rows on 119-123, rises a row a tick on 124-132, rests on 133-138 (no kick without a shot) and kicks on 139, its shot', () => {
    const r0 = 65 - WEAPON_PIECES[1]![0]!.h;
    expect(r0).toBe(65 - WEAPON_PIECES[2]![0]!.h);
    const row = (t: number): number => at(t).muzzle - r0;
    const span = (a: number, b: number): number[] => Array.from({ length: b - a + 1 }, (_, i) => row(a + i));
    expect(span(58, 63)).toEqual([0, 2, 2, 1, 1, 0]);
    expect(span(98, 103)).toEqual([0, 2, 2, 1, 1, 0]);
    expect(span(119, 123)).toEqual([10, 10, 10, 10, 10]);
    expect(span(124, 132)).toEqual([9, 8, 7, 6, 5, 4, 3, 2, 1]);
    expect(span(133, 140)).toEqual([0, 0, 0, 0, 0, 0, 1, 0]);
    // The rifle's own shots kick it 1 row for 2 frames.
    expect(span(27, 30)).toEqual([0, 1, 1, 0]);
  });
});

// The dry run (tools/bots/dry-run.ts; origin R24, at the user's request: ammo that killed creatures drop, the out-of-
// ammo signal, the rifle taking over a launcher that cannot fire, a slow refill at 0 and a fist): the one committed
// stream through those paths. Immortal mode is on from tick 1, so no hit ends it. In order: three rifle shots, nine
// shells (the first kills the lit-room spitter: a kill by the player's shell), the rifle taking over at 2 rounds, two
// rounds to 0, a refused 2, the fist walked to the dim-room gunner (two blows while walking, the second a kill, its
// drop taken), ten rounds to 0, the refill REFILL_TICKS later, its five rounds, and the refill counting again.
describe('dry-run', () => {
  /** Per tick, tick 0 included: what the sim says (state()) and the page's getters read. */
  interface DryTick {
    readonly ammo: number;
    readonly weapon: number;
    readonly shot: number;
    readonly struck: boolean;
    readonly cooldown: number;
    readonly refill: number;
    readonly immortal: boolean;
    readonly alive: boolean;
    readonly x: number;
    readonly y: number;
    /** Every creature's health and state, by id. */
    readonly health: ReadonlyMap<number, number>;
    readonly dead: ReadonlySet<number>;
    /** The creatures whose drop lies untaken (state().pickups' `from`). */
    readonly drops: ReadonlySet<number>;
    /** The player's shells in flight. */
    readonly shells: number;
    readonly kills: number;
    readonly ammoState: number;
  }
  const ticks: DryTick[] = [];
  const record = (s: Session): void => {
    const st = s.state();
    const p = st.player;
    ticks[s.tick] = {
      ammo: p.ammo,
      weapon: p.weapon,
      shot: p.shot,
      struck: p.struck,
      cooldown: p.fireCooldown,
      refill: p.refill,
      immortal: p.immortal,
      alive: p.alive,
      x: p.x,
      y: p.y,
      health: new Map(st.actors.map((a) => [a.id, a.health])),
      dead: new Set(st.actors.filter((a) => a.state === 'dead').map((a) => a.id)),
      drops: new Set(st.pickups.flatMap((k) => (k.from === undefined ? [] : [k.from]))),
      shells: st.projectiles.filter((q) => q.fromPlayer).length,
      kills: s.kills,
      ammoState: s.ammoState,
    };
  };
  const at = (t: number): DryTick => {
    if (ticks.length === 0) {
      const rp = readReplay('dry-run');
      record(runReplay(rp, level(rp.header.level), { to: 0 }).session);
      run('dry-run', record);
    }
    return ticks[t]!;
  };
  const RP = readReplay('dry-run');
  const INTENTS = expandReplay(RP);
  const LAST = RP.ticks;
  const all = (): number[] => Array.from({ length: LAST + 1 }, (_, t) => t);
  /** The ticks a shot of `weapon` (1 the rifle, 2 the launcher) or a strike (3) happened on. */
  const attacks = (weapon: 1 | 2 | 3): number[] => all().filter((t) => (weapon === 3 ? t > 0 && at(t).struck && at(t).cooldown === FIST_PERIOD_TICKS : at(t).shot === weapon));
  /** The lit-room spitter (entity 2) and the dim-room gunner (entity 3), the level's second and third creatures. */
  const SPITTER = 2;
  const GUNNER = 3;
  /** The tick a creature's health first reads 0 or less, or -1. */
  const deathOf = (id: number): number => all().findIndex((t) => at(t).dead.has(id));

  it('1,061 ticks on the test level, seed 42, pixel4a-portrait, written intent=v3 (it selects the fist); immortal from tick 1 to 1059 and off on its last two ticks, alive on every tick', () => {
    expect(RP.ticks).toBe(1061);
    expect(RP.header).toMatchObject({ level: 'typesetter-test', seed: 42, layout: 'pixel4a-portrait' });
    expect(serializeReplay(RP).split('\n')[0]).toContain(' intent=v3 ');
    for (const t of all()) {
      expect(at(t).immortal, `tick ${t}`).toBe(t >= 1 && t <= 1059);
      expect(at(t).alive, `tick ${t}`).toBe(true);
    }
  }, REPLAY_TIMEOUT_MS);

  it('three rifle shots at the lit-room spitter (PLAYER_START_AMMO to 47), then 2 and nine launcher shells (47 to 2); the first shell kills the spitter on a tick with no shot or strike, as a shell of the player’s stops', () => {
    const rifle = attacks(1);
    const shells = attacks(2);
    expect(shells).toHaveLength(9);
    expect(rifle.filter((t) => t < shells[0]!)).toEqual([2, 8, 14]);
    expect(at(0).ammo).toBe(PLAYER_START_AMMO);
    expect(at(14).ammo).toBe(PLAYER_START_AMMO - 3 * RIFLE_AMMO);
    expect(at(14).health.get(SPITTER)).toBe(SPITTER_HEALTH - 3 * RIFLE_DAMAGE);
    expect(INTENTS[14]!.weapon, 'tick 15: 2').toBe(2);
    expect(at(15).weapon).toBe(2);
    expect(at(shells.at(-1)!).ammo).toBe(PLAYER_START_AMMO - 3 * RIFLE_AMMO - 9 * LAUNCHER_AMMO);
    for (const [i, t] of shells.entries()) expect(at(t).ammo, `shell ${i + 1}`).toBe(at(t - 1).ammo - LAUNCHER_AMMO);
    // The first shell flies; the spitter dies before the second, on a tick of no shot or strike, as a shell stops.
    const death = deathOf(SPITTER);
    expect(death).toBeGreaterThan(shells[0]!);
    expect(death).toBeLessThan(shells[1]!);
    expect([at(death).shot, at(death).struck]).toEqual([0, false]);
    expect(at(death).shells).toBe(at(death - 1).shells - 1);
    expect(at(death).kills).toBe(1);
  }, REPLAY_TIMEOUT_MS);

  it('the rifle takes over the launcher on the tick after its last shell, with no weapon pressed; two more rounds leave 0; 2 pressed at 0 is refused', () => {
    const last = attacks(2).at(-1)!;
    expect(at(last).weapon, 'the launcher’s last shot').toBe(2);
    expect(at(last).ammo).toBeLessThan(LAUNCHER_AMMO);
    expect(INTENTS[last]!.weapon, `tick ${last + 1}: nothing pressed`).toBe(0);
    expect(at(last + 1).weapon).toBe(1);
    const two = attacks(1).filter((t) => t > last).slice(0, 2);
    expect(at(two[1]!).ammo).toBe(0);
    for (let t = last + 1; t <= two[1]!; t++) expect(at(t).weapon, `tick ${t}`).toBe(1);
    // The next tick presses 2, at 0 rounds: refused, the rifle stays in hand.
    expect(INTENTS[two[1]!]!.weapon).toBe(2);
    expect(at(two[1]! + 1)).toMatchObject({ ammo: 0, weapon: 1 });
  }, REPLAY_TIMEOUT_MS);

  it('the fist: 3 selects it at 0 rounds; it strikes every FIST_PERIOD_TICKS while the player walks, out of reach a miss; two blows of FIST_DAMAGE land on the dim-room gunner on ticks the player walked, the second a kill, and on that tick its drop (AMMO_DROP) is taken: the stream’s one drop taken', () => {
    const press = INTENTS.findIndex((x) => x.weapon === 3) + 1;
    expect(at(press)).toMatchObject({ weapon: 3, ammo: 0 });
    const strikes = attacks(3);
    expect(strikes.length).toBe(4);
    for (let k = 1; k < strikes.length; k++) expect(strikes[k]! - strikes[k - 1]!, `strike ${k + 1}`).toBe(FIST_PERIOD_TICKS);
    const health = (t: number): number => at(t).health.get(GUNNER)!;
    const blows = strikes.filter((t) => health(t) < health(t - 1));
    expect(blows).toEqual(strikes.slice(2));
    expect(blows.map((t) => [health(t - 1), health(t)])).toEqual([
      [GUNNER_HEALTH, GUNNER_HEALTH - FIST_DAMAGE],
      [GUNNER_HEALTH - FIST_DAMAGE, GUNNER_HEALTH - 2 * FIST_DAMAGE],
    ]);
    expect(GUNNER_HEALTH - 2 * FIST_DAMAGE).toBe(0);
    // Its health falls on the blows' ticks alone; the player walked on every tick from the press to the kill.
    for (let t = press; t <= blows[1]!; t++) {
      if (!blows.includes(t)) expect(health(t), `tick ${t}`).toBe(health(t - 1));
      if (t > press) expect(Math.hypot(at(t).x - at(t - 1).x, at(t).y - at(t - 1).y), `tick ${t}: the player walked`).toBeGreaterThan(0);
    }
    for (const t of strikes) expect([INTENTS[t - 1]!.move, INTENTS[t - 1]!.fire], `strike on ${t}`).toEqual([1, 1]);
    const kill = blows[1]!;
    expect(deathOf(GUNNER)).toBe(kill);
    expect(at(kill)).toMatchObject({ ammo: AMMO_DROP, weapon: 3, shot: 0 });
    expect(at(kill - 1).ammo).toBe(0);
    expect(at(kill).drops.has(GUNNER), 'taken on the kill’s tick').toBe(false);
    // No other drop is ever taken: every other dead creature's lies on the floor from its death to the end.
    for (const t of all()) for (const id of at(t).dead) if (id !== GUNNER) expect(at(t).drops.has(id), `tick ${t}: creature ${id}’s drop`).toBe(true);
  }, REPLAY_TIMEOUT_MS);

  it('then 1 and ten rifle rounds to 0; REFILL_TICKS ticks at 0 rounds, the refill count 1 on the spend’s tick up to REFILL_TICKS; REFILL_AMMO rounds on the next; five rounds to 0 and the count runs again to the end', () => {
    const kill = deathOf(GUNNER);
    expect(INTENTS[kill]!.weapon, `tick ${kill + 1}: 1`).toBe(1);
    expect(at(kill + 1).weapon).toBe(1);
    const after = attacks(1).filter((t) => t > kill);
    expect(after).toHaveLength(10 + REFILL_AMMO);
    const dry = after[9]!;
    expect(at(dry).ammo).toBe(0);
    for (const [k, t] of after.slice(0, 10).entries()) expect(at(t).ammo, `round ${k + 1}`).toBe(AMMO_DROP - (k + 1) * RIFLE_AMMO);
    // The refill: the states after dry..dry + REFILL_TICKS − 1 hold 0 rounds, with no fire held; the one after holds REFILL_AMMO.
    for (let t = dry; t < dry + REFILL_TICKS; t++) {
      expect([at(t).ammo, at(t).refill], `tick ${t}`).toEqual([0, t - dry + 1]);
      if (t > dry) expect(INTENTS[t - 1]!.fire, `tick ${t}`).toBe(0);
    }
    expect([at(dry + REFILL_TICKS).ammo, at(dry + REFILL_TICKS).refill]).toEqual([REFILL_AMMO, 0]);
    expect(after.slice(10)[0]).toBe(dry + REFILL_TICKS + 1);
    const out = after.at(-1)!;
    expect(at(out).ammo).toBe(0);
    for (let t = out; t <= LAST; t++) expect([at(t).ammo, at(t).refill], `tick ${t}`).toEqual([0, t - out + 1]);
  }, REPLAY_TIMEOUT_MS);

  it('kills: the spitter by a shell, the gunner by the fist, two more by the rifle; Session.kills is the dead count on every tick', () => {
    for (const t of all()) expect(at(t).kills, `tick ${t}`).toBe(at(t).dead.size);
    const deaths = [...at(LAST).dead].map((id) => [id, deathOf(id)] as const).sort((a, b) => a[1] - b[1]);
    expect(deaths.map(([id]) => id).slice(0, 2)).toEqual([SPITTER, GUNNER]);
    expect(deaths).toHaveLength(4);
    for (const [id, t] of deaths.slice(2)) expect([at(t).shot, at(t).health.get(id)! <= 0], `creature ${id} on ${t}`).toEqual([1, true]);
  }, REPLAY_TIMEOUT_MS);

  it('the out-of-ammo signal’s state (Session.ammoState) runs its whole table along it: off; low after the switch; out with a gun; out with the fist; off from the drop; low and out on the ten rounds; low from the refill; out again; never dead', () => {
    const kind = (t: number): number => (at(t).ammoState >= AMMO_LOW ? at(t).ammoState : at(t).ammoState & ~7);
    const runs: number[] = [];
    for (const t of all()) if (runs.at(-1) !== kind(t)) runs.push(kind(t));
    expect(runs).toEqual([AMMO_OFF, AMMO_LOW, AMMO_OUT, AMMO_OUT_FIST, AMMO_OFF, AMMO_LOW, AMMO_OUT, AMMO_LOW, AMMO_OUT]);
    expect(all().some((t) => at(t).ammoState === AMMO_DEAD)).toBe(false);
  }, REPLAY_TIMEOUT_MS);
});

// The key-doors run (tools/bots/key-doors.ts; origin R7, at the user's request: a locked door shows which key opens
// it, and every door can be told from the wall): the one committed stream that takes a key, is refused at a locked
// door and opens another, which then stays open to the end (origin R24, at the user's request: a door, once opened,
// stays open). The keys room's three locked doors are single cells in its south wall, `!` (37, 28), `?` (41, 28) and
// `&` (45, 28), each with a 3-cell closet behind it (scene pickups); their keys lie on the keys row, key 2's at (39.5,
// 20.5). Immortal mode is on from tick 1, so no hit ends the walk.
describe('key-doors', () => {
  const DOORS = { '!': [37, 28], '?': [41, 28], '&': [45, 28] } as const;
  /** What a bare sim stepping `intents` on the test level at seed 42 does, tick by tick. */
  interface Route {
    /** Per tick, tick 0 included: the held keys, immortal mode, health and the player's place. */
    readonly keys: number[];
    readonly immortal: boolean[];
    readonly health: number[];
    readonly x: number[];
    readonly y: number[];
    /** The ticks the player circle overlaps a closed cell of the live grid. */
    readonly inSolid: number[];
    /** The ticks the player stands wholly inside the `?` door's closet (past the door row, y 29 and on). */
    readonly inCloset: number[];
    /** Each use's tick and the cell it targets (sim/world.ts useTarget from the player's place and yaw). */
    readonly uses: [number, number][];
    /** Each door's phase changes, [tick, phase], from rest at tick 0; and its travel on every tick it is open. */
    readonly phases: Record<keyof typeof DOORS, [number, string][]>;
    readonly openTravel: Record<keyof typeof DOORS, number[]>;
    /** Every mover's phase and travel at the end, and the `?` door's index among them. */
    readonly end: [string, number][];
    q: number;
    /** The `?` closet's ammo pickup taken. */
    ammoTaken: boolean;
  }
  const PHASE = ['rest', 'active', 'wait', 'returning', 'open'];
  function route(intents: readonly TickIntent[]): Route {
    const lv = parseLevel(LEVEL);
    if (!lv.ok) throw new Error(lv.reason);
    const sim = createSim(lv.level, 42);
    const g = sim.world.grid;
    const p = sim.player.body;
    const cellOf = ([x, y]: readonly [number, number]): number => y * g.w + x;
    const moverAt = (k: keyof typeof DOORS) => sim.world.movers[sim.world.moverOf[cellOf(DOORS[k])] ?? -1]!;
    const ammo = [...Array(sim.act.nPickups).keys()].find((k) => sim.act.kX[k] === 41.5 && sim.act.kY[k] === 30.5)!;
    const out: Route = { keys: [], immortal: [], health: [], x: [], y: [], inSolid: [], inCloset: [], uses: [], phases: { '!': [[0, 'rest']], '?': [[0, 'rest']], '&': [[0, 'rest']] }, openTravel: { '!': [], '?': [], '&': [] }, end: [], q: sim.world.moverOf[cellOf(DOORS['?'])] ?? -1, ammoTaken: false };
    const sc = new Float64Array(2);
    const note = (t: number): void => {
      out.keys.push(sim.keys);
      out.immortal.push(sim.act.immortal === 1);
      out.health.push(sim.act.health);
      out.x.push(p.x);
      out.y.push(p.y);
      for (let cy = Math.floor(p.y - p.radius); cy <= Math.floor(p.y + p.radius); cy++) {
        for (let cx = Math.floor(p.x - p.radius); cx <= Math.floor(p.x + p.radius); cx++) {
          if (overlapsCell(p.x, p.y, p.radius, cx, cy) && isClosed(g, cy * g.w + cx) && out.inSolid.at(-1) !== t) out.inSolid.push(t);
        }
      }
      if (p.y - p.radius >= 29 && p.x - p.radius >= 40 && p.x + p.radius <= 43) out.inCloset.push(t);
      for (const k of Object.keys(DOORS) as (keyof typeof DOORS)[]) {
        const m = moverAt(k);
        const ph = PHASE[m.phase]!;
        if (out.phases[k].at(-1)![1] !== ph) out.phases[k].push([t, ph]);
        if (ph === 'open') out.openTravel[k].push(m.travel);
      }
    };
    note(0);
    for (const x of intents) {
      if (x.use === 1) {
        // The use ray from the place and the bearing the tick's step leaves (a use tick neither walks nor turns).
        expect([x.move, x.strafe, x.turnBam]).toEqual([0, 0, 0]);
        sc[0] = sim.player.yaw;
        detSinCosIn(sc, BAM_TURN);
        out.uses.push([sim.tick + 1, useTarget(sim.world, p.x, p.y, sc[1]!, sc[0]!)]);
      }
      stepSim(sim, x);
      note(sim.tick);
    }
    out.end.push(...sim.world.movers.map((m): [string, number] => [PHASE[m.phase]!, m.travel]));
    out.ammoTaken = sim.act.kTaken[ammo] === 1;
    return out;
  }
  let cached: { rp: ReturnType<typeof readReplay>; intents: TickIntent[]; r: Route } | undefined;
  const KD = (): NonNullable<typeof cached> => {
    if (cached === undefined) {
      const rp = readReplay('key-doors');
      const intents = expandReplay(rp);
      cached = { rp, intents, r: route(intents) };
    }
    return cached;
  };
  const w = (): number => {
    const lv = parseLevel(LEVEL);
    if (!lv.ok) throw new Error(lv.reason);
    return lv.level.grid.w;
  };
  const cell = (k: keyof typeof DOORS): number => DOORS[k][1] * w() + DOORS[k][0];

  it('1,701 ticks on the test level, seed 42, pixel4a-portrait, written intent=v2 (it toggles immortal mode); immortal from tick 1 to the end, at full health and alive on every tick; its marks open the walk, the key, the doors, the closet, the turn, the walk back and the sweep', () => {
    const { rp, r } = KD();
    expect([rp.header.level, rp.header.seed, rp.header.layout, rp.ticks]).toEqual(['typesetter-test', 42, 'pixel4a-portrait', 1701]);
    expect(serializeReplay(rp).split('\n')[0]).toContain(' intent=v2 ');
    expect(rp.marks.map((m) => m.tick)).toEqual([0, 5, 688, 714, 745, 883, 962, 1049, 1230, 1511]);
    expect(r.immortal.slice(1).every((on) => on)).toBe(true);
    expect(r.health.every((h) => h === PLAYER_MAX_HEALTH)).toBe(true);
  }, REPLAY_TIMEOUT_MS);

  // Opening a locked door uses up its key (origin R24, at the user's request: "After opening the door the key should
  // not be with the player anymore").
  it('key 2 is taken in the take’s mark (688-714) and used up by the `?` door’s use on 944: keys 0 to tick 707, Tag.key2 (16) from 708 to 943, and 0 from 944 to the end; no other key', () => {
    const { r } = KD();
    expect(r.keys).toHaveLength(1702);
    expect(r.keys.indexOf(Tag.key2)).toBe(708);
    expect(r.keys.slice(0, 708).every((k) => k === 0)).toBe(true);
    expect(r.keys.slice(708, 944).every((k) => k === Tag.key2)).toBe(true);
    expect(r.keys.slice(944).every((k) => k === 0)).toBe(true);
  }, REPLAY_TIMEOUT_MS);

  it('two uses: at 853 on the `!` door, key 1’s, which the player does not hold, refused, so its mover stays at rest; at 944 on the `?` door, which opens; the `&` door and every other mover never move', () => {
    const { r } = KD();
    expect(r.uses).toEqual([
      [853, cell('!')],
      [944, cell('?')],
    ]);
    expect(r.keys[853]! & Tag.key1).toBe(0);
    expect(r.phases['!']).toEqual([[0, 'rest']]);
    expect(r.phases['&']).toEqual([[0, 'rest']]);
    expect(r.phases['?'][1]).toEqual([944, 'active']);
  }, REPLAY_TIMEOUT_MS);

  it('the `?` door opens to its open height (DOOR_SPEED a tick: ticks 944-958) and is open there from 959 to the end, through the full turn and the walk back: a door, once opened, stays open', () => {
    const { r } = KD();
    expect(r.phases['?']).toEqual([
      [0, 'rest'],
      [944, 'active'],
      [959, 'open'],
    ]);
    // Its open height: the pristine level's ceiling over its floor, 32 (2 cells), on every tick from 959 to 1701.
    expect(new Set(r.openTravel['?'])).toEqual(new Set([32]));
    expect(r.openTravel['?']).toHaveLength(1701 - 959 + 1);
    expect(959 - 944).toBe(32 / DOOR_SPEED - 1);
  }, REPLAY_TIMEOUT_MS);

  it('the shut `?` door holds the player out of its closet until its use opens it; the player walks into the closet (its ammo taken) and out; then a full turn at KEY_TURN_BAM_PER_TICK beside the doors, still, the `?` door open; then 80 ticks backwards, north, facing the doors (south); every mover at rest at the end but the `?` door, open at its full travel; the player never inside a solid cell', () => {
    const { intents, r } = KD();
    expect(r.inCloset.length).toBeGreaterThan(0);
    expect(r.inCloset[0]).toBeGreaterThan(962);
    expect(r.inCloset.at(-1)).toBeLessThan(1049);
    expect(r.ammoTaken).toBe(true);
    // The player stays north of the door row until the door is open.
    for (let t = 0; t < 959; t++) expect(r.y[t]! + PLAYER_RADIUS, `tick ${t}`).toBeLessThanOrEqual(28);
    // Ticks 1050-1230: the full turn in place, 181 ticks (a whole turn and a little), the `?` door open throughout.
    const turn = intents.slice(1049, 1230);
    expect(turn.every((x) => x.turnBam === KEY_TURN_BAM_PER_TICK && x.move === 0 && x.strafe === 0)).toBe(true);
    expect(turn).toHaveLength(Math.ceil(BAM_TURN / KEY_TURN_BAM_PER_TICK));
    for (let t = 1049; t <= 1230; t++) expect([r.x[t], r.y[t]], `tick ${t}`).toEqual([r.x[1049], r.y[1049]]);
    expect(r.y[1049]! + PLAYER_RADIUS).toBeLessThan(28);
    expect(r.y[1049]!).toBeGreaterThan(26);
    // Then south (bearing 90°, a quarter turn of BAM), and 80 ticks of walking backwards.
    expect(intents.slice(1231, 1311).every((x) => x.move === -1 && x.turnBam === 0)).toBe(true);
    expect(r.y[1310]!).toBeLessThan(r.y[1230]! - 5);
    expect(r.end).toEqual(r.end.map((_, k) => (k === r.q ? ['open', 32] : ['rest', 0])));
    expect(r.inSolid).toEqual([]);
  }, REPLAY_TIMEOUT_MS);

  it('negative control: the stream with its `?` use left out leaves the `?` door at rest, key 2 held to the end, and the player out of the closet, held at the door row', () => {
    const { intents } = KD();
    const without = route(intents.map((x, t) => (t + 1 === 944 ? { ...x, use: 0 as const } : x)));
    expect(without.uses).toEqual([[853, cell('!')]]);
    expect(without.phases['?']).toEqual([[0, 'rest']]);
    expect(without.keys.slice(708).every((k) => k === Tag.key2)).toBe(true);
    expect(without.inCloset).toEqual([]);
    expect(Math.max(...without.y) + PLAYER_RADIUS).toBeLessThanOrEqual(28);
    expect(without.ammoTaken).toBe(false);
    expect(without.inSolid).toEqual([]);
  }, REPLAY_TIMEOUT_MS);

  it('the frame at its layout draws the `?` door’s sign, role keyDoor, as the door rises, falling tick by tick from its use on 944 to its last cells on 954, and never again: not on one tick from 955 to the end, though the turn and the walk back bring its doorway into view (door cells drawn on 1113-1166, 1231-1529 and 1613-1650)', () => {
    const rp = readReplay('key-doors');
    const signs: number[] = [];
    const doors: number[] = [];
    const q = '?'.charCodeAt(0) - 0x20;
    runReplay(rp, LEVEL, {
      onTick: (s) => {
        if (s.tick < 940) return;
        const cv = s.frame('cells');
        let n = 0;
        let d = 0;
        for (let r = 0; r < cv.meta.rows; r++) {
          for (let c = 0; c < cv.meta.cols; c++) {
            const o = cellIndex(cv.meta.stride, c, r) * TEXEL_BYTES;
            if (cv.gpu[o + ROLE] === Role.keyDoor && cv.gpu[o + GLYPH] === q) n++;
            if (cv.gpu[o + ROLE] === Role.door) d++;
          }
        }
        signs[s.tick] = n;
        doors[s.tick] = d;
      },
    });
    expect(signs).toHaveLength(1702);
    expect(signs[943]).toBeGreaterThan(0);
    for (let t = 944; t <= 954; t++) expect(signs[t]!, `tick ${t}`).toBeLessThan(signs[t - 1]!);
    expect(signs[954]).toBeGreaterThan(0);
    const after = signs.flatMap((n, t) => (t >= 955 && n > 0 ? [t] : []));
    expect(after, 'ticks from 955 that draw the `?` sign').toEqual([]);
    for (const [a, b] of [[1113, 1166], [1231, 1529], [1613, 1650]] as const) for (let t = a; t <= b; t++) expect(doors[t]!, `tick ${t}: door cells`).toBeGreaterThan(0);
  }, REPLAY_TIMEOUT_MS);
});

// The bomb-throw run (the bomb, weapon 4; R24, at the user's request: "Design explosive weapon, when thrown it explodes
// when hits the floor, and then it draws a baloon saying BOOM, and all creatures are wiped in a reasonable distance"):
// the one committed stream that throws. The player stands at the start, facing east: 4, then Space, then Space again
// 238 ticks later. Each bomb falls from the eye and bursts on the floor (sim/actors.ts stepProjectiles), and its blast
// takes every live creature within BOMB_RADIUS of the burst, whatever stands between (blast). The blast runs before the
// creatures step (sim/state.ts stepSim), so a creature stands, at a burst, where it stood on the tick before.
describe('bomb-throw', () => {
  /** Per tick, tick 0 included, from a bare sim stepping the stream on its level and seed. */
  interface BombTick {
    readonly weapon: number;
    readonly ammo: number;
    /** This tick's shot report: the weapon (4 a throw) and its aim target's creature index (−1 for none). */
    readonly shot: number;
    readonly target: number;
    readonly cooldown: number;
    readonly health: number;
    readonly px: number;
    readonly py: number;
    /** The player's bombs in flight. */
    readonly bombs: number;
    /** This tick's stops of the player's bombs, its bursts: [x, y, z] (z in 1/16 cell). */
    readonly bursts: readonly (readonly [number, number, number])[];
    /** Per creature index: its state, health and place. */
    readonly state: readonly number[];
    readonly cHealth: readonly number[];
    readonly x: readonly number[];
    readonly y: readonly number[];
  }
  const RP = readReplay('bomb-throw');
  const INTENTS = expandReplay(RP);
  let ticks: BombTick[] | undefined;
  const at = (t: number): BombTick => {
    if (ticks === undefined) {
      const lv = parseLevel(LEVEL);
      if (!lv.ok) throw new Error(lv.reason);
      const sim = createSim(lv.level, RP.header.seed);
      const a = sim.act;
      const out: BombTick[] = [];
      const note = (): void => {
        const bursts: [number, number, number][] = [];
        for (let k = 0; k < a.endN; k++) if (a.pFromPlayer[a.endSlot[k]!] === 2) bursts.push([a.endAt[3 * k]!, a.endAt[3 * k + 1]!, a.endAt[3 * k + 2]!]);
        let bombs = 0;
        for (let k = 0; k < a.pAlive.length; k++) if (a.pAlive[k] === 1 && a.pFromPlayer[k] === 2) bombs++;
        const p = sim.player.body;
        out.push({ weapon: a.weapon, ammo: a.ammo, shot: a.shotWeapon, target: a.shotTarget, cooldown: a.fireCooldown, health: a.health, px: p.x, py: p.y, bombs, bursts, state: [...a.cState], cHealth: [...a.cHealth], x: a.cBody.map((b) => b.x), y: a.cBody.map((b) => b.y) });
      };
      note();
      for (const x of INTENTS) {
        stepSim(sim, x);
        note();
      }
      ticks = out;
    }
    return ticks[t]!;
  };
  const all = (): number[] => Array.from({ length: RP.ticks + 1 }, (_, t) => t);
  /** The lit room's gunner and spitter, and the dim room's: the level's first four creatures. */
  const LIT = [0, 1];
  const DIM = [2, 3];
  /** Where both bombs burst: 7.9 cells east of the eye, which stands at the start, (3.5, 6.5). */
  const BURST = [11.4, 6.5] as const;
  /** The tick a creature first reads dead, or −1. */
  const deathOf = (i: number): number => all().findIndex((t) => at(t).state[i] === CreatureState.dead);
  const fromBurst = (t: number, i: number): number => Math.hypot(at(t).x[i]! - BURST[0], at(t).y[i]! - BURST[1]);

  it('360 ticks on the test level, seed 42, pixel4a-landscape, written intent=v5 (it selects the bomb); its marks open the choice, each throw and each burst; every intent idle but 4 on the first and Space on the second and the 240th; the player stands at the start and lives, mortal, to the end', () => {
    expect([RP.header.level, RP.header.seed, RP.header.layout, RP.ticks]).toEqual(['typesetter-test', 42, 'pixel4a-landscape', 360]);
    expect(serializeReplay(RP).split('\n')[0]).toContain(' intent=v5 ');
    expect(RP.marks.map((m) => m.tick)).toEqual([0, 1, 40, 239, 278]);
    expect(INTENTS.flatMap((x, i) => (x.weapon !== 0 || x.fire !== 0 ? [[i, x.weapon, x.fire]] : []))).toEqual([
      [0, 4, 0],
      [1, 0, 1],
      [239, 0, 1],
    ]);
    expect(INTENTS.every((x) => x.move === 0 && x.strafe === 0 && x.turnBam === 0 && x.use === 0 && (x.toggleImmortal ?? 0) === 0)).toBe(true);
    for (const t of all()) expect([at(t).px, at(t).py, at(t).health > 0], `tick ${t}`).toEqual([3.5, 6.5, true]);
  }, REPLAY_TIMEOUT_MS);

  it('4 on the first tick: the bomb in hand from tick 1, at PLAYER_START_AMMO rounds; Space throws on ticks 2 and 240, BOMB_AMMO rounds each (50 to 30, then 10), the report weapon 4 and the cooldown BOMB_PERIOD_TICKS; no other shot, and the rounds move on the throws alone', () => {
    expect([at(0).weapon, at(1).weapon, at(1).ammo]).toEqual([1, 4, PLAYER_START_AMMO]);
    expect(all().filter((t) => at(t).shot !== 0)).toEqual([2, 240]);
    for (const t of [2, 240]) expect([at(t).shot, at(t).cooldown, at(t - 1).ammo - at(t).ammo], `tick ${t}`).toEqual([4, BOMB_PERIOD_TICKS, BOMB_AMMO]);
    expect([at(2).ammo, at(240).ammo]).toEqual([PLAYER_START_AMMO - BOMB_AMMO, PLAYER_START_AMMO - 2 * BOMB_AMMO]);
    for (const t of all().slice(1)) if (t !== 2 && t !== 240) expect(at(t).ammo, `tick ${t}`).toBe(at(t - 1).ammo);
  }, REPLAY_TIMEOUT_MS);

  it('the second throw leaves 10 rounds, under BOMB_AMMO: the bomb is in hand to tick 240 and the rifle from 241 to the end, with no weapon pressed', () => {
    expect(at(240).ammo).toBeLessThan(BOMB_AMMO);
    expect(INTENTS.slice(240).every((x) => x.weapon === 0)).toBe(true);
    for (const t of all()) expect(at(t).weapon, `tick ${t}`).toBe(t === 0 || t >= 241 ? 1 : 4);
  }, REPLAY_TIMEOUT_MS);

  it('each bomb bursts on the 40th tick of its flight, on 41 and 279, on the floor at (11.4, 6.5), 7.9 cells east of the eye: the first thrown with no aim target, the second at the dim room’s gunner in the doorway, past the toss’s reach; one bomb of the player’s flies on ticks 2-40 and 240-278 alone', () => {
    expect(all().filter((t) => at(t).bursts.length > 0)).toEqual([41, 279]);
    for (const t of [41, 279]) {
      expect(at(t).bursts, `tick ${t}`).toHaveLength(1);
      const [x, y, z] = at(t).bursts[0]!;
      expect([x, y, z], `tick ${t}`).toEqual([expect.closeTo(BURST[0], 9), BURST[1], 0]);
      expect(Math.hypot(x - at(t).px, y - at(t).py)).toBeCloseTo(7.9, 9);
    }
    for (const t of all()) expect(at(t).bombs, `tick ${t}`).toBe((t >= 2 && t <= 40) || (t >= 240 && t <= 278) ? 1 : 0);
    expect([at(2).target, at(240).target]).toEqual([-1, DIM[0]]);
    expect(Math.hypot(at(239).x[DIM[0]!]! - at(239).px, at(239).y[DIM[0]!]! - at(239).py), 'the aim target, past 7.9 cells').toBeGreaterThan(7.9);
  }, REPLAY_TIMEOUT_MS);

  it('each burst kills every live creature within BOMB_RADIUS of it, at its whole health, and none beyond: the lit room’s gunner and spitter on 41 (2.19 and 3.97 cells off), the dim room’s pair on 279 (2.65 and 3.06, in the doorway between the rooms); no other creature dies', () => {
    expect([...LIT, ...DIM].map(deathOf)).toEqual([41, 41, 279, 279]);
    const n = at(0).state.length;
    for (let i = 0; i < n; i++) if (!LIT.includes(i) && !DIM.includes(i)) expect(deathOf(i), `creature ${i}`).toBe(-1);
    for (const t of [41, 279]) {
      for (let i = 0; i < n; i++) {
        if (at(t - 1).state[i] === CreatureState.dead) continue;
        const inside = fromBurst(t - 1, i) <= BOMB_RADIUS;
        expect([at(t).state[i] === CreatureState.dead, at(t).cHealth[i]], `creature ${i}, ${fromBurst(t - 1, i).toFixed(2)} cells off on ${t}`).toEqual([inside, inside ? 0 : at(t - 1).cHealth[i]]);
      }
    }
    expect([...LIT.map((i) => fromBurst(40, i)), ...DIM.map((i) => fromBurst(278, i))].map((d) => Math.round(d * 100) / 100)).toEqual([2.19, 3.97, 2.65, 3.06]);
  }, REPLAY_TIMEOUT_MS);

  it('the boom wakes the dim room’s pair: farther than NOISE_RANGE from the thrower, the throw’s own noise on tick 2 leaves them unaware, and the burst on 41, within NOISE_RANGE of both, alerts them on that tick', () => {
    for (const i of DIM) {
      expect(Math.hypot(at(1).x[i]! - at(1).px, at(1).y[i]! - at(1).py), `creature ${i} from the thrower`).toBeGreaterThan(NOISE_RANGE);
      expect(fromBurst(40, i), `creature ${i} from the burst`).toBeLessThan(NOISE_RANGE);
      expect(all().findIndex((t) => at(t).state[i] !== CreatureState.unaware), `creature ${i}`).toBe(41);
    }
  }, REPLAY_TIMEOUT_MS);
});

// ---------------------------------------------------------------------------
// The shot trace and impact marks on screen (tests/determinism/onscreen.ts;
// the user's "the trace of player's shot should also be shown every time the
// player shoots"): every shot of the four firing replays at their header
// layout, at 60 Hz and at 30 Hz at both phases, judged by what the layer
// composite shows. onscreen.shared.test.ts runs the same checks at a
// landscape preset and on a 9-row grid.

describe.each(FIRING)('%s: every shot’s trace and impact on screen', (name) => {
  it.each(CADENCES)('$label: each rifle trace at its muzzle cell in each typeset of ages 0-3 (2 at 30 Hz), a cell of each shot shown, each impact at its end point, each streak shown and reaching its head, the aim mark kept', ({ every, phase }) => {
    expectOnScreen(name, every, phase);
  }, REPLAY_TIMEOUT_MS);
});
