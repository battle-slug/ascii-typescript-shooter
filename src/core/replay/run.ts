// Replay runs (plan: "Determinism and golden frames", Hashes): a replay through
// the Session in lockstep, typeset every tick, recording per tick the sim hash
// (sim/state.ts simHash) and one fnv1a32 per frame plane (cells/planes.ts).
// Tick 0, the documented initial state, is recorded too. Its Sessions carry
// the dev formats (core/dev-formats.ts createSession): the plane hashes, and
// the golden, annotated and summary reads of every caller.
//
// The committed hash files (tests/golden/hashes/<replay>.json) hold one tick per
// line, so a diff shows where a run changed; firstDivergence names the first
// tick and layer that differ.

import { PLANES, type PlaneName } from '../cells/planes.ts';
import { createSession } from '../dev-formats.ts';
import { parseLevel } from '../level/format.ts';
import { hex32 } from '../math/hash.ts';
import { optionsFromPairs } from '../options.ts';
import { SessionError, type LayoutInput, type LayoutPresetId, type Session } from '../session.ts';
import type { Replay } from './format.ts';

export const HASHES_FORMAT = 'replay-hashes-v1';
export const HASH_COLUMNS = Object.freeze(['tick', 'sim', ...PLANES] as const);

export type TickHashes = { readonly tick: number; readonly sim: number } & { readonly [K in PlaneName]: number };

export interface ReplayHashes {
  readonly replay: string;
  readonly level: string;
  readonly seed: number;
  readonly layout: string;
  readonly ticks: readonly TickHashes[];
}

export interface RunOptions {
  /** The replay name (golden headers, hash files). Default '-'. */
  readonly name?: string;
  /** Override the header's layout preset: another preset, or a stage size in device px (DPR 1, as a non-preset layout is). */
  readonly layout?: LayoutPresetId | LayoutInput;
  /** Stop after this tick (default: the whole replay). */
  readonly to?: number;
  /** Called after each tick's typeset. */
  readonly onTick?: (session: Session, tick: number) => void;
  /** A clock for Session.phaseMs (tools/bench.ts). */
  readonly now?: () => number;
  /** false: no flash governor (the flash checker's negative control only). */
  readonly governor?: boolean;
}

/** A Session at tick 0 for the replay's header: level (checked by id), seed, layout and options. */
export function sessionForReplay(replay: Replay, levelText: string, opts: Pick<RunOptions, 'name' | 'layout' | 'now' | 'governor'> = {}): Session {
  const h = replay.header;
  const lv = parseLevel(levelText);
  if (!lv.ok) throw new SessionError(`level error at ${lv.line}:${lv.col}: ${lv.reason}`);
  if (lv.level.id !== h.level) throw new SessionError(`replay is for level '${h.level}', got level '${lv.level.id}'`);
  const o = optionsFromPairs(h.options);
  if (!o.ok) throw new SessionError(`replay options: ${o.reason}`);
  return createSession({
    level: levelText,
    seed: h.seed,
    layout: opts.layout ?? h.layout,
    options: o.options,
    degradeStep: o.degradeStep,
    ...(opts.name === undefined ? {} : { name: opts.name }),
    ...(opts.now === undefined ? {} : { now: opts.now }),
    ...(opts.governor === false ? { governor: false } : {}),
  });
}

function record(s: Session): TickHashes {
  const p = s.planeHashes();
  return { tick: s.tick, sim: s.simHash(), glyph: p.glyph, fg: p.fg, semantic: p.semantic, entity: p.entity, depth: p.depth };
}

/** Runs a replay from tick 0, one typeset per tick, hashing every tick. */
export function runReplay(replay: Replay, levelText: string, opts: RunOptions = {}): { session: Session; hashes: ReplayHashes } {
  const session = sessionForReplay(replay, levelText, opts);
  const to = Math.min(opts.to ?? replay.ticks, replay.ticks);
  const ticks: TickHashes[] = [record(session)];
  outer: for (const run of replay.runs) {
    for (let i = 0; i < run.count; i++) {
      if (session.tick >= to) break outer;
      session.step(run.intent, { render: 'every' });
      opts.onTick?.(session, session.tick);
      ticks.push(record(session));
    }
  }
  return { session, hashes: { replay: opts.name ?? '-', level: replay.header.level, seed: replay.header.seed, layout: session.layoutName, ticks } };
}

