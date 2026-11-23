// The committed replays (tests/replays/*.replay.txt), run through the Session
// in lockstep: behavior assertions per replay. Their per-tick hashes, recorded
// after these pass, are checked in hashes.shared.test.ts.
// Shared: Node and the browser projects (Chromium, WebKit) run this file.
// Since task 1.6 the test level's creatures are live: the lit-room pair sees
// the player at the start and chases, so frames compare scenery with the
// creature cells masked, and a door may stay open on a creature in it.
// Task 1.5 added warn-at-tick-100 (a natural warning that begins at tick 100
// and fires at 115) and crowd-alert (the penned crowd alerted by one shot);
// the stress replay comes with task 1.8.

import { describe, expect, it } from 'vitest';
import { cellIndex, FLAGS, GLYPH, ROLE, TEXEL_BYTES, type CellView } from '../../src/core/cells/buffer.ts';
import { Flag, Role } from '../../src/core/cells/roles.ts';
import { parseLevel } from '../../src/core/level/format.ts';
import { isClosed } from '../../src/core/render/contracts.ts';
import { runReplay } from '../../src/core/replay/run.ts';
import type { Session } from '../../src/core/session.ts';
import { CREATURE_RADIUS, GUNNER_DAMAGE, GUNNER_SPEED, LIFT_SPEED, PLAYER_RADIUS, RIFLE_PERIOD_TICKS, SPITTER_SPEED, WARN_MAX, WARN_TICKS } from '../../src/core/tuning.ts';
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
  expect(NAMES).toEqual(['crowd-alert', 'door-use', 'lift-ride', 'stress-arena', 'turn-sweep', 'walk-route', 'warn-at-tick-100']);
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
  it('the closed door stops the player; use opens it; the player walks through; it starts to close and reopens only on a body', () => {
    const phases: string[] = [];
    const ys: number[] = [];
    let reopenedOnBody = 0;
    let prev = 'rest';
    // A body that stopped the door this tick may have moved on by up to its speed since.
    const slack = Math.max(GUNNER_SPEED, SPITTER_SPEED);
    run('door-use', (s) => {
      const st = s.state();
      const door = st.movers.find((m) => m.kind === 'door' && m.at[0] === 7 && m.at[1] === 16)!;
      if (phases.at(-1) !== door.phase) phases.push(door.phase);
      ys[s.tick] = st.player.y;
      if (prev === 'returning' && door.phase === 'active') {
        const bodies = [{ x: st.player.x, y: st.player.y, r: PLAYER_RADIUS }, ...st.actors.filter((a) => a.state !== 'dead').map((a) => ({ x: a.x, y: a.y, r: CREATURE_RADIUS + slack }))];
        const inDoor = bodies.some((b) => overlapsCell(b.x, b.y, b.r, 7, 16) || overlapsCell(b.x, b.y, b.r, 7, 17));
        expect(inDoor, `tick ${s.tick}: the door reopened with no body in it`).toBe(true);
        reopenedOnBody++;
      }
      prev = door.phase;
    });
    // Ticks 57..186 walk south into the closed door at y = 16.
    expect(Math.max(...ys.slice(57, 187))).toBeLessThanOrEqual(16 - PLAYER_RADIUS);
    expect(ys[186]).toBeCloseTo(16 - PLAYER_RADIUS, 2);
    // Use at tick 187, walk through from tick 208.
    expect(Math.max(...ys.slice(1))).toBeGreaterThan(18 + PLAYER_RADIUS);
    expect(phases.slice(0, 4)).toEqual(['rest', 'active', 'wait', 'returning']);
    // The lit-room creatures follow the player into the doorway: the door never closes on them.
    expect(reopenedOnBody).toBeGreaterThan(0);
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

  it('the penned creatures stay unaware until one shot alerts them all on one tick; their letters turn uppercase on it', () => {
    const replay = readReplay('crowd-alert');
    const shot = replay.marks.find((m) => m.note.startsWith('one shot'))!.tick + 1;
    let penIds: number[] = [];
    let lowerBefore: string[] = [];
    run('crowd-alert', (s) => {
      const st = s.state();
      const penned = st.actors.filter(inPen);
      if (s.tick === 1) {
        penIds = penned.map((a) => a.id);
        expect(penIds.length).toBeGreaterThanOrEqual(6);
      }
      expect(penned.map((a) => a.id), `tick ${s.tick}: the sill keeps them in`).toEqual(penIds);
      const letters = letterCells(s.frame('cells')).filter((l) => penIds.includes(l.ent));
      if (s.tick < shot) {
        expect(penned.every((a) => a.state === 'unaware'), `tick ${s.tick}`).toBe(true);
        if (s.tick === shot - 1) {
          lowerBefore = letters.map((l) => l.glyph);
          expect(lowerBefore.length).toBeGreaterThanOrEqual(3);
          expect(lowerBefore.every((g) => g === g.toLowerCase())).toBe(true);
        }
      } else {
        expect(penned.every((a) => a.state !== 'unaware'), `tick ${s.tick}`).toBe(true);
        if (s.tick === shot) expect(letters.map((l) => l.glyph)).toEqual(lowerBefore.map((g) => g.toUpperCase()));
        // One letter cell per visible creature: the crowd never doubles or swallows a letter.
        expect(new Set(letters.map((l) => l.ent)).size, `tick ${s.tick}`).toBe(letters.length);
      }
      expect(st.player.alive, `tick ${s.tick}`).toBe(true);
    });
  }, REPLAY_TIMEOUT_MS);
});
