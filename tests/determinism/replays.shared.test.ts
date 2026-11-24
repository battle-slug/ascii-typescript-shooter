// The committed replays (tests/replays/*.replay.txt), run through the Session
// in lockstep: behavior assertions per replay. Their per-tick hashes, recorded
// after these pass, are checked in hashes.shared.test.ts.
// Shared: Node and the browser projects (Chromium, WebKit) run this file.
// Since task 1.6 the test level's creatures are live: the lit-room pair sees
// the player at the start and chases, so frames compare scenery with the
// creature cells masked, and a door may stay open on a creature in it.
// Task 1.5 added warn-at-tick-100 (a natural warning that begins at tick 100
// and fires at 115) and crowd-alert (the penned crowd alerted by one shot);
// the stress replay comes with task 1.8, and weapon-switch (both weapons fired
// and swapped) with the weapon view.

import { describe, expect, it } from 'vitest';
import { cellIndex, FLAGS, GLYPH, overlayIndex, overlayWins, ROLE, TEXEL_BYTES, type CellView } from '../../src/core/cells/buffer.ts';
import { Flag, Role } from '../../src/core/cells/roles.ts';
import { fovFor } from '../../src/core/layout/solve.ts';
import { parseLevel } from '../../src/core/level/format.ts';
import { isClosed } from '../../src/core/render/contracts.ts';
import { createProjection } from '../../src/core/render/projection.ts';
import { createShotRecord, IMPACT_TICKS, recordShots, RecordKind, SHOT_RING, TRACE_TICKS } from '../../src/core/render/shot-record.ts';
import { expandReplay } from '../../src/core/replay/format.ts';
import { runReplay, sessionForReplay } from '../../src/core/replay/run.ts';
import type { Session } from '../../src/core/session.ts';
import { projectileId } from '../../src/core/sim/actors.ts';
import { createSim, simHash, stepSim } from '../../src/core/sim/state.ts';
import { CREATURE_RADIUS, EYE_HEIGHT, GUNNER_DAMAGE, GUNNER_SPEED, LAUNCHER_AMMO, LIFT_SPEED, MAX_RANGE, PLAYER_RADIUS, RIFLE_AMMO, RIFLE_PERIOD_TICKS, SPITTER_SPEED, WARN_MAX, WARN_TICKS } from '../../src/core/tuning.ts';
import { aimMarkCells } from '../../src/core/typeset/aim.ts';
import { WEAPON_PIECES, weaponSize } from '../../src/core/typeset/weapon.ts';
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
  expect(NAMES).toEqual(['crowd-alert', 'door-use', 'lift-ride', 'stress-arena', 'turn-sweep', 'walk-route', 'warn-at-tick-100', 'weapon-switch']);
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

// ---------------------------------------------------------------------------
// The shot trace and impact marks on screen (typeset/shots.ts; the user's "the
// trace of player's shot should also be shown every time the player shoots"):
// every shot of the three firing replays, at the 60 Hz tier (a typeset a
// tick, through Session tick()) and at 30 Hz (2 ticks a typeset, through the
// batch path) at both phases. A cell counts as shown only where it wins the
// layer composite (overlayWins): every scene actor shows through it. A bare
// sim and a shot record stepped beside the Session give each shot's tick, kind
// and end point, and each frame's pose and the player's shells; end points are
// projected here with Math.atan2 (about the view's centre), not with the
// actor pass's projection.

const FIRING = ['crowd-alert', 'stress-arena', 'weapon-switch'] as const;
const CADENCES = [
  { label: '60 Hz', every: 1, phase: 0 },
  { label: '30 Hz, the typesets on even ticks', every: 2, phase: 0 },
  { label: '30 Hz, the typesets on odd ticks', every: 2, phase: 1 },
] as const;
const TRACE_GLYPH = "'".charCodeAt(0) - 0x20;
const IMPACT_TOP_GLYPH = ':'.charCodeAt(0) - 0x20;
const IMPACT_GLYPH = '"'.charCodeAt(0) - 0x20;
const isShotRole = (role: number): boolean => role === Role.shotTrace || role === Role.shotImpact;

