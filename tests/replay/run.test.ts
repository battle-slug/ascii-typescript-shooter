// replay/run.ts (task 0.9): a replay through the Session, with per-tick hashes
// of the sim state, of each frame plane and of the map in the view's
// lower-right corner (its plate: render/map-plate.ts, at the user's request,
// before Stage 2), in hash files of format replay-hashes-v2.

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { PLANES } from '../../src/core/cells/planes.ts';
import { createSession } from '../../src/core/dev-formats.ts';
import { parseReplay, type Replay } from '../../src/core/replay/format.ts';
import { fnv1a32 } from '../../src/core/math/hash.ts';
import { firstDivergence, HASH_COLUMNS, HASHES_FORMAT, parseHashes, runReplay, serializeHashes, sessionForReplay, type ReplayHashes } from '../../src/core/replay/run.ts';
import { SessionError } from '../../src/core/session.ts';
import { expandReplay } from '../../src/core/replay/format.ts';

const LEVEL = readFileSync(fileURLToPath(new URL('../../levels/typesetter-test.txt', import.meta.url)), 'utf8');

function replay(body: string, header = 'level=typesetter-test seed=42 layout=pixel4a-portrait', intent = 'v1'): Replay {
  const r = parseReplay(`#replay format=v1 intent=${intent} ${header}\n${body}`);
  if (!r.ok) throw new Error(`${r.line}: ${r.reason}`);
  return r.replay;
}

const WALK = replay('1 0 23860929 0 0 0 x20\n0 1 -4000000 0 1 0 x5\n1 0 0 0 0 0 x15\n');

/** The map's hash, written out here: fnv1a32 of the plate's side (one byte) and then its size² bytes, row-major. */
const plateHash = (p: { readonly size: number; readonly px: Uint8Array }): number => fnv1a32(Uint8Array.from([p.size, ...p.px.subarray(0, p.size * p.size)]));

describe('runReplay', () => {
  it('records tick 0 and every tick after it: the sim hash, the five plane hashes and the map’s, in replay-hashes-v2’s eight columns', () => {
    const { hashes } = runReplay(WALK, LEVEL, { name: 'walk' });
    expect(hashes).toMatchObject({ replay: 'walk', level: 'typesetter-test', seed: 42, layout: 'pixel4a-portrait' });
    expect(hashes.ticks.map((t) => t.tick)).toEqual(Array.from({ length: 41 }, (_, i) => i));
    expect(HASHES_FORMAT).toBe('replay-hashes-v2');
    expect(HASH_COLUMNS).toEqual(['tick', 'sim', 'glyph', 'fg', 'semantic', 'entity', 'depth', 'map']);
    expect(hashes.ticks.every((t) => Object.keys(t).length === HASH_COLUMNS.length)).toBe(true);
    // The walk turns and moves the player, so the map turns and slides under the arrowhead.
    expect(new Set(hashes.ticks.map((t) => t.map)).size).toBeGreaterThan(20);
  });

  it('equals stepping a Session by hand, with a typeset every tick', () => {
    const { hashes } = runReplay(WALK, LEVEL);
    const s = createSession({ level: LEVEL, seed: 42, layout: 'pixel4a-portrait' });
    const intents = expandReplay(WALK);
    for (let t = 0; t <= intents.length; t++) {
      if (t > 0) s.step(intents[t - 1]!, { render: 'every' });
      const row = hashes.ticks[t]!;
      expect(row.sim).toBe(s.simHash());
      const p = s.planeHashes();
      for (const plane of PLANES) expect(row[plane], `tick ${t} ${plane}`).toBe(p[plane]);
      expect(row.map, `tick ${t} map`).toBe(p.map);
      expect(row.map, `tick ${t}: the plate drawn, hashed`).toBe(plateHash(s.map.plate));
    }
  });

  it('is deterministic, and the sim hashes do not depend on the layout', () => {
    const a = runReplay(WALK, LEVEL).hashes;
    const b = runReplay(WALK, LEVEL).hashes;
    const c = runReplay(WALK, LEVEL, { layout: 'desktop-1920' }).hashes;
    expect(b).toEqual(a);
    expect(c.ticks.map((t) => t.sim)).toEqual(a.ticks.map((t) => t.sim));
    expect(c.ticks.map((t) => t.glyph)).not.toEqual(a.ticks.map((t) => t.glyph));
    expect(c.layout).toBe('desktop-1920');
  });

  it("a run of toggles in one line (xN) toggles immortal mode once; a tick without one between two runs makes two", () => {
    const header = 'level=typesetter-test seed=42 layout=pixel4a-portrait';
    expect(runReplay(replay('0 0 0 0 0 0 1 x60\n', header, 'v2'), LEVEL).session.immortal).toBe(true);
    expect(runReplay(replay('0 0 0 0 0 0 1 x60\n0 0 0 0 0 0\n0 0 0 0 0 0 1 x60\n', header, 'v2'), LEVEL).session.immortal).toBe(false);
    expect(runReplay(replay('0 0 0 0 0 0 x121\n', header, 'v2'), LEVEL).session.immortal).toBe(false);
  });

  it('an intent=v3 replay selects the fist and strikes with it, as a Session stepped by hand with its intents does: no ammo spent, the strike bit set', () => {
    const header = 'level=typesetter-test seed=42 layout=pixel4a-portrait';
    const fist = replay('0 0 0 0 0 0 1\n0 0 0 0 0 3\n0 0 0 1 0 0 x30\n', header, 'v3');
    const { session } = runReplay(fist, LEVEL);
    const s = createSession({ level: LEVEL, seed: 42, layout: 'pixel4a-portrait' });
    s.step(expandReplay(fist), { render: 'none' });
    expect(session.simHash()).toBe(s.simHash());
    expect(session.state().player).toMatchObject({ weapon: 3, ammo: 50, struck: true, immortal: true });
  });

  it('stops at `to`, and calls onTick after each tick', () => {
    const seen: number[] = [];
    const { hashes, session } = runReplay(WALK, LEVEL, { to: 7, onTick: (s) => seen.push(s.tick) });
    expect(hashes.ticks).toHaveLength(8);
    expect(session.tick).toBe(7);
    expect(seen).toEqual([1, 2, 3, 4, 5, 6, 7]);
  });

  it('applies the header options; a bad option or another level is a SessionError', () => {
    const mono = sessionForReplay(replay('0 0 0 0 0 0\n', 'level=typesetter-test seed=1 layout=desktop-1366 options=mono:1,degradeStep:1'), LEVEL);
    expect(mono.options).toMatchObject({ mono: true, degradeStep: 1 });
    expect(mono.frame('cells').meta.options).toBe(1);
    expect(() => sessionForReplay(replay('0 0 0 0 0 0\n', 'level=typesetter-test seed=1 layout=desktop-1366 options=cheat:1'), LEVEL)).toThrow(SessionError);
    expect(() => sessionForReplay(replay('0 0 0 0 0 0\n', 'level=elsewhere seed=1 layout=desktop-1366'), LEVEL)).toThrow(/level/);
  });
});

