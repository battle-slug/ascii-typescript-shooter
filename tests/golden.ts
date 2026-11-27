// Golden helpers. Goldens are characterization tests (plan: "Determinism and
// golden frames"): a missing file fails under CI=1, `npm run golden:accept`
// rewrites them. On a mismatch the message carries tools/frame-diff.ts output,
// the first divergence of a hash file or the first differing line of a map
// golden, and the actual frames go to tests/.out/.

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect } from 'vitest';
import { firstDivergence, parseHashes, runReplay, serializeHashes, type ReplayHashes } from '../src/core/replay/run.ts';
import type { Replay } from '../src/core/replay/format.ts';
import { diffFrames } from '../tools/frame-diff.ts';

export const OUT_DIR = fileURLToPath(new URL('./.out/', import.meta.url));

function writeOut(name: string, text: string): string {
  mkdirSync(OUT_DIR, { recursive: true });
  const path = resolve(OUT_DIR, name);
  writeFileSync(path, text);
  return path;
}

/**
 * Matches a serialized frame against tests/golden/<rel>. `rel` is relative to
 * tests/golden; `fromTest` is the calling test's import.meta.url.
 */
export async function expectFrameGolden(actual: string, rel: string, fromTest: string): Promise<void> {
  const abs = fileURLToPath(new URL(`./golden/${rel}`, import.meta.url));
  let message = `golden ${rel}`;
  if (existsSync(abs)) {
    const expected = readFileSync(abs, 'utf8');
    if (expected !== actual) {
      const out = writeOut(rel.replace(/\//g, '__'), actual);
      let diff: string;
      try {
        diff = diffFrames(expected, actual, [`golden/${rel}`, out]).text;
      } catch (err) {
        diff = `(frame-diff: ${err instanceof Error ? err.message : String(err)})`;
      }
      message = `golden ${rel} differs (actual written to ${out}):\n${diff}`;
    }
  }
  const fromDir = dirname(fileURLToPath(fromTest));
  await expect(actual, message).toMatchFileSnapshot(relative(fromDir, abs));
}

/** The first line where two texts differ (1-based), or null when they are equal. */
export function firstDifferingLine(expected: string, actual: string): number | null {
  if (expected === actual) return null;
  const a = expected.split('\n');
  const b = actual.split('\n');
  let i = 0;
  while (i < a.length && i < b.length && a[i] === b[i]) i++;
  return i + 1;
}

/**
 * Matches a map golden (core/dev-formats.ts mapGolden: the map in the view's
 * lower-right corner, at the user's request, before Stage 2) against
 * tests/golden/<rel>; on a mismatch the message names the first differing line
 * (line 3 is the plate's first row) and the actual golden goes to tests/.out/.
 */
export async function expectMapGolden(actual: string, rel: string, fromTest: string): Promise<void> {
  const abs = fileURLToPath(new URL(`./golden/${rel}`, import.meta.url));
  let message = `map golden ${rel}`;
  if (existsSync(abs)) {
    const line = firstDifferingLine(readFileSync(abs, 'utf8'), actual);
    if (line !== null) message = `map golden ${rel} differs from line ${line} (actual written to ${writeOut(rel.replace(/\//g, '__'), actual)})`;
  }
  const fromDir = dirname(fileURLToPath(fromTest));
  await expect(actual, message).toMatchFileSnapshot(relative(fromDir, abs));
}

/**
 * Matches a replay's per-tick hashes against tests/golden/hashes/<name>.json. On a
 * divergence the message names its tick and layer, and the actual frames at that
 * tick and the one before go to tests/.out/.
 */
export async function expectReplayHashes(name: string, replay: Replay, level: string, actual: ReplayHashes, fromTest: string): Promise<void> {
  const abs = fileURLToPath(new URL(`./golden/hashes/${name}.json`, import.meta.url));
  let message = `hashes ${name}`;
  if (existsSync(abs)) {
    const parsed = parseHashes(readFileSync(abs, 'utf8'));
    const d = parsed.ok ? firstDivergence(parsed.hashes, actual) : null;
    if (!parsed.ok) message = `hashes ${name}: committed file is unreadable (${parsed.reason})`;
    else if (d !== null) {
      const tick = Math.max(0, Math.min(d.tick, actual.ticks.length - 1));
      const at = runReplay(replay, level, { name, to: tick }).session.frame('golden');
      const files = [writeOut(`${name}-tick${tick}.actual.frame.txt`, at)];
      if (tick > 0) files.push(writeOut(`${name}-tick${tick - 1}.actual.frame.txt`, runReplay(replay, level, { name, to: tick - 1 }).session.frame('golden')));
      message = `first divergence: tick ${d.tick}, layer ${d.layer} (actual frames: ${files.join(', ')})`;
    }
  }
  const fromDir = dirname(fileURLToPath(fromTest));
  await expect(serializeHashes(actual), message).toMatchFileSnapshot(relative(fromDir, abs));
}

