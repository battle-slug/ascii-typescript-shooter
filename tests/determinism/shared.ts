// Inputs and the hash check for the shared determinism tests
// (tests/determinism/*.shared.test.ts), which run in Node and in the browser
// projects (Chromium, WebKit). Nothing here may import node:* at the top level:
// the level, replays and committed hash files come in through Vite's
// import.meta.glob as raw text, the same bytes in every engine.
//
// One committed hash set (tests/golden/hashes/<replay>.json). Node checks it as
// a file snapshot, so `npm run golden:accept` can rewrite it; a browser only
// compares against it and never writes a golden. A browser mismatch fails with
// `first divergence: tick T, layer L` and writes the frames there to tests/.out/.
// The map goldens (tests/golden/map/<scene>.map.txt) go the same way.

import { expect } from 'vitest';
import { parseReplay, type Replay } from '../../src/core/replay/format.ts';
import { firstDivergence, parseHashes, runReplay, type ReplayHashes } from '../../src/core/replay/run.ts';

const glob = (files: Record<string, unknown>, re: RegExp): ReadonlyMap<string, string> =>
  new Map(Object.entries(files).map(([path, text]) => [path.replace(re, ''), String(text)]));

const LEVELS = glob(import.meta.glob('../../levels/*.txt', { query: '?raw', import: 'default', eager: true }), /^.*\/|\.txt$/g);
const REPLAYS = glob(import.meta.glob('../replays/*.replay.txt', { query: '?raw', import: 'default', eager: true }), /^.*\/|\.replay\.txt$/g);
/** The committed hash files by replay name. */
export const HASHES = glob(import.meta.glob('../golden/hashes/*.json', { query: '?raw', import: 'default', eager: true }), /^.*\/|\.json$/g);
/** The committed map goldens by scene (core/dev-formats.ts mapGolden). */
export const MAP_GOLDENS = glob(import.meta.glob('../golden/map/*.map.txt', { query: '?raw', import: 'default', eager: true }), /^.*\/|\.map\.txt$/g);

/** A per-test timeout for tests that run a whole replay (crowd-alert is 1,080 ticks; parallel files slow it). */
export const REPLAY_TIMEOUT_MS = 60_000;

/** True in the browser projects. */
export const IN_BROWSER = 'document' in globalThis;

/** The engine running the test, for messages: node, chromium or webkit. */
export async function engine(): Promise<string> {
  if (!IN_BROWSER) return 'node';
  const { server } = await import('vitest/browser');
  return server.browser;
}

/** The committed replay names, sorted. */
export const REPLAY_NAMES: readonly string[] = [...REPLAYS.keys()].sort();

/** The text of levels/<id>.txt. */
export function level(id: string): string {
  const text = LEVELS.get(id);
  if (text === undefined) throw new Error(`no level '${id}' in levels/`);
  return text;
}

/** tests/replays/<name>.replay.txt, parsed. */
export function replay(name: string): Replay {
  const text = REPLAYS.get(name);
  if (text === undefined) throw new Error(`no replay '${name}' in tests/replays/`);
  const r = parseReplay(text);
  if (!r.ok) throw new Error(`${name}.replay.txt:${r.line}: ${r.reason}`);
  return r.replay;
}

/** Writes tests/.out/<name> from Node or a browser; returns its path. */
async function writeOut(name: string, text: string): Promise<string> {
  if (IN_BROWSER) {
    const { commands } = await import('vitest/browser');
    // Browser commands resolve paths against the project root.
    await commands.writeFile(`tests/.out/${name}`, text);
    return `tests/.out/${name}`;
  }
  const { mkdirSync, writeFileSync } = await import('node:fs');
  const dir = new URL('../.out/', import.meta.url);
  mkdirSync(dir, { recursive: true });
  writeFileSync(new URL(name, dir), text);
  return `tests/.out/${name}`;
}

/**
 * The message for a run against the committed hash set: null when they agree,
 * else `first divergence: tick T, layer L`, after writing the actual frames at
 * T and T − 1 to tests/.out/ (named by engine) unless `write` is false.
 */
export async function divergenceMessage(name: string, rp: Replay, levelText: string, actual: ReplayHashes, committed: string, write = true): Promise<string | null> {
  const parsed = parseHashes(committed);
  if (!parsed.ok) return `hashes ${name}: committed file is unreadable (${parsed.reason})`;
  const d = firstDivergence(parsed.hashes, actual);
  if (d === null) return null;
  const who = await engine();
  const tick = Math.max(0, Math.min(d.tick, actual.ticks.length - 1));
  const files: string[] = [];
  for (const t of !write ? [] : tick > 0 ? [tick, tick - 1] : [tick]) {
    const frame = runReplay(rp, levelText, { name, to: t }).session.frame('golden');
    files.push(await writeOut(`${name}-tick${t}.${who}.actual.frame.txt`, frame));
  }
  return `${who}: first divergence: tick ${d.tick}, layer ${d.layer}${files.length > 0 ? ` (actual frames: ${files.join(', ')})` : ''}`;
}

/**
 * Checks a map golden against tests/golden/map/<scene>.map.txt. In Node this is
 * the file snapshot (tests/golden.ts expectMapGolden, written by golden:accept);
 * in a browser the committed file must exist and match exactly, a mismatch
 * naming its first differing line.
 */
export async function expectSharedMapGolden(scene: string, actual: string, fromTest: string): Promise<void> {
  if (!IN_BROWSER) {
    const { expectMapGolden } = await import('../golden.ts');
    await expectMapGolden(actual, `map/${scene}.map.txt`, fromTest);
    return;
  }
  const committed = MAP_GOLDENS.get(scene);
  expect(committed, `${await engine()}: no committed tests/golden/map/${scene}.map.txt (record it in Node: npm run golden:accept)`).toBeDefined();
  if (committed === undefined || committed === actual) return;
  const a = committed.split('\n');
  const b = actual.split('\n');
  let i = 0;
  while (i < a.length && i < b.length && a[i] === b[i]) i++;
  const file = await writeOut(`${scene}.${await engine()}.actual.map.txt`, actual);
  expect.fail(`${await engine()}: map golden ${scene} differs from line ${i + 1} (actual: ${file})`);
}

/**
 * Checks a run against tests/golden/hashes/<name>.json. In Node this is the
 * file snapshot (tests/golden.ts expectReplayHashes, rewritten by golden:accept);
 * in a browser the committed file must exist and match exactly.
 */
export async function expectSharedHashes(name: string, rp: Replay, levelText: string, actual: ReplayHashes, fromTest: string): Promise<void> {
  if (!IN_BROWSER) {
    const { expectReplayHashes } = await import('../golden.ts');
    await expectReplayHashes(name, rp, levelText, actual, fromTest);
    return;
  }
  const committed = HASHES.get(name);
  expect(committed, `${await engine()}: no committed tests/golden/hashes/${name}.json (record it in Node: npm run golden:accept)`).toBeDefined();
  if (committed === undefined) return;
  const message = await divergenceMessage(name, rp, levelText, actual, committed);
  expect(message, message ?? '').toBeNull();
}