describe('hash files', () => {
  const base = (): ReplayHashes => runReplay(WALK, LEVEL, { name: 'walk' }).hashes;

  it('serialize → parse round-trips, one tick per line', () => {
    const h = base();
    const text = serializeHashes(h);
    expect(text.split('\n').filter((l) => /^\s+\[\d+,/.test(l))).toHaveLength(h.ticks.length);
    expect(parseHashes(text)).toEqual({ ok: true, hashes: h });
  });

  it('parse rejects other formats and malformed rows', () => {
    const text = serializeHashes(base());
    expect(parseHashes('nope')).toMatchObject({ ok: false });
    expect(text).toContain('"format": "replay-hashes-v2"');
    expect(parseHashes(text.replace('replay-hashes-v2', 'replay-hashes-v9'))).toMatchObject({ ok: false });
    expect(parseHashes(text.replace(/"[0-9a-f]{8}"/, '"xyz"'))).toMatchObject({ ok: false });
    // A row with the map's hash missing.
    expect(parseHashes(text.replace(/^( {4}\[7(?:, "[0-9a-f]{8}"){6}), "[0-9a-f]{8}"\]/m, '$1]'))).toEqual({ ok: false, reason: 'tick row 7 is malformed' });
  });

  it('a replay-hashes-v1 file (seven columns, no map) is refused, naming the format this build reads, replay-hashes-v2', () => {
    const v1 = serializeHashes(base())
      .replace('replay-hashes-v2', 'replay-hashes-v1')
      .replace('["tick","sim","glyph","fg","semantic","entity","depth","map"]', '["tick","sim","glyph","fg","semantic","entity","depth"]')
      .replace(/^( {4}\[\d+(?:, "[0-9a-f]{8}"){6}), "[0-9a-f]{8}"\]/gm, '$1]');
    expect(v1).not.toContain('"map"');
    const r = parseHashes(v1);
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.reason).toMatch(/replay-hashes-v1/);
    expect(r.reason).toMatch(/replay-hashes-v2/);
  });
});

describe('firstDivergence', () => {
  const a = runReplay(WALK, LEVEL).hashes;
  const edit = (tick: number, layer: 'sim' | (typeof PLANES)[number] | 'map'): ReplayHashes => ({
    ...a,
    ticks: a.ticks.map((t) => (t.tick === tick ? { ...t, [layer]: (t[layer] ^ 1) >>> 0 } : t)),
  });

  it('is null for equal runs', () => {
    expect(firstDivergence(a, runReplay(WALK, LEVEL).hashes)).toBeNull();
  });

  it('names the first tick and, within it, the sim before the planes in order', () => {
    expect(firstDivergence(a, edit(9, 'fg'))).toEqual({ tick: 9, layer: 'fg' });
    const depth = edit(9, 'depth');
    const both = { ...depth, ticks: depth.ticks.map((t) => (t.tick === 9 ? { ...t, sim: (t.sim ^ 1) >>> 0 } : t)) };
    expect(firstDivergence(a, both)).toEqual({ tick: 9, layer: 'sim' });
    expect(firstDivergence(edit(3, 'glyph'), edit(12, 'sim'))).toEqual({ tick: 3, layer: 'glyph' });
  });

  it('names the map, after the sim and the planes', () => {
    expect(firstDivergence(a, edit(9, 'map'))).toEqual({ tick: 9, layer: 'map' });
    const depth = edit(9, 'depth');
    const both = { ...depth, ticks: depth.ticks.map((t) => (t.tick === 9 ? { ...t, map: (t.map ^ 1) >>> 0 } : t)) };
    expect(firstDivergence(a, both)).toEqual({ tick: 9, layer: 'depth' });
    expect(firstDivergence(edit(4, 'map'), edit(12, 'sim'))).toEqual({ tick: 4, layer: 'map' });
  });

  it('a shorter run diverges at its first missing tick', () => {
    expect(firstDivergence(a, { ...a, ticks: a.ticks.slice(0, 10) })).toEqual({ tick: 10, layer: 'length' });
  });
});