/** Every cell a segment touches, sampled finely (a superset of the pass's half-cell samples). */
function segmentCells(x0: number, y0: number, x1: number, y1: number): [number, number][] {
  const n = Math.ceil(64 * Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0))) + 1;
  const out: [number, number][] = [];
  let last = '';
  for (let s = 0; s <= n; s++) {
    const c = Math.floor(x0 + ((x1 - x0) * s) / n);
    const r = Math.floor(y0 + ((y1 - y0) * s) / n);
    const k = `${c},${r}`;
    if (k !== last) out.push([c, r]);
    last = k;
  }
  return out;
}

/** The cells an exact edge may fall either side of: floor(v), and its neighbour when v is within 1e-5 of it. */
const floors = (v: number): number[] => [...new Set([Math.floor(v - 1e-5), Math.floor(v + 1e-5)])];

interface OnScreen {
  rifle: number;
  launcher: number;
  /** Per rifle shot (its tick): typesets at ages 0..TRACE_TICKS − 1, and of those, the ones whose muzzle cell held its trace. */
  readonly ageTypesets: Map<number, number>;
  readonly traced: Map<number, number>;
  /** Impact cells checked at their end point's projection (or beside a body), streak frames checked, heads met. */
  impactCells: number;
  streakFrames: number;
  heads: number;
  readonly failures: string[];
}

