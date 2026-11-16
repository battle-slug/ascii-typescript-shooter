// The committed Phase 0 replays (tests/replays/*.replay.txt), run through the
// Session in lockstep: behavior assertions per replay. Their per-tick hashes,
// recorded after these pass, are checked in hashes.shared.test.ts.
// Shared: the browser projects will run this file too (Chromium, WebKit).
// The warn-at-tick-100, crowd-alert and stress replays need Phase 1 actors.

import { readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { cellIndex, ROLE, TEXEL_BYTES } from '../../src/core/cells/buffer.ts';
import { parseLevel } from '../../src/core/level/format.ts';
import { isClosed } from '../../src/core/render/contracts.ts';
import { runReplay } from '../../src/core/replay/run.ts';
import type { Session } from '../../src/core/session.ts';
import { PLAYER_RADIUS } from '../../src/core/tuning.ts';
import { readLevel, readReplay, replayPath } from '../../tools/lib/files.ts';

const LEVEL = readLevel('typesetter-test');
const DIR = fileURLToPath(new URL('../replays/', import.meta.url));
const NAMES = readdirSync(DIR)
  .filter((f) => f.endsWith('.replay.txt'))
  .map((f) => f.replace(/\.replay\.txt$/, ''))
  .sort();

/** Runs a replay, calling `each` after every tick. */
const run = (name: string, each: (s: Session) => void) => runReplay(readReplay(replayPath(name)), LEVEL, { name, onTick: each });

/** The glyph plane only (meta lines differ by tick). */
const glyphs = (s: Session): string => s.frame('text');

it('the Phase 0 replays are committed', () => {
  expect(NAMES).toEqual(['door-use', 'turn-sweep', 'walk-route']);
});

describe('turn-sweep', () => {
  it('a keyboard turn moves col0 right by 1 or 2 columns a tick; turning back and a whole mouse turn restore the start frame', () => {
    const replay = readReplay(replayPath('turn-sweep'));
    const at = new Map<number, string>();
    const col0: number[] = [];
    let M = 0;
    const { session } = runReplay(replay, LEVEL, {
      onTick: (s) => {
        const m = s.frame('cells').meta;
        M = m.M;
        col0[s.tick] = m.col0;
        at.set(s.tick, glyphs(s));
      },
    });
    const start = runReplay(replay, LEVEL, { to: 0 }).session;
    col0[0] = start.frame('cells').meta.col0;
    // Ticks 11..190 turn right at KEY_TURN_BAM_PER_TICK, about 1.7 columns.
    for (let t = 11; t <= 190; t++) expect([1, 2], `tick ${t}`).toContain((col0[t]! - col0[t - 1]! + M) % M);
    for (let t = 201; t <= 380; t++) expect([1, 2], `tick ${t}`).toContain((col0[t - 1]! - col0[t]! + M) % M);
    expect(at.get(390)).toBe(glyphs(start));
    expect(glyphs(session)).toBe(glyphs(start));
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
    const replay = readReplay(replayPath('walk-route'));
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
  it('the closed door stops the player; use opens it; the player walks through; it closes again', () => {
    const phases: string[] = [];
    const ys: number[] = [];
    const { session } = run('door-use', (s) => {
      const door = s.state().movers.find((m) => m.kind === 'door' && m.at[0] === 7 && m.at[1] === 16)!;
      if (phases.at(-1) !== door.phase) phases.push(door.phase);
      ys[s.tick] = s.state().player.y;
    });
    // Ticks 57..186 walk south into the closed door at y = 16.
    expect(Math.max(...ys.slice(57, 187))).toBeLessThanOrEqual(16 - PLAYER_RADIUS);
    expect(ys[186]).toBeCloseTo(16 - PLAYER_RADIUS, 2);
    // Use at tick 187, walk through from tick 208.
    expect(Math.max(...ys.slice(1))).toBeGreaterThan(18 + PLAYER_RADIUS);
    expect(phases).toEqual(['rest', 'active', 'wait', 'returning', 'rest']);
    expect(session.state().movers.find((m) => m.at[0] === 7 && m.at[1] === 16)).toMatchObject({ phase: 'rest', travel: 0 }); // closed
  });

  it('the open door shows in the frame: the start frame differs from the frame at the door with it open', () => {
    const replay = readReplay(replayPath('door-use'));
    const before = runReplay(replay, LEVEL, { to: 186 }).session;
    const open = runReplay(replay, LEVEL, { to: 205 }).session;
    expect(open.frame('text')).not.toBe(before.frame('text'));
    // Looking south through the open doorway: the centre column has architecture rows.
    const cells = open.frame('cells');
    const mid = cells.meta.cols >> 1;
    expect(cells.gpu[cellIndex(cells.meta.stride, mid, cells.meta.rows >> 1) * TEXEL_BYTES + ROLE]).not.toBe(0);
  });
});
