// Per-tick hashes of the committed replays (tests/golden/hashes/<replay>.json):
// characterizations of the behavior asserted in replays.shared.test.ts.
// On a mismatch the message names the first divergence (tick and layer) and
// the actual frames around it are written to tests/.out/.
// Shared: Node and the browser projects (Chromium, WebKit) run this file
// against the one committed hash set; only Node may rewrite it (shared.ts).

import { describe, expect, it } from 'vitest';
import { runReplay } from '../../src/core/replay/run.ts';
import { divergenceMessage, engine, expectSharedHashes, HASHES, level, REPLAY_NAMES, REPLAY_TIMEOUT_MS, replay as readReplay } from './shared.ts';

const LEVEL = level('typesetter-test');

describe.each(REPLAY_NAMES)('%s hashes', (name) => {
  it('per-tick sim and plane hashes match tests/golden/hashes', async () => {
    const replay = readReplay(name);
    const lv = level(replay.header.level);
    const { hashes } = runReplay(replay, lv, { name });
    expect(hashes.ticks).toHaveLength(replay.ticks + 1);
    // The state and the frame move, and so do the entity and depth planes: creatures are in view (task 1.6).
    for (const p of ['sim', 'glyph', 'fg', 'entity', 'depth'] as const) expect(new Set(hashes.ticks.map((t) => t[p])).size, p).toBeGreaterThan(1);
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
});