function onScreen(name: string, every: number, phase: number): OnScreen {
  const rp = readReplay(name);
  const text = level(rp.header.level);
  const s = sessionForReplay(rp, text, { name });
  const lv = parseLevel(text);
  if (!lv.ok) throw new Error(lv.reason);
  const sim = createSim(lv.level, rp.header.seed);
  const rec = createShotRecord();
  const { cols, rows } = s.layout;
  const proj = createProjection(cols, rows, fovFor(s.layout));
  const M = proj.M;
  const intents = expandReplay(rp);
  const out: OnScreen = { rifle: 0, launcher: 0, ageTypesets: new Map(), traced: new Map(), impactCells: 0, streakFrames: 0, heads: 0, failures: [] };
  const fail = (m: string): void => {
    if (out.failures.length < 20) out.failures.push(m);
  };
  let i = 0;
  while (i < intents.length) {
    const n = every === 1 ? 1 : i === 0 && phase === 1 ? 1 : 2;
    const batch = intents.slice(i, i + n);
    for (const x of batch) {
      stepSim(sim, x);
      const head = rec.head;
      recordShots(rec, sim);
      if (rec.head !== head) {
        if (rec.kind[head] === RecordKind.launch) out.launcher++;
        else out.rifle++;
      }
    }
    if (every === 1) s.step(batch[0]!, { render: 'every' });
    else s.step(batch, { render: 'last' });
    i += batch.length;
    const T = s.tick;
    const cv = s.frame('cells');
    const ov = s.overlay.gpu;
    const { stride, col0, frac } = cv.meta;
    const b = sim.player.body;
    const pose = { x: b.x, y: b.y, eyeZ: (b.z + EYE_HEIGHT) / 16 };
    if (cols < 40) throw new Error('these checks need the weapon art');
    // The muzzle row: the art's footprint top, read in the barrel's other column (the trace covers the muzzle cell).
    let m = rows;
    for (let r = 0; r < rows && m === rows; r++) if (ov[overlayIndex(cols, (cols >> 1) - 1, r) * TEXEL_BYTES + ROLE] === Role.weapon) m = r;
    const ovAt = (c: number, r: number): { role: number; glyph: number } => {
      const o = overlayIndex(cols, c, r) * TEXEL_BYTES;
      return { role: ov[o + ROLE]!, glyph: ov[o + GLYPH]! };
    };
    const actorAt = (c: number, r: number): boolean => c >= 0 && c < cols && r >= 0 && r < rows && (cv.gpu[cellIndex(stride, c, r) * TEXEL_BYTES + FLAGS]! & Flag.actor) !== 0;
    /** A shot cell the composite shows at (c, r). */
    const shown = (c: number, r: number): boolean => {
      if (c < 0 || c >= cols || r < 0 || r >= rows) return false;
      const t = ovAt(c, r);
      const o = cellIndex(stride, c, r) * TEXEL_BYTES;
      return isShotRole(t.role) && overlayWins(cv.gpu[o + FLAGS]!, cv.gpu[o + ROLE]!, t.role);
    };
    /** A world point's overlay position this frame (its bearing about the view's centre, in (−M/2, M/2]) and distance. */
    const screen = (x: number, y: number, z: number): [number, number, number] => {
      const a = Math.atan2(y - pose.y, x - pose.x);
      const col = (((a / proj.dtheta - col0) % M) + M) % M;
      let off = (((col - frac / 256 - cols / 2) % M) + M) % M;
      if (off > M / 2) off -= M;
      const d = Math.hypot(x - pose.x, y - pose.y);
      return [cols / 2 + off, (proj.horizon - (proj.Fs * (z - pose.eyeZ)) / d) / 4, d];
    };
    /**
     * An impact's cells this frame, `:` then `"`, for each way an exact edge may fall; a hit's moved beside the actors
     * over it, to the nearest columns where neither cell holds one (left first, within 1..cols − 2). Null beyond MAX_RANGE.
     */
    const impactAt = (x: number, y: number, z: number, hit: boolean): [number, number][][] | null => {
      const [x1, y1, d] = screen(x, y, z);
      if (!(d <= MAX_RANGE) || !(d > PLAYER_RADIUS)) return null;
      const ways: [number, number][][] = [];
      for (const er of floors(y1)) {
        for (let ec of floors(x1)) {
          if (hit && (actorAt(ec, er - 1) || actorAt(ec, er))) {
            let found = ec;
            for (let dc = 1; dc < cols && found === ec; dc++) {
              for (const cc of [ec - dc, ec + dc]) if (found === ec && cc >= 1 && cc <= cols - 2 && !actorAt(cc, er - 1) && !actorAt(cc, er)) found = cc;
            }
            ec = found;
          }
          ways.push([[ec, er - 1], [ec, er]]);
        }
      }
      return ways;
    };
    for (let k = 0; k < SHOT_RING; k++) {
      const kind = rec.kind[k]!;
      if (kind === RecordKind.empty) continue;
      const tick = rec.tick[k]!;
      const ex = rec.at[6 * k + 3]!;
      const ey = rec.at[6 * k + 4]!;
      const ez = rec.at[6 * k + 5]!;
      const age = T - tick;
      const what = `${name} at ${T}: the shot of ${tick}`;
      if (kind === RecordKind.hit || kind === RecordKind.wall || kind === RecordKind.far) {
        if (age >= 0 && age < TRACE_TICKS) {
          out.ageTypesets.set(tick, (out.ageTypesets.get(tick) ?? 0) + 1);
          const mt = ovAt(cols >> 1, m);
          if (mt.role === Role.shotTrace && mt.glyph === TRACE_GLYPH) out.traced.set(tick, (out.traced.get(tick) ?? 0) + 1);
          else fail(`${what}, age ${age}: its muzzle cell (${cols >> 1}, ${m}) holds role ${mt.role}`);
          // Shown: a cell on its segment, or (a hit or a wall) one of its impact cells, wins the composite.
          const [x1, y1] = screen(ex, ey, ez);
          let any = segmentCells(cols / 2, m, x1, y1).some(([c, r]) => shown(c, r));
          if (!any && kind !== RecordKind.far) any = (impactAt(ex, ey, ez, kind === RecordKind.hit) ?? []).some((w) => w.some(([c, r]) => shown(c, r)));
          if (!any) fail(`${what}, age ${age}: no cell of its trace or impact shows`);
        } else if (age >= TRACE_TICKS && age < RIFLE_PERIOD_TICKS && ovAt(cols >> 1, m).role !== Role.weapon) {
          fail(`${what}, age ${age}: the muzzle cell is not the art's after the trace`);
        }
      }
      // Its impact, on every frame of its life: at its end point's projection this frame, or for a hit beside the body over it.
      const from = kind === RecordKind.burst ? rec.end[k]! : tick;
      if ((kind === RecordKind.hit || kind === RecordKind.wall || kind === RecordKind.burst) && T - from >= 0 && T - from < IMPACT_TICKS) {
        const ways = impactAt(ex, ey, ez, kind === RecordKind.hit);
        if (ways === null) continue;
        let checked = 0;
        const ok = ways.some((w) => {
          checked = 0;
          return w.every(([c, r], j) => {
            if (r < 0 || r >= rows || c < 1 || c > cols - 2) return true;
            const t = ovAt(c, r);
            // The art and the aim mark keep their cells (the mark is drawn after the shots).
            if (t.role === Role.weapon || t.role === Role.aim) return true;
            checked++;
            return t.role === Role.shotImpact && (t.glyph === (j === 0 ? IMPACT_TOP_GLYPH : IMPACT_GLYPH) || t.glyph === IMPACT_TOP_GLYPH || t.glyph === IMPACT_GLYPH);
          });
        });
        if (ok) out.impactCells += checked;
        else fail(`${what} (kind ${kind}), impact age ${T - from}: not at its end point's cells ${JSON.stringify(ways)}`);
      }
    }
    // The player's shells: a streak cell shows, and the streak reaches the head's cell.
    const a = sim.act;
    for (let k = 0; k < a.pAlive.length; k++) {
      if (a.pAlive[k] !== 1 || a.pFromPlayer[k] !== 1) continue;
      const [x1, y1, d] = screen(a.pX[k]!, a.pY[k]!, a.pZ[k]! / 16);
      if (!(d <= MAX_RANGE) || !(d > PLAYER_RADIUS)) continue;
      out.streakFrames++;
      if (!segmentCells(cols / 2, m, x1, y1).some(([c, r]) => shown(c, r) && ovAt(c, r).role === Role.shotTrace)) fail(`${name} at ${T}: shell ${k} shows no streak cell`);
      const ent = projectileId(a, k);
      for (let r = 0; r < rows; r++) {
        for (let c = -1; c <= cols; c++) {
          const i2 = cellIndex(stride, c, r);
          if (cv.entity[i2] !== ent || cv.gpu[i2 * TEXEL_BYTES + ROLE] !== Role.projectileHead) continue;
          // The streak ends in the head's overlay cell: the scene's column, or the one left of it under a pan.
          const ends = [c - 1, c].filter((cc) => cc >= 1 && cc <= cols - 2);
          if (ends.length === 0) continue;
          out.heads++;
          if (!ends.some((cc) => [Role.shotTrace, Role.shotImpact, Role.aim].includes(ovAt(cc, r).role as never))) fail(`${name} at ${T}: shell ${k}'s streak does not reach its head at (${c}, ${r})`);
        }
      }
    }
    // The aim mark on every frame: the shots never take its cells.
    for (const [c, r] of aimMarkCells(cols, rows)) if (ovAt(c, r).role !== Role.aim) fail(`${name} at ${T}: the aim mark's cell (${c}, ${r}) holds role ${ovAt(c, r).role}`);
    if (T % 97 === 0 && s.simHash() !== simHash(sim)) throw new Error(`${name}: the bare sim left the Session at ${T}`);
  }
  return out;
}

