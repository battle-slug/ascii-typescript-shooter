// Per-tick hashes of the committed replays (tests/golden/hashes/<replay>.json):
// characterizations of the behavior asserted in replays.shared.test.ts: the sim,
// the five cell planes and the map in the view's lower-right corner (its plate,
// render/map-plate.ts; at the user's request, before Stage 2), compared column
// for column in every engine.
// On a mismatch the message names the first divergence (tick and layer) and
// the actual frames around it are written to tests/.out/.
// Shared: Node and the browser projects (Chromium, WebKit) run this file
// against the one committed hash set; only Node may rewrite it (shared.ts).

import { describe, expect, it } from 'vitest';
import { ROLE, TEXEL_BYTES } from '../../src/core/cells/buffer.ts';
import { Role } from '../../src/core/cells/roles.ts';
import { runReplay } from '../../src/core/replay/run.ts';
import { divergenceMessage, engine, expectSharedHashes, HASHES, level, REPLAY_NAMES, REPLAY_TIMEOUT_MS, replay as readReplay } from './shared.ts';

const LEVEL = level('typesetter-test');

describe.each(REPLAY_NAMES)('%s hashes', (name) => {
  it('per-tick sim, plane and map hashes match tests/golden/hashes', async () => {
    const replay = readReplay(name);
    const lv = level(replay.header.level);
    const { hashes } = runReplay(replay, lv, { name });
    expect(hashes.ticks).toHaveLength(replay.ticks + 1);
    // The state and the frame move, and so do the entity and depth planes: creatures are in view (task 1.6). So does
    // the map: the player walks or turns, or a creature moves in a room it shows.
    for (const p of ['sim', 'glyph', 'fg', 'entity', 'depth', 'map'] as const) expect(new Set(hashes.ticks.map((t) => t[p])).size, p).toBeGreaterThan(1);
    await expectSharedHashes(name, replay, lv, hashes, import.meta.url);
  }, REPLAY_TIMEOUT_MS);
});

