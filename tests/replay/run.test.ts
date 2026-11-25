// replay/run.ts (task 0.9): a replay through the Session, with per-tick hashes
// of the sim state and of each frame plane.

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { PLANES } from '../../src/core/cells/planes.ts';
import { createSession } from '../../src/core/dev-formats.ts';
import { parseReplay, type Replay } from '../../src/core/replay/format.ts';
import { firstDivergence, parseHashes, runReplay, serializeHashes, sessionForReplay, type ReplayHashes } from '../../src/core/replay/run.ts';
import { SessionError } from '../../src/core/session.ts';
import { expandReplay } from '../../src/core/replay/format.ts';

const LEVEL = readFileSync(fileURLToPath(new URL('../../levels/typesetter-test.txt', import.meta.url)), 'utf8');

function replay(body: string, header = 'level=typesetter-test seed=42 layout=pixel4a-portrait', intent = 'v1'): Replay {
  const r = parseReplay(`#replay format=v1 intent=${intent} ${header}\n${body}`);
  if (!r.ok) throw new Error(`${r.line}: ${r.reason}`);
  return r.replay;
}

const WALK = replay('1 0 23860929 0 0 0 x20\n0 1 -4000000 0 1 0 x5\n1 0 0 0 0 0 x15\n');

describe('runReplay', () => {
  it('records tick 0 and every tick after it: the sim hash and the five plane hashes', () => {
    const { hashes } = runReplay(WALK, LEVEL, { name: 'walk' });
    expect(hashes).toMatchObject({ replay: 'walk', level: 'typesetter-test', seed: 42, layout: 'pixel4a-portrait' });
    expect(hashes.ticks.map((t) => t.tick)).toEqual(Array.from({ length: 41 }, (_, i) => i));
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
    expect(parseHashes('nope')).toMatchObject({ ok: false });
    expect(parseHashes(serializeHashes(base()).replace('replay-hashes-v1', 'replay-hashes-v9'))).toMatchObject({ ok: false });
    expect(parseHashes(serializeHashes(base()).replace(/"[0-9a-f]{8}"/, '"xyz"'))).toMatchObject({ ok: false });
  });
});

describe('firstDivergence', () => {
  const a = runReplay(WALK, LEVEL).hashes;
  const edit = (tick: number, layer: 'sim' | (typeof PLANES)[number]): ReplayHashes => ({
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

  it('a shorter run diverges at its first missing tick', () => {
    expect(firstDivergence(a, { ...a, ticks: a.ticks.slice(0, 10) })).toEqual({ tick: 10, layer: 'length' });
  });
});
