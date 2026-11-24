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
import { cellIndex, FLAGS, GLYPH, overlayIndex, ROLE, TEXEL_BYTES, type CellView } from '../../src/core/cells/buffer.ts';
import { Flag, Role } from '../../src/core/cells/roles.ts';
import { parseLevel } from '../../src/core/level/format.ts';
import { isClosed } from '../../src/core/render/contracts.ts';
import { runReplay } from '../../src/core/replay/run.ts';
import type { Session } from '../../src/core/session.ts';
import { CREATURE_RADIUS, GUNNER_DAMAGE, GUNNER_SPEED, LAUNCHER_AMMO, LIFT_SPEED, PLAYER_RADIUS, RIFLE_AMMO, RIFLE_PERIOD_TICKS, SPITTER_SPEED, WARN_MAX, WARN_TICKS } from '../../src/core/tuning.ts';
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

// ---------------------------------------------------------------------------
// The shot trace and impact marks on screen (tests/determinism/onscreen.ts;
// the user's "the trace of player's shot should also be shown every time the
// player shoots"): every shot of the three firing replays at their header
// layout, at 60 Hz and at 30 Hz at both phases, judged by what the layer
// composite shows. onscreen.shared.test.ts runs the same checks at a
// landscape preset and on a 9-row grid.

describe.each(FIRING)('%s: every shot’s trace and impact on screen', (name) => {
  it.each(CADENCES)('$label: each rifle trace at its muzzle cell in each typeset of ages 0-3 (2 at 30 Hz), a cell of each shot shown, each impact at its end point, each streak shown and reaching its head, the aim mark kept', ({ every, phase }) => {
    expectOnScreen(name, every, phase);
  }, REPLAY_TIMEOUT_MS);
});