describe.each(FIRING)('%s: every shot’s trace and impact on screen', (name) => {
  it.each(CADENCES)('$label: each rifle trace at its muzzle cell in each typeset of ages 0-3 (2 at 30 Hz), a cell of each shot shown, each impact at its end point, each streak shown and reaching its head, the aim mark kept', ({ every, phase }) => {
    const r = onScreen(name, every, phase);
    expect(r.failures).toEqual([]);
    expect(r.rifle).toBeGreaterThan(0);
    if (name === 'weapon-switch') expect(r.launcher).toBe(2);
    // A trace is in exactly TRACE_TICKS typesets a tick apart, and in exactly 2 at the 2-tick cadence.
    expect(r.ageTypesets.size).toBe(r.rifle);
    for (const [tick, n] of r.ageTypesets) {
      expect(n, `the shot of ${tick}`).toBe(every === 1 ? TRACE_TICKS : TRACE_TICKS / 2);
      expect(r.traced.get(tick), `the shot of ${tick}`).toBe(n);
    }
    expect(r.impactCells).toBeGreaterThan(r.rifle);
    if (name === 'weapon-switch') {
      expect(r.streakFrames).toBeGreaterThan(every === 1 ? 40 : 20);
      expect(r.heads).toBeGreaterThan(0);
    }
  }, REPLAY_TIMEOUT_MS);
});
