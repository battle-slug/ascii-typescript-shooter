// Per-tick hashes of the committed replays (tests/golden/hashes/<replay>.json):
// characterizations of the behavior asserted in replays.shared.test.ts.
// On a mismatch the message names the first divergence (tick and layer) and
// the actual frames around it are written to tests/.out/.
// Shared: the browser projects will run this file too (Chromium, WebKit).

import { readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { runReplay } from '../../src/core/replay/run.ts';
import { readLevel, readReplay, replayPath } from '../../tools/lib/files.ts';
import { expectReplayHashes } from '../golden.ts';

const LEVEL = readLevel('typesetter-test');
const DIR = fileURLToPath(new URL('../replays/', import.meta.url));
const NAMES = readdirSync(DIR)
  .filter((f) => f.endsWith('.replay.txt'))
  .map((f) => f.replace(/\.replay\.txt$/, ''))
  .sort();

describe.each(NAMES)('%s hashes', (name) => {
  it('per-tick sim and plane hashes match tests/golden/hashes', async () => {
    const replay = readReplay(replayPath(name));
    const { hashes } = runReplay(replay, LEVEL, { name });
    expect(hashes.ticks).toHaveLength(replay.ticks + 1);
    // The state and the frame move; entity and depth stay flat until Phase 1 actors.
    for (const p of ['sim', 'glyph', 'fg'] as const) expect(new Set(hashes.ticks.map((t) => t[p])).size, p).toBeGreaterThan(1);
    await expectReplayHashes(name, replay, LEVEL, hashes, import.meta.url);
  });
});