describe('a mismatch against the committed set', () => {
  it('fails naming the engine, the first divergent tick and the layer', async () => {
    const name = 'door-use';
    const replay = readReplay(name);
    const { hashes } = runReplay(replay, LEVEL, { name, to: 60 });
    const committed = HASHES.get(name)!;
    // Corrupt tick 50's fg hash, then tick 55's sim hash: the first one wins.
    const tampered = committed
      .replace(/^( {4}\[50, "[0-9a-f]{8}", "[0-9a-f]{8}", )"[0-9a-f]{8}"/m, '$1"00000000"')
      .replace(/^( {4}\[55, )"[0-9a-f]{8}"/m, '$1"00000000"');
    expect(tampered).not.toBe(committed);
    // The committed run is longer than 60 ticks: that alone diverges, in length, after the last tick run.
    expect(await divergenceMessage(name, replay, LEVEL, hashes, committed, false)).toMatch(/first divergence: tick 61, layer length$/);
    const msg = await divergenceMessage(name, replay, LEVEL, hashes, tampered, false);
    expect(msg).toBe(`${await engine()}: first divergence: tick 50, layer fg`);
  });

  it('the dry run’s set too (tools/bots/dry-run.ts): a sim hash tampered on its shell’s kill (tick 39) is named, before a frame layer tampered later', async () => {
    const name = 'dry-run';
    const replay = readReplay(name);
    const { hashes } = runReplay(replay, LEVEL, { name, to: 60 });
    const committed = HASHES.get(name)!;
    const tampered = committed
      .replace(/^( {4}\[39, )"[0-9a-f]{8}"/m, '$1"00000000"')
      .replace(/^( {4}\[45, "[0-9a-f]{8}", )"[0-9a-f]{8}"/m, '$1"00000000"');
    expect(tampered).not.toBe(committed);
    expect(await divergenceMessage(name, replay, LEVEL, hashes, committed, false)).toMatch(/first divergence: tick 61, layer length$/);
    expect(await divergenceMessage(name, replay, LEVEL, hashes, tampered, false)).toBe(`${await engine()}: first divergence: tick 39, layer sim`);
  });

  // 720 ticks with their frames, a replay's work: the replays' timeout, as theirs is.
  it('the key-doors set too (tools/bots/key-doors.ts): a glyph hash tampered on a tick its key doors are drawn (700) is named, before a sim hash tampered on the take of key 2 (708); that one alone, as the sim', async () => {
    const name = 'key-doors';
    const replay = readReplay(name);
    let keyDoorsAt700 = 0;
    const { hashes } = runReplay(replay, LEVEL, {
      name,
      to: 720,
      onTick: (s, tick) => {
        if (tick !== 700) return;
        const cv = s.frame('cells');
        for (let o = 0; o < cv.gpu.length; o += TEXEL_BYTES) if (cv.gpu[o + ROLE] === Role.keyDoor) keyDoorsAt700++;
      },
    });
    expect(keyDoorsAt700, 'key door cells at tick 700').toBeGreaterThan(0);
    const committed = HASHES.get(name)!;
    const take = committed.replace(/^( {4}\[708, )"[0-9a-f]{8}"/m, '$1"00000000"');
    const tampered = take.replace(/^( {4}\[700, "[0-9a-f]{8}", )"[0-9a-f]{8}"/m, '$1"00000000"');
    expect(take).not.toBe(committed);
    expect(tampered).not.toBe(take);
    expect(await divergenceMessage(name, replay, LEVEL, hashes, committed, false)).toMatch(/first divergence: tick 721, layer length$/);
    expect(await divergenceMessage(name, replay, LEVEL, hashes, tampered, false)).toBe(`${await engine()}: first divergence: tick 700, layer glyph`);
    expect(await divergenceMessage(name, replay, LEVEL, hashes, take, false)).toBe(`${await engine()}: first divergence: tick 708, layer sim`);
  }, REPLAY_TIMEOUT_MS);

  it('the bomb-throw set too (the bomb, weapon 4): a sim hash tampered on its first burst (tick 41) is named, before a glyph hash tampered on a tick its BOOM balloon is drawn (45); that one alone, as the glyph', async () => {
    const name = 'bomb-throw';
    const replay = readReplay(name);
    let boomAt45 = 0;
    const { hashes } = runReplay(replay, LEVEL, {
      name,
      to: 60,
      onTick: (s, tick) => {
        if (tick !== 45) return;
        const ov = s.overlay;
        for (let o = 0; o < ov.gpu.length; o += TEXEL_BYTES) if (ov.gpu[o + ROLE] === Role.boom) boomAt45++;
      },
    });
    expect(boomAt45, 'balloon cells at tick 45').toBeGreaterThan(0);
    const committed = HASHES.get(name)!;
    const balloon = committed.replace(/^( {4}\[45, "[0-9a-f]{8}", )"[0-9a-f]{8}"/m, '$1"00000000"');
    const tampered = balloon.replace(/^( {4}\[41, )"[0-9a-f]{8}"/m, '$1"00000000"');
    expect(balloon).not.toBe(committed);
    expect(tampered).not.toBe(balloon);
    expect(await divergenceMessage(name, replay, LEVEL, hashes, committed, false)).toMatch(/first divergence: tick 61, layer length$/);
    expect(await divergenceMessage(name, replay, LEVEL, hashes, tampered, false)).toBe(`${await engine()}: first divergence: tick 41, layer sim`);
    expect(await divergenceMessage(name, replay, LEVEL, hashes, balloon, false)).toBe(`${await engine()}: first divergence: tick 45, layer glyph`);
  }, REPLAY_TIMEOUT_MS);

  it('the map column is compared too: a map hash tampered on tick 50 is named, and a depth hash tampered on the same tick before it', async () => {
    const name = 'door-use';
    const replay = readReplay(name);
    const { hashes } = runReplay(replay, LEVEL, { name, to: 60 });
    const committed = HASHES.get(name)!;
    // Tick 50's row: the tick, the sim, the five planes, then the map.
    const map = committed.replace(/^( {4}\[50(?:, "[0-9a-f]{8}"){6}, )"[0-9a-f]{8}"\]/m, '$1"00000000"]');
    expect(map).not.toBe(committed);
    expect(await divergenceMessage(name, replay, LEVEL, hashes, map, false)).toBe(`${await engine()}: first divergence: tick 50, layer map`);
    const depth = map.replace(/^( {4}\[50(?:, "[0-9a-f]{8}"){5}, )"[0-9a-f]{8}"/m, '$1"00000000"');
    expect(depth).not.toBe(map);
    expect(await divergenceMessage(name, replay, LEVEL, hashes, depth, false)).toBe(`${await engine()}: first divergence: tick 50, layer depth`);
  });
});