export type Divergence = { readonly tick: number; readonly layer: 'sim' | PlaneName | 'length' };

/** The first tick where two runs differ, and the first differing layer in it (sim, then the planes in order). */
export function firstDivergence(expected: ReplayHashes, actual: ReplayHashes): Divergence | null {
  const n = Math.min(expected.ticks.length, actual.ticks.length);
  for (let i = 0; i < n; i++) {
    const e = expected.ticks[i];
    const a = actual.ticks[i];
    if (e === undefined || a === undefined) break;
    if (e.sim !== a.sim) return { tick: e.tick, layer: 'sim' };
    for (const p of PLANES) if (e[p] !== a[p]) return { tick: e.tick, layer: p };
  }
  return expected.ticks.length === actual.ticks.length ? null : { tick: n, layer: 'length' };
}

// ---------------------------------------------------------------------------
// Hash files

export function serializeHashes(h: ReplayHashes): string {
  const rows = h.ticks.map((t) => `    [${t.tick}, ${[t.sim, ...PLANES.map((p) => t[p])].map((x) => `"${hex32(x)}"`).join(', ')}]`);
  return [
    '{',
    `  "format": "${HASHES_FORMAT}",`,
    `  "replay": ${JSON.stringify(h.replay)},`,
    `  "level": ${JSON.stringify(h.level)},`,
    `  "seed": ${h.seed},`,
    `  "layout": ${JSON.stringify(h.layout)},`,
    `  "columns": ${JSON.stringify(HASH_COLUMNS)},`,
    '  "ticks": [',
    rows.join(',\n'),
    '  ]',
    '}',
    '',
  ].join('\n');
}

export type HashesParse = { readonly ok: true; readonly hashes: ReplayHashes } | { readonly ok: false; readonly reason: string };

const RE_HEX = /^[0-9a-f]{8}$/;
const RE_TOKEN = /^[!-~]{1,64}$/;

export function parseHashes(text: string): HashesParse {
  let v: unknown;
  try {
    v = JSON.parse(text);
  } catch {
    return { ok: false, reason: 'not JSON' };
  }
  if (typeof v !== 'object' || v === null) return { ok: false, reason: 'not an object' };
  const o = v as Record<string, unknown>;
  if (o['format'] !== HASHES_FORMAT) return { ok: false, reason: `format must be ${HASHES_FORMAT}` };
  const replay = o['replay'];
  const level = o['level'];
  const layout = o['layout'];
  const seed = o['seed'];
  if (typeof replay !== 'string' || typeof level !== 'string' || typeof layout !== 'string' || ![replay, level, layout].every((s) => RE_TOKEN.test(s))) {
    return { ok: false, reason: 'bad replay, level or layout' };
  }
  if (typeof seed !== 'number' || !Number.isInteger(seed) || seed < 0 || seed > 0xffffffff) return { ok: false, reason: 'bad seed' };
  if (JSON.stringify(o['columns']) !== JSON.stringify(HASH_COLUMNS)) return { ok: false, reason: 'unexpected columns' };
  const rows = o['ticks'];
  if (!Array.isArray(rows)) return { ok: false, reason: 'ticks must be an array' };
  const ticks: TickHashes[] = [];
  for (let i = 0; i < rows.length; i++) {
    const r: unknown = rows[i];
    if (!Array.isArray(r) || r.length !== HASH_COLUMNS.length || r[0] !== i) return { ok: false, reason: `tick row ${i} is malformed` };
    const hs = r.slice(1);
    if (!hs.every((x): x is string => typeof x === 'string' && RE_HEX.test(x))) return { ok: false, reason: `tick row ${i} has a bad hash` };
    const n = hs.map((x) => parseInt(x, 16));
    ticks.push({ tick: i, sim: n[0] ?? 0, glyph: n[1] ?? 0, fg: n[2] ?? 0, semantic: n[3] ?? 0, entity: n[4] ?? 0, depth: n[5] ?? 0 });
  }
  return { ok: true, hashes: { replay, level, seed, layout, ticks } };
}
